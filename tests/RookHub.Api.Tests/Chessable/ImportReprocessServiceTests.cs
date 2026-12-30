using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Chessable;
using RookHub.Api.Services.Courses;

namespace RookHub.Api.Tests.Chessable;

public class ImportReprocessServiceTests : IDisposable
{
    private readonly AppDbContext _db;
    private const int UserId = 7;

    public ImportReprocessServiceTests()
    {
        var options = new DbContextOptionsBuilder<AppDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options;
        _db = new AppDbContext(options);
    }

    public void Dispose() => _db.Dispose();

    private const string SamplePgn = @"
[Event ""X""]
[Round ""1""]
[FEN ""rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2""]

2. Nf3 {Develops.} Nc6 3. Bb5 {The pin.} a6 *
";

    // „Modern" gefetchte Quelle: enthält [ChessableOid] (piratechess ≥ v1.0.39) → lokal vollständig
    // aufbereitbar statt Re-Fetch. Maßgeblich ist die oid; [%alt] allein macht eine Quelle NICHT modern.
    private const string ModernPgn = @"
[Event ""X""]
[Round ""1""]
[FEN ""rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2""]
[ChessableOid ""10""]

2. Nf3 {[%alt g1e2] Develops.} Nc6 3. Bb5 {The pin.} a6 *
";

    // Chessable-Quelle aus der Zeit VOR der oid-Ära: hat [%alt], aber KEINE [ChessableOid] → NICHT modern,
    // muss re-gefetcht werden (Regression: wurde früher fälschlich als „modern → lokal" eingestuft, sodass
    // der Kurs beim „Aktualisieren" nur versions-markiert wurde und nie oids/Fortschritt bekam).
    private const string AltNoOidPgn = @"
[Event ""X""]
[Round ""1""]
[FEN ""rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2""]

2. Nf3 {[%alt g1e2] Develops.} Nc6 3. Bb5 {The pin.} a6 *
";

    private const string ModernFen = "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2";

    /// <summary>Eine Chessable-Linie, wie sie im gespeicherten Kurs bzw. Repertoire steht (piratechess-Format mit
    /// oid). <paramref name="extraHeaders"/> steht hinter dem oid-Header — dort hängt die Repertoire-Bereinigung
    /// ihre Header an (<c>[RookHubHidden]</c>, <c>[RookHubRemovedOid]</c>).</summary>
    private static string ChessableLine(string round, string oid, string moves, string extraHeaders = "") =>
        $"\n[Event \"Kapitel 1\"]\n[Round \"{round}\"]\n[White \"Linie {oid}\"]\n[Black \"Kapitel 1\"]\n"
        + $"[FEN \"{ModernFen}\"]\n[Result \"*\"]\n[ChessableOid \"{oid}\"]\n{extraHeaders}\n{moves}\n\n";

    /// <summary>Dieselbe Linie, wie der Linien-Cache sie liefert: Fake-Kapitel „x", Zählung ab 001.001.</summary>
    private static string CacheLine(string oid, string moves) =>
        $"[Event \"x\"]\n[Round \"001.001\"]\n[White \"x\"]\n[Black \"x\"]\n[FEN \"{ModernFen}\"]\n"
        + $"[Result \"*\"]\n[ChessableOid \"{oid}\"]\n\n{moves}";

    private async Task<Book> SeedBookAsync(string fileName, int version, string? sourcePgn, string? tags, int? owner = UserId)
    {
        var book = new Book
        {
            FileName = fileName, DisplayName = fileName, OwnerUserId = owner,
            ImportVersion = version, Source = new BookSource { SourcePgn = sourcePgn }, Tags = tags,
            CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow,
        };
        _db.Books.Add(book);
        await _db.SaveChangesAsync();
        return book;
    }

    [Fact]
    public async Task GetCourseStatus_CategorisesStaleBooks()
    {
        await SeedBookAsync("manual-loc.pgn", 0, SamplePgn, null);                    // veraltet, lokal aufbereitbar (nicht-Chessable)
        await SeedBookAsync("chessable-u7-loc.pgn", 0, SamplePgn, "chessable");       // Chessable MIT Quelle → trotzdem Re-Fetch (Alt-PGN ohne Marker)
        await SeedBookAsync("chessable-u7-ref.pgn", 0, null, "chessable");            // Chessable ohne Quelle → Re-Fetch
        await SeedBookAsync("manual.pgn", 0, null, null);                            // veraltet, nur Re-Import
        await SeedBookAsync("current.pgn", ImportPipeline.CurrentVersion, "x", null); // aktuell

        var svc = ReprocessTestHelper.Build(_db);
        var status = await svc.GetCourseStatusAsync(UserId, isAdmin: false);

        Assert.Equal(ImportPipeline.CurrentVersion, status.CurrentVersion);
        Assert.Equal(5, status.Total);
        Assert.Equal(4, status.Stale);
        Assert.Equal(1, status.ReprocessableLocally); // nur das nicht-Chessable-Buch mit Quelle
        Assert.Equal(2, status.Refetchable);          // beide Chessable-Kurse, auch der mit gecachter Quelle
        Assert.Equal(1, status.NeedsReimport);
    }

    [Fact]
    public async Task GetCourseStatus_ChessableWithModernSource_CountsAsFromCache_NotRefetch()
    {
        // Chessable-Buch, dessen gespeicherte Quelle schon [ChessableOid] trägt → wird aus dem geteilten
        // Linien-Cache neu erzeugt (StaleAction.Cache), nicht mehr nur lokal umgeparst — und auch mit dem
        // eigenen Chessable-Weg (Vorgabe: an) NICHT re-gefetcht.
        await SeedBookAsync("chessable-u7-modern.pgn", 0, ModernPgn, "chessable");

        var status = await ReprocessTestHelper.Build(_db).GetCourseStatusAsync(UserId, isAdmin: false);

        Assert.Equal(1, status.Stale);
        Assert.Equal(1, status.FromCache);
        // Für das Banner ist es dasselbe wie „lokal": ein Klick, kein Download.
        Assert.Equal(1, status.ReprocessableLocally);
        Assert.Equal(0, status.Refetchable);          // kein Re-Fetch, obwohl Chessable
        Assert.Equal(0, status.NeedsReimport);
    }

    [Fact]
    public async Task GetCourseStatus_OnlyChessableCoursesWithOidsCountAsFromCache()
    {
        await SeedBookAsync("chessable-u7-modern.pgn", 0, ModernPgn, "chessable");   // Cache
        await SeedBookAsync("upload-with-oids.pgn", 0, ModernPgn, null);            // oids, aber kein Chessable-Kurs → lokal
        await SeedBookAsync("manual-loc.pgn", 0, SamplePgn, null);                  // lokal

        var status = await ReprocessTestHelper.Build(_db).GetCourseStatusAsync(UserId, isAdmin: false);

        Assert.Equal(1, status.FromCache);
        Assert.Equal(3, status.ReprocessableLocally);  // Local + Cache
        Assert.Equal(3, status.Stale);
    }

    [Fact]
    public async Task GetCourseStatus_ChessableAltButNoOid_CountsAsRefetchNotLocal()
    {
        // Regression: [%alt] vorhanden, aber KEINE [ChessableOid] → NICHT modern → muss re-gefetcht werden
        // (früher fälschlich als lokal aufbereitbar eingestuft, wodurch die oids nie reinkamen).
        await SeedBookAsync("chessable-u7-altnooid.pgn", 0, AltNoOidPgn, "chessable");

        var status = await ReprocessTestHelper.Build(_db).GetCourseStatusAsync(UserId, isAdmin: false);

        Assert.Equal(1, status.Stale);
        Assert.Equal(0, status.ReprocessableLocally);
        Assert.Equal(1, status.Refetchable);
    }

    [Fact]
    public async Task ReprocessCourses_ChessableWithModernSource_RebuildsFromCache_InPlace_NoRefetch()
    {
        var book = await SeedBookAsync("chessable-u7-modern.pgn", 0, ModernPgn, "chessable");
        var puzzle = new BookPuzzle
        {
            LineId = "chessable-u7-modern.pgn:1", BookFileName = book.FileName, BookId = book.Id, Round = "1",
            Fen = ModernFen, Moves = "g1f3 b8c6 f1b5 a7a6", StartPly = -1, MoveComments = null, ChessableOid = "10",
        };
        _db.BookPuzzles.Add(puzzle);
        await _db.SaveChangesAsync();
        var puzzleId = puzzle.Id;
        var stub = new StubCourseReimporter();
        var lines = new StubCachedLineSource();
        lines.Lines["10"] = CacheLine("10", "2. Nf3 {[%alt g1e2] Develops from the cache.} Nc6 3. Bb5 {The pin.} a6 *");

        var result = await ReprocessTestHelper.Build(_db, stub, lines).ReprocessCoursesAsync(UserId, isAdmin: false);

        Assert.Empty(stub.Calls);                     // kein Chessable-Re-Fetch
        Assert.Equal(1, result.Reprocessed);
        Assert.Equal(1, result.RebuiltFromCache);
        Assert.Equal(1, result.CacheLinesReplaced);
        Assert.Equal(1, result.UpdatedLines);
        // Die Quelle trägt den neuen Zugtext — und ihre EIGENEN Header (Event/Round), nicht die der Cache-Antwort.
        var source = (await _db.BookSources.AsNoTracking().SingleAsync(s => s.Id == book.Id)).SourcePgn!;
        Assert.Contains("Develops from the cache.", source);
        Assert.Contains("[Event \"X\"]", source);
        Assert.Contains("[Round \"1\"]", source);
        Assert.DoesNotContain("[Event \"x\"]", source);
        // In-place: dieselbe Puzzle-Id (Fortschritt hängt daran), Zug-Kommentare aus dem neuen Text.
        var refreshed = await _db.BookPuzzles.AsNoTracking().SingleAsync(p => p.BookId == book.Id);
        Assert.Equal(puzzleId, refreshed.Id);
        Assert.Contains("Develops from the cache.", refreshed.MoveComments);
        Assert.Equal(ImportPipeline.CurrentVersion, (await _db.Books.AsNoTracking().SingleAsync(b => b.Id == book.Id)).ImportVersion);
    }

