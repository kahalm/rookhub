using Microsoft.Extensions.Logging;
using Chess;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.Repertoires;

namespace RookHub.Api.Tests.Repertoires;

/// <summary>
/// Dauerhafter Stellungsindex der Suche „In welchen Repertoires?" (1.106.0): Aufbau, Gültigkeit über
/// <c>Repertoire.UpdatedAt</c>, ausstehende große Repertoires, Hintergrunddienst, Aufräumen gelöschter Repertoires.
/// </summary>
public class RepertoirePositionIndexTests : IDisposable
{
    private readonly DbContextOptions<AppDbContext> _options = new DbContextOptionsBuilder<AppDbContext>()
        .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options;
    private readonly AppDbContext _db;
    private readonly IMemoryCache _cache = new MemoryCache(new MemoryCacheOptions());
    private readonly RepertoirePositionIndexer _indexer;
    private readonly RepertoirePositionLookupService _svc;

    public RepertoirePositionIndexTests()
    {
        _db = new AppDbContext(_options);
        _indexer = new RepertoirePositionIndexer(_db);
        _svc = new RepertoirePositionLookupService(new RepertoireLineSource(_db, _cache), _db, _indexer);
    }

    public void Dispose() { _db.Dispose(); _cache.Dispose(); }

    private const string SicilianPgn =
        "[Event \"Repertoire\"]\n[White \"Open Sicilian\"]\n[Black \"Sicilian\"]\n\n1. e4 c5 2. Nf3 d6 3. d4 cxd4 *\n\n" +
        "[Event \"Repertoire\"]\n[White \"Alapin\"]\n[Black \"Sicilian\"]\n\n1. e4 c5 2. c3 (2. Nf3 Nc6) 2... d5 *\n";

    private static string FenAfter(params string[] sans)
    {
        var b = new ChessBoard();
        foreach (var s in sans) b.Move(s);
        return b.ToFen();
    }

    private async Task<int> AddUserAsync(string name)
    {
        var u = new AppUser { Username = name, Email = name + "@x.y", PasswordHash = "h" };
        _db.AppUsers.Add(u);
        await _db.SaveChangesAsync();
        return u.Id;
    }

    private async Task<Repertoire> AddRepertoireAsync(int ownerId, string name, string pgn, long? fileSize = null)
    {
        var rep = new Repertoire { UserId = ownerId, Name = name, Kind = RepertoireKind.Opening };
        _db.Repertoires.Add(rep);
        await _db.SaveChangesAsync();
        _db.RepertoireFiles.Add(new RepertoireFile
        {
            RepertoireId = rep.Id, FileName = "rep.pgn", PgnContent = pgn, FileSize = fileSize ?? pgn.Length,
        });
        await _db.SaveChangesAsync();
        return rep;
    }

    [Fact]
    public void Build_OneRowPerPositionAndLine_WithEarliestMainlinePlyOrMinusOneForVariations()
    {
        var built = RepertoirePositionIndexer.Build(7, new[] { SicilianPgn });

        Assert.Equal(2, built.Lines.Count);
        Assert.Equal(new[] { "Open Sicilian", "Alapin" }, built.Lines.Select(l => l.LineName));
        Assert.False(built.Truncated);
        Assert.All(built.Positions, p => Assert.Equal(7, p.RepertoireId));
        // Je (Stellung, Linie) genau eine Zeile — sonst bräche der Primärschlüssel.
        Assert.Equal(built.Positions.Count, built.Positions.Select(p => (p.KeyHash, p.GameIndex)).Distinct().Count());

        var afterNf3 = RepertoirePositionIndexer.HashFen(FenAfter("e4", "c5", "Nf3"));
        var rows = built.Positions.Where(p => p.KeyHash == afterNf3).OrderBy(p => p.GameIndex).ToList();
        Assert.Equal(2, rows.Count);
        Assert.Equal(3, rows[0].Ply);     // Hauptlinie der ersten Linie
        Assert.Equal(-1, rows[1].Ply);    // in der Alapin-Linie nur in der Variante 2.Nf3
        // Grundstellung ohne [FEN]-Kopf wird nicht indiziert (sonst passte jedes Repertoire).
        Assert.DoesNotContain(built.Positions, p => p.KeyHash == RepertoirePositionIndexer.HashFen(new ChessBoard().ToFen()));
    }

