using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Exceptions;
using RookHub.Api.Services.Chessable;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Repertoires;
using RookHub.Api.Services.Social;
using Xunit;

namespace RookHub.Api.IntegrationTests;

/// <summary>Schreib-Repertoire gegen ECHTES MariaDB: die neue Sperr-Spalte und ihre Abfragen.</summary>
public class RepertoireOwnLinesSqlTests(RepertoireOwnLinesSqlFixture fixture) : IAsyncLifetime, IClassFixture<RepertoireOwnLinesSqlFixture>
{
    public Task InitializeAsync() => fixture.ResetAsync();
    public Task DisposeAsync() => Task.CompletedTask;

    [MySqlFact]
    public async Task OwnEditsLock_RoundTripsAndKeepsUpdatedAt_OnMariaDb()
    {
        await using var db = fixture.Schema.NewContext();
        var user = new AppUser { Username = "lock", PasswordHash = "x" };
        db.AppUsers.Add(user);
        var rep = new Repertoire { User = user, Name = "Italienisch", UpdatedAt = new DateTime(2020, 1, 1, 0, 0, 0, DateTimeKind.Utc) };
        db.Repertoires.Add(rep);
        await db.SaveChangesAsync();

        var cache = new MemoryCache(new MemoryCacheOptions());
        var notifications = new NotificationService(db);
        var service = new RepertoireService(db, new RepertoireAnalyzeService(db, cache), new FriendService(db, notifications), notifications);
        await service.EnsureOwnEditsAllowedAsync(rep.Id, user.Id);

        await service.UpdateAsync(rep.Id, user.Id, new UpdateRepertoireDto { OwnEditsLocked = true });

        await using var fresh = fixture.Schema.NewContext();
        var stored = await fresh.Repertoires.SingleAsync(r => r.Id == rep.Id);
        Assert.True(stored.OwnEditsLocked);
        Assert.Equal(new DateTime(2020, 1, 1), stored.UpdatedAt);
        Assert.True(Assert.Single(await service.GetAllAsync(user.Id)).OwnEditsLocked);
        var ex = await Assert.ThrowsAsync<ConflictException>(() => service.EnsureOwnEditsAllowedAsync(rep.Id, user.Id));
        Assert.Equal(ApiErrorCodes.OwnEditsLocked, ex.Code);
    }

    /// <summary>Zwei Geräte wählen gleichzeitig je ein anderes Ziel: die Zeilensperre lässt genau eines übrig.</summary>
    [MySqlFact]
    public async Task WriteTarget_TwoDevicesAtOnce_LeaveExactlyOneTarget_OnMariaDb()
    {
        int userId;
        var ids = new List<int>();
        await using (var db = fixture.Schema.NewContext())
        {
            var user = new AppUser { Username = "target", PasswordHash = "x" };
            var reps = Enumerable.Range(1, 6)
                .Select(i => new Repertoire { User = user, Name = $"Italienisch {i}", UpdatedAt = new DateTime(2020, 1, 1, 0, 0, 0, DateTimeKind.Utc) })
                .ToList();
            db.Repertoires.AddRange(reps);
            await db.SaveChangesAsync();
            userId = user.Id;
            ids.AddRange(reps.Select(r => r.Id));
        }

        for (var round = 0; round < 5; round++)
        {
            await Task.WhenAll(ids.Select(async id =>
            {
                await using var db = fixture.Schema.NewContext();
                await new RepertoireWriteTargetService(db).SetAsync(userId, id, RepertoireWriteTarget.White);
            }));

            await using var check = fixture.Schema.NewContext();
            Assert.Equal(1, await check.Repertoires.CountAsync(r => r.WriteTarget == RepertoireWriteTarget.White));
        }

        await using var fresh = fixture.Schema.NewContext();
        Assert.All(await fresh.Repertoires.ToListAsync(), r => Assert.Equal(new DateTime(2020, 1, 1), r.UpdatedAt));
    }