    /// <summary>piratechess füllt nur Linien, die unter dem gefragten Kurs liegen (oder Altbestand ohne Kurs) — mit
    /// dem früheren Platzhalter „1" kam nach dem piratechess-Update nur noch der Altbestand zurück.</summary>
    [Fact]
    public async Task ReprocessCourses_AsksTheLineCacheForTheCourseOfTheBook()
    {
        await SeedBookAsync("chessable-u7-91808.pgn", 0, ModernPgn, "chessable");
        var lines = new StubCachedLineSource();
        lines.Lines["10"] = CacheLine("10", "2. Nf3 {[%alt g1e2] Develops from the cache.} Nc6 3. Bb5 {The pin.} a6 *");

        var result = await ReprocessTestHelper.Build(_db, cachedLines: lines).ReprocessCoursesAsync(UserId, isAdmin: false);

        Assert.Equal(1, result.RebuiltFromCache);
        Assert.Equal(new[] { "91808", "91808" }, lines.Bids);   // Existenz-Abfrage und PGN-Abfrage
    }

    [Fact]
    public async Task ReprocessCourses_ChessableBookWithoutCourseInTheFileName_AsksNothing_StaysStale()
    {
        var book = await SeedBookAsync("mein-kurs.pgn", 0, ModernPgn, "chessable");
        var lines = new StubCachedLineSource();
        lines.Lines["10"] = CacheLine("10", "2. Nf3 {[%alt g1e2] Develops from the cache.} Nc6 3. Bb5 {The pin.} a6 *");

        var result = await ReprocessTestHelper.Build(_db, cachedLines: lines).ReprocessCoursesAsync(UserId, isAdmin: false);

        Assert.Equal(1, result.Skipped);
        Assert.Empty(lines.Bids);
        Assert.Equal(0, (await _db.Books.AsNoTracking().SingleAsync(b => b.Id == book.Id)).ImportVersion);
    }

    [Fact]
    public async Task ReprocessCourses_CacheKnowsNoLine_BookStaysStale_Skipped_SourceUnchanged()
    {
        // Leerer Cache (oder ein Server ohne ihn): würde das Buch trotzdem hochgesetzt, wäre es für den
        // Cache-Weg verbrannt, ohne dass sich etwas geändert hat.
        var book = await SeedBookAsync("chessable-u7-modern.pgn", 0, ModernPgn, "chessable");
        var lines = new StubCachedLineSource();

        var result = await ReprocessTestHelper.Build(_db, cachedLines: lines).ReprocessCoursesAsync(UserId, isAdmin: false);

        Assert.Equal(1, result.Skipped);
        Assert.Equal(0, result.Reprocessed);
        Assert.Equal(0, result.RebuiltFromCache);
        Assert.Equal(0, result.Failed);
        Assert.Empty(lines.PgnCalls);                  // ohne gecachte Linie auch keine teure PGN-Abfrage
        Assert.Equal(ModernPgn, (await _db.BookSources.AsNoTracking().SingleAsync(s => s.Id == book.Id)).SourcePgn);
        Assert.Equal(0, (await _db.Books.AsNoTracking().SingleAsync(b => b.Id == book.Id)).ImportVersion);
    }

    [Fact]
    public async Task ReprocessCourses_NoLineTakenFromCache_BecauseOfModeMismatch_StaysStale()
    {
        // Die Linie liegt im Cache, passt aber nicht (Marker nur auf einer Seite) → nichts übernommen →
        // wie „nicht gecacht": das Buch bleibt veraltet, statt ohne Änderung als erneuert zu gelten.
        var book = await SeedBookAsync("chessable-u7-modern.pgn", 0, ModernPgn, "chessable");
        var lines = new StubCachedLineSource();
        lines.Lines["10"] = CacheLine("10", "2. Nf3 {[%tqu \"En\",\"find it\"] Develops.} Nc6 3. Bb5 a6 *");

        var result = await ReprocessTestHelper.Build(_db, cachedLines: lines).ReprocessCoursesAsync(UserId, isAdmin: false);

        Assert.Equal(1, result.Skipped);
        Assert.Equal(0, result.RebuiltFromCache);
        Assert.Equal(0, (await _db.Books.AsNoTracking().SingleAsync(b => b.Id == book.Id)).ImportVersion);
    }

    [Fact]
    public async Task ReprocessCourses_SomeLinesNotCached_RebuildsTheRest_AndBumpsVersion()
    {
        // Eine einzelne fehlende Linie darf den Kurs nicht für immer im Banner halten; sie behält ihren Text.
        var pgn = ChessableLine("001.001", "21", "2. Nf3 {Old one.} Nc6 3. Bb5 a6 *")
                + ChessableLine("001.002", "22", "2. Nf3 {Old two.} Nc6 3. Bb5 a6 *");
        var book = await SeedBookAsync("chessable-u7-5.pgn", 0, pgn, "chessable");
        var lines = new StubCachedLineSource();
        lines.Lines["21"] = CacheLine("21", "2. Nf3 {New one.} Nc6 3. Bb5 a6 *");

        var result = await ReprocessTestHelper.Build(_db, cachedLines: lines).ReprocessCoursesAsync(UserId, isAdmin: false);

        Assert.Equal(1, result.RebuiltFromCache);
        Assert.Equal(1, result.CacheLinesReplaced);
        var source = (await _db.BookSources.AsNoTracking().SingleAsync(s => s.Id == book.Id)).SourcePgn!;
        Assert.Contains("New one.", source);
        Assert.Contains("Old two.", source);
        Assert.Equal(ImportPipeline.CurrentVersion, (await _db.Books.AsNoTracking().SingleAsync(b => b.Id == book.Id)).ImportVersion);
        Assert.Equal(2, await _db.BookPuzzles.CountAsync(p => p.BookId == book.Id));
    }

    [Fact]
    public async Task ReprocessCourses_CacheThrowsInSecondPortion_SourceUnchanged_Failed_StaysStale()
    {
        // Mehr Linien als eine Portion → zwei Abfragen. Wirft die zweite (piratechess weg), wird NICHTS
        // geschrieben: kein halb erneuerter Kurs mit hochgesetzter Version, der nächste Klick versucht es neu.
        var count = ImportReprocessService.CacheRebuildBatchSize + 1;
        var lines = new StubCachedLineSource { ThrowOnPgnCall = 2 };
        var pgn = new System.Text.StringBuilder();
        for (var i = 1; i <= count; i++)
        {
            var oid = (1000 + i).ToString();
            pgn.Append(ChessableLine($"001.{i:000}", oid, "2. Nf3 {Old.} Nc6 3. Bb5 a6 *"));
            lines.Lines[oid] = CacheLine(oid, "2. Nf3 {New.} Nc6 3. Bb5 a6 *");
        }
        var book = await SeedBookAsync("chessable-u7-6.pgn", 0, pgn.ToString(), "chessable");

        var result = await ReprocessTestHelper.Build(_db, cachedLines: lines).ReprocessCoursesAsync(UserId, isAdmin: false);

        Assert.Equal(2, lines.PgnCalls.Count);
        Assert.Equal(ImportReprocessService.CacheRebuildBatchSize, lines.PgnCalls[0].Oids.Count);
        Assert.Single(lines.PgnCalls[1].Oids);
        Assert.Equal(1, result.Failed);
        Assert.Equal(0, result.Skipped);
        Assert.Equal(0, result.Reprocessed);
        Assert.Equal(pgn.ToString(), (await _db.BookSources.AsNoTracking().SingleAsync(s => s.Id == book.Id)).SourcePgn);
        Assert.Equal(0, (await _db.Books.AsNoTracking().SingleAsync(b => b.Id == book.Id)).ImportVersion);
    }

    [Fact]
    public async Task ReprocessCourses_BookWrittenWhileAskingTheCache_WritesNothing_StaysStale()
    {
        // Ein großer Kurs braucht Dutzende Cache-Abfragen. Hängt in der Zeit ein Browser-Import Linien an
        // dasselbe Buch, fehlen sie im umgeschriebenen Text — der Lauf überschriebe sie. Also nichts schreiben;
        // beim nächsten „Aktualisieren" kommt das Buch mit dem neuen Stand dran.
        var book = await SeedBookAsync("chessable-u7-modern.pgn", 0, ModernPgn, "chessable");
        var lines = new StubCachedLineSource();
        lines.Lines["10"] = CacheLine("10", "2. Nf3 {[%alt g1e2] Develops from the cache.} Nc6 3. Bb5 {The pin.} a6 *");
        lines.OnPgnCall = () =>
        {
            var b = _db.Books.Single(x => x.Id == book.Id);
            b.UpdatedAt = b.UpdatedAt.AddSeconds(1);   // so schreibt ImportIntoBookAsync jeden Import mit
            _db.SaveChanges();
        };

        var result = await ReprocessTestHelper.Build(_db, cachedLines: lines).ReprocessCoursesAsync(UserId, isAdmin: false);

        Assert.Equal(1, result.Skipped);
        Assert.Equal(0, result.RebuiltFromCache);
        Assert.Equal(0, result.Failed);
        Assert.Equal(ModernPgn, (await _db.BookSources.AsNoTracking().SingleAsync(s => s.Id == book.Id)).SourcePgn);
        Assert.Equal(0, (await _db.Books.AsNoTracking().SingleAsync(b => b.Id == book.Id)).ImportVersion);
    }