    private static string Line(string chapter, string moves, string? color = null, string name = "L") =>
        $"[Event \"R\"]\n[White \"{name}\"]\n[Black \"{chapter}\"]\n" + (color == null ? "" : $"[ChessableColor \"{color}\"]\n") + $"\n{moves} *\n\n";

    private static int[] GamesWithPositions(RepertoirePositionIndexer.BuiltIndex built) =>
        [.. built.Positions.Select(p => p.GameIndex).Distinct().Order()];

    [Fact]
    public void Build_CappedLine_DoesNotEndTheIndexForLaterLines()
    {
        var built = RepertoirePositionIndexer.Build(7, [Line("K", "1. e4 e5 2. Nf3 Nc6") + Line("K", "1. d4 d5")], maxPerLine: 3);

        Assert.True(built.Truncated);
        Assert.Equal(new[] { 0, 0, 0, 1, 1 }, built.Positions.Select(p => p.GameIndex));
    }

    /// <summary>Der Deckel des Repertoires trifft zuerst die hochgeladenen Linien, auch wenn die eigene Datei dahinter steht.</summary>
    [Fact]
    public void Build_RepertoireCap_NeverCostsTheOwnFile_AndKeepsTheGameIndex()
    {
        string[] pgns = [Line("K", "1. e4 e5 2. Nf3 Nc6"), Line("K", "1. d4 d5"), Line("K", "1. c4 e5")];

        var built = RepertoirePositionIndexer.Build(7, pgns, ownFile: 1, maxTotal: 3);

        Assert.True(built.Truncated);
        Assert.Equal(3, built.Positions.Count);
        Assert.Equal(new[] { 0, 1, 2 }, built.Lines.Select(l => l.GameIndex));
        Assert.True(built.Lines[1].IsOwn);
        Assert.Equal(new[] { 0, 1 }, GamesWithPositions(built));
        Assert.Equal(2, built.Positions.Count(p => p.GameIndex == 1));
    }

    [Fact]
    public void Build_ColorsEachLineByItsChapter()
    {
        var built = RepertoirePositionIndexer.Build(1, new[]
        {
            Line("Mit Kopf", "1. e4 e5 2. Nf3", "black")      // der Kopf schlägt den letzten Zug
            + Line("Ohne Kopf", "1. e4 e5 2. Nf3") + Line("Ohne Kopf", "1. d4 d5 2. c4") + Line("Ohne Kopf", "1. c4 c5"),
        });

        Assert.Equal(new[] { "b", "w", "w", "w" }, built.Lines.Select(l => l.Color));
    }

    [Fact]
    public void Build_ChapterAcrossTwoFiles_IsCountedAsOne()
    {
        // Für sich allein wäre die erste Datei Weiß; zusammen überwiegt Schwarz.
        var built = RepertoirePositionIndexer.Build(1, new[]
        {
            Line("K", "1. e4 e5 2. Nf3"),
            Line("K", "1. e4 c5") + Line("K", "1. e4 e6"),
        });

        Assert.Equal(new[] { "b", "b", "b" }, built.Lines.Select(l => l.Color));
    }

    [Fact]
    public void Build_InfoLines_DoNotDecideTheColor()
    {
        var built = RepertoirePositionIndexer.Build(1, new[]
        {
            Line("K", "1. e4 e5 2. Nf3") + Line("K", "1. e4 c5", name: "Info | Plan") + Line("K", "1. e4 {[%info]} e6"),
        });

        Assert.Equal(new[] { "w", "w", "w" }, built.Lines.Select(l => l.Color));
    }

    [Fact]
    public void Build_InfoOnlyChapter_TakesTheColorOfASingleColoredRepertoire()
    {
        // Die Einleitung steht vor den übrigen Kapiteln und in einer anderen Datei; für sich allein wäre sie Weiß.
        var built = RepertoirePositionIndexer.Build(1, new[]
        {
            Line("Einleitung", "1. e4 c5 2. Nf3", name: "Info | Vorwort"),
            Line("A", "1. e4 c5") + Line("B", "1. d4 d5"),
        });

        // Groß = geerbt.
        Assert.Equal(new[] { "B", "b", "b" }, built.Lines.Select(l => l.Color));
    }