    private static async Task<(int UserId, int RepertoireId)> WriteTargetAsync(RookHub.Api.Data.AppDbContext db)
    {
        var user = new AppUser { Username = "own", PasswordHash = "x" };
        var rep = new Repertoire { User = user, Name = "Italienisch", WriteTarget = RepertoireWriteTarget.White };
        db.Repertoires.Add(rep);
        await db.SaveChangesAsync();
        return (user.Id, rep.Id);
    }

    private static async Task<OwnLineResultDto> SaveAsync(RookHub.Api.Data.AppDbContext db, int userId, int repertoireId,
        params string[] moves)
        => await OwnLines(db).SaveAsync(userId, repertoireId, new SaveOwnLineDto { Moves = [.. moves], Color = "w" });

    private static RepertoireOwnLinesService OwnLines(RookHub.Api.Data.AppDbContext db)
    {
        var cache = new MemoryCache(new MemoryCacheOptions());
        var notifications = new NotificationService(db);
        var repertoires = new RepertoireService(db, new RepertoireAnalyzeService(db, cache), new FriendService(db, notifications), notifications);
        return new RepertoireOwnLinesService(db, repertoires);
    }

    /// <summary>Zwei Geräte speichern gleichzeitig: die Zeilensperre reiht sie, beide Linien stehen in der EINEN Datei.</summary>
    [MySqlFact]
    public async Task OwnLines_TwoSavesAtOnce_KeepBothLines_OnMariaDb()
    {
        int userId, repertoireId;
        await using (var db = fixture.Schema.NewContext()) (userId, repertoireId) = await WriteTargetAsync(db);
        string[][] lines = [["e4", "e5"], ["d4", "d5"], ["c4", "e5"], ["Nf3", "d5"]];

        await Task.WhenAll(lines.Select(async moves =>
        {
            await using var db = fixture.Schema.NewContext();
            Assert.Equal("added", (await SaveAsync(db, userId, repertoireId, moves)).Result);
        }));

        await using var check = fixture.Schema.NewContext();
        var file = Assert.Single(await check.RepertoireFiles.Where(f => f.RepertoireId == repertoireId).ToListAsync());
        Assert.True(file.IsOwnLines);
        Assert.All(new[] { "1. e4 e5 *", "1. d4 d5 *", "1. c4 e5 *", "1. Nf3 d5 *" }, m => Assert.Contains(m, file.PgnContent));
    }

    /// <summary>Verlängern zieht Lernstand und Markierung um; der eindeutige Index auf (Nutzer, Repertoire, Schlüssel) hält,
    /// auch wenn es den neuen Schlüssel schon gibt.</summary>
    [MySqlFact]
    public async Task OwnLines_Extending_MovesLineState_OnMariaDb()
    {
        var oldKey = ChessableTrainedLineService.LineKeyFromSans(["e4", "e5"]);
        var newKey = ChessableTrainedLineService.LineKeyFromSans(["e4", "e5", "Nf3"]);
        int userId, repertoireId, otherId;
        await using (var db = fixture.Schema.NewContext())
        {
            (userId, repertoireId) = await WriteTargetAsync(db);
            await SaveAsync(db, userId, repertoireId, "e4", "e5");
            var other = new AppUser { Username = "friend", PasswordHash = "x" };
            db.AppUsers.Add(other);
            await db.SaveChangesAsync();
            otherId = other.Id;
            db.RepertoireCardStates.AddRange(
                new RepertoireCardState { UserId = userId, RepertoireId = repertoireId, CardKey = oldKey, Level = 4, InPool = true },
                new RepertoireCardState { UserId = otherId, RepertoireId = repertoireId, CardKey = oldKey, Level = 7, InPool = true },
                new RepertoireCardState { UserId = otherId, RepertoireId = repertoireId, CardKey = newKey, Level = 1, InPool = true });
            db.RepertoireFlashcardMarks.Add(new RepertoireFlashcardMark { UserId = userId, RepertoireId = repertoireId, LineKey = oldKey });
            await db.SaveChangesAsync();
        }

        await using (var db = fixture.Schema.NewContext())
            Assert.Equal(new OwnLineResultDto("extended", newKey), await SaveAsync(db, userId, repertoireId, "e4", "e5", "Nf3"));

        await using (var check = fixture.Schema.NewContext())
        {
            var cards = await check.RepertoireCardStates.OrderBy(c => c.UserId).ToListAsync();
            Assert.Equal(new[] { (userId, newKey, 4), (otherId, newKey, 7) }, cards.Select(c => (c.UserId, c.CardKey, c.Level)));
            Assert.Equal(newKey, Assert.Single(await check.RepertoireFlashcardMarks.ToListAsync()).LineKey);
        }

        // Zurück auf die kurze Linie: der Stand kommt als Kopie mit.
        await using (var db = fixture.Schema.NewContext())
            await OwnLines(db).RemoveAsync(userId, repertoireId, new OwnLineDto { Moves = ["e4", "e5", "Nf3"], Color = "w" }, dryRun: false);
        await using var after = fixture.Schema.NewContext();
        Assert.Equal(new[] { (userId, 4), (otherId, 7) }, (await after.RepertoireCardStates.Where(c => c.CardKey == oldKey).OrderBy(c => c.UserId).ToListAsync())
            .Select(c => (c.UserId, c.Level)));
        Assert.Equal(2, await after.RepertoireFlashcardMarks.CountAsync());
    }