    [Fact]
    public async Task ReprocessCourses_CacheMode_FollowsTheTrainingMarkersOfTheStoredCourse()
    {
        // Buch-Kurs (mit [%tqu]) fragt den Modus mit Marker, ein aus einem Repertoire umgewandelter Kurs
        // (ohne Marker) den ohne — sonst bekäme er Marker und damit einen anderen Trainingsstart.
        await SeedBookAsync("chessable-u7-71.pgn", 0,
            ChessableLine("001.001", "71", "2. Nf3 {[%tqu \"En\",\"find it\"] Develops.} Nc6 3. Bb5 a6 *"), "chessable");
        await SeedBookAsync("chessable-u7-72.pgn", 0,
            ChessableLine("001.001", "72", "2. Nf3 {Develops.} Nc6 3. Bb5 a6 *"), "chessable");
        var lines = new StubCachedLineSource();
        lines.Lines["71"] = CacheLine("71", "2. Nf3 {[%tqu \"En\",\"find it\"] Develops.} Nc6 3. Bb5 a6 *");
        lines.Lines["72"] = CacheLine("72", "2. Nf3 {Develops.} Nc6 3. Bb5 a6 *");

        await ReprocessTestHelper.Build(_db, cachedLines: lines).ReprocessCoursesAsync(UserId, isAdmin: false);

        Assert.Equal("FirstKeyMove", lines.PgnCalls.Single(c => c.Oids.Contains("71")).Mode);
        Assert.Equal("None", lines.PgnCalls.Single(c => c.Oids.Contains("72")).Mode);
    }

    [Fact]
    public async Task ReprocessCourses_LocalSource_UpdatesPuzzlesInPlace_AndBumpsVersion()
    {
        var book = await SeedBookAsync("manual-loc.pgn", 0, SamplePgn, null);
        var puzzle = new BookPuzzle
        {
            LineId = "manual-loc.pgn:1", BookFileName = book.FileName, BookId = book.Id, Round = "1",
            Fen = "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2",
            Moves = "g1f3 b8c6 f1b5 a7a6", StartPly = -1, MoveComments = null,
        };
        _db.BookPuzzles.Add(puzzle);
        await _db.SaveChangesAsync();
        var id = puzzle.Id;

        var stub = new StubCourseReimporter();
        var svc = ReprocessTestHelper.Build(_db, stub);
        var result = await svc.ReprocessCoursesAsync(UserId, isAdmin: false);

        Assert.Equal(1, result.Reprocessed);
        Assert.Equal(1, result.UpdatedLines);
        Assert.Empty(stub.Calls);                                  // lokal → kein Re-Fetch
        var refreshed = await _db.BookPuzzles.SingleAsync(p => p.Id == id);
        Assert.NotNull(refreshed.MoveComments);                    // Kommentare nachgezogen, Id erhalten
        Assert.Equal(ImportPipeline.CurrentVersion, (await _db.Books.SingleAsync(b => b.Id == book.Id)).ImportVersion);
    }

    [Fact]
    public async Task ReprocessCourses_FailingBook_DoesNotAbortBatch_RefetchesStillEnqueued()
    {
        // FALLE: ohne per-Buch-Isolation reißt EIN scheiterndes Buch den ganzen Batch mit — die
        // restlichen Bücher bleiben veraltet UND die eingesammelten Re-Fetch-Kandidaten werden nie
        // eingereiht (das Einreihen läuft erst nach der Schleife).
        await SeedBookAsync("manual-a.pgn", 0, SamplePgn, null);
        await SeedBookAsync("manual-b.pgn", 0, SamplePgn, null);
        await SeedBookAsync("chessable-u7-abc123.pgn", 0, null, "chessable");

        // Kaputter DbContext ⇒ jeder lokale Re-Parse wirft (steht für korruptes SourcePgn / DB-Fehler).
        var brokenDb = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        brokenDb.Dispose();
        var stub = new StubCourseReimporter { ReturnId = 42 };
        var svc = new ImportReprocessService(_db, new PgnImportService(brokenDb), stub,
            NullLogger<ImportReprocessService>.Instance);

        var result = await svc.ReprocessCoursesAsync(UserId, isAdmin: false);

        Assert.Equal(0, result.Reprocessed);
        Assert.Equal(2, result.Failed);                        // beide lokalen Bücher fehlgeschlagen, kein Abbruch
        Assert.Equal(0, result.Skipped);                       // „kaputt" ist NICHT „nichts zu tun"
        Assert.Equal(1, result.Enqueued);                      // Re-Fetch trotzdem eingereiht
        Assert.Equal("abc123", Assert.Single(stub.Calls).Bid);
    }

    [Fact]
    public async Task ReprocessCourses_FailingBook_CountsAsFailed_NotSkipped_AndStaysStale()
    {
        // Regression (Codereview 2026-08-07): ein Fehlschlag wurde wie „keine Quelle" als Skipped
        // gezählt. Das Buch behält seine ImportVersion → es bleibt im „Aktualisieren (N)"-Banner
        // stehen, ohne dass irgendwo steht, dass etwas kaputt ist. Getrennte Zähler:
        // ohne Quelle = Skipped, mit Wurf = Failed.
        await SeedBookAsync("manual-nosource.pgn", 0, null, null);          // keine Quelle → Skipped
        var broken = await SeedBookAsync("manual-broken.pgn", 0, SamplePgn, null);   // wirft → Failed

        var brokenDb = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        brokenDb.Dispose();
        var svc = new ImportReprocessService(_db, new PgnImportService(brokenDb), new StubCourseReimporter(),
            NullLogger<ImportReprocessService>.Instance);

        var result = await svc.ReprocessCoursesAsync(UserId, isAdmin: false);

        Assert.Equal(1, result.Failed);
        Assert.Equal(1, result.Skipped);
        Assert.Equal(0, result.Reprocessed);
        // Das kaputte Buch bleibt veraltet — genau deshalb braucht der Aufrufer den Fehler-Zähler.
        Assert.Equal(0, (await _db.Books.SingleAsync(b => b.Id == broken.Id)).ImportVersion);
    }

    [Fact]
    public async Task ReprocessCourses_ChessableWithoutSource_EnqueuesRefetchWithParsedBid()
    {
        await SeedBookAsync("chessable-u7-abc123.pgn", 0, null, "chessable");
        var stub = new StubCourseReimporter { ReturnId = 42 };
        var svc = ReprocessTestHelper.Build(_db, stub);

        var result = await svc.ReprocessCoursesAsync(UserId, isAdmin: false);

        Assert.Equal(1, result.Enqueued);
        Assert.Equal(0, result.Reprocessed);
        var call = Assert.Single(stub.Calls);
        Assert.Equal("abc123", call.Bid);
        Assert.Equal("book", call.Target);
        Assert.Equal(UserId, call.OwnerUserId);
    }

    [Fact]
    public async Task ReprocessCourses_ManyChessable_FetchesCacheSetOnce_AndPassesKnownCachedPerBid()
    {
        // Drei Chessable-Kurse; zwei davon liegen im piratechess-Cache. Der Massen-Reprocess soll die
        // Cache-Menge EINMAL en bloc holen (nicht je Kurs) und pro Kurs das Ergebnis durchreichen.
        await SeedBookAsync("chessable-u7-111.pgn", 0, null, "chessable");
        await SeedBookAsync("chessable-u7-222.pgn", 0, null, "chessable");
        await SeedBookAsync("chessable-u7-333.pgn", 0, null, "chessable");
        var stub = new StubCourseReimporter { ReturnId = 1, CachedBids = new HashSet<string> { "111", "333" } };
        var svc = ReprocessTestHelper.Build(_db, stub);

        var result = await svc.ReprocessCoursesAsync(UserId, isAdmin: false);

        Assert.Equal(3, result.Enqueued);
        Assert.Equal(1, stub.GetCachedBidsCalls); // genau EIN Batch-Abruf für alle Kurse
        Assert.Equal(true, stub.Calls.Single(c => c.Bid == "111").KnownCached);
        Assert.Equal(false, stub.Calls.Single(c => c.Bid == "222").KnownCached);
        Assert.Equal(true, stub.Calls.Single(c => c.Bid == "333").KnownCached);
    }

    [Fact]
    public async Task ReprocessCourses_Admin_PassesTrustOwnership()
    {
        // Admin-Reprocess soll die Eigentumsprüfung überspringen (getHomeData listet nur einen Teil).
        await SeedBookAsync("chessable-u7-777.pgn", 0, null, "chessable");
        var stub = new StubCourseReimporter { ReturnId = 1 };
        var svc = ReprocessTestHelper.Build(_db, stub);

        await svc.ReprocessCoursesAsync(UserId, isAdmin: true);

        Assert.True(stub.Calls.Single().TrustOwnership);
    }

    [Fact]
    public async Task ReprocessCourses_NonAdmin_DoesNotTrustOwnership()
    {
        // Nicht-Admin: Eigentumsprüfung bleibt aktiv (Schutz vor Cached-Content-Diebstahl).
        await SeedBookAsync("chessable-u7-777.pgn", 0, null, "chessable");
        var stub = new StubCourseReimporter { ReturnId = 1 };
        var svc = ReprocessTestHelper.Build(_db, stub);

        await svc.ReprocessCoursesAsync(UserId, isAdmin: false);

        Assert.False(stub.Calls.Single().TrustOwnership);
    }

    [Fact]
    public async Task ReprocessCourses_NonCachedRecentlyFetched_SkippedByBackoff()
    {
        // Kurs ist nicht im Cache (truncated → piratechess cachet ihn nicht) UND wurde gerade eben
        // schon geholt → im Backoff-Fenster überspringen, damit er Chessable nicht erneut flutet.
        await SeedBookAsync("chessable-u7-999.pgn", 0, null, "chessable");
        _db.ChessableImports.Add(new ChessableImport
        {
            UserId = UserId, Bid = "999", CourseName = "X", Target = "book",
            Status = ChessableImportStatus.Completed, CompletedAt = DateTime.UtcNow, CreatedAt = DateTime.UtcNow,
        });
        await _db.SaveChangesAsync();
        var stub = new StubCourseReimporter { ReturnId = 1 }; // CachedBids leer → 999 nicht gecacht
        var svc = ReprocessTestHelper.Build(_db, stub);

        var result = await svc.ReprocessCoursesAsync(UserId, isAdmin: false);

        Assert.Empty(stub.Calls);           // NICHT erneut eingereiht
        Assert.Equal(0, result.Enqueued);
        Assert.Equal(1, result.Skipped);
    }