    /// <summary>Ein Abschnitt ohne Züge legt keine Farbe fest, auch nicht mit Kopf; <c>RepertoireAnalyzeService</c> und die
    /// Trainingslinien lassen ihn ebenso weg.</summary>
    [Theory]
    [InlineData(null)]
    [InlineData("white")]
    public void Build_SectionWithoutMoves_DoesNotDecideTheColor(string? header)
    {
        var built = RepertoirePositionIndexer.Build(1, new[]
        {
            Line("Einleitung", "", header) + Line("Einleitung", "1. d4 d5", name: "Info | Vorwort")
            + Line("W", "1. e4 e5 2. Nf3") + Line("S", "1. e4 c5"),
        });

        Assert.Equal(new[] { null, null, "w", "b" }, built.Lines.Select(l => l.Color));
    }

    [Fact]
    public void Build_InfoOnlyChapter_InAMixedOrTextOnlyRepertoire_HasNoColor()
    {
        var mixed = RepertoirePositionIndexer.Build(1, new[]
        {
            Line("W", "1. e4 e5 2. Nf3") + Line("S", "1. e4 c5") + Line("Einleitung", "1. d4 d5", name: "Info | Vorwort"),
        });
        var textOnly = RepertoirePositionIndexer.Build(1, new[] { Line("Einleitung", "1. d4 d5", name: "Info | Vorwort") });

        Assert.Equal(new[] { "w", "b", null }, mixed.Lines.Select(l => l.Color));
        Assert.Null(Assert.Single(textOnly.Lines).Color);
    }

    [Fact]
    public void HashFen_IgnoresEnPassantAndMoveCounters()
    {
        Assert.Equal(
            RepertoirePositionIndexer.HashFen("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1"),
            RepertoirePositionIndexer.HashFen("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 5 9"));
        Assert.NotEqual(
            RepertoirePositionIndexer.HashFen("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1"),
            RepertoirePositionIndexer.HashFen("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 1"));
    }

    [Fact]
    public async Task IndexAsync_WritesRowsAndFreshState()
    {
        var user = await AddUserAsync("a");
        var rep = await AddRepertoireAsync(user, "Sic", SicilianPgn);

        var r = await _indexer.IndexAsync(rep.Id, CancellationToken.None);

        Assert.Equal(RepertoirePositionIndexer.IndexOutcome.Indexed, r.Outcome);
        var state = await _db.RepertoireIndexStates.SingleAsync();
        Assert.True(RepertoirePositionIndexer.IsFresh(state, rep.UpdatedAt));
        Assert.Equal(2, state.Lines);
        Assert.Equal(r.Positions, await _db.RepertoireIndexPositions.CountAsync());
        Assert.Equal(2, await _db.RepertoireIndexLines.CountAsync());
    }

    [Fact]
    public async Task Lookup_ChangedRepertoire_IsReindexedBeforeAnswering()
    {
        var user = await AddUserAsync("b");
        var rep = await AddRepertoireAsync(user, "Sic", SicilianPgn);
        Assert.Single((await _svc.LookupAsync(user, FenAfter("e4", "c5", "Nf3"), CancellationToken.None)).Repertoires);

        // Inhalt ersetzen (wie ein Upload): Schreiber setzen UpdatedAt → der alte Index ist ungültig.
        var file = await _db.RepertoireFiles.SingleAsync();
        file.PgnContent = "[White \"French\"]\n[Black \"French\"]\n\n1. e4 e6 2. d4 d5 *\n";
        var tracked = await _db.Repertoires.SingleAsync(r => r.Id == rep.Id);
        tracked.UpdatedAt = tracked.UpdatedAt.AddMinutes(1);
        await _db.SaveChangesAsync();

        var stale = await _svc.LookupAsync(user, FenAfter("e4", "c5", "Nf3"), CancellationToken.None);
        Assert.Empty(stale.Repertoires);
        Assert.Equal(0, stale.PendingRepertoires);
        var french = await _svc.LookupAsync(user, FenAfter("e4", "e6", "d4", "d5"), CancellationToken.None);
        Assert.Equal("French", Assert.Single(Assert.Single(french.Repertoires).Lines).LineName);
        // Keine Reste der alten Linien.
        Assert.Equal(1, await _db.RepertoireIndexLines.CountAsync());
    }