    /// <summary>Entfernen → Zurück: der Zeitstempel übersteht JSON und die Spalte datetime(6), die Datei ist bytegleich.</summary>
    [MySqlFact]
    public async Task OwnLines_RemoveThenRestore_RoundTripsUpdatedAt_OnMariaDb()
    {
        int userId, repertoireId;
        await using (var db = fixture.Schema.NewContext()) (userId, repertoireId) = await WriteTargetAsync(db);
        string before;
        await using (var db = fixture.Schema.NewContext())
        {
            await SaveAsync(db, userId, repertoireId, "e4", "e5", "Nf3");
            before = (await db.RepertoireFiles.AsNoTracking().SingleAsync(f => f.RepertoireId == repertoireId)).PgnContent;
        }

        // Mehrmals: ein verlorener Rest unterhalb der Mikrosekunde fiele nicht bei jedem Zeitpunkt auf.
        for (var round = 0; round < 5; round++)
        {
            var web = new System.Text.Json.JsonSerializerOptions(System.Text.Json.JsonSerializerDefaults.Web);
            OwnLinesUndoDto undo;
            await using (var db = fixture.Schema.NewContext())
            {
                var removed = await OwnLines(db).RemoveAsync(userId, repertoireId,
                    new OwnLineDto { Moves = ["e4", "e5", "Nf3"], Color = "w" }, dryRun: false);
                undo = System.Text.Json.JsonSerializer.Deserialize<OwnLinesUndoDto>(
                    System.Text.Json.JsonSerializer.Serialize(removed.Undo, web), web)!;
            }

            await using (var db = fixture.Schema.NewContext())
                await OwnLines(db).RestoreAsync(userId, repertoireId, undo);

            await using var check = fixture.Schema.NewContext();
            Assert.Equal(before, (await check.RepertoireFiles.SingleAsync(f => f.RepertoireId == repertoireId)).PgnContent);
        }
    }