    [Fact]
    public async Task ReprocessCourses_NonCachedFetchedLongAgo_RetriedAfterBackoff()
    {
        // Letzter (erfolgloser) Fetch liegt außerhalb des Backoff-Fensters → erneut versuchen.
        await SeedBookAsync("chessable-u7-888.pgn", 0, null, "chessable");
        _db.ChessableImports.Add(new ChessableImport
        {
            UserId = UserId, Bid = "888", CourseName = "X", Target = "book",
            Status = ChessableImportStatus.Completed, CompletedAt = DateTime.UtcNow.AddHours(-48), CreatedAt = DateTime.UtcNow.AddHours(-48),
        });
        await _db.SaveChangesAsync();
        var stub = new StubCourseReimporter { ReturnId = 1 };
        var svc = ReprocessTestHelper.Build(_db, stub);

        var result = await svc.ReprocessCoursesAsync(UserId, isAdmin: false);

        Assert.Equal(1, result.Enqueued);   // Backoff abgelaufen → wieder versucht
        Assert.Single(stub.Calls);
    }

    [Fact]
    public async Task ReprocessCourses_LocalOnly_SkipsBatchCacheFetch()
    {
        // „Aus Cache"-Knopf (localOnly) reiht keine Chessable-Re-Fetches ein → kein Batch-Cache-Abruf nötig.
        await SeedBookAsync("chessable-u7-111.pgn", 0, null, "chessable");
        var stub = new StubCourseReimporter { ReturnId = 1 };
        var svc = ReprocessTestHelper.Build(_db, stub);

        await svc.ReprocessCoursesAsync(UserId, isAdmin: false, localOnly: true);

        Assert.Equal(0, stub.GetCachedBidsCalls);
        Assert.Empty(stub.Calls);
    }

    [Fact]
    public async Task ReprocessCourses_ChessableWithSource_RefetchesInsteadOfLocalReprocess()
    {
        // Bestehender Chessable-Kurs MIT gecachtem Alt-PGN, dem markerbasierte Daten ([%info]) fehlen.
        // Lokales Reprocess würde die Version hochmarkieren, ohne IsInfoOnly zu setzen → muss Re-Fetch sein.
        var book = await SeedBookAsync("chessable-u7-abc123.pgn", 0, SamplePgn, "chessable");
        var stub = new StubCourseReimporter { ReturnId = 42 };
        var svc = ReprocessTestHelper.Build(_db, stub);

        var result = await svc.ReprocessCoursesAsync(UserId, isAdmin: false);

        Assert.Equal(1, result.Enqueued);      // Re-Fetch eingereiht …
        Assert.Equal(0, result.Reprocessed);   // … KEIN lokales Reprocess aus dem Alt-PGN
        var call = Assert.Single(stub.Calls);
        Assert.Equal("abc123", call.Bid);
        Assert.Equal("book", call.Target);
        // Version bleibt veraltet, bis der Re-Fetch-Job das frische PGN eingespielt hat.
        Assert.Equal(0, (await _db.Books.SingleAsync(b => b.Id == book.Id)).ImportVersion);
    }

    [Fact]
    public async Task ReprocessCourses_LocalOnly_ReprocessesStoredSourceAndRebuildsFromCache_SkipsChessableRefetch()
    {
        // „Aus Cache" heißt: ohne Chessable-Netzabruf. Der Linien-Cache ist genau das — er gehört dazu; nur der
        // Re-Fetch bleibt ausgelassen. Drei Bücher: lokal aufbereitbar, Chessable mit oids, Chessable-Altbestand.
        var local = await SeedBookAsync("manual-loc.pgn", 0, SamplePgn, null);
        _db.BookPuzzles.Add(new BookPuzzle
        {
            LineId = "manual-loc.pgn:1", BookFileName = local.FileName, BookId = local.Id, Round = "1",
            Fen = "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2",
            Moves = "g1f3 b8c6 f1b5 a7a6", StartPly = -1,
        });
        var modern = await SeedBookAsync("chessable-u7-modern.pgn", 0, ModernPgn, "chessable");
        await SeedBookAsync("chessable-u7-abc123.pgn", 0, null, "chessable");
        await _db.SaveChangesAsync();
        var lines = new StubCachedLineSource();
        lines.Lines["10"] = CacheLine("10", "2. Nf3 {[%alt g1e2] Develops from the cache.} Nc6 3. Bb5 {The pin.} a6 *");

        var stub = new StubCourseReimporter { ReturnId = 42 };
        var result = await ReprocessTestHelper.Build(_db, stub, lines).ReprocessCoursesAsync(UserId, isAdmin: false, localOnly: true);

        Assert.Equal(2, result.Reprocessed);            // lokales Buch + Chessable aus dem Cache
        Assert.Equal(1, result.RebuiltFromCache);
        Assert.Equal(0, result.Enqueued);               // KEIN Chessable-Re-Fetch
        Assert.Empty(stub.Calls);
        Assert.Equal(ImportPipeline.CurrentVersion, (await _db.Books.AsNoTracking().SingleAsync(b => b.Id == modern.Id)).ImportVersion);
        // Das Chessable-Altbuch bleibt veraltet (per „Alle" später nachholbar).
        Assert.Equal(0, (await _db.Books.SingleAsync(b => b.FileName == "chessable-u7-abc123.pgn")).ImportVersion);
    }

    [Fact]
    public async Task ReprocessRepertoires_LocalOnly_MarksNonChessable_SkipsChessableRefetch()
    {
        var user = new AppUser { Username = "u", PasswordHash = "h" };
        _db.AppUsers.Add(user);
        await _db.SaveChangesAsync();
        await SeedRepertoireAsync(user.Id, 0, "my-own.pgn");            // lokal: Versions-Mark
        var ch = await SeedRepertoireAsync(user.Id, 0, "chessable-128648.pgn"); // Chessable: Re-Fetch
        var stub = new StubCourseReimporter { ReturnId = 555 };

        var result = await ReprocessTestHelper.Build(_db, stub).ReprocessRepertoiresAsync(user.Id, localOnly: true);

        Assert.Equal(1, result.Reprocessed);            // nur das manuelle Repertoire
        Assert.Equal(0, result.Enqueued);               // KEIN Chessable-Re-Fetch
        Assert.Empty(stub.Calls);
        Assert.Equal(0, (await _db.Repertoires.SingleAsync(r => r.Id == ch.Id)).ImportVersion); // Chessable bleibt veraltet
    }

    [Fact]
    public async Task ReprocessCourses_ChessableNoBearer_CountsSkipped()
    {
        await SeedBookAsync("chessable-u7-x.pgn", 0, null, "chessable");
        var stub = new StubCourseReimporter { ReturnId = null };   // kein Bearer
        var svc = ReprocessTestHelper.Build(_db, stub);

        var result = await svc.ReprocessCoursesAsync(UserId, isAdmin: false);

        Assert.Equal(0, result.Enqueued);
        Assert.Equal(1, result.Skipped);
    }

    [Fact]
    public async Task ReprocessCourses_NonAdmin_OnlyTouchesOwnBooks()
    {
        await SeedBookAsync("chessable-u9-foreign.pgn", 0, SamplePgn, "chessable", owner: 99);
        var svc = ReprocessTestHelper.Build(_db);

        var result = await svc.ReprocessCoursesAsync(UserId, isAdmin: false);

        Assert.Equal(0, result.Reprocessed);   // fremdes Buch nicht angefasst
        Assert.Equal(0, result.Skipped);
        var foreign = await _db.Books.SingleAsync(b => b.FileName == "chessable-u9-foreign.pgn");
        Assert.Equal(0, foreign.ImportVersion);
    }

    [Fact]
    public async Task ReprocessRepertoires_BumpsVersion_NoOpDerivedData()
    {
        var user = new AppUser { Username = "u", PasswordHash = "h" };
        _db.AppUsers.Add(user);
        await _db.SaveChangesAsync();
        _db.Repertoires.Add(new Repertoire { UserId = user.Id, Name = "Old", ImportVersion = 0, Files = { new RepertoireFile { FileName = "a.pgn", PgnContent = "x", FileSize = 1 } } });
        _db.Repertoires.Add(new Repertoire { UserId = user.Id, Name = "Current", ImportVersion = ImportPipeline.CurrentVersion });
        await _db.SaveChangesAsync();

        var svc = ReprocessTestHelper.Build(_db);
        var status = await svc.GetRepertoireStatusAsync(user.Id);
        Assert.Equal(2, status.Total);
        Assert.Equal(1, status.Stale);

        var result = await svc.ReprocessRepertoiresAsync(user.Id);
        Assert.Equal(1, result.Reprocessed);
        Assert.True(await _db.Repertoires.AllAsync(r => r.ImportVersion == ImportPipeline.CurrentVersion));
    }

    [Fact]
    public async Task ReprocessRepertoires_ReportsProgress_TotalIsStaleCount_DoneEndsAtTotal()
    {
        // Laufanzeige „Update läuft – noch N von M": der Lauf meldet die Zahl der veralteten Repertoires und am Ende
        // alle als erledigt (das aktuelle zählt nicht mit).
        var user = new AppUser { Username = "p", PasswordHash = "h" };
        _db.AppUsers.Add(user);
        await _db.SaveChangesAsync();
        _db.Repertoires.Add(new Repertoire { UserId = user.Id, Name = "Old1", ImportVersion = 0, Files = { new RepertoireFile { FileName = "a.pgn", PgnContent = "x", FileSize = 1 } } });
        _db.Repertoires.Add(new Repertoire { UserId = user.Id, Name = "Old2", ImportVersion = 0, Files = { new RepertoireFile { FileName = "a.pgn", PgnContent = "x", FileSize = 1 } } });
        _db.Repertoires.Add(new Repertoire { UserId = user.Id, Name = "Current", ImportVersion = ImportPipeline.CurrentVersion });
        await _db.SaveChangesAsync();

        var run = new ReprocessRun();
        await ReprocessTestHelper.Build(_db).ReprocessRepertoiresAsync(user.Id, run: run);

        Assert.Equal(2, run.Total);
        Assert.Equal(2, run.Done);
    }