    [Fact]
    public async Task Lookup_LargeUnindexedRepertoire_IsReportedPendingAndPreferredForTheWorker()
    {
        var user = await AddUserAsync("c");
        var small = await AddRepertoireAsync(user, "Small", SicilianPgn);
        var big = await AddRepertoireAsync(user, "Big", SicilianPgn, fileSize: RepertoirePositionLookupService.InlineMaxBytes + 1);

        var res = await _svc.LookupAsync(user, FenAfter("e4", "c5", "Nf3"), CancellationToken.None);

        Assert.Equal("Small", Assert.Single(res.Repertoires).RepertoireName);
        Assert.Equal(1, res.PendingRepertoires);
        Assert.Contains(big.Id, _indexer.Queue.Snapshot());
        Assert.DoesNotContain(small.Id, _indexer.Queue.Snapshot());

        // Der Hintergrunddienst holt das große nach; danach ist das Ergebnis vollständig.
        var done = await RepertoirePositionIndexWorker.RunOnceAsync(_indexer, _indexer.Queue,
            new TestLogger<RepertoirePositionIndexWorker>(), TimeSpan.FromSeconds(30), CancellationToken.None);
        Assert.Equal(1, done);
        var after = await _svc.LookupAsync(user, FenAfter("e4", "c5", "Nf3"), CancellationToken.None);
        Assert.Equal(2, after.Repertoires.Count);
        Assert.Equal(0, after.PendingRepertoires);
        Assert.Empty(_indexer.Queue.Snapshot());
    }

    [Fact]
    public async Task Lookup_DoesNotReadPartialIndex()
    {
        var user = await AddUserAsync("d");
        var rep = await AddRepertoireAsync(user, "Sic", SicilianPgn, fileSize: RepertoirePositionLookupService.InlineMaxBytes + 1);
        await _indexer.IndexAsync(rep.Id, CancellationToken.None);
        var state = await _db.RepertoireIndexStates.SingleAsync();
        state.Complete = false;   // wie mitten im Aufbau
        await _db.SaveChangesAsync();

        var res = await _svc.LookupAsync(user, FenAfter("e4", "c5", "Nf3"), CancellationToken.None);

        Assert.Empty(res.Repertoires);
        Assert.Equal(1, res.PendingRepertoires);
    }

    [Fact]
    public async Task Worker_IndexesBacklogAndRemovesDeletedRepertoires()
    {
        var user = await AddUserAsync("e");
        var keep = await AddRepertoireAsync(user, "Keep", SicilianPgn);
        var gone = await AddRepertoireAsync(user, "Gone", SicilianPgn);
        var logger = new TestLogger<RepertoirePositionIndexWorker>();

        Assert.Equal(2, await RepertoirePositionIndexWorker.RunOnceAsync(_indexer, _indexer.Queue, logger,
            TimeSpan.FromSeconds(30), CancellationToken.None));
        Assert.Equal(0, await RepertoirePositionIndexWorker.RunOnceAsync(_indexer, _indexer.Queue, logger,
            TimeSpan.FromSeconds(30), CancellationToken.None));   // nichts mehr zu tun

        _db.RepertoireFiles.RemoveRange(_db.RepertoireFiles.Where(f => f.RepertoireId == gone.Id));
        _db.Repertoires.Remove(gone);
        await _db.SaveChangesAsync();
        await RepertoirePositionIndexWorker.RunOnceAsync(_indexer, _indexer.Queue, logger, TimeSpan.FromSeconds(30), CancellationToken.None);

        Assert.Equal(keep.Id, (await _db.RepertoireIndexStates.SingleAsync()).RepertoireId);
        Assert.All(await _db.RepertoireIndexPositions.ToListAsync(), p => Assert.Equal(keep.Id, p.RepertoireId));
        Assert.All(await _db.RepertoireIndexLines.ToListAsync(), l => Assert.Equal(keep.Id, l.RepertoireId));
    }

