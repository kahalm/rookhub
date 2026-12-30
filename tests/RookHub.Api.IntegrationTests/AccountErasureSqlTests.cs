using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using System.Data.Common;
using System.Diagnostics;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Puzzles;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Accounts;
using RookHub.Api.Services.Courses;
using RookHub.Api.Services.Engines.AnalysisRooms;
using RookHub.Api.Services.Puzzles;
using RookHub.Api.Services.Social;
using Xunit;

namespace RookHub.Api.IntegrationTests;

/// <summary>
/// Die Kontolöschung gegen ECHTES MariaDB: Fremdschlüssel, Transaktion und die übersetzten Abfragen — InMemory kennt nichts
/// davon (dort prüft <c>AccountErasureTests</c> das fachliche Ergebnis).
/// </summary>
public class AccountErasureSqlTests(AccountErasureSqlFixture fixture) : IAsyncLifetime, IClassFixture<AccountErasureSqlFixture>
{
    public Task InitializeAsync() => fixture.ResetAsync();
    public Task DisposeAsync() => Task.CompletedTask;

    private sealed class NoEmail : IEmailSender
    {
        public bool IsEnabled => false;
        public Task SendAsync(string toEmail, string subject, string htmlBody, string textBody, CancellationToken ct = default)
            => Task.CompletedTask;
    }

    /// <summary>Scheitert genau beim Anonymisieren des genannten Kontos — nach allem, was vorher schon gelöscht wurde.</summary>
    private sealed class FailOnAnonymize(int userId) : SaveChangesInterceptor
    {
        public override ValueTask<InterceptionResult<int>> SavingChangesAsync(DbContextEventData eventData, InterceptionResult<int> result,
            CancellationToken cancellationToken = default)
            => eventData.Context!.ChangeTracker.Entries<AppUser>().Any(e => e.State == EntityState.Modified && e.Entity.Id == userId && e.Entity.DeletedAt != null)
                ? throw new InvalidOperationException("Test: Anonymisieren scheitert") : new(result);
    }

    /// <summary>Ändert kurz vor dem Anonymisieren über eine zweite Verbindung den Auftrag, den die Löschung schon gelesen hat — so wie
    /// eine laufende Engine-Rechnung alle paar Sekunden ihren Zwischenstand schreibt.</summary>
    private sealed class JobProgressDuringErasure(string connectionString, int userId) : SaveChangesInterceptor
    {
        public int Updated { get; private set; }