    [Fact]
    public void BookSource_SettingPgn_MaintainsFlags()
    {
        // Kursliste und Status lesen die gespeicherten Markierungen statt IS NOT NULL/LIKE über den ausgelagerten Text.
        var src = new BookSource { SourcePgn = ModernPgn };
        Assert.True(src.HasPgn);
        Assert.True(src.HasChessableOid);
        src.SourcePgn = SamplePgn;
        Assert.True(src.HasPgn);
        Assert.False(src.HasChessableOid);
        src.SourcePgn = "";
        Assert.False(src.HasPgn);
        src.SourcePgn = null;
        Assert.False(src.HasPgn);
        Assert.False(src.HasChessableOid);
    }

    [Fact]
    public async Task RepertoireFile_SettingPgn_MaintainsHasChessableOid()
    {
        // Liste und Status lesen die gespeicherte Markierung statt eines LIKE über den Text — der Setter hält sie
        // aktuell, auch wenn ein Lauf den Text später umschreibt.
        var file = new RepertoireFile { FileName = "x.pgn", PgnContent = ModernPgn };
        Assert.True(file.HasChessableOid);
        file.PgnContent = AltNoOidPgn;
        Assert.False(file.HasChessableOid);
        Assert.Equal(StaleContentRule.ModernMarker, RepertoireFile.ChessableOidMarker);
    }

    [Fact]
    public async Task ReprocessRepertoires_Admin_CoversAllUsers()
    {
        var a = new AppUser { Username = "a", PasswordHash = "h" };
        var b = new AppUser { Username = "b", PasswordHash = "h" };
        _db.AppUsers.AddRange(a, b);
        await _db.SaveChangesAsync();
        await SeedRepertoireAsync(a.Id, 0, "a-own.pgn");   // stale, non-chessable
        await SeedRepertoireAsync(b.Id, 0, "b-own.pgn");   // stale, non-chessable (anderer User)

        var svc = ReprocessTestHelper.Build(_db);
        // Nicht-Admin (User a): sieht/aktualisiert nur EIGENES.
        Assert.Equal(1, (await svc.GetRepertoireStatusAsync(a.Id, isAdmin: false)).Stale);
        // Admin: sieht beide User.
        Assert.Equal(2, (await svc.GetRepertoireStatusAsync(a.Id, isAdmin: true)).Stale);

        var result = await svc.ReprocessRepertoiresAsync(a.Id, isAdmin: true);
        Assert.Equal(2, result.Reprocessed);   // beide User-Repertoires hochgezogen
        Assert.True(await _db.Repertoires.AllAsync(r => r.ImportVersion == ImportPipeline.CurrentVersion));
    }

    // UI-Sweep 2026-10-11 (r2-rg-rep-reprocess): das Banner nennt den Umfang — Admin sieht alle Nutzer, davon eigene.
    [Fact]
    public async Task GetRepertoireStatus_Admin_ReportsAllUsersScopeAndOwnShare()
    {
        var a = new AppUser { Username = "a", PasswordHash = "h" };
        var b = new AppUser { Username = "b", PasswordHash = "h" };
        _db.AppUsers.AddRange(a, b);
        await _db.SaveChangesAsync();
        await SeedRepertoireAsync(a.Id, 0, "a-own.pgn");
        await SeedRepertoireAsync(b.Id, 0, "b-1.pgn");
        await SeedRepertoireAsync(b.Id, 0, "b-2.pgn");

        var svc = ReprocessTestHelper.Build(_db);
        var admin = await svc.GetRepertoireStatusAsync(a.Id, isAdmin: true);
        Assert.True(admin.AllUsers);
        Assert.Equal(3, admin.ReprocessableLocally + admin.Refetchable);
        Assert.Equal(1, admin.OwnActionable);

        var own = await svc.GetRepertoireStatusAsync(b.Id, isAdmin: false);
        Assert.False(own.AllUsers);
        Assert.Equal(2, own.OwnActionable);
    }

    [Fact]
    public async Task GetCourseStatus_Admin_ReportsAllUsersScopeAndOwnShare()
    {
        await SeedBookAsync("own.pgn", 0, SamplePgn, null);                 // eigenes, lokal aufbereitbar
        await SeedBookAsync("other.pgn", 0, SamplePgn, null, owner: 99);    // fremdes, lokal aufbereitbar
        await SeedBookAsync("own-manual.pgn", 0, null, null);               // eigenes, nur Re-Import → zählt nicht

        var status = await ReprocessTestHelper.Build(_db).GetCourseStatusAsync(UserId, isAdmin: true);
        Assert.True(status.AllUsers);
        Assert.Equal(2, status.ReprocessableLocally + status.Refetchable);
        Assert.Equal(1, status.OwnActionable);
    }

    private async Task<AppUser> UserAsync()
    {
        var user = new AppUser { Username = "u", PasswordHash = "h" };
        _db.AppUsers.Add(user);
        await _db.SaveChangesAsync();
        return user;
    }

    private async Task AddFileAsync(int repertoireId, string fileName, string pgn)
    {
        _db.RepertoireFiles.Add(new RepertoireFile { RepertoireId = repertoireId, FileName = fileName, PgnContent = pgn, FileSize = 1 });
        await _db.SaveChangesAsync();
    }

    private async Task<Repertoire> SeedRepertoireAsync(int userId, int version, string? fileName, string? courseId = null, string pgn = "x")
    {
        var rep = new Repertoire { UserId = userId, Name = "Rep", ImportVersion = version, ChessableCourseId = courseId };
        _db.Repertoires.Add(rep);
        await _db.SaveChangesAsync();
        if (fileName != null)
        {
            _db.RepertoireFiles.Add(new RepertoireFile { RepertoireId = rep.Id, FileName = fileName, PgnContent = pgn, FileSize = 1 });
            await _db.SaveChangesAsync();
        }
        return rep;
    }

    [Fact]
    public async Task GetRepertoireStatus_StaleChessableRepertoire_IsRefetchable()
    {
        var user = new AppUser { Username = "u", PasswordHash = "h" };
        _db.AppUsers.Add(user);
        await _db.SaveChangesAsync();
        await SeedRepertoireAsync(user.Id, 0, "chessable-128648.pgn"); // Chessable (per Dateiname), ohne CourseId
        await SeedRepertoireAsync(user.Id, 0, "my-own.pgn");           // manuell → nur lokaler Versions-Mark

        var status = await ReprocessTestHelper.Build(_db).GetRepertoireStatusAsync(user.Id);

        Assert.Equal(2, status.Stale);
        Assert.Equal(1, status.Refetchable);          // nur das Chessable-Repertoire
        Assert.Equal(1, status.ReprocessableLocally); // das manuelle
    }

    [Fact]
    public async Task RepertoireWithoutFiles_IsNotStale_UnlessLinkedToACourse()
    {
        // Altbestand: leere Repertoires stehen auf Version 0. Nur das mit Kurs-Id lässt sich per Abruf füllen.
        var user = await UserAsync();
        await SeedRepertoireAsync(user.Id, 0, fileName: null);
        await SeedRepertoireAsync(user.Id, 0, fileName: null, courseId: "");
        await SeedRepertoireAsync(user.Id, 0, fileName: null, courseId: "4242");

        var status = await ReprocessTestHelper.Build(_db).GetRepertoireStatusAsync(user.Id);

        Assert.Equal(3, status.Total);
        Assert.Equal(1, status.Stale);
        Assert.Equal(1, status.Refetchable);
        Assert.Equal(0, status.ReprocessableLocally);
    }

    [Fact]
    public async Task ReprocessRepertoires_ChessableWithModernSource_RebuildsFromCache_NoRefetch()
    {
        // Bis 0.509.0 hieß dieser Test „…_MarksLocally_NoRefetch": ein Chessable-Repertoire mit [ChessableOid]
        // bekam nur den Versions-Mark — Fixes an der PGN-Erzeugung in piratechess kamen nie hinein. Jetzt wie bei
        // Kursen: Zugtext je oid aus dem geteilten Linien-Cache, Header bleiben, dann der Versions-Mark.
        var user = await UserAsync();
        var rep = await SeedRepertoireAsync(user.Id, 0, "chessable-128648.pgn", pgn: ModernPgn);
        var stub = new StubCourseReimporter();
        var lines = new StubCachedLineSource();
        lines.Lines["10"] = CacheLine("10", "2. Nf3 {[%alt g1e2] Develops from the cache.} Nc6 3. Bb5 {The pin.} a6 *");

        var result = await ReprocessTestHelper.Build(_db, stub, lines).ReprocessRepertoiresAsync(user.Id);

        Assert.Empty(stub.Calls);                     // kein Re-Fetch
        Assert.Equal(1, result.Reprocessed);
        Assert.Equal(1, result.RebuiltFromCache);
        Assert.Equal(1, result.CacheLinesReplaced);
        Assert.Equal("None", Assert.Single(lines.PgnCalls).Mode);   // Repertoire-Format: ohne Trainingsmarker
        var file = await _db.RepertoireFiles.AsNoTracking().SingleAsync(f => f.RepertoireId == rep.Id);
        Assert.Contains("Develops from the cache.", file.PgnContent);
        // Die EIGENEN Header bleiben, die des Fake-Kapitels der Cache-Antwort kommen nicht hinein.
        Assert.Contains("[Event \"X\"]", file.PgnContent);
        Assert.Contains("[Round \"1\"]", file.PgnContent);
        Assert.DoesNotContain("[Event \"x\"]", file.PgnContent);
        Assert.Equal(System.Text.Encoding.UTF8.GetByteCount(file.PgnContent), file.FileSize);
        Assert.Equal(ImportPipeline.CurrentVersion, (await _db.Repertoires.AsNoTracking().SingleAsync(r => r.Id == rep.Id)).ImportVersion);
    }