    [Fact]
    public async Task Worker_OutdatedIndexVersion_IsRebuilt()
    {
        var user = await AddUserAsync("f");
        var rep = await AddRepertoireAsync(user, "Sic", SicilianPgn);
        await _indexer.IndexAsync(rep.Id, CancellationToken.None);
        var state = await _db.RepertoireIndexStates.SingleAsync();
        state.Version = 3;
        await _db.SaveChangesAsync();

        var (stale, _, _) = await _indexer.PendingWorkAsync(Array.Empty<int>(), CancellationToken.None);

        Assert.Equal(new[] { rep.Id }, stale);
    }

    /// <summary>Bestand von vor den Zeichen: der Index bleibt gültig, der Dienst trägt nur sie nach und lässt die Stellungen stehen.</summary>
    [Fact]
    public async Task Worker_MissingMarks_AreAddedWithoutTouchingThePositions()
    {
        var user = await AddUserAsync("m");
        var rep = await AddRepertoireAsync(user, "Sic", "[White \"L\"]\n[Black \"K\"]\n\n1. e4! c5 $6 2. Nf3 *\n");
        await _indexer.IndexAsync(rep.Id, CancellationToken.None);
        Assert.Equal(2, await _db.RepertoireIndexMarks.CountAsync());
        var state = await _db.RepertoireIndexStates.SingleAsync();
        state.MarksVersion = 0;
        var line = await _db.RepertoireIndexLines.SingleAsync();
        var key = line.LineKey;
        line.LineKey = null;   // Bestand von vor der Spalte
        _db.RepertoireIndexMarks.RemoveRange(_db.RepertoireIndexMarks);
        await _db.SaveChangesAsync();
        Assert.True(RepertoirePositionIndexer.IsFresh(state, rep.UpdatedAt));
        var indexedAt = state.IndexedAt;
        async Task<int> RunAsync() => await RepertoirePositionIndexWorker.RunOnceAsync(_indexer, _indexer.Queue,
            new TestLogger<RepertoirePositionIndexWorker>(), TimeSpan.FromSeconds(30), CancellationToken.None);

        Assert.Equal(0, await RunAsync());

        Assert.Equal(2, await _db.RepertoireIndexMarks.CountAsync());
        Assert.NotNull(key);
        Assert.Equal(key, (await _db.RepertoireIndexLines.AsNoTracking().SingleAsync()).LineKey);
        var after = await _db.RepertoireIndexStates.AsNoTracking().SingleAsync();
        Assert.Equal((RepertoireMarkIndex.CurrentVersion, indexedAt), (after.MarksVersion, after.IndexedAt));
        Assert.Empty((await _indexer.PendingWorkAsync([], CancellationToken.None)).WithoutMarks);
        await _indexer.RemoveAsync(rep.Id, CancellationToken.None);
        Assert.Empty(_db.RepertoireIndexMarks);
    }

    /// <summary>Änderte sich das Repertoire während des Nachtragens, gelten die Zeichen nicht.</summary>
    [Fact]
    public async Task IndexMarks_RepertoireChangedMeanwhile_StaysOpen()
    {
        var user = await AddUserAsync("n");
        var rep = await AddRepertoireAsync(user, "Sic", SicilianPgn);
        await _indexer.IndexAsync(rep.Id, CancellationToken.None);
        var state = await _db.RepertoireIndexStates.SingleAsync();
        (state.MarksVersion, state.SourceUpdatedAt) = (0, rep.UpdatedAt.AddMinutes(1));
        await _db.SaveChangesAsync();

        Assert.Equal(RepertoirePositionIndexer.IndexOutcome.Postponed, await _indexer.IndexMarksAsync(rep.Id, CancellationToken.None));
        Assert.Equal(0, (await _db.RepertoireIndexStates.AsNoTracking().SingleAsync()).MarksVersion);
    }