        public override async ValueTask<InterceptionResult<int>> SavingChangesAsync(DbContextEventData eventData, InterceptionResult<int> result,
            CancellationToken cancellationToken = default)
        {
            if (!eventData.Context!.ChangeTracker.Entries<AppUser>().Any(e => e.Entity.Id == userId && e.Entity.DeletedAt != null)) return result;
            await using var other = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseMySql(connectionString, DbServerVersion.Current).Options);
            Updated += await other.AnalysisJobs.Where(j => j.UserId == userId).ExecuteUpdateAsync(u => u
                .SetProperty(j => j.CurrentDepth, j => j.CurrentDepth + 1).SetProperty(j => j.ResultJson, "{}"), cancellationToken);
            return result;
        }
    }

    private static async Task ReportEndgameAsync(AppDbContext db, int userId, int solved) => await new EndgameProgressService(db).SyncAsync(userId, new SaveEndgameProgressDto
    {
        DeviceId = "22222222-2222-2222-2222-222222222222", Progress = new() { ["queen"] = new() { Solved = solved, Best = 0 } },
        Changed = new() { ["hard"] = new() { Value = solved % 2 == 0 ? "on" : "off", Seq = solved } },
    });

    /// <summary>Wartet, bis eine Transaktion in diesem Schema wirklich auf eine Sperre wartet: eine feste Zeit hinge von der Last ab. <c>false</c>,
    /// wenn <paramref name="blocked"/> vorher fertig ist oder nach zwei Minuten immer noch nicht wartet.</summary>
    private static async Task<bool> WaitsForLockAsync(Func<AppDbContext> context, Task blocked)
    {
        await using var db = context();
        for (var elapsed = Stopwatch.StartNew(); !blocked.IsCompleted && elapsed.Elapsed < TimeSpan.FromMinutes(2);)
        {
            var waiting = await db.Database.SqlQueryRaw<long>("""
                SELECT COUNT(*) AS Value FROM information_schema.INNODB_TRX t JOIN information_schema.PROCESSLIST p ON p.ID = t.trx_mysql_thread_id
                WHERE t.trx_state = 'LOCK WAIT' AND p.DB = DATABASE()
                """).ToListAsync();
            if (waiting[0] > 0) return true;
            // InnoDB erneuert die Tabelle nur, wenn sie mehr als 100 ms lang niemand gelesen hat.
            await Task.Delay(250);
        }
        return false;
    }

    /// <summary>Ein Gerät meldet seinen Endspiel-Stand kurz bevor die Löschung die Nutzerzeile sperrt, und noch einmal, während sie die
    /// Endspiel-Tabellen leert: Letzteres wartet auf die Löschung und darf nichts neu anlegen.</summary>
    private sealed class EndgameSyncDuringErasure(Func<AppDbContext> context, int userId) : DbCommandInterceptor
    {
        public bool Early { get; private set; }
        public Task? Late { get; private set; }
        public bool LateWaited { get; private set; }

        private async Task ReportAsync(int solved)
        {
            await using var other = context();
            await ReportEndgameAsync(other, userId, solved);
        }

        private async Task BeforeAnonymizeAsync(DbCommand command)
        {
            if (Early || !command.CommandText.Contains("UPDATE `AppUsers`")) return;
            Early = true;
            await ReportAsync(2);
        }

        public override async ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(DbCommand command, CommandEventData eventData,
            InterceptionResult<DbDataReader> result, CancellationToken cancellationToken = default)
        {
            await BeforeAnonymizeAsync(command);
            return result;
        }

        public override async ValueTask<InterceptionResult<int>> NonQueryExecutingAsync(DbCommand command, CommandEventData eventData, InterceptionResult<int> result,
            CancellationToken cancellationToken = default)
        {
            await BeforeAnonymizeAsync(command);
            return result;
        }

        public override async ValueTask<int> NonQueryExecutedAsync(DbCommand command, CommandExecutedEventData eventData, int result,
            CancellationToken cancellationToken = default)
        {
            if (Late is null && command.CommandText.Contains("DELETE") && command.CommandText.Contains("`EndgameDevices"))
            {
                Late = ReportAsync(3);
                LateWaited = await WaitsForLockAsync(context, Late);
            }
            return result;
        }
    }

    /// <summary>Startet die Löschung, sobald eine Meldung das Konto geprüft hat und seinen Stand liest.</summary>
    private sealed class ErasureDuringEndgameSync(Func<AppDbContext> context, Func<Task> erase) : DbCommandInterceptor
    {
        public Task? Erasure { get; private set; }
        public bool Waited { get; private set; }

        public override async ValueTask<DbDataReader> ReaderExecutedAsync(DbCommand command, CommandExecutedEventData eventData, DbDataReader result,
            CancellationToken cancellationToken = default)
        {
            if (Erasure is null && command.CommandText.Contains("`Endgame"))
            {
                Erasure = erase();
                Waited = await WaitsForLockAsync(context, Erasure);
            }
            return result;
        }
    }

    private AppDbContext Context(IInterceptor? interceptor = null)
    {
        // Wie in der App mit Wiederholung — eine eigene Transaktion geht dann nur über die Ausführungsstrategie.
        var options = new DbContextOptionsBuilder<AppDbContext>()
            .UseMySql(fixture.Schema.ConnectionString, DbServerVersion.Current, o => o.EnableRetryOnFailure());
        if (interceptor != null) options.AddInterceptors(interceptor);
        return new AppDbContext(options.Options);
    }

    private static ProfileService Profile(AppDbContext db) => new(db, new BackgroundTaskQueue(), NullLogger<ProfileService>.Instance,
        new BookAdminService(db), new NoEmail(), new DiscordLinkService(new ConfigurationBuilder().Build(), db));

    private static async Task<int> UserAsync(AppDbContext db, string name, int? mergedInto = null)
    {
        var u = new AppUser { Username = name, PasswordHash = "x", GuestMergedIntoUserId = mergedInto, Profile = new UserProfile { DisplayName = name } };
        db.AppUsers.Add(u);
        await db.SaveChangesAsync();
        db.Repertoires.Add(new Repertoire { UserId = u.Id, Name = "R " + name });
        var book = new Book { FileName = $"user-{u.Id}-buch", DisplayName = "Buch", OwnerUserId = u.Id, Source = new BookSource() };
        db.Books.Add(book);
        db.BookPuzzles.Add(new BookPuzzle { BookFileName = book.FileName, Book = book, LineId = $"linie-{u.Id}", Round = "1", Fen = "f", Moves = "e2e4" });
        await db.SaveChangesAsync();
        return u.Id;
    }

    private static async Task<int> AnalysisAsync(AppDbContext db, int userId, GameAnalysisOrigin origin, GameAnalysisStatus status = GameAnalysisStatus.Done)
    {
        var a = new GameAnalysis
        {
            UserId = userId, Origin = origin, Status = status, IsPublic = true, White = "Anna", Pgn = "1. e4 e5 *", PlyCount = 2,
            StartFen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", RefineDepth = 30,
            Positions = [new() { Ply = 0, Fen = "f0", GameMoveUci = "e2e4", GameMoveSan = "e4", CandidatesJson = "[]" }],
        };
        db.GameAnalyses.Add(a);
        await db.SaveChangesAsync();
        return a.Id;
    }

    private static async Task SessionAsync(AppDbContext db, int analysisId, int? userId)
    {
        db.GuessSessions.Add(new GuessSession { GameAnalysisId = analysisId, UserId = userId, AnonymousSessionId = userId == null ? "anon-1" : null,
            Moves = [new() { Ply = 0, PlayedUci = "e2e4", Grade = GuessGrade.GameMove }] });
        await db.SaveChangesAsync();
    }

    [MySqlFact]
    public async Task ForeignGuessSessions_DoNotBlock_AndKeepTheirResult()
    {
        int owner, played, library, playedLeague;
        await using (var db = Context())
        {
            owner = await UserAsync(db, "besitzer");
            var other = await UserAsync(db, "anderer");
            played = await AnalysisAsync(db, owner, GameAnalysisOrigin.Guess);
            await AnalysisAsync(db, owner, GameAnalysisOrigin.SavedGame);
            library = await AnalysisAsync(db, owner, GameAnalysisOrigin.Library);
            playedLeague = await AnalysisAsync(db, owner, GameAnalysisOrigin.League, GameAnalysisStatus.Running);
            await AnalysisAsync(db, owner, GameAnalysisOrigin.Club, GameAnalysisStatus.Running);
            foreach (var id in new[] { played, playedLeague })
            {
                await SessionAsync(db, id, other);
                await SessionAsync(db, id, null);
                await SessionAsync(db, id, owner);
            }
        }

        await using (var db = Context()) await Profile(db).EraseUserAsync(owner);

        await using (var db = Context())
        {
            Assert.Equal([played, library, playedLeague], await db.GameAnalyses.OrderBy(a => a.Id).Select(a => a.Id).ToListAsync());
            var shell = await db.GameAnalyses.SingleAsync(a => a.Id == played);
            Assert.Equal(("", null, GameAnalysisStatus.Failed, false), (shell.Pgn, shell.White, shell.Status, shell.IsPublic));
            Assert.False(await db.GameAnalysisPositions.AnyAsync(p => p.GameAnalysisId == played));
            Assert.Equal((GameAnalysisStatus.Done, (int?)null), await db.GameAnalyses.Where(a => a.Id == library)
                .Select(a => new ValueTuple<GameAnalysisStatus, int?>(a.Status, a.RefineDepth)).SingleAsync());
            Assert.Equal(4, await db.GuessSessions.CountAsync());
            Assert.Equal(4, await db.GuessMoves.CountAsync());
            Assert.False(await db.GuessSessions.AnyAsync(s => s.UserId == owner));
        }
    }

    [MySqlFact]
    public async Task MergedGuests_GoWithTheAccount()
    {
        int owner, guest, inner, other;
        await using (var db = Context())
        {
            owner = await UserAsync(db, "konto");
            guest = await UserAsync(db, "gast-1", owner);
            inner = await UserAsync(db, "gast-2", guest);
            other = await UserAsync(db, "anderer");
        }

        await using (var db = Context()) await Profile(db).EraseUserAsync(owner);

        await using (var db = Context())
        {
            Assert.Equal([owner, guest, inner], await db.AppUsers.Where(u => u.DeletedAt != null).OrderBy(u => u.Id).Select(u => u.Id).ToListAsync());
            Assert.Equal([other], await db.Repertoires.Select(r => r.UserId).ToListAsync());
            Assert.Equal([other], await db.Books.Select(b => b.OwnerUserId!.Value).ToListAsync());
            Assert.Equal(1, await db.BookPuzzles.CountAsync());
        }
    }

    /// <summary>Eine Rechnung, die währenddessen weiterschreibt, hält die Löschung nicht auf.</summary>
    [MySqlFact]
    public async Task RunningAnalysisJob_WritingMeanwhile_DoesNotStopTheErasure()
    {
        int owner;
        await using (var db = Context())
        {
            owner = await UserAsync(db, "konto");
            db.AnalysisJobs.Add(new AnalysisJob { UserId = owner, Fen = "f", EngineId = "eei_1", TargetDepth = 30, MultiPv = 1, Status = AnalysisJobStatus.Running });
            await db.SaveChangesAsync();
        }

        var progress = new JobProgressDuringErasure(fixture.Schema.ConnectionString, owner);
        await using (var db = Context(progress)) await Profile(db).EraseUserAsync(owner);

        Assert.Equal(1, progress.Updated);
        await using (var db = Context())
        {
            Assert.True(await db.AppUsers.AnyAsync(u => u.Id == owner && u.DeletedAt != null));
            Assert.False(await db.AnalysisJobs.AnyAsync());
        }
    }

    /// <summary>Meldet ein Gerät während der Löschung seinen Endspiel-Stand, bleibt nichts am gelöschten Konto liegen, auch nicht von einem Gerät,
    /// das vorher noch nie gemeldet hat.</summary>
    [MySqlFact]
    public Task EndgameSyncDuringErasure_KnownDevice_LeavesNothingBehind() => SyncDuringErasureAsync(true);

    [MySqlFact]
    public Task EndgameSyncDuringErasure_NewDevice_LeavesNothingBehind() => SyncDuringErasureAsync(false);

    private async Task SyncDuringErasureAsync(bool knownDevice)
    {
        int owner;
        await using (var db = Context()) owner = await UserAsync(db, "konto");
        if (knownDevice) await using (var db = Context()) await ReportEndgameAsync(db, owner, 1);
        var device = new EndgameSyncDuringErasure(() => Context(), owner);

        await using (var db = Context(device)) await Profile(db).EraseUserAsync(owner);

        Assert.True(device.Early);
        Assert.True(device.LateWaited, "Die Meldung hat nicht auf die Löschung gewartet.");
        await Assert.ThrowsAsync<RookHub.Api.Exceptions.NotFoundException>(() => device.Late!);
        await AssertNoEndgamesAsync(owner);
    }

    /// <summary>Umgekehrt: Die Meldung hat das Konto noch vorgefunden, dann beginnt die Löschung. Sie wartet und löscht das Geschriebene mit.</summary>
    [MySqlFact]
    public async Task ErasureDuringEndgameSync_WaitsAndDeletesIt()
    {
        int owner;
        await using (var db = Context()) owner = await UserAsync(db, "konto");
        var race = new ErasureDuringEndgameSync(() => Context(), async () =>
        {
            await using var db = Context();
            await Profile(db).EraseUserAsync(owner);
        });

        await using (var db = Context(race)) await ReportEndgameAsync(db, owner, 1);
        await race.Erasure!;
        Assert.True(race.Waited, "Die Löschung hat nicht auf die laufende Meldung gewartet.");

        await AssertNoEndgamesAsync(owner);
    }

    private async Task AssertNoEndgamesAsync(int userId)
    {
        await using var db = Context();
        Assert.True(await db.AppUsers.AnyAsync(u => u.Id == userId && u.DeletedAt != null));
        Assert.Equal((0, 0, 0), (await db.EndgameProgresses.CountAsync(), await db.EndgameDevices.CountAsync(), await db.EndgameSettings.CountAsync()));
    }

    /// <summary>Zeilen anderer Konten, die auf das gelöschte zeigen: Herausforderungen, Mitarbeit an Blättern und Räumen gehen, die Blätter
    /// und Räume der anderen bleiben; ebenso die Lösungskorrekturen in Büchern.</summary>
    [MySqlFact]
    public async Task ReferencesFromOthers_DoNotBlock_AndTheirOwnersKeepTheirData()
    {
        int gone, other;
        await using (var db = Context())
        {
            gone = await UserAsync(db, "konto");
            other = await UserAsync(db, "anderer");
            db.PuzzleChallenges.AddRange(new PuzzleChallenge { FromUserId = other, ToUserId = gone, PuzzleId = 1 },
                new PuzzleChallenge { FromUserId = gone, ToUserId = other, PuzzleId = 2 });
            db.Worksheets.Add(new Worksheet { UserId = other, Name = "Blatt", Collaborators = [new() { UserId = gone }] });
            db.Worksheets.Add(new Worksheet { UserId = gone, Name = "Eigenes", Collaborators = [new() { UserId = other }] });
            var foreign = new AnalysisRoom { Token = "raum-fremd", OwnerUserId = other };
            var own = new AnalysisRoom { Token = "raum-eigen", OwnerUserId = gone };
            db.AnalysisRooms.AddRange(foreign, own);
            await db.SaveChangesAsync();
            db.AnalysisRoomMembers.AddRange(new AnalysisRoomMember { RoomId = foreign.Id, UserId = gone },
                new AnalysisRoomMember { RoomId = foreign.Id, UserId = other }, new AnalysisRoomMember { RoomId = own.Id, UserId = other });
            db.EbookSolutionCorrections.Add(new EbookSolutionCorrection { UserId = gone, Fen = "f", Ebook = new Ebook { Title = "Buch" } });
            await db.SaveChangesAsync();
        }

        await using (var db = Context()) await Profile(db).EraseUserAsync(gone);

        await using (var db = Context())
        {
            Assert.False(await db.PuzzleChallenges.AnyAsync());
            Assert.Equal("Blatt", Assert.Single(await db.Worksheets.ToListAsync()).Name);
            Assert.False(await db.WorksheetCollaborators.AnyAsync());
            Assert.Equal("raum-fremd", Assert.Single(await db.AnalysisRooms.ToListAsync()).Token);
            Assert.Equal([other], await db.AnalysisRoomMembers.Select(m => m.UserId).ToListAsync());
            Assert.Equal(1, await db.EbookSolutionCorrections.CountAsync());
        }
    }

    /// <summary>Fremde Analyseräume: Suche in <c>NotesJson</c> und das Schreiben als UPDATE gegen echtes MariaDB. Die Kontonummer
    /// muss ganz passen (ein Konto, dessen Nummer mit denselben Ziffern beginnt, bleibt stehen).</summary>
    [MySqlFact]
    public async Task ForeignAnalysisRooms_KeepText_LoseNameAndNumber()
    {
        int leaver, other;
        await using (var db = Context())
        {
            leaver = await UserAsync(db, "paula");
            other = await UserAsync(db, "olaf");
            var longer = leaver * 10 + 1;
            RoomComment Of(string text, string name, int? uid, string pid) => new()
                { Id = "c" + text, Path = "e2e4", Text = text, Name = name, Uid = uid, By = pid, At = DateTime.UtcNow };
            AnalysisRoom Room(string token, int? owner, string? lastMoveBy, params RoomComment[] comments)
            {
                var notes = new RoomNotes();
                notes.Comments.AddRange(comments);
                return new AnalysisRoom { Token = token, OwnerUserId = owner, EditKeyHash = "h", StartFen = "f", Version = 5, LastMoveBy = lastMoveBy,
                    NotesJson = comments.Length == 0 ? null : notes.Serialize() };
            }
            db.AnalysisRooms.AddRange(
                Room("raumFremd1", other, "paula", Of("plan", "paula", leaver, "pidAAAAAAAA1"), Of("antwort", "olaf", other, "pidBBBBBBBB2")),
                Room("raumGast02", null, "paula"),
                Room("raumAnder3", other, "olaf", Of("fremd", "paul", longer, "pidCCCCCCCC3")),
                Room("raumEigen4", leaver, "olaf", Of("weg", "olaf", other, "pidBBBBBBBB2")));
            await db.SaveChangesAsync();
        }

        await using (var db = Context()) await Profile(db).EraseUserAsync(leaver);

        await using (var db = Context())
        {
            var rooms = await db.AnalysisRooms.AsNoTracking().ToDictionaryAsync(r => r.Token);
            Assert.Equal(["raumAnder3", "raumFremd1", "raumGast02"], rooms.Keys.Order(StringComparer.Ordinal));
            var foreign = rooms["raumFremd1"];
            Assert.Equal([("plan", "", null), ("antwort", "olaf", (int?)other)],
                RoomNotes.Parse(foreign.NotesJson).Comments.Select(c => (c.Text, c.Name, c.Uid)));
            Assert.Equal((null, 6), (foreign.LastMoveBy, foreign.Version));
            Assert.Equal((null, null, 6), (rooms["raumGast02"].LastMoveBy, rooms["raumGast02"].NotesJson, rooms["raumGast02"].Version));
            Assert.Equal(("olaf", 5), (rooms["raumAnder3"].LastMoveBy, rooms["raumAnder3"].Version));
        }
    }

    /// <summary>Das Haus-Konto wird abgelehnt, bevor irgendetwas gelöscht ist; ohne Freigabe der Haus-Engine geht es.</summary>
    [MySqlFact]
    public async Task HouseAccount_IsRefused_UntilTheHouseEngineIsNoLongerShared()
    {
        int house;
        await using (var db = Context())
        {
            house = await UserAsync(db, "haus");
            await db.AppUsers.Where(u => u.Id == house).ExecuteUpdateAsync(u => u.SetProperty(x => x.IsAdmin, true));
            db.LichessEngineCredentials.Add(new LichessEngineCredential
                { UserId = house, EncryptedToken = "enc", BackgroundEngineIds = "eei_test", ShareAsHouseEngine = true });
            await db.SaveChangesAsync();
        }

        await using (var db = Context())
        {
            var ex = await Assert.ThrowsAsync<RookHub.Api.Exceptions.ConflictException>(() => Profile(db).EraseUserAsync(house));
            Assert.Equal(RookHub.Api.Exceptions.ApiErrorCodes.HouseAccountDelete, ex.Code);
        }
        await using (var db = Context())
        {
            Assert.False(await db.AppUsers.AnyAsync(u => u.DeletedAt != null));
            Assert.Equal(1, await db.Repertoires.CountAsync());
            await db.LichessEngineCredentials.ExecuteUpdateAsync(c => c.SetProperty(x => x.ShareAsHouseEngine, false));
            await Profile(db).EraseUserAsync(house);
        }
        await using (var db = Context()) Assert.True(await db.AppUsers.AnyAsync(u => u.Id == house && u.DeletedAt != null));
    }

    /// <summary>Ein Fehler ganz am Schluss: Bücher und Gastprofile (die unterwegs schon gespeichert wurden) sind noch da, und
    /// ein zweiter Versuch läuft durch.</summary>
    [MySqlFact]
    public async Task Failure_LeavesEverythingAsItWas_AndTheNextTryWorks()
    {
        int owner;
        await using (var db = Context())
        {
            owner = await UserAsync(db, "konto");
            await UserAsync(db, "gast", owner);
        }

        await using (var db = Context(new FailOnAnonymize(owner)))
        {
            await Assert.ThrowsAnyAsync<Exception>(() => Profile(db).EraseUserAsync(owner));
            Assert.Empty(db.ChangeTracker.Entries());
        }

        await using (var db = Context())
        {
            Assert.False(await db.AppUsers.AnyAsync(u => u.DeletedAt != null));
            Assert.Equal(2, await db.Repertoires.CountAsync());
            Assert.Equal(2, await db.BookPuzzles.CountAsync());
            await Profile(db).EraseUserAsync(owner);
        }
        await using (var db = Context()) Assert.Equal((2, 0), (await db.AppUsers.CountAsync(u => u.DeletedAt != null), await db.Repertoires.CountAsync()));
    }
}

public sealed class AccountErasureSqlFixture() : MariaDbClassFixture("acerase", withApp: false);