    [Fact]
    public async Task ReprocessRepertoires_AsksTheLineCacheForTheCourseOfTheRepertoire()
    {
        var user = await UserAsync();
        await SeedRepertoireAsync(user.Id, 0, "chessable-128648.pgn", pgn: ModernPgn);
        var lines = new StubCachedLineSource();
        lines.Lines["10"] = CacheLine("10", "2. Nf3 {[%alt g1e2] Develops from the cache.} Nc6 3. Bb5 {The pin.} a6 *");

        var result = await ReprocessTestHelper.Build(_db, cachedLines: lines).ReprocessRepertoiresAsync(user.Id);

        Assert.Equal(1, result.RebuiltFromCache);
        Assert.Equal(new[] { "128648", "128648" }, lines.Bids);
    }

    [Fact]
    public async Task GetRepertoireStatus_ChessableWithOids_CountsAsFromCache_NotRefetch_EvenWithChessableOn()
    {
        // Anzeige = Ausführung: der Status zählt den Cache-Weg gesondert (FromCache) und für das Banner wie
        // „lokal" — ein Klick, kein Download. Ein Repertoire mit oids, das KEIN Chessable-Repertoire ist
        // (von Hand hochgeladenes piratechess-PGN), bleibt beim Versions-Mark.
        var user = await UserAsync();
        await SeedRepertoireAsync(user.Id, 0, "chessable-128648.pgn", pgn: ModernPgn);          // Cache (Dateiname)
        await SeedRepertoireAsync(user.Id, 0, "kurs.pgn", courseId: "4242", pgn: ModernPgn);     // Cache (Kurs-Id)
        await SeedRepertoireAsync(user.Id, 0, "upload-with-oids.pgn", pgn: ModernPgn);          // lokal
        await SeedRepertoireAsync(user.Id, 0, "chessable-777.pgn", pgn: AltNoOidPgn);           // Re-Fetch

        var status = await ReprocessTestHelper.Build(_db).GetRepertoireStatusAsync(user.Id);

        Assert.Equal(4, status.Stale);
        Assert.Equal(2, status.FromCache);
        Assert.Equal(3, status.ReprocessableLocally);  // Local + Cache
        Assert.Equal(1, status.Refetchable);           // nur das ohne oids
        Assert.Equal(0, status.NeedsReimport);
    }

    [Fact]
    public async Task ReprocessRepertoires_TwoFiles_ModeFollowsEachFile_OneExistenceCheck()
    {
        // Ein aus einem Kurs umgewandeltes Repertoire trägt die Trainingsmarker ([%tqu], CoursePgnExporter schreibt
        // sie mit) — der Modus hängt deshalb an der DATEI, nicht am Repertoire. Dateien mit verschiedenem Modus
        // brauchen getrennte Abfragen; die Existenzprüfung läuft einmal fürs ganze Repertoire.
        var user = await UserAsync();
        var rep = await SeedRepertoireAsync(user.Id, 0, "chessable-4242.pgn", courseId: "4242",
            pgn: ChessableLine("001.001", "31", "2. Nf3 {Old repertoire.} Nc6 3. Bb5 a6 *"));
        await AddFileAsync(rep.Id, "aus-dem-kurs.pgn",
            ChessableLine("001.001", "32", "2. Nf3 {[%tqu \"En\",\"find it\"] Old course.} Nc6 3. Bb5 a6 *"));
        await AddFileAsync(rep.Id, "eigene-notizen.pgn", SamplePgn);   // ohne oids: wird gar nicht angefasst
        var lines = new StubCachedLineSource();
        lines.Lines["31"] = CacheLine("31", "2. Nf3 {New repertoire.} Nc6 3. Bb5 a6 *");
        lines.Lines["32"] = CacheLine("32", "2. Nf3 {[%tqu \"En\",\"find it\"] New course.} Nc6 3. Bb5 a6 *");

        var result = await ReprocessTestHelper.Build(_db, cachedLines: lines).ReprocessRepertoiresAsync(user.Id);

        Assert.Equal(1, lines.OidCalls);
        Assert.Equal(2, lines.PgnCalls.Count);
        Assert.Equal("None", lines.PgnCalls.Single(c => c.Oids.Contains("31")).Mode);
        Assert.Equal("FirstKeyMove", lines.PgnCalls.Single(c => c.Oids.Contains("32")).Mode);
        Assert.Equal(1, result.RebuiltFromCache);
        Assert.Equal(2, result.CacheLinesReplaced);
        var files = await _db.RepertoireFiles.AsNoTracking().Where(f => f.RepertoireId == rep.Id).ToDictionaryAsync(f => f.FileName);
        Assert.Contains("New repertoire.", files["chessable-4242.pgn"].PgnContent);
        Assert.Contains("New course.", files["aus-dem-kurs.pgn"].PgnContent);
        Assert.Equal(SamplePgn, files["eigene-notizen.pgn"].PgnContent);
        Assert.All(files.Values.Where(f => f.FileName != "eigene-notizen.pgn"),
            f => Assert.Equal(System.Text.Encoding.UTF8.GetByteCount(f.PgnContent), f.FileSize));
        Assert.Equal(ImportPipeline.CurrentVersion, (await _db.Repertoires.AsNoTracking().SingleAsync(r => r.Id == rep.Id)).ImportVersion);
    }

    [Fact]
    public async Task ReprocessRepertoires_CacheKnowsNoLine_StaysStale_Skipped_TextUnchanged()
    {
        // Wie bei Kursen: ein Versions-Mark ohne geänderten Text verbrennte das Repertoire für den Cache-Weg.
        var user = await UserAsync();
        var rep = await SeedRepertoireAsync(user.Id, 0, "chessable-128648.pgn", pgn: ModernPgn);
        var lines = new StubCachedLineSource();

        var result = await ReprocessTestHelper.Build(_db, cachedLines: lines).ReprocessRepertoiresAsync(user.Id);

        Assert.Equal(1, result.Skipped);
        Assert.Equal(0, result.Reprocessed);
        Assert.Equal(0, result.RebuiltFromCache);
        Assert.Equal(0, result.Failed);
        Assert.Empty(lines.PgnCalls);                  // ohne gecachte Linie auch keine teure PGN-Abfrage
        Assert.Equal(ModernPgn, (await _db.RepertoireFiles.AsNoTracking().SingleAsync(f => f.RepertoireId == rep.Id)).PgnContent);
        Assert.Equal(0, (await _db.Repertoires.AsNoTracking().SingleAsync(r => r.Id == rep.Id)).ImportVersion);
    }

    [Fact]
    public async Task ReprocessRepertoires_CacheThrowsInSecondPortion_TextUnchanged_Failed_StaysStale()
    {
        var count = ImportReprocessService.CacheRebuildBatchSize + 1;
        var lines = new StubCachedLineSource { ThrowOnPgnCall = 2 };
        var pgn = new System.Text.StringBuilder();
        for (var i = 1; i <= count; i++)
        {
            var oid = (2000 + i).ToString();
            pgn.Append(ChessableLine($"001.{i:000}", oid, "2. Nf3 {Old.} Nc6 3. Bb5 a6 *"));
            lines.Lines[oid] = CacheLine(oid, "2. Nf3 {New.} Nc6 3. Bb5 a6 *");
        }
        var user = await UserAsync();
        var rep = await SeedRepertoireAsync(user.Id, 0, "chessable-128648.pgn", pgn: pgn.ToString());

        var result = await ReprocessTestHelper.Build(_db, cachedLines: lines).ReprocessRepertoiresAsync(user.Id);

        Assert.Equal(2, lines.PgnCalls.Count);
        Assert.Equal(ImportReprocessService.CacheRebuildBatchSize, lines.PgnCalls[0].Oids.Count);
        Assert.Single(lines.PgnCalls[1].Oids);
        Assert.Equal(1, result.Failed);
        Assert.Equal(0, result.Skipped);
        Assert.Equal(0, result.Reprocessed);
        Assert.Equal(pgn.ToString(), (await _db.RepertoireFiles.AsNoTracking().SingleAsync(f => f.RepertoireId == rep.Id)).PgnContent);
        Assert.Equal(0, (await _db.Repertoires.AsNoTracking().SingleAsync(r => r.Id == rep.Id)).ImportVersion);
    }

    [Fact]
    public async Task ReprocessRepertoires_RepertoireWrittenWhileAskingTheCache_WritesNothing_StaysStale()
    {
        // Ein Live-Append der Extension (oder ein Upload, die Bereinigung) schreibt während der Abfragen und setzt
        // dabei Repertoire.UpdatedAt. Der umgeschriebene Text kennte dessen Linien nicht — also nichts schreiben.
        var user = await UserAsync();
        var rep = await SeedRepertoireAsync(user.Id, 0, "chessable-128648.pgn", pgn: ModernPgn);
        var lines = new StubCachedLineSource();
        lines.Lines["10"] = CacheLine("10", "2. Nf3 {[%alt g1e2] Develops from the cache.} Nc6 3. Bb5 {The pin.} a6 *");
        lines.OnPgnCall = () =>
        {
            var r = _db.Repertoires.Single(x => x.Id == rep.Id);
            r.UpdatedAt = r.UpdatedAt.AddSeconds(1);   // so schreibt jeder Schreiber des Repertoire-PGN mit
            _db.SaveChanges();
        };

        var result = await ReprocessTestHelper.Build(_db, cachedLines: lines).ReprocessRepertoiresAsync(user.Id);

        Assert.Equal(1, result.Skipped);
        Assert.Equal(0, result.RebuiltFromCache);
        Assert.Equal(0, result.Failed);
        Assert.Equal(ModernPgn, (await _db.RepertoireFiles.AsNoTracking().SingleAsync(f => f.RepertoireId == rep.Id)).PgnContent);
        Assert.Equal(0, (await _db.Repertoires.AsNoTracking().SingleAsync(r => r.Id == rep.Id)).ImportVersion);
    }