    /// <summary>„Ergänzung“ ohne Schreibziel, privat beim Teilen: die Abfragen für Empfänger und die Entscheidungen übersetzen.</summary>
    [MySqlFact]
    public async Task Supplement_PrivateForRecipients_OnMariaDb()
    {
        await using var db = fixture.Schema.NewContext();
        var user = new AppUser { Username = "sup", PasswordHash = "x" };
        var friend = new AppUser { Username = "supfriend", PasswordHash = "x" };
        const string pgn = "[Event \"R\"]\n[Black \"K\"]\n[ChessableColor \"white\"]\n\n1. e4 e5 *\n";
        var rep = new Repertoire { User = user, Name = "Italienisch", OwnLinesPrivate = true };
        rep.Files.Add(new RepertoireFile { FileName = "a.pgn", PgnContent = pgn, FileSize = pgn.Length });
        db.AddRange(user, friend, rep);
        await db.SaveChangesAsync();
        db.RepertoireShares.Add(new RepertoireShare { RepertoireId = rep.Id, OwnerId = user.Id, RecipientId = friend.Id });
        await db.SaveChangesAsync();
        await OwnLines(db).SaveAsync(user.Id, rep.Id, new SaveOwnLineDto { Moves = ["d4", "d5"], Color = "w", Supplement = true });

        var cache = new MemoryCache(new MemoryCacheOptions());
        var notifications = new NotificationService(db);
        var service = new RepertoireService(db, new RepertoireAnalyzeService(db, cache), new FriendService(db, notifications), notifications);
        Assert.Contains("d4", await service.GetCombinedPgnAsync(rep.Id, user.Id, tagOwn: true));
        Assert.DoesNotContain("d4", await service.GetCombinedPgnAsync(rep.Id, friend.Id));
        Assert.Equal(1, Assert.Single(await service.GetAllAsync(friend.Id)).FileCount);
        Assert.Single((await service.GetByIdAsync(rep.Id, friend.Id)).Files);

        await new RepertoirePositionIndexer(db).IndexAsync(rep.Id, CancellationToken.None);
        var mine = await TreeAsync(user.Id, null);
        Assert.Equal(1, mine.Moves.Single(m => m.San == "d4").Repertoires.Single().OwnLineCount);
        var theirs = await new MergedTreeService(db, new RepertoirePositionIndexer(db)).GetAsync(friend.Id,
            new MergedTreeRequestDto { Fen = new Chess.ChessBoard().ToFen(), Color = "w", Include = [rep.Id] }, CancellationToken.None);
        Assert.Equal(["e4"], theirs.Moves.Select(m => m.San));

        var plans = new RepertoirePlanService(db);
        Assert.Equal(2, (await plans.ChaptersAsync(user.Id, rep.Id, CancellationToken.None)).Chapters.Count);
        Assert.Equal("K", Assert.Single((await plans.ChaptersAsync(friend.Id, rep.Id, CancellationToken.None)).Chapters).Name);
        Assert.Equal((2, 1), ((await service.DetectedColorsAsync(rep.Id, user.Id))!.White, (await service.DetectedColorsAsync(rep.Id, friend.Id))!.White));

        // Notiz an einem Kurszug: die Suche nach ihr in der eigenen Datei übersetzt.
        await OwnLines(db).NoteAsync(user.Id, rep.Id, new OwnLineDto { Moves = ["e4"], Color = "w", Supplement = true }, new OwnLineNoteDto { Sign = "!" });
        Assert.Equal("!", Assert.Single((await TreeAsync(user.Id, null)).Moves.Single(m => m.San == "e4").Marks).Sign);

        var training = new RepertoireTrainingService(db);
        Assert.True(await training.PatchDecisionsAsync(friend.Id, rep.Id, new() { ["w|a"] = "e2e4 d2d4" }));
        Assert.Equal("e2e4 d2d4", (await training.GetAllDecisionsAsync(friend.Id))[rep.Id].Choices["w|a"]);
    }

    private async Task<MergedTreeResultDto> TreeAsync(int userId, List<int>? exclude, params string[] moves)
    {
        await using var db = fixture.Schema.NewContext();
        var board = new Chess.ChessBoard();
        foreach (var san in moves) board.Move(san);
        var tree = new MergedTreeService(db, new RepertoirePositionIndexer(db)) { InlineBudget = TimeSpan.FromMinutes(2) };
        return await tree.GetAsync(userId, new MergedTreeRequestDto { Fen = board.ToFen(), Color = "w", Exclude = exclude },
            CancellationToken.None);
    }