    /// <summary>Scheitern nur die Zeichen, bleibt das Repertoire suchbar; der Nachtrag ruht und ersetzt sie dann, ein Neuaufbau ruht nicht.</summary>
    [Fact]
    public async Task IndexAsync_MarksFail_TheRepertoireStaysSearchable_AndTheyComeLater()
    {
        var broken = true;
        await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString())
            .AddInterceptors(new RejectAddedInterceptor(e => broken && e is RepertoireIndexMark)).Options);
        var rep = new Repertoire { UserId = 1, Name = "Sic", Kind = RepertoireKind.Opening };
        rep.Files.Add(new RepertoireFile { FileName = "a.pgn", PgnContent = "[White \"L\"]\n[Black \"K\"]\n\n1. e4! c5 $6 2. Nf3 *\n" });
        db.Repertoires.Add(rep);
        await db.SaveChangesAsync();
        var (logger, queue) = (new TestLogger<RepertoirePositionIndexer>(), new RepertoirePositionIndexQueue());
        var indexer = new RepertoirePositionIndexer(db, queue, logger);
        Task<RepertoireIndexState> StateAsync() => db.RepertoireIndexStates.AsNoTracking().SingleAsync();

        Assert.Equal(RepertoirePositionIndexer.IndexOutcome.Indexed, (await indexer.IndexAsync(rep.Id, CancellationToken.None)).Outcome);

        var state = await StateAsync();
        Assert.True(RepertoirePositionIndexer.IsFresh(state, rep.UpdatedAt));
        Assert.Equal(0, state.MarksVersion);
        Assert.NotEmpty(db.RepertoireIndexPositions);
        Assert.Equal([LogLevel.Error], logger.Levels);
        Assert.Equal((true, false), (queue.AreMarksPostponed(rep.Id), queue.IsPostponed(rep.Id)));

        broken = false;
        var worker = new TestLogger<RepertoirePositionIndexWorker>();
        Task<int> StepAsync(RepertoirePositionIndexQueue q) => RepertoirePositionIndexWorker.RunOnceAsync(indexer, q, worker, TimeSpan.FromSeconds(30), CancellationToken.None);
        await StepAsync(queue);
        Assert.Equal(0, (await StateAsync()).MarksVersion);   // ruht noch
        await StepAsync(new RepertoirePositionIndexQueue());
        Assert.Equal(RepertoireMarkIndex.CurrentVersion, (await StateAsync()).MarksVersion);
        Assert.Equal(2, await db.RepertoireIndexMarks.CountAsync());
    }

    /// <summary>Ein Abbruch ist kein Fehler der Zeichen: er geht weiter, und nichts wird zurückgestellt.</summary>
    [Fact]
    public async Task IndexAsync_CancelledWhileWritingMarks_Throws()
    {
        using var cts = new CancellationTokenSource();
        await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString())
            .AddInterceptors(new RejectAddedInterceptor(e => { if (e is RepertoireIndexMark) cts.Cancel(); return e is RepertoireIndexMark; })).Options);
        var rep = new Repertoire { UserId = 1, Name = "Sic", Kind = RepertoireKind.Opening };
        rep.Files.Add(new RepertoireFile { FileName = "a.pgn", PgnContent = "[White \"L\"]\n[Black \"K\"]\n\n1. e4! c5 *\n" });
        db.Repertoires.Add(rep);
        await db.SaveChangesAsync();
        var indexer = new RepertoirePositionIndexer(db);

        await Assert.ThrowsAnyAsync<Exception>(() => indexer.IndexAsync(rep.Id, cts.Token));

        Assert.False(indexer.Queue.AreMarksPostponed(rep.Id));
        var state = await db.RepertoireIndexStates.AsNoTracking().SingleAsync();
        Assert.Equal((true, 0), (state.Complete, state.MarksVersion));
    }

    /// <summary>Scheitert der Nachtrag im Dienst, darf das einen Neuaufbau desselben Repertoires nicht aufhalten.</summary>
    [Fact]
    public async Task Worker_FailingMarks_DoNotPostponeTheRebuild()
    {
        var broken = false;
        await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString())
            .AddInterceptors(new RejectAddedInterceptor(e => broken && e is RepertoireIndexMark)).Options);
        var rep = new Repertoire { UserId = 1, Name = "Sic", Kind = RepertoireKind.Opening };
        rep.Files.Add(new RepertoireFile { FileName = "a.pgn", PgnContent = "[White \"L\"]\n[Black \"K\"]\n\n1. e4! c5 *\n" });
        db.Repertoires.Add(rep);
        await db.SaveChangesAsync();
        var indexer = new RepertoirePositionIndexer(db);
        await indexer.IndexAsync(rep.Id, CancellationToken.None);
        (await db.RepertoireIndexStates.SingleAsync()).MarksVersion = 0;
        await db.SaveChangesAsync();
        broken = true;
        var logger = new TestLogger<RepertoirePositionIndexWorker>();
        Task<int> StepAsync() => RepertoirePositionIndexWorker.RunOnceAsync(indexer, indexer.Queue, logger, TimeSpan.FromSeconds(30), CancellationToken.None);

        await StepAsync();
        await StepAsync();
        Assert.Equal(1, logger.Levels.Count(l => l >= LogLevel.Warning));   // kein neuer Versuch im nächsten Takt
        Assert.False(indexer.Queue.IsPostponed(rep.Id));

        broken = false;
        (await db.Repertoires.SingleAsync()).UpdatedAt = rep.UpdatedAt.AddMinutes(1);
        await db.SaveChangesAsync();
        Assert.Equal(1, await StepAsync());
        Assert.Equal(RepertoireMarkIndex.CurrentVersion, (await db.RepertoireIndexStates.AsNoTracking().SingleAsync()).MarksVersion);
    }

    /// <summary>Von Fassung 4 auf 5 änderten sich nur gekürzte Stände; die übrigen bleiben gültig, statt den ganzen Bestand neu zu bauen.</summary>
    [Theory]
    [InlineData(false, true)]
    [InlineData(true, false)]
    public async Task Fresh_Version4_OnlyWhenNothingWasCut(bool truncated, bool fresh)
    {
        var user = await AddUserAsync("g");
        var rep = await AddRepertoireAsync(user, "Sic", SicilianPgn);
        await _indexer.IndexAsync(rep.Id, CancellationToken.None);
        var state = await _db.RepertoireIndexStates.SingleAsync();
        state.Version = 4;
        state.Truncated = truncated;
        Assert.Equal(fresh, RepertoirePositionIndexer.IsFresh(state, rep.UpdatedAt));
    }

    /// <summary>Ein gekürzter Index ist fertig: der Dienst nimmt dasselbe Repertoire nicht in jedem Takt neu.</summary>
    [Fact]
    public async Task Worker_ShortenedRepertoire_IsCompleteAndNotPendingAgain()
    {
        var user = await AddUserAsync("h");
        var rep = await AddRepertoireAsync(user, "Lang", "[Event \"a\"]\n\n" + TestLines.Shuffle(5000));

        var result = await _indexer.IndexAsync(rep.Id, CancellationToken.None);

        Assert.Equal((RepertoirePositionIndexer.IndexOutcome.Indexed, true), (result.Outcome, result.Truncated));
        var state = await _db.RepertoireIndexStates.AsNoTracking().SingleAsync();
        Assert.Equal((true, true), (state.Complete, state.Truncated));
        Assert.Empty((await _indexer.PendingWorkAsync(Array.Empty<int>(), CancellationToken.None)).Stale);
    }

    [Fact]
    public async Task IndexAsync_OverTheBuildLimit_IsPostponed_AndWritesNothing()
    {
        var user = await AddUserAsync("i");
        var rep = await AddRepertoireAsync(user, "Sic", SicilianPgn);

        var result = await _indexer.IndexAsync(rep.Id, CancellationToken.None, buildLimit: TimeSpan.Zero);

        Assert.Equal(RepertoirePositionIndexer.IndexOutcome.Postponed, result.Outcome);
        Assert.Empty(_db.RepertoireIndexStates);
        Assert.Equal(RepertoirePositionIndexer.IndexOutcome.Indexed, (await _indexer.IndexAsync(rep.Id, CancellationToken.None)).Outcome);
    }

    [Fact]
    public async Task Readiness_OverTheBuildLimit_LeavesItToTheWorker()
    {
        var user = await AddUserAsync("j");
        var rep = await AddRepertoireAsync(user, "Sic", SicilianPgn);
        var readiness = new RepertoireIndexReadiness(_db, _indexer) { InlineBuildLimit = TimeSpan.Zero };

        Assert.Empty(await readiness.FreshAsync([new(rep.Id, rep.UpdatedAt, 100)], CancellationToken.None));
        Assert.Contains(rep.Id, _indexer.Queue.Snapshot());
    }

    /// <summary>Ein Repertoire, das sich nicht indizieren lässt, hält die übrigen nicht auf und kommt erst nach einer Pause wieder dran.</summary>
    [Fact]
    public async Task Worker_OneFailingRepertoire_DoesNotBlockTheOthers()
    {
        var poisoned = 0;
        await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString())
            .AddInterceptors(new RejectAddedInterceptor(e => e is RepertoireIndexLine l && l.RepertoireId == poisoned)).Options);
        foreach (var name in new[] { "Kaputt", "Gut" })
        {
            var rep = new Repertoire { UserId = 1, Name = name, Kind = RepertoireKind.Opening };
            rep.Files.Add(new RepertoireFile { FileName = "a.pgn", PgnContent = SicilianPgn, FileSize = SicilianPgn.Length });
            db.Repertoires.Add(rep);
        }
        await db.SaveChangesAsync();
        poisoned = (await db.Repertoires.SingleAsync(r => r.Name == "Kaputt")).Id;
        var good = (await db.Repertoires.SingleAsync(r => r.Name == "Gut")).Id;
        var indexer = new RepertoirePositionIndexer(db);
        var logger = new TestLogger<RepertoirePositionIndexWorker>();
        indexer.Queue.Prefer([poisoned]);   // steht auch noch vorn an

        Assert.Equal(1, await RepertoirePositionIndexWorker.RunOnceAsync(indexer, indexer.Queue, logger, TimeSpan.FromSeconds(30), CancellationToken.None));
        Assert.Equal([good], await db.RepertoireIndexStates.Where(s => s.Complete).Select(s => s.RepertoireId).ToListAsync());

        var warnings = logger.Levels.Count(l => l >= LogLevel.Warning);
        Assert.Equal(1, warnings);
        Assert.Equal(0, await RepertoirePositionIndexWorker.RunOnceAsync(indexer, indexer.Queue, logger, TimeSpan.FromSeconds(30), CancellationToken.None));
        Assert.Equal(warnings, logger.Levels.Count(l => l >= LogLevel.Warning));   // kein neuer Versuch im nächsten Takt
    }

    /// <summary>Umbenennen, Beschreibung und Freigaben ändern keine Stellung: der Index bleibt gültig.</summary>
    [Fact]
    public async Task Rename_KeepsTheIndexFresh_NewContentDoesNot()
    {
        var user = await AddUserAsync("umbenannt");
        var rep = await AddRepertoireAsync(user, "Alt", SicilianPgn);
        await _indexer.IndexAsync(rep.Id, CancellationToken.None);
        var service = TestServices.Repertoire(_db);

        await Task.Delay(5);
        await service.UpdateAsync(rep.Id, user, new RookHub.Api.DTOs.Repertoires.UpdateRepertoireDto { Name = "Neu" });
        Assert.Empty((await _indexer.PendingWorkAsync(Array.Empty<int>(), CancellationToken.None)).Stale);

        using var pgn = new MemoryStream(System.Text.Encoding.UTF8.GetBytes(SicilianPgn));
        await service.UploadFileAsync(rep.Id, user, "zwei.pgn", pgn);
        Assert.Equal([rep.Id], (await _indexer.PendingWorkAsync(Array.Empty<int>(), CancellationToken.None)).Stale);
    }

    /// <summary>Kommt neuer Inhalt an, nachdem die Umbenennung das Repertoire geladen hat, gilt der Index als veraltet.</summary>
    [Fact]
    public async Task Rename_WithNewContentSinceLoading_LeavesTheIndexStale()
    {
        var user = await AddUserAsync("gleichzeitig");
        var rep = await AddRepertoireAsync(user, "Alt", SicilianPgn);
        await _indexer.IndexAsync(rep.Id, CancellationToken.None);
        await _db.Repertoires.SingleAsync(r => r.Id == rep.Id);   // geladen, mit dem Stand vor dem Hochladen

        await Task.Delay(5);
        await using (var other = new AppDbContext(_options))
        {
            using var pgn = new MemoryStream(System.Text.Encoding.UTF8.GetBytes(SicilianPgn));
            await TestServices.Repertoire(other).UploadFileAsync(rep.Id, user, "zwei.pgn", pgn);
        }
        await TestServices.Repertoire(_db).UpdateAsync(rep.Id, user, new RookHub.Api.DTOs.Repertoires.UpdateRepertoireDto { Name = "Neu" });

        Assert.Equal([rep.Id], (await _indexer.PendingWorkAsync(Array.Empty<int>(), CancellationToken.None)).Stale);
    }
}