    [Fact]
    public async Task ReprocessRepertoires_HiddenGameStaysUntouched_VisibleOnesReplaced()
    {
        // Die Bereinigung blendet Altlasten über [RookHubHidden] aus, statt sie zu löschen. Eine ausgeblendete Partie
        // wird nie ersetzt — und gar nicht erst im Cache nachgefragt.
        var hidden = ChessableLine("001.002", "42", "2. Nf3 {Hidden copy.} Nc6 3. Bb5 a6 *",
            extraHeaders: "[RookHubHidden \"Kopie von Partie 1\"]\n");
        var user = await UserAsync();
        var rep = await SeedRepertoireAsync(user.Id, 0, "chessable-128648.pgn",
            pgn: ChessableLine("001.001", "41", "2. Nf3 {Old.} Nc6 3. Bb5 a6 *") + hidden);
        var lines = new StubCachedLineSource();
        lines.Lines["41"] = CacheLine("41", "2. Nf3 {New.} Nc6 3. Bb5 a6 *");
        lines.Lines["42"] = CacheLine("42", "2. Nf3 {New hidden.} Nc6 3. Bb5 a6 *");

        var result = await ReprocessTestHelper.Build(_db, cachedLines: lines).ReprocessRepertoiresAsync(user.Id);

        Assert.Equal(1, result.CacheLinesReplaced);
        Assert.DoesNotContain("42", lines.PgnCalls.SelectMany(c => c.Oids));
        var text = (await _db.RepertoireFiles.AsNoTracking().SingleAsync(f => f.RepertoireId == rep.Id)).PgnContent;
        Assert.Contains("{New.}", text);
        Assert.EndsWith(hidden, text);
        Assert.DoesNotContain("New hidden.", text);
    }

    [Fact]
    public async Task ReprocessRepertoires_LocalOnly_IncludesTheCachePath_NonChessableStaysVersionMark()
    {
        // „Aus Cache" heißt „ohne Chessable-Abruf" — der Linien-Cache gehört dazu, nur der Re-Fetch bleibt aus.
        // Ein Nicht-Chessable-Repertoire bekommt weiter nur den Versions-Mark, auch wenn es oids trägt.
        var user = await UserAsync();
        _db.ChessableCredentials.Add(new ChessableCredential { UserId = user.Id, EncryptedBearer = "x" });
        await _db.SaveChangesAsync();
        var modern = await SeedRepertoireAsync(user.Id, 0, "chessable-128648.pgn", pgn: ModernPgn);
        var upload = await SeedRepertoireAsync(user.Id, 0, "upload-with-oids.pgn", pgn: ModernPgn);
        var old = await SeedRepertoireAsync(user.Id, 0, "chessable-777.pgn", pgn: AltNoOidPgn);
        var stub = new StubCourseReimporter { ReturnId = 42 };
        var lines = new StubCachedLineSource();
        lines.Lines["10"] = CacheLine("10", "2. Nf3 {[%alt g1e2] Develops from the cache.} Nc6 3. Bb5 {The pin.} a6 *");

        var result = await ReprocessTestHelper.Build(_db, stub, lines).ReprocessRepertoiresAsync(user.Id, localOnly: true);

        Assert.Equal(2, result.Reprocessed);           // Cache + Versions-Mark
        Assert.Equal(1, result.RebuiltFromCache);
        Assert.Equal(0, result.Enqueued);
        Assert.Empty(stub.Calls);
        Assert.Single(lines.PgnCalls);                 // nur das Chessable-Repertoire fragt den Cache
        Assert.Contains("Develops from the cache.",
            (await _db.RepertoireFiles.AsNoTracking().SingleAsync(f => f.RepertoireId == modern.Id)).PgnContent);
        Assert.Equal(ModernPgn, (await _db.RepertoireFiles.AsNoTracking().SingleAsync(f => f.RepertoireId == upload.Id)).PgnContent);
        var versions = await _db.Repertoires.AsNoTracking().ToDictionaryAsync(r => r.Id, r => r.ImportVersion);
        Assert.Equal(ImportPipeline.CurrentVersion, versions[modern.Id]);
        Assert.Equal(ImportPipeline.CurrentVersion, versions[upload.Id]);
        Assert.Equal(0, versions[old.Id]);            // Re-Fetch-Fall, bei „Aus Cache" ausgelassen
    }

    [Fact]
    public async Task ReprocessRepertoires_ChessableAltButNoOid_EnqueuesRefetch_NotVersionMark()
    {
        // Regression: Chessable-Repertoire mit [%alt], aber OHNE [ChessableOid] darf NICHT als „modern"
        // durchgehen und versions-markiert werden — es muss re-gefetcht werden, damit die oids reinkommen.
        var user = new AppUser { Username = "u", PasswordHash = "h" };
        _db.AppUsers.Add(user);
        await _db.SaveChangesAsync();
        _db.ChessableCredentials.Add(new ChessableCredential { UserId = user.Id, EncryptedBearer = "x" });
        await _db.SaveChangesAsync();
        var rep = await SeedRepertoireAsync(user.Id, 0, "chessable-128648.pgn", pgn: AltNoOidPgn);
        var stub = new StubCourseReimporter { ReturnId = 777 };

        var result = await ReprocessTestHelper.Build(_db, stub).ReprocessRepertoiresAsync(user.Id);

        Assert.Equal(1, result.Enqueued);
        Assert.Equal(0, result.Reprocessed);          // NICHT versions-markiert
        var call = Assert.Single(stub.Calls);
        Assert.Equal("128648", call.Bid);
        Assert.Equal(rep.Id, call.TargetRepertoireId);
        // Version bleibt veraltet, bis der Re-Fetch das oid-tragende PGN eingespielt hat.
        Assert.Equal(0, (await _db.Repertoires.SingleAsync(r => r.Id == rep.Id)).ImportVersion);
    }

    [Fact]
    public async Task ReprocessRepertoires_Chessable_EnqueuesInPlaceRefetch_KeepsRepertoireId()
    {
        var user = new AppUser { Username = "u", PasswordHash = "h" };
        _db.AppUsers.Add(user);
        await _db.SaveChangesAsync();
        _db.ChessableCredentials.Add(new ChessableCredential { UserId = user.Id, EncryptedBearer = "x" });
        await _db.SaveChangesAsync();
        var rep = await SeedRepertoireAsync(user.Id, 0, fileName: null, courseId: "128648"); // CourseId-Weg
        var stub = new StubCourseReimporter { ReturnId = 555 };

        var result = await ReprocessTestHelper.Build(_db, stub).ReprocessRepertoiresAsync(user.Id);

        Assert.Equal(1, result.Enqueued);
        Assert.Equal(0, result.Reprocessed);
        var call = Assert.Single(stub.Calls);
        Assert.Equal("repertoire", call.Target);
        Assert.Equal("128648", call.Bid);
        Assert.Equal(rep.Id, call.TargetRepertoireId);  // in-place ins bestehende Repertoire
        // Version bleibt veraltet, bis der Hintergrund-Job das frische PGN eingespielt hat.
        var reloaded = await _db.Repertoires.SingleAsync(r => r.Id == rep.Id);
        Assert.Equal(0, reloaded.ImportVersion);
    }

    [Fact]
    public async Task ReprocessRepertoires_Chessable_NoBearerNotCached_MarksLocally_ClearsBanner()
    {
        // Kein Bearer des Owners UND nicht gecacht → nie automatisch holbar. Statt es (wie früher) bei
        // jedem „Aktualisieren" still zu überspringen und ewig im Banner hängen zu lassen, wird es als
        // aktuell markiert (Banner klärt; echter Re-Import erst nach Bearer-Hinterlegung).
        var user = new AppUser { Username = "u", PasswordHash = "h" };
        _db.AppUsers.Add(user);
        await _db.SaveChangesAsync();
        var rep = await SeedRepertoireAsync(user.Id, 0, "chessable-128648.pgn");
        var stub = new StubCourseReimporter { ReturnId = null }; // egal — es wird gar nicht erst eingereiht

        var result = await ReprocessTestHelper.Build(_db, stub).ReprocessRepertoiresAsync(user.Id);

        Assert.Equal(0, result.Enqueued);
        Assert.Empty(stub.Calls);                    // kein Enqueue-Versuch
        Assert.Equal(1, result.Reprocessed);         // stattdessen Versions-Mark
        Assert.Equal(ImportPipeline.CurrentVersion, (await _db.Repertoires.SingleAsync(r => r.Id == rep.Id)).ImportVersion);
    }

    [Fact]
    public async Task ReprocessRepertoires_Admin_NoBearerButCached_RefetchesFromCache()
    {
        // Genau der gemeldete Fall: ein Repertoire eines Users OHNE Bearer, dessen Kurs aber (von jemand
        // anderem) gecacht ist → Admin-Reprocess holt es OHNE Bearer aus dem Cache in-place.
        var user = new AppUser { Username = "u", PasswordHash = "h" };
        _db.AppUsers.Add(user);
        await _db.SaveChangesAsync();
        var rep = await SeedRepertoireAsync(user.Id, 0, fileName: null, courseId: "320357");
        var stub = new StubCourseReimporter { ReturnId = 777, CachedBids = new HashSet<string> { "320357" } };

        var result = await ReprocessTestHelper.Build(_db, stub).ReprocessRepertoiresAsync(user.Id, isAdmin: true);

        Assert.Equal(1, result.Enqueued);
        var call = Assert.Single(stub.Calls);
        Assert.Equal("320357", call.Bid);
        Assert.Equal(rep.Id, call.TargetRepertoireId);
        Assert.True(call.TrustOwnership);
        Assert.Equal(1, stub.GetCachedBidsCalls);            // genau EIN Batch-Abruf
        // Version bleibt veraltet, bis der Hintergrund-Job das frische PGN eingespielt hat.
        Assert.Equal(0, (await _db.Repertoires.SingleAsync(r => r.Id == rep.Id)).ImportVersion);
    }