    private static (string, bool, bool)[] Own(MergedTreeResultDto r) =>
        r.Moves.Select(m => (m.San, m.Own, m.OwnFile)).OrderBy(m => m.San, StringComparer.Ordinal).ToArray();

    private static RepertoireFile Upload(int repertoireId, string pgn) =>
        new() { RepertoireId = repertoireId, FileName = "a.pgn", PgnContent = pgn, FileSize = pgn.Length };

    /// <summary>Speichern → im Baum eigen → entfernt → weg → zurück → wieder da.</summary>
    [MySqlFact]
    public async Task OwnLines_SaveRemoveRestore_ShowInMergedTree_OnMariaDb()
    {
        int userId, repertoireId;
        await using (var db = fixture.Schema.NewContext()) (userId, repertoireId) = await WriteTargetAsync(db);
        await using (var db = fixture.Schema.NewContext()) await SaveAsync(db, userId, repertoireId, "e4", "e5", "Nf3");

        Assert.Equal(new[] { ("Nf3", true, true) }, Own(await TreeAsync(userId, null, "e4", "e5")));

        OwnLinesUndoDto undo;
        await using (var db = fixture.Schema.NewContext())
            undo = (await OwnLines(db).RemoveAsync(userId, repertoireId,
                new OwnLineDto { Moves = ["e4", "e5", "Nf3"], Color = "w" }, dryRun: false)).Undo!;
        Assert.Empty((await TreeAsync(userId, null, "e4", "e5")).Moves);

        await using (var db = fixture.Schema.NewContext()) await OwnLines(db).RestoreAsync(userId, repertoireId, undo);
        Assert.Equal(new[] { ("Nf3", true, true) }, Own(await TreeAsync(userId, null, "e4", "e5")));
    }

    /// <summary>Im normalen Ziel ist auch ein hochgeladener Zug eigen, im Kurs nicht; das Ziel zählt trotz Abwahl.</summary>
    [MySqlFact]
    public async Task MergedTree_OwnAndOwnFile_ByKindOfTarget_OnMariaDb()
    {
        int userId, repertoireId;
        await using (var db = fixture.Schema.NewContext())
        {
            (userId, repertoireId) = await WriteTargetAsync(db);
            db.RepertoireFiles.Add(Upload(repertoireId, "[Event \"R\"]\n[ChessableColor \"white\"]\n\n1. e4 e5 *\n"));
            await db.SaveChangesAsync();
        }
        await using (var db = fixture.Schema.NewContext()) await SaveAsync(db, userId, repertoireId, "d4", "d5");

        var normal = await TreeAsync(userId, [repertoireId]);
        Assert.Equal(new[] { ("d4", true, true), ("e4", true, false) }, Own(normal));
        var listed = Assert.Single(normal.Repertoires);
        Assert.Equal((true, RepertoireWriteTarget.White), (listed.Selected, listed.WriteTarget));

        // Kurs über die Kennung …
        await using (var db = fixture.Schema.NewContext())
            await db.Repertoires.ExecuteUpdateAsync(s => s.SetProperty(r => r.ChessableCourseId, "123"));
        Assert.Equal(new[] { ("d4", true, true), ("e4", false, false) }, Own(await TreeAsync(userId, null)));

        // … und über eine Datei mit oids.
        await using (var db = fixture.Schema.NewContext())
        {
            await db.Repertoires.ExecuteUpdateAsync(s => s.SetProperty(r => r.ChessableCourseId, (string?)null));
            db.RepertoireFiles.Add(Upload(repertoireId, "[Event \"R\"]\n[ChessableOid \"1\"]\n\n1. e4 c5 *\n"));
            await db.SaveChangesAsync();
        }
        Assert.Equal(new[] { ("d4", true, true), ("e4", false, false) }, Own(await TreeAsync(userId, null)));

        // … und über den Dateinamen einer anderen Lernseite.
        await using (var db = fixture.Schema.NewContext())
        {
            await db.RepertoireFiles.Where(f => f.HasChessableOid).ExecuteDeleteAsync();
            Assert.False(await db.Repertoires.AnyAsync(RepertoireCourse.Rule));
            foreach (var source in ExternalCourseImportService.Sources)
            {
                await db.RepertoireFiles.Where(f => !f.IsOwnLines).ExecuteUpdateAsync(s => s.SetProperty(f => f.FileName, source + "-abc.pgn"));
                Assert.True(await db.Repertoires.AnyAsync(RepertoireCourse.Rule), source);
            }
        }
    }

