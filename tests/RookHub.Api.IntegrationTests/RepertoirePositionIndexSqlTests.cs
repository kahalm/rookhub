using Chess;
using System.Data.Common;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Models;
using RookHub.Api.Services.Repertoires;
using RookHub.Api.Services.Social;
using Xunit;

namespace RookHub.Api.IntegrationTests;

/// <summary>
/// Stellungsindex der Repertoire-Suche (1.106.0) gegen ECHTES MariaDB: das portionsweise DELETE … LIMIT, die
/// mehrzeiligen INSERT IGNORE und die Suche über den Primärschlüssel kennt InMemory nicht.
/// </summary>
public class RepertoirePositionIndexSqlTests(RepertoirePositionIndexSqlFixture fixture)
    : IAsyncLifetime, IClassFixture<RepertoirePositionIndexSqlFixture>
{
    public Task InitializeAsync() => fixture.ResetAsync();
    public Task DisposeAsync() => Task.CompletedTask;

    private static string FenAfter(params string[] sans)
    {
        var b = new ChessBoard();
        foreach (var s in sans) b.Move(s);
        return b.ToFen();
    }

    [MySqlFact]
    public async Task IndexReindexLookupAndRemove_WorkOnMariaDb()
    {
        // Viele Linien → mehrere INSERT-Portionen.
        var pgn = string.Concat(Enumerable.Range(0, 300).Select(i =>
            $"[Event \"R\"]\n[White \"L{i}\"]\n[Black \"Sicilian\"]\n\n1. e4 c5 2. Nf3 {(i % 2 == 0 ? "d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6" : "Nc6 3. d4 cxd4 4. Nxd4 g6")} *\n\n"));
        int userId, repId;
        await using (var db = fixture.Schema.NewContext())
        {
            var user = new AppUser { Username = "idx", PasswordHash = "x" };
            db.AppUsers.Add(user);
            await db.SaveChangesAsync();
            var rep = new Repertoire { UserId = user.Id, Name = "Sic", Kind = RepertoireKind.Opening };
            db.Repertoires.Add(rep);
            await db.SaveChangesAsync();
            db.RepertoireFiles.Add(new RepertoireFile { RepertoireId = rep.Id, FileName = "a.pgn", PgnContent = pgn, FileSize = 10 * 1024 * 1024 });
            await db.SaveChangesAsync();
            (userId, repId) = (user.Id, rep.Id);
        }

        await using (var db = fixture.Schema.NewContext())
        {
            var indexer = new RepertoirePositionIndexer(db);
            var first = await indexer.IndexAsync(repId, CancellationToken.None);
            var again = await indexer.IndexAsync(repId, CancellationToken.None);   // Neuaufbau: alte Zeilen weg, keine Dubletten
            Assert.True(first.Positions > RepertoirePositionIndexer.DeleteBatch);   // mehr als eine Löschportion
            Assert.Equal(first.Positions, again.Positions);
            Assert.Equal(again.Positions, await db.RepertoireIndexPositions.CountAsync());
            Assert.Equal(300, await db.RepertoireIndexLines.CountAsync());

            // Zahl fälliger Linien und Farbe der Übersicht (Issue #1): ein Stand ohne Linie zählt nicht.
            var key = (await db.RepertoireIndexLines.AsNoTracking().FirstAsync(l => l.GameIndex == 0)).LineKey!;
            var past = DateTime.UtcNow.AddHours(-1);
            db.RepertoireCardStates.AddRange(new[] { key, "l-weg" }.Select(k => new RepertoireCardState { UserId = userId, RepertoireId = repId, CardKey = k, InPool = true, DueAt = past }));
            await db.SaveChangesAsync();
            var notifications = new NotificationService(db);
            var listed = (await new RepertoireService(db, new RepertoireAnalyzeService(db, new MemoryCache(new MemoryCacheOptions())),
                new FriendService(db, notifications), notifications).GetAllAsync(userId)).Single();
            Assert.Equal((1, "b"), (listed.DueCount, listed.LineColor));

            var svc = new RepertoirePositionLookupService(new RepertoireLineSource(db, new MemoryCache(new MemoryCacheOptions())), db, indexer);
            var res = await svc.LookupAsync(userId, FenAfter("e4", "c5", "Nf3", "d6"), CancellationToken.None);
            Assert.Equal(0, res.PendingRepertoires);
            var rep = Assert.Single(res.Repertoires);
            Assert.Equal(150, rep.LineCount);                 // alle gezählt …
            var lines = rep.Lines;
            Assert.Equal(RepertoirePositionLookupService.OverviewLinesPerRepertoire, lines.Count);   // … die Übersicht trägt nur die ersten (1.138.3)
            var page = await svc.LookupAsync(userId, FenAfter("e4", "c5", "Nf3", "d6"), repId, 140, 50, CancellationToken.None);
            Assert.Equal(10, Assert.Single(page.Repertoires).Lines.Count);
            Assert.All(lines, l => { Assert.Equal(4, l.Ply); Assert.Equal("Sicilian", l.Chapter); });
            Assert.Equal("L0", lines[0].LineName);

            await db.RepertoireFiles.Where(f => f.RepertoireId == repId).ExecuteDeleteAsync();
            await db.Repertoires.Where(r => r.Id == repId).ExecuteDeleteAsync();
            var (stale, orphans, _) = await indexer.PendingWorkAsync(Array.Empty<int>(), CancellationToken.None);
            Assert.Empty(stale);
            Assert.Equal(new[] { repId }, orphans);
            Assert.True(await indexer.RemoveAsync(repId, CancellationToken.None));
            Assert.Equal(0, await db.RepertoireIndexPositions.CountAsync());
            Assert.Equal(0, await db.RepertoireIndexLines.CountAsync());
            Assert.Equal(0, await db.RepertoireIndexStates.CountAsync());
        }
    }

    /// <summary>Lernstand je Stellung (Issue #7): die Abfragen über Stellungsindex und Linien muss MariaDB übersetzen können.</summary>
    [MySqlFact]
    public async Task PositionStates_DueLinesSummaryElsewhereAndReset_OnMariaDb()
    {
        await using var db = fixture.Schema.NewContext();
        var user = new AppUser { Username = "pos", PasswordHash = "x" };
        Repertoire Rep(string name, params string[] lines)
        {
            var pgn = string.Concat(lines.Select(l => $"[Event \"R\"]\n[White \"L\"]\n[Black \"K\"]\n[ChessableColor \"white\"]\n\n{l} *\n\n"));
            var rep = new Repertoire { User = user, Name = name, Kind = RepertoireKind.Opening };
            rep.Files.Add(new RepertoireFile { FileName = "a.pgn", PgnContent = pgn, FileSize = pgn.Length });
            return rep;
        }
        var (first, second) = (Rep("A", "1. e4 e5 2. Nf3", "1. e4 c5 2. Nf3"), Rep("Wiener", "1. e4 e5 2. Nc3"));
        db.Repertoires.AddRange(first, second);
        await db.SaveChangesAsync();
        foreach (var rep in new[] { first, second }) await new RepertoirePositionIndexer(db).IndexAsync(rep.Id, CancellationToken.None);
        db.ChangeTracker.Clear();
        var training = new RepertoireTrainingService(db);
        var keys = await db.RepertoireIndexLines.AsNoTracking().Where(l => l.RepertoireId == first.Id).OrderBy(l => l.GameIndex).Select(l => l.LineKey!).ToListAsync();
        LineReviewRequest Review(string key, string reply, bool wrong) => new()
        {
            LineKey = key, Correct = !wrong, Positions =
            [
                new() { Fen = new ChessBoard().ToFen(), After = FenAfter("e4"), Move = "e2e4", Result = "keep", Level = 4, DueAt = DateTime.UtcNow.AddDays(-1) },
                new() { Fen = FenAfter("e4", reply), After = FenAfter("e4", reply, "Nf3"), Move = "g1f3", Result = wrong ? "wrong" : "correct", Level = 4 },
            ],
        };
        await training.ReviewLineAsync(user.Id, first.Id, Review(keys[0], "e5", wrong: true));
        await training.ReviewLineAsync(user.Id, first.Id, Review(keys[1], "c5", wrong: false));

        var positions = new RepertoirePositionTraining(db);
        Assert.Equal(2, Assert.Single(await positions.DueLinesAsync(user.Id, DateTime.UtcNow)).Value);   // 1. e4 ist in beiden fällig
        Assert.Equal([1, 4], (await training.GetLineStatesAsync(user.Id, first.Id))!.Select(l => l.PositionLevel!.Value).Order());
        Assert.Equal(3, (await training.GetPositionStatesAsync(user.Id, first.Id))!.Count);
        Assert.Equal("e2e4", Assert.Single((await training.GetPositionStatesAsync(user.Id, second.Id))!).Move);
        Assert.Equal("Wiener", (await training.GetMoveElsewhereAsync(user.Id, first.Id, FenAfter("e4", "e5"), FenAfter("e4", "e5", "Nc3")))!.Name);
        Assert.Null((await training.GetMoveElsewhereAsync(user.Id, first.Id, FenAfter("e4", "e5"), FenAfter("e4", "e5", "Nf3")))!.Name);

        await training.SetChapterColorsAsync(user.Id, first.Id, new Dictionary<string, string> { ["K"] = "b" });
        Assert.Empty(await positions.DueLinesAsync(user.Id, DateTime.UtcNow));
        await training.SetChapterColorsAsync(user.Id, first.Id, new Dictionary<string, string> { ["K"] = "auto" });
        await training.ResetLinesAsync(user.Id, first.Id, [keys[0]]);
        Assert.Equal(1, await db.RepertoirePositionStates.CountAsync());
    }

    /// <summary>Baum und „Ähnlich“ lesen alle Linien samt eigener Datei; die Abfrage muss MariaDB übersetzen können. Fremde sehen
    /// eigene Linien nur, wenn der Besitzer sie nicht für sich behält.</summary>
    [MySqlFact]
    public Task TreeAndSimilar_PrivateOwnLines_OnlyForTheOwner_OnMariaDb() => TreeAndSimilarAsync(ownLinesPrivate: true, linesForFriend: 1);

    [MySqlFact]
    public Task TreeAndSimilar_SharedOwnLines_ForTheFriendToo_OnMariaDb() => TreeAndSimilarAsync(ownLinesPrivate: false, linesForFriend: 2);

    private async Task TreeAndSimilarAsync(bool ownLinesPrivate, int linesForFriend)
    {
        const string course = "[Event \"R\"]\n[White \"Kurs\"]\n[Black \"Sicilian\"]\n\n1. e4 c5 2. Nf3 d6 *\n";
        const string own = "[Event \"R\"]\n[White \"Eigene\"]\n[Black \"Sicilian\"]\n\n1. e4 c5 2. Nf3 Nc6 *\n";
        int ownerId, friendId;
        await using (var db = fixture.Schema.NewContext())
        {
            var owner = new AppUser { Username = "owner", PasswordHash = "x" };
            var friend = new AppUser { Username = "friend", PasswordHash = "x" };
            var rep = new Repertoire { User = owner, Name = "Sic", Kind = RepertoireKind.Opening, OwnLinesPrivate = ownLinesPrivate };
            rep.Files.Add(new RepertoireFile { FileName = "own.pgn", PgnContent = own, FileSize = own.Length, IsOwnLines = true });
            rep.Files.Add(new RepertoireFile { FileName = "a.pgn", PgnContent = course, FileSize = course.Length });
            db.RepertoireShares.Add(new RepertoireShare { Repertoire = rep, Owner = owner, Recipient = friend });
            await db.SaveChangesAsync();
            (ownerId, friendId) = (owner.Id, friend.Id);
        }

        foreach (var (userId, expected) in new[] { (ownerId, 2), (friendId, linesForFriend) })
        {
            await using var db = fixture.Schema.NewContext();
            var source = new RepertoireLineSource(db, new MemoryCache(new MemoryCacheOptions()));
            var games = await source.GetGamesAsync(userId, CancellationToken.None);
            Assert.Equal(new[] { "Kurs", "Eigene" }.Take(expected), games.Select(g => g.LineName));   // die eigene Datei zählt zuletzt

            var fen = FenAfter("e4", "c5", "Nf3");
            var tree = await new RepertoirePositionLookupService(source, db, new RepertoirePositionIndexer(db)).TreeAsync(userId, fen, 5, CancellationToken.None);
            Assert.Equal(expected, Assert.Single(tree.Repertoires).Occurrences);
            var similar = await new RepertoireSimilarityService(source).FindAsync(userId, new SimilarPositionsRequestDto { Fen = fen }, CancellationToken.None);
            Assert.NotEmpty(similar.Matches);
        }
    }

    /// <summary>Bricht das Schreiben der Zeichen nach der ersten Portion ab, gelten die halben nicht, und der Nachtrag ersetzt sie.</summary>
    [MySqlFact]
    public async Task IndexAsync_MarksHalfWritten_DoNotCount_AndAreReplaced_OnMariaDb()
    {
        const int lines = 500, perLine = 5;   // mehr als eine Portion
        var pgn = string.Concat(Enumerable.Range(0, lines).Select(i => $"[Event \"R\"]\n[White \"L{i}\"]\n[Black \"K\"]\n\n1. e4! c5! 2. Nf3! d6! 3. d4! *\n\n"));
        var rep = new Repertoire { User = new AppUser { Username = "marks", PasswordHash = "x" }, Name = "Sic", Kind = RepertoireKind.Opening };
        rep.Files.Add(new RepertoireFile { FileName = "a.pgn", PgnContent = pgn, FileSize = pgn.Length });
        await using (var seed = fixture.Schema.NewContext())
        {
            seed.Repertoires.Add(rep);
            await seed.SaveChangesAsync();
        }
        await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>()
            .UseMySql(fixture.Schema.ConnectionString, DbServerVersion.Current).AddInterceptors(new FailSecondMarksInsert()).Options);
        var indexer = new RepertoirePositionIndexer(db);
        Task<RepertoireIndexState> StateAsync() => db.RepertoireIndexStates.AsNoTracking().SingleAsync();

        Assert.Equal(RepertoirePositionIndexer.IndexOutcome.Indexed, (await indexer.IndexAsync(rep.Id, CancellationToken.None)).Outcome);

        Assert.InRange(await db.RepertoireIndexMarks.CountAsync(), 1, lines * perLine - 1);
        var state = await StateAsync();
        Assert.Equal((true, 0), (state.Complete, state.MarksVersion));
        Assert.Equal([rep.Id], (await indexer.PendingWorkAsync([], CancellationToken.None)).WithoutMarks);

        Assert.Equal(RepertoirePositionIndexer.IndexOutcome.Indexed, await indexer.IndexMarksAsync(rep.Id, CancellationToken.None));
        Assert.Equal(lines * perLine, await db.RepertoireIndexMarks.CountAsync());
        Assert.NotEqual(0, (await StateAsync()).MarksVersion);
    }

    private sealed class FailSecondMarksInsert : DbCommandInterceptor
    {
        private int _inserts;

        public override ValueTask<InterceptionResult<int>> NonQueryExecutingAsync(DbCommand command, CommandEventData eventData,
            InterceptionResult<int> result, CancellationToken cancellationToken = default)
        {
            if (command.CommandText.StartsWith("INSERT IGNORE INTO `RepertoireIndexMarks`", StringComparison.Ordinal) && ++_inserts == 2)
                throw new InvalidOperationException("Verbindung weg");
            return ValueTask.FromResult(result);
        }
    }

    /// <summary>Mit <c>EnableRetryOnFailure</c> wie in der Anwendung.</summary>
    private AppDbContext NewAppContext() => new(new DbContextOptionsBuilder<AppDbContext>()
        .UseMySql(fixture.Schema.ConnectionString, DbServerVersion.Current, o => o.EnableRetryOnFailure()).Options);

    private static RepertoireService Service(AppDbContext db)
    {
        var notifications = new NotificationService(db);
        return new RepertoireService(db, new RepertoireAnalyzeService(db, new MemoryCache(new MemoryCacheOptions())),
            new FriendService(db, notifications), notifications);
    }

    [MySqlFact]
    public Task Rename_KeepsTheIndexFresh_OnMariaDb() => RenameAsync(upload: false);

    /// <summary>Wird während der Umbenennung eine Datei gespeichert, gilt der Index danach als veraltet.</summary>
    [MySqlFact]
    public Task Rename_WhileAnUploadIsSaving_LeavesTheIndexStale_OnMariaDb() => RenameAsync(upload: true);

    private async Task RenameAsync(bool upload)
    {
        const string pgn = "[Event \"R\"]\n[White \"L\"]\n[Black \"Sicilian\"]\n\n1. e4 c5 2. Nf3 d6 *\n";
        int userId, repId;
        await using (var db = fixture.Schema.NewContext())
        {
            var rep = new Repertoire { User = new AppUser { Username = "rename", PasswordHash = "x" }, Name = "Alt", Kind = RepertoireKind.Opening };
            rep.Files.Add(new RepertoireFile { FileName = "a.pgn", PgnContent = pgn, FileSize = pgn.Length });
            db.Repertoires.Add(rep);
            await db.SaveChangesAsync();
            (userId, repId) = (rep.UserId, rep.Id);
        }
        await using (var db = fixture.Schema.NewContext())
            await new RepertoirePositionIndexer(db).IndexAsync(repId, CancellationToken.None);

        // Der Upload hält die Zeile, während die Umbenennung den Stand davor schon geladen hat.
        await using var uploader = fixture.Schema.NewContext();
        await using var tx = await uploader.Database.BeginTransactionAsync();
        if (upload)
        {
            using var file = new MemoryStream(System.Text.Encoding.UTF8.GetBytes(pgn));
            await Service(uploader).UploadFileAsync(repId, userId, "zwei.pgn", file);
        }
        await using var renamer = NewAppContext();
        var rename = Service(renamer).UpdateAsync(repId, userId, new UpdateRepertoireDto { Name = "Neu" });
        if (upload)
        {
            await Task.WhenAny(rename, Task.Delay(TimeSpan.FromSeconds(2)));
            Assert.False(rename.IsCompleted);   // wartet auf den Upload
        }
        await tx.CommitAsync();
        await rename;

        await using var check = fixture.Schema.NewContext();
        Assert.Equal("Neu", await check.Repertoires.Where(r => r.Id == repId).Select(r => r.Name).SingleAsync());
        Assert.Equal(upload ? 2 : 1, await check.RepertoireFiles.CountAsync(f => f.RepertoireId == repId));
        var (stale, _, _) = await new RepertoirePositionIndexer(check).PendingWorkAsync(Array.Empty<int>(), CancellationToken.None);
        Assert.Equal(upload ? new[] { repId } : Array.Empty<int>(), stale);
    }
}

public sealed class RepertoirePositionIndexSqlFixture() : MariaDbClassFixture("rpidx", withApp: false);