    [Fact]
    public async Task ReprocessRepertoires_Admin_PassesTrustOwnership_AndBatchesCacheOnce()
    {
        // Repertoire-Reprocess nutzt jetzt denselben zentralen Pfad wie Kurse: Admin-Trust + 1 Batch-Cache-Abruf.
        var user = new AppUser { Username = "u", PasswordHash = "h" };
        _db.AppUsers.Add(user);
        await _db.SaveChangesAsync();
        await SeedRepertoireAsync(user.Id, 0, fileName: null, courseId: "111");
        await SeedRepertoireAsync(user.Id, 0, fileName: null, courseId: "222");
        // gecacht → im Admin-Reprocess auch ohne Bearer holbar (sonst würden beide nur versions-markiert)
        var stub = new StubCourseReimporter { ReturnId = 1, CachedBids = new HashSet<string> { "111", "222" } };

        await ReprocessTestHelper.Build(_db, stub).ReprocessRepertoiresAsync(user.Id, isAdmin: true);

        Assert.Equal(1, stub.GetCachedBidsCalls);              // genau EIN Batch-Abruf für beide
        Assert.Equal(2, stub.Calls.Count);
        Assert.All(stub.Calls, c => Assert.True(c.TrustOwnership));
    }

    // ===== Chessable-Platzhalter im gespeicherten PGN (Pipeline 22) =====

    private const string DirtyMoves = "2. Nf3 {see @@StartSquare@@Postny@@EndSquare@@} Nc6 3. Bb5 a6 *";

    [Fact]
    public async Task ReprocessCourses_UncachedLine_LosesPlaceholdersInStoredText()
    {
        var book = await SeedBookAsync("chessable-u7-81.pgn", 0,
            ChessableLine("001.001", "81", "2. Nf3 {Old.} Nc6 3. Bb5 a6 *") + ChessableLine("001.002", "82", DirtyMoves), "chessable");
        var lines = new StubCachedLineSource();
        lines.Lines["81"] = CacheLine("81", "2. Nf3 {New.} Nc6 3. Bb5 a6 *");

        await ReprocessTestHelper.Build(_db, cachedLines: lines).ReprocessCoursesAsync(UserId, isAdmin: false);

        var source = (await _db.BookSources.AsNoTracking().SingleAsync(s => s.Id == book.Id)).SourcePgn!;
        Assert.Contains("New.", source);
        Assert.Contains("{see (Postny)}", source);
        Assert.Contains(await _db.BookPuzzles.Select(p => p.MoveComments).ToListAsync(), c => c != null && c.Contains("see (Postny)"));
    }

    [Fact]
    public async Task ReprocessCourses_NothingCached_CleansPlaceholders_ButStaysStale()
    {
        var book = await SeedBookAsync("chessable-u7-83.pgn", 19, ChessableLine("001.001", "83", DirtyMoves), "chessable");

        var result = await ReprocessTestHelper.Build(_db, cachedLines: new StubCachedLineSource()).ReprocessCoursesAsync(UserId, isAdmin: false);

        Assert.Equal(1, result.Skipped);
        var after = await _db.Books.AsNoTracking().Include(b => b.Source).SingleAsync(b => b.Id == book.Id);
        Assert.Contains("{see (Postny)}", after.Source.SourcePgn);
        Assert.Equal(19, after.ImportVersion);          // der Cache-Weg versucht es weiter
        Assert.True(after.CacheMissAt >= after.UpdatedAt);
        Assert.Contains("see (Postny)", (await _db.BookPuzzles.SingleAsync(p => p.BookId == book.Id)).MoveComments);
    }

    [Fact]
    public async Task ReprocessCourses_LocalSource_CleansPlaceholders()
    {
        var book = await SeedBookAsync("upload.pgn", 0, ChessableLine("001.001", "84", DirtyMoves), null);

        await ReprocessTestHelper.Build(_db).ReprocessCoursesAsync(UserId, isAdmin: false);

        var after = await _db.Books.AsNoTracking().Include(b => b.Source).SingleAsync(b => b.Id == book.Id);
        Assert.Contains("{see (Postny)}", after.Source.SourcePgn);
        Assert.Equal(ImportPipeline.CurrentVersion, after.ImportVersion);
    }

    [Theory]
    [InlineData("chessable-4243.pgn", false)]   // Cache-Weg ohne Treffer: Text sauber, Version bleibt alt
    [InlineData("upload.pgn", true)]            // hochgeladenes PGN: Text sauber, Versions-Mark
    public async Task ReprocessRepertoires_NothingFromCache_CleansPlaceholders(string fileName, bool current)
    {
        var user = await UserAsync();
        var rep = await SeedRepertoireAsync(user.Id, 19, fileName, pgn: ChessableLine("001.001", "85", DirtyMoves));

        await ReprocessTestHelper.Build(_db, cachedLines: new StubCachedLineSource()).ReprocessRepertoiresAsync(user.Id);

        var f = await _db.RepertoireFiles.AsNoTracking().SingleAsync(x => x.RepertoireId == rep.Id);
        Assert.Contains("{see (Postny)}", f.PgnContent);
        Assert.Equal(System.Text.Encoding.UTF8.GetByteCount(f.PgnContent), f.FileSize);
        Assert.Equal(current ? ImportPipeline.CurrentVersion : 19,
            (await _db.Repertoires.AsNoTracking().SingleAsync(r => r.Id == rep.Id)).ImportVersion);
    }

    /// <summary>Wirft beim Speichern, sobald eine Datei des Repertoires <see cref="FailFor"/> geändert wurde.</summary>
    private sealed class FailingFileDbContext(DbContextOptions<AppDbContext> options) : AppDbContext(options)
    {
        public int? FailFor { get; set; }

        public override Task<int> SaveChangesAsync(bool acceptAllChangesOnSuccess, CancellationToken cancellationToken = default)
            => ChangeTracker.Entries<RepertoireFile>().Any(e => e.State == EntityState.Modified && e.Entity.RepertoireId == FailFor)
                ? throw new DbUpdateException("Datei weg (simuliert)")
                : base.SaveChangesAsync(acceptAllChangesOnSuccess, cancellationToken);
    }

    /// <summary>Führt einmalig etwas aus, sobald eine Repertoire-Datei geladen wird — ein anderer Weg schreibt dazwischen.</summary>
    private sealed class OnFileLoaded : Microsoft.EntityFrameworkCore.Diagnostics.IMaterializationInterceptor
    {
        public Action? Run { get; set; }

        public object InitializedInstance(Microsoft.EntityFrameworkCore.Diagnostics.MaterializationInterceptionData data, object entity)
        {
            if (entity is RepertoireFile && Run is { } run) { Run = null; run(); }
            return entity;
        }
    }

    private static Repertoire StaleRepertoire(int id, string fileName, string pgn) => new()
    {
        Id = id, UserId = UserId, Name = "Rep " + id, ImportVersion = 19,
        Files = [new RepertoireFile { FileName = fileName, PgnContent = pgn, FileSize = 1 }],
    };

    [Fact]
    public async Task ReprocessRepertoires_OneCleanupFails_OthersAreMarked_AndRefetchIsStillQueued()
    {
        await using var db = new FailingFileDbContext(new DbContextOptionsBuilder<AppDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        db.AppUsers.Add(new AppUser { Id = UserId, Username = "u", PasswordHash = "h" });
        db.ChessableCredentials.Add(new ChessableCredential { UserId = UserId, EncryptedBearer = "x" });
        db.Repertoires.AddRange(
            StaleRepertoire(1, "a.pgn", ChessableLine("001.001", "91", DirtyMoves)),
            StaleRepertoire(2, "b.pgn", ChessableLine("001.001", "92", DirtyMoves)),
            StaleRepertoire(3, "chessable-777.pgn", AltNoOidPgn));   // Re-Fetch-Kandidat
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        db.FailFor = 1;
        var stub = new StubCourseReimporter { ReturnId = 42 };

        var result = await ReprocessTestHelper.Build(db, stub).ReprocessRepertoiresAsync(UserId);

        Assert.Equal(1, result.Failed);
        Assert.Equal(1, result.Reprocessed);
        Assert.Equal(1, result.Enqueued);
        Assert.Single(stub.Calls);
        var reps = await db.Repertoires.AsNoTracking().Include(r => r.Files).ToDictionaryAsync(r => r.Id);
        Assert.Equal(19, reps[1].ImportVersion);
        Assert.Contains("@@StartSquare@@", reps[1].Files.Single().PgnContent);
        Assert.Equal(ImportPipeline.CurrentVersion, reps[2].ImportVersion);
        Assert.Contains("{see (Postny)}", reps[2].Files.Single().PgnContent);
    }

    [Fact]
    public async Task ReprocessRepertoires_WrittenDuringCleanup_StaysStale_NothingOverwritten()
    {
        var name = Guid.NewGuid().ToString();
        var root = new Microsoft.EntityFrameworkCore.Storage.InMemoryDatabaseRoot();   // der Interceptor trennt sonst die Speicher
        var hook = new OnFileLoaded();
        await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>()
            .UseInMemoryDatabase(name, root).AddInterceptors(hook).Options);
        db.AppUsers.Add(new AppUser { Id = UserId, Username = "u", PasswordHash = "h" });
        db.Repertoires.Add(StaleRepertoire(1, "a.pgn", ChessableLine("001.001", "93", DirtyMoves)));
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        hook.Run = () =>
        {
            using var other = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(name, root).Options);
            var rep = other.Repertoires.Include(r => r.Files).Single();
            rep.Files.Single().PgnContent += "neu";
            rep.UpdatedAt = rep.UpdatedAt.AddSeconds(1);
            other.SaveChanges();
        };

        var result = await ReprocessTestHelper.Build(db).ReprocessRepertoiresAsync(UserId);

        Assert.Null(hook.Run);
        Assert.Equal(1, result.Skipped);
        Assert.Equal(0, result.Reprocessed);
        var after = await db.Repertoires.AsNoTracking().Include(r => r.Files).SingleAsync();
        Assert.Equal(19, after.ImportVersion);
        Assert.EndsWith("neu", after.Files.Single().PgnContent);
    }
}