    /// <summary>„Auch spielen“ im Kurs: der Zug steht schon in der Kursdatei und wird trotzdem in die eigene geschrieben.</summary>
    [MySqlFact]
    public Task OwnLines_CourseByOid_SavesAMoveOfItsOwnCourse_OnMariaDb() => SavesAMoveOfTheCourseAsync(byOid: true);

    [MySqlFact]
    public Task OwnLines_CourseById_SavesAMoveOfItsOwnCourse_OnMariaDb() => SavesAMoveOfTheCourseAsync(byOid: false);

    private async Task SavesAMoveOfTheCourseAsync(bool byOid)
    {
        int userId, repertoireId;
        await using (var db = fixture.Schema.NewContext())
        {
            (userId, repertoireId) = await WriteTargetAsync(db);
            var oid = byOid ? "[ChessableOid \"1\"]\n" : "";
            db.RepertoireFiles.Add(Upload(repertoireId, $"[Event \"R\"]\n[ChessableColor \"white\"]\n{oid}\n1. e4 e5 *\n"));
            await db.SaveChangesAsync();
            if (!byOid) await db.Repertoires.ExecuteUpdateAsync(s => s.SetProperty(r => r.ChessableCourseId, "123"));
        }
        Assert.Equal(new[] { ("e4", false, false) }, Own(await TreeAsync(userId, null)));

        await using (var db = fixture.Schema.NewContext())
            Assert.Equal("added", (await SaveAsync(db, userId, repertoireId, "e4")).Result);

        Assert.Equal(new[] { ("e4", true, true) }, Own(await TreeAsync(userId, null)));
        await using (var db = fixture.Schema.NewContext())
            Assert.Equal("unchanged", (await SaveAsync(db, userId, repertoireId, "e4")).Result);
    }

    /// <summary>Die eigene Datei zählt weder für „veraltet" noch für die Bereinigung.</summary>
    [MySqlFact]
    public async Task OwnLinesFile_IsNotStale_OnMariaDb()
    {
        await using var db = fixture.Schema.NewContext();
        var user = new AppUser { Username = "stale", PasswordHash = "x" };
        var onlyOwn = new Repertoire { User = user, Name = "Eigene" };
        var course = new Repertoire { User = user, Name = "Kurs" };
        var empty = new Repertoire { User = user, Name = "Leer" };
        db.Repertoires.AddRange(onlyOwn, course, empty);
        db.RepertoireFiles.AddRange(
            new RepertoireFile { Repertoire = onlyOwn, FileName = "eigene.pgn", PgnContent = "1. e4 *", IsOwnLines = true },
            new RepertoireFile { Repertoire = course, FileName = "eigene.pgn", PgnContent = "1. e4 *", IsOwnLines = true },
            new RepertoireFile { Repertoire = course, FileName = "a.pgn", PgnContent = "1. d4 *" });
        await db.SaveChangesAsync();

        var names = await db.Repertoires.Where(StaleContentRule.RepertoireCanBeStale).Select(r => r.Name).OrderBy(n => n).ToListAsync();

        Assert.Equal(new[] { "Kurs", "Leer" }, names);
    }
}

public sealed class RepertoireOwnLinesSqlFixture() : MariaDbClassFixture("ownlines", withApp: false);
