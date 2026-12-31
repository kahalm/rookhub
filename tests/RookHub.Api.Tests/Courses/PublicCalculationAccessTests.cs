using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Controllers;
using RookHub.Api.Data;
using RookHub.Api.DTOs;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Courses;
using RookHub.Api.Controllers.Courses;
using RookHub.Api.DTOs.Courses;

namespace RookHub.Api.Tests.Courses;

/// <summary>
/// „Öffentlicher Kalkulations-Kurs": ein Kurz-Link (<c>/{slug}</c> bzw. <c>/{slug}/{kapitel}</c>) bringt
/// jemanden OHNE Konto direkt in den Kalkulations-Modus. Serverseitig gibt es dafür GENAU EINE Öffnung —
/// LESEND, und nur für ausdrücklich öffentlich freigegebene Bücher. Getestet wird:
/// <list type="bullet">
/// <item>die Slug-Auflösung liefert <c>isCalculation</c> (ohne das läuft der Link bei einem
/// Kalkulationsbuch in den Solver, der sofort „abgeschlossen" meldet — dessen Stellungen sind
/// Info-Linien und aus allen Quiz-Pools ausgeschlossen);</item>
/// <item>die Kapitel-Auflösung über den NAMEN (getrimmt/ohne Groß-Kleinschreibung), inkl. 404 und
/// dem Solver-Index-Kontrakt (<see cref="ChapterOrder"/>);</item>
/// <item>der anonyme Lesezugriff: privates Buch → 404, öffentliches → Stellungen, aber KEINE
/// Lösungszüge (<see cref="BookPuzzle.Moves"/>) und keine fremden Trainings-Werte.</item>
/// </list>
/// </summary>
public class PublicCalculationAccessTests : IDisposable
{
    private readonly AppDbContext _db;
    private readonly CourseService _course;
    private readonly CalculationService _calc;
    private readonly CalculationController _calcController;

    public PublicCalculationAccessTests()
    {
        var options = new DbContextOptionsBuilder<AppDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options;
        _db = new AppDbContext(options);
        _course = TestServices.Course(_db);
        _calc = new CalculationService(_db);
        _calcController = new CalculationController(_calc);
    }

    public void Dispose() => _db.Dispose();

    private async Task<Book> SeedBookAsync(bool isPublic = true, bool isCalculation = false, string? slug = null,
        bool forDaily = false, bool forRandom = false, bool forBlind = false)
    {
        var book = new Book
        {
            FileName = $"book-{Guid.NewGuid():N}.pgn",
            DisplayName = "Kalkulation",
            IsPublic = isPublic,
            IsCalculation = isCalculation,
            PublicSlug = slug,
            ForDaily = forDaily,
            ForRandom = forRandom,
            ForBlind = forBlind,
            CreatedAt = DateTime.UtcNow,
            UpdatedAt = DateTime.UtcNow,
            Source = new BookSource(),
        };
        _db.Books.Add(book);
        await _db.SaveChangesAsync();
        return book;
    }

    private async Task<BookPuzzle> SeedLineAsync(Book book, string round, string? chapter, bool infoOnly,
        string moves = "", int startPly = -1, string? comment = null)
    {
        var p = new BookPuzzle
        {
            LineId = $"{book.FileName}:{round}:{Guid.NewGuid():N}",
            BookFileName = book.FileName,
            BookId = book.Id,
            Round = round,
            Chapter = chapter,
            Fen = "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4",
            Moves = moves,
            StartPly = startPly,
            Comment = comment,
            IsInfoOnly = infoOnly,
            Title = $"Line {round}",
        };
        _db.BookPuzzles.Add(p);
        await _db.SaveChangesAsync();
        return p;
    }

    // ---------------------------------------------------------------- Slug → { bookId, isCalculation }

    [Fact]
    public async Task ResolvePublicSlug_ReportsIsCalculation_ForCalculationBook()
    {
        var book = await SeedBookAsync(isCalculation: true, slug: "noel");

        var target = await _course.ResolvePublicSlugAsync("NOEL");

        Assert.NotNull(target);
        Assert.Equal(book.Id, target!.BookId);
        Assert.True(target.IsCalculation);
    }

    [Fact]
    public async Task ResolvePublicSlug_ReportsNotCalculation_ForOrdinaryCourse()
    {
        var book = await SeedBookAsync(isCalculation: false, slug: "mate1");

        var target = await _course.ResolvePublicSlugAsync("mate1");

        Assert.NotNull(target);
        Assert.Equal(book.Id, target!.BookId);
        Assert.False(target.IsCalculation);
    }

    // ------------------------------------------- Slug + Kapitel → { …, chapter, chapterIndex }

    [Fact]
    public async Task ResolveChapter_ReturnsSolverIndex_ForQuizChapter()
    {
        var book = await SeedBookAsync(slug: "kurs");
        // Reines Info-Kapitel VORNE: es belegt im Solver keinen Index (ChapterOrder), sonst wäre
        // jedes folgende Kapitel um eins verschoben.
        await SeedLineAsync(book, "1", "Intro", infoOnly: true);
        await SeedLineAsync(book, "2", "KW45", infoOnly: false);
        await SeedLineAsync(book, "3", "KW46", infoOnly: false);

        var kw45 = await _course.ResolvePublicSlugChapterAsync("kurs", "KW45");
        var kw46 = await _course.ResolvePublicSlugChapterAsync("kurs", "KW46");

        Assert.Equal(0, kw45!.ChapterIndex);
        Assert.Equal("KW45", kw45.Chapter);
        Assert.Equal(1, kw46!.ChapterIndex);
        Assert.Equal(book.Id, kw46.BookId);
        Assert.False(kw46.IsCalculation);
    }

    [Fact]
    public async Task ResolveChapter_IgnoresCaseAndSurroundingWhitespace()
    {
        var book = await SeedBookAsync(slug: "kurs");
        await SeedLineAsync(book, "1", "KW46", infoOnly: false);

        foreach (var typed in new[] { "kw46", "KW46", " Kw46 " })
        {
            var res = await _course.ResolvePublicSlugChapterAsync("kurs", typed);
            Assert.NotNull(res);
            // Zurück kommt die Schreibweise aus dem BUCH, nicht die aus der URL.
            Assert.Equal("KW46", res!.Chapter);
            Assert.Equal(0, res.ChapterIndex);
        }
    }

    [Fact]
    public async Task ResolveChapter_UnknownChapter_ReturnsNull()
    {
        var book = await SeedBookAsync(slug: "kurs");
        await SeedLineAsync(book, "1", "KW46", infoOnly: false);

        Assert.Null(await _course.ResolvePublicSlugChapterAsync("kurs", "KW99"));
    }

    [Fact]
    public async Task ResolveChapter_UnknownSlug_ReturnsNull()
    {
        var book = await SeedBookAsync(isPublic: false, slug: "hidden");
        await SeedLineAsync(book, "1", "KW46", infoOnly: false);

        Assert.Null(await _course.ResolvePublicSlugChapterAsync("hidden", "KW46"));   // nicht öffentlich
        Assert.Null(await _course.ResolvePublicSlugChapterAsync("nope", "KW46"));     // unbekannter Alias
    }

    [Fact]
    public async Task ResolveChapter_CalculationBook_HasNoSolverIndex()
    {
        // Kalkulationsbuch: ALLE Stellungen sind Info-Linien — der Kapitel-Filter läuft dort über den NAMEN.
        var book = await SeedBookAsync(isCalculation: true, slug: "noel");
        await SeedLineAsync(book, "1", "KW46", infoOnly: true);

        var res = await _course.ResolvePublicSlugChapterAsync("noel", "kw46");

        Assert.NotNull(res);
        Assert.Equal(book.Id, res!.BookId);
        Assert.True(res.IsCalculation);
        Assert.Equal("KW46", res.Chapter);
        Assert.Null(res.ChapterIndex);
    }

    [Fact]
    public async Task ResolveChapter_InfoOnlyChapter_ResolvesWithoutSolverIndex()
    {
        var book = await SeedBookAsync(slug: "kurs");
        await SeedLineAsync(book, "1", "Intro", infoOnly: true);
        await SeedLineAsync(book, "2", "KW46", infoOnly: false);

        var res = await _course.ResolvePublicSlugChapterAsync("kurs", "intro");

        Assert.NotNull(res);
        Assert.Equal("Intro", res!.Chapter);
        Assert.Null(res.ChapterIndex);   // im Solver nicht startbar
    }

    // ---------------------------------------------------- anonymer Lesezugriff auf die Stellungen

    [Fact]
    public async Task GetPublicBook_Throws_ForPrivateBook()
    {
        var book = await SeedBookAsync(isPublic: false, isCalculation: true);
        await SeedLineAsync(book, "1", "KW46", infoOnly: true);

        await Assert.ThrowsAsync<NotFoundException>(() => _calc.GetPublicBookAsync(book.Id));
    }

    [Fact]
    public async Task GetPublicBook_Controller_Returns404_ForPrivateBook()
    {
        var book = await SeedBookAsync(isPublic: false, isCalculation: true);
        await SeedLineAsync(book, "1", "KW46", infoOnly: true);

        var res = await DomainHttp.ResultAsync(async () =>
            (await _calcController.GetPublicBook(book.Id, CancellationToken.None)).Result);

        DomainHttp.AssertError(res, 404, "Book not found.");
    }

    [Fact]
    public async Task GetPublicBook_Throws_ForMissingBook()
        => await Assert.ThrowsAsync<NotFoundException>(() => _calc.GetPublicBookAsync(9999));

    [Fact]
    public async Task GetPublicBook_ReturnsPositions_ForPublicCalculationBook()
    {
        var book = await SeedBookAsync(isCalculation: true, slug: "noel");
        await SeedLineAsync(book, "2", "KW46", infoOnly: true, comment: "Weiß am Zug");
        await SeedLineAsync(book, "1", "KW45", infoOnly: true);

        var dto = await _calc.GetPublicBookAsync(book.Id);

        Assert.Equal(book.Id, dto.BookId);
        Assert.True(dto.IsCalculation);
        Assert.Equal(2, dto.Positions.Count);
        Assert.Equal(new[] { "1", "2" }, dto.Positions.Select(p => p.Round));   // Lesereihenfolge Round→Id
        Assert.Equal("KW46", dto.Positions[1].Chapter);
        Assert.Equal("Weiß am Zug", dto.Positions[1].Comment);
        Assert.All(dto.Positions, p => Assert.False(string.IsNullOrWhiteSpace(p.Fen)));
    }

    [Fact]
    public async Task GetPublicBook_NeverShipsSolutionMoves_OnlySetupUpToStartPly()
    {
        var book = await SeedBookAsync(isCalculation: true);
        // Reine Stellung (Kalkulationsbuch-Muster): Züge gespeichert, aber kein Trainingsstart.
        await SeedLineAsync(book, "1", "KW46", infoOnly: true, moves: "e2e4 e7e5 g1f3", startPly: -1);
        // Puzzle-Linie mit Trainingsstart mitten in der Partie: Vorlauf ja, Lösung nein.
        await SeedLineAsync(book, "2", "KW46", infoOnly: true, moves: "d2d4 d7d5 c2c4 e7e6", startPly: 1);

        var dto = await _calc.GetPublicBookAsync(book.Id);

        Assert.Equal(string.Empty, dto.Positions[0].SetupMoves);          // StartPly < 0 ⇒ gar keine Züge
        Assert.Equal("d2d4 d7d5", dto.Positions[1].SetupMoves);           // 0..StartPly, nicht weiter

        // Und in der SERIALISIERTEN Antwort taucht kein Lösungszug auf.
        var json = JsonSerializer.Serialize(dto, new JsonSerializerOptions { PropertyNamingPolicy = JsonNamingPolicy.CamelCase });
        Assert.DoesNotContain("e2e4", json);
        Assert.DoesNotContain("g1f3", json);
        Assert.DoesNotContain("c2c4", json);
        Assert.DoesNotContain("e7e6", json);
    }

    [Fact]
    public void CalcPublicPositionDto_HasNoMovesProperty()
    {
        // Der Architektur-Vertrag des Kalkulations-Modus: BookPuzzle.Moves hat im anonymen DTO
        // keine Entsprechung — es gibt nichts, worüber die Lösung versehentlich durchrutschen könnte.
        var names = typeof(CalcPublicPositionDto).GetProperties().Select(p => p.Name).ToList();
        Assert.DoesNotContain("Moves", names);
        Assert.DoesNotContain("StartPly", names);
        Assert.Contains("SetupMoves", names);
    }

    [Fact]
    public async Task GetPublicBook_ShipsNoForeignTrainingValues()
    {
        var book = await SeedBookAsync(isCalculation: true);
        var line = await SeedLineAsync(book, "1", "KW46", infoOnly: true);
        var user = new AppUser { Username = "other", PasswordHash = "x", CreatedAt = DateTime.UtcNow };
        _db.AppUsers.Add(user);
        await _db.SaveChangesAsync();
        _db.CalculationTrees.Add(new CalculationTree
        {
            UserId = user.Id,
            BookId = book.Id,
            BookPuzzleId = line.Id,
            TreeJson = "{\"secretIdea\":\"Turmopfer\"}",
            ChosenSan = "Rxh7",
            ChosenUci = "h1h7",
            SecondsSpent = 4711,
            Grade = 4,
            CreatedAt = DateTime.UtcNow,
            UpdatedAt = DateTime.UtcNow,
        });
        await _db.SaveChangesAsync();

        var dto = await _calc.GetPublicBookAsync(book.Id);
        var json = JsonSerializer.Serialize(dto, new JsonSerializerOptions { PropertyNamingPolicy = JsonNamingPolicy.CamelCase });

        Assert.DoesNotContain("Turmopfer", json);
        Assert.DoesNotContain("Rxh7", json);
        Assert.DoesNotContain("4711", json);
        foreach (var leak in new[] { "treeJson", "chosenSan", "chosenUci", "secondsSpent", "grade", "points", "hasTree" })
            Assert.DoesNotContain(leak, json);
    }

    // ------------------------------------------------ das Tor: NUR ausdrücklich öffentlich freigegeben

    [Theory]
    [InlineData(true, false, false)]
    [InlineData(false, true, false)]
    [InlineData(false, false, true)]
    public async Task GetPublicBook_Throws_ForPoolFlaggedButNotPublicBook(bool forDaily, bool forRandom, bool forBlind)
    {
        // Persönlicher Import, den ein Admin in einen offenen Pool gelegt hat: die Pool-Flags öffnen
        // EINZELNE Puzzles/Zufallsziehungen (siehe BookAccess), NICHT den strukturierten Kurs. Der
        // Einstieg /{slug} verlangt IsPublic — also verlangt der Inhalt es auch.
        var book = await SeedBookAsync(isPublic: false, isCalculation: true,
            forDaily: forDaily, forRandom: forRandom, forBlind: forBlind);
        await SeedLineAsync(book, "1", "KW46", infoOnly: true, comment: "geheime Hausaufgabe");

        await Assert.ThrowsAsync<NotFoundException>(() => _calc.GetPublicBookAsync(book.Id));
        DomainHttp.AssertError(await DomainHttp.ResultAsync(async () =>
            (await _calcController.GetPublicBook(book.Id, CancellationToken.None)).Result), 404, "Book not found.");
    }

    [Fact]
    public async Task GetPublicBook_Works_ForPublicBook_EvenWithoutPoolFlags()
    {
        // Gegenprobe zum Theory oben: das Tor ist IsPublic, nicht die Pool-Mitgliedschaft.
        var book = await SeedBookAsync(isPublic: true, isCalculation: true, slug: "noel");
        await SeedLineAsync(book, "1", "KW46", infoOnly: true);

        var dto = await _calc.GetPublicBookAsync(book.Id);

        Assert.Equal(book.Id, dto.BookId);
        Assert.Single(dto.Positions);
    }

    // ---------------------------- Nachbar-Endpoint: der SOLVER-Pfad liefert Kalkulationsbücher nicht

    [Fact]
    public async Task GetPublicCoursePuzzles_Throws_ForPublicCalculationBook()
    {
        // Genau die Konstellation, die ein öffentlicher Kalkulations-Kurs BRAUCHT: ohne IsPublic
        // löst /{slug} nicht auf. Dasselbe Flag ist das einzige Tor des anonymen Solver-Endpoints —
        // der reicht über BookPuzzleService.MapToDto die volle Zugfolge durch.
        var book = await SeedBookAsync(isCalculation: true, slug: "noel");
        await SeedLineAsync(book, "1", "KW46", infoOnly: true, moves: "e1g1 g8f6 d2d4 e5d4");

        await Assert.ThrowsAsync<NotFoundException>(() => _course.GetPublicCoursePuzzlesAsync(book.Id));
        await Assert.ThrowsAsync<NotFoundException>(
            () => _course.GetPublicCoursePuzzlesAsync(book.Id, skip: 0, take: 1));
    }

    [Fact]
    public async Task GetPublicCoursePuzzles_StillShipsMoves_ForOrdinaryPublicCourse()
    {
        // Keine Regression: ein normaler öffentlicher Kurs ist ein Solver-Kurs und liefert weiter Züge.
        var book = await SeedBookAsync(isCalculation: false, slug: "mate1");
        await SeedLineAsync(book, "1", "KW46", infoOnly: false, moves: "e1g1 g8f6 d2d4 e5d4");

        var puzzles = await _course.GetPublicCoursePuzzlesAsync(book.Id);

        Assert.Single(puzzles);
        Assert.Equal("e1g1 g8f6 d2d4 e5d4", puzzles[0].Moves);
    }

    [Fact]
    public async Task GetAllPuzzles_Throws_ForCalculationBook()
    {
        // Offline-Export: derselbe MapToDto-Pfad. „Öffentlich" heißt Kurs-Zugriff für JEDEN
        // angemeldeten Nutzer (CourseAccess) — der Voll-Export wäre die Lösung.
        var book = await SeedBookAsync(isCalculation: true, slug: "noel");
        await SeedLineAsync(book, "1", "KW46", infoOnly: true, moves: "e1g1 g8f6 d2d4 e5d4");

        await Assert.ThrowsAsync<NotFoundException>(
            () => _course.GetAllPuzzlesAsync(userId: 42, book.Id, isAdmin: false));
        await Assert.ThrowsAsync<NotFoundException>(
            () => _course.GetAllPuzzlesAsync(userId: 1, book.Id, isAdmin: true));
    }

    [Fact]
    public async Task GetAllPuzzles_StillShipsMoves_ForOrdinaryCourse()
    {
        var book = await SeedBookAsync(isCalculation: false, slug: "mate1");
        await SeedLineAsync(book, "1", "KW46", infoOnly: false, moves: "e1g1 g8f6");

        var puzzles = await _course.GetAllPuzzlesAsync(userId: 42, book.Id, isAdmin: false);

        Assert.Single(puzzles);
        Assert.Equal("e1g1 g8f6", puzzles[0].Moves);
    }

    [Fact]
    public async Task GetById_WithholdsSolution_ForCalculationBook()
    {
        // Delta-Review 2026-08-09: GET /api/book-puzzles/{id} ist bewusst anonym + ungegatet
        // (Teilen/OG/Daily/Bot). Für ein Kalkulationsbuch war es aber der FÜNFTE, übersehene Weg
        // an der Invariante „die Lösung verlässt den Server nie" vorbei: die anonyme /public-Ansicht
        // liefert je Stellung die BookPuzzle-Id, mit der man hier die vollen Züge zog.
        var book = await SeedBookAsync(isCalculation: true, slug: "noel");
        var line = await SeedLineAsync(book, "1", "KW46", infoOnly: false,
            moves: "e2e4 e7e5 g1f3 b8c6", startPly: 0, comment: "Rechnen!");
        var puzzles = new BookPuzzleService(_db, NullLogger<BookPuzzleService>.Instance, new NoOpTaskQueue());

        var dto = await puzzles.GetByIdAsync(line.Id);

        Assert.NotNull(dto);                              // Endpunkt bleibt NUTZBAR (OG/Teilen)
        Assert.Equal("", dto!.Moves);                     // aber OHNE Lösung
        Assert.Null(dto.MoveComments);
        Assert.Null(dto.MoveShapes);
        Assert.Null(dto.AltMoves);
        Assert.Equal(line.Fen, dto.Fen);                  // Stellung + Metadaten weiterhin da
    }

    [Fact]
    public async Task GetById_KeepsSolution_ForOrdinaryBook()
    {
        // Gegenprobe: an einem normalen (Nicht-Kalkulations-)Buch bleibt die Zugfolge erhalten —
        // sonst bräche das Teilen/Nachspielen echter Puzzles.
        var book = await SeedBookAsync(isCalculation: false, slug: "mate1");
        var line = await SeedLineAsync(book, "1", null, infoOnly: false, moves: "e2e4 e7e5", startPly: 0);
        var puzzles = new BookPuzzleService(_db, NullLogger<BookPuzzleService>.Instance, new NoOpTaskQueue());

        var dto = await puzzles.GetByIdAsync(line.Id);

        Assert.Equal("e2e4 e7e5", dto!.Moves);
    }

    [Fact]
    public async Task NextAndRandomInBook_Throw_ForCalculationBook()
    {
        // Das anonyme Buch-Durchlaufen hängt am selben BookAccess-Tor wie der öffentliche
        // Kurs-Endpoint: ohne Sperre bliebe dieselbe Lücke offen, nur eine Linie nach der anderen.
        var book = await SeedBookAsync(isCalculation: true, slug: "noel");
        var first = await SeedLineAsync(book, "1", "KW46", infoOnly: true, moves: "e1g1 g8f6 d2d4 e5d4");
        await SeedLineAsync(book, "2", "KW46", infoOnly: true, moves: "d2d4 d7d5");
        var puzzles = new BookPuzzleService(_db, NullLogger<BookPuzzleService>.Instance, new NoOpTaskQueue());

        await Assert.ThrowsAsync<KeyNotFoundException>(() => puzzles.GetNextInBookAsync(first.Id));
        await Assert.ThrowsAsync<KeyNotFoundException>(() => puzzles.GetRandomInBookAsync(first.Id));
    }

    [Fact]
    public async Task NextInBook_StillWorks_ForOrdinaryPublicBook()
    {
        var book = await SeedBookAsync(isCalculation: false);
        var first = await SeedLineAsync(book, "1", "KW46", infoOnly: false, moves: "e1g1 g8f6");
        var second = await SeedLineAsync(book, "2", "KW46", infoOnly: false, moves: "d2d4 d7d5");
        var puzzles = new BookPuzzleService(_db, NullLogger<BookPuzzleService>.Instance, new NoOpTaskQueue());

        var next = await puzzles.GetNextInBookAsync(first.Id);

        Assert.Equal(second.Id, next.Id);
        Assert.Equal("d2d4 d7d5", next.Moves);
    }

    // ------------- Kurs-PGN, „Kurs → Repertoire", Kurs-/next und random?bookId= (Codereview 2026-09-29, A7-001)

    [Fact]
    public async Task GetBookPgn_Throws_ForCalculationBook_EvenForAdmin()
    {
        // GET /api/courses/{id}/pgn lieferte Book.SourcePgn verbatim: alle Wochen, auch die erst
        // künftig freigegebenen, bei PGN-Importen samt Lösungszügen — an jedes Konto, das den Kurs
        // sehen darf (IsPublic = jedes angemeldete). Die Geschwister chapter-pgn/lines/{id}/pgn
        // sperrten schon, auch für Admins.
        var book = await SeedBookAsync(isCalculation: true, slug: "noel");
        book.Source.SourcePgn = "[Round \"1\"]\n[FEN \"8/8/8/8/8/8/8/K6k w - - 0 1\"]\n\n1. Ka2 *\n";
        await _db.SaveChangesAsync();
        await SeedLineAsync(book, "1", "KW46", infoOnly: true, moves: "a1a2");

        await Assert.ThrowsAsync<NotFoundException>(
            () => new CoursePgnExportService(_db).GetBookPgnAsync(userId: 42, book.Id, isAdmin: false));
        await Assert.ThrowsAsync<NotFoundException>(
            () => new CoursePgnExportService(_db).GetBookPgnAsync(userId: 1, book.Id, isAdmin: true));
    }

    [Fact]
    public async Task GetBookPgn_StillWorks_ForOrdinaryCourse()
    {
        var book = await SeedBookAsync(isCalculation: false, slug: "mate1");
        await SeedLineAsync(book, "1", "KW46", infoOnly: false, moves: "e1g1 g8f6", startPly: 0);

        var (pgn, fileName) = await new CoursePgnExportService(_db).GetBookPgnAsync(userId: 42, book.Id, isAdmin: false);

        Assert.False(string.IsNullOrWhiteSpace(pgn));
        Assert.EndsWith(".pgn", fileName);
    }

    [Fact]
    public async Task ConvertToRepertoire_Throws_ForCalculationBook_AndKeepsTheBook()
    {
        // „In Repertoire umwandeln" holt das Kurs-PGN über GetBookPgnAsync — ohne Sperre eine
        // durchklickbare Kopie aller Wochen. Beim EIGENEN Kalkulationsbuch hätte das „Verschieben"
        // obendrein die Serie gelöscht; die Sperre greift vor dem Anlegen und vor dem Löschen.
        var book = await SeedBookAsync(isCalculation: true, slug: "noel");
        book.OwnerUserId = 42;
        await _db.SaveChangesAsync();
        await SeedLineAsync(book, "1", "KW46", infoOnly: true, moves: "e1g1 g8f6");
        var conversion = TestServices.Conversion(_db, courses: _course);

        await Assert.ThrowsAsync<NotFoundException>(
            () => conversion.ConvertCourseToRepertoireAsync(userId: 42, book.Id, isAdmin: false));

        Assert.True(await _db.Books.AnyAsync(b => b.Id == book.Id));
        Assert.False(await _db.Repertoires.AnyAsync());
    }

    [Fact]
    public async Task CourseNext_Throws_ForCalculationBook_WithQuizLines()
    {
        // Ein normaler Kurs, per PUT .../calculation umgeschaltet, behält seine Quiz-Linien
        // (SetCalculationAsync verändert keine Linien) — /next reichte deren Züge über MapToDto durch.
        var book = await SeedBookAsync(isCalculation: true, slug: "noel");
        await SeedLineAsync(book, "1", "KW46", infoOnly: false, moves: "e1g1 g8f6 d2d4 e5d4", startPly: 0);

        await Assert.ThrowsAsync<NotFoundException>(
            () => _course.GetNextAsync(userId: 42, book.Id, "sequential", null, null, isAdmin: false));
        await Assert.ThrowsAsync<NotFoundException>(
            () => _course.GetNextAsync(userId: 42, book.Id, "random", null, null, isAdmin: false));
        // Kein Nebeneffekt vor der Sperre (kein CourseProgress angelegt).
        Assert.False(await _db.CourseProgresses.AnyAsync(cp => cp.BookId == book.Id));
    }

    [Fact]
    public async Task CourseNext_StillShipsMoves_ForOrdinaryCourse()
    {
        var book = await SeedBookAsync(isCalculation: false, slug: "mate1");
        await SeedLineAsync(book, "1", "KW46", infoOnly: false, moves: "e1g1 g8f6", startPly: 0);

        var next = await _course.GetNextAsync(userId: 42, book.Id, "sequential", null, null, isAdmin: false);

        Assert.Equal("e1g1 g8f6", next.Puzzle!.Moves);
    }

    [Fact]
    public async Task RandomWithBookId_Throws_ForCalculationBook()
    {
        // GET /api/book-puzzles/random?bookId= ist anonym und hängt am BookAccess-Tor (IsPublic
        // öffnet es) — wie next/random-in-book ein Solver-Weg, der die Züge mitliefert.
        var book = await SeedBookAsync(isCalculation: true, slug: "noel");
        await SeedLineAsync(book, "1", "KW46", infoOnly: false, moves: "e1g1 g8f6", startPly: 0);
        var puzzles = new BookPuzzleService(_db, NullLogger<BookPuzzleService>.Instance, new NoOpTaskQueue());

        await Assert.ThrowsAsync<KeyNotFoundException>(() => puzzles.GetRandomAsync("random", null, book.Id));
        await Assert.ThrowsAsync<KeyNotFoundException>(
            () => puzzles.GetRandomAsync("random", null, book.Id, userId: 1, isAdmin: true));
    }

    [Fact]
    public async Task RandomWithBookId_StillWorks_ForOrdinaryPublicBook()
    {
        var book = await SeedBookAsync(isCalculation: false, slug: "mate1");
        var line = await SeedLineAsync(book, "1", "KW46", infoOnly: false, moves: "e1g1 g8f6", startPly: 0);
        var puzzles = new BookPuzzleService(_db, NullLogger<BookPuzzleService>.Instance, new NoOpTaskQueue());

        var dto = await puzzles.GetRandomAsync("random", null, book.Id);

        Assert.Equal(line.Id, dto.Id);
        Assert.Equal("e1g1 g8f6", dto.Moves);
    }

    /// <summary>JEDES Feld des Puzzle-DTOs muss hier eingeordnet sein: entweder verrät es die Lösung nicht (Liste) oder es ist bei
    /// einem Kalkulationsbuch leer. Ein neues Feld macht den Test rot, bis jemand entscheidet.</summary>
    [Fact]
    public async Task GetById_KalkulationsBuch_keinFeldTraegtDieLoesung()
    {
        var book = await SeedBookAsync(isCalculation: true, slug: "noel");
        var line = await SeedLineAsync(book, "1", "KW46", infoOnly: false, moves: "e2e4 e7e5 g1f3 b8c6", startPly: 0, comment: "Rechnen!");
        line.MoveComments = """{"0":"stark"}""";
        line.MoveShapes = """{"0":[{"o":"d8"}]}""";
        line.AltMoves = """{"1":["d7d5"]}""";
        line.Quiz = """{"type":"choice"}""";
        line.HintsJson = """{"de":["Motiv","Figur","Dame nach h8"]}""";
        line.Why = PersonalTacticsWhy.Serialize(new BookPuzzleWhyDto { Ply = 4, White = true, Reason = "missedTactic", Match = "strict" });
        await _db.SaveChangesAsync();

        // was der Rechnende sehen darf: Stellung, Beschriftung, Herkunft, Verwaltung
        var harmless = new HashSet<string>
        {
            nameof(BookPuzzleDto.Id), nameof(BookPuzzleDto.StartToken), nameof(BookPuzzleDto.LineId), nameof(BookPuzzleDto.BookFileName),
            nameof(BookPuzzleDto.BookTitle), nameof(BookPuzzleDto.Round), nameof(BookPuzzleDto.Fen), nameof(BookPuzzleDto.StartPly),
            nameof(BookPuzzleDto.Title), nameof(BookPuzzleDto.Chapter), nameof(BookPuzzleDto.Comment), nameof(BookPuzzleDto.Difficulty),
            nameof(BookPuzzleDto.BookRating), nameof(BookPuzzleDto.Tags), nameof(BookPuzzleDto.HintsFlagged), nameof(BookPuzzleDto.IsInfoOnly),
            nameof(BookPuzzleDto.SourceGame), nameof(BookPuzzleDto.TitleLabel), nameof(BookPuzzleDto.ChapterLabel),
            nameof(BookPuzzleDto.CommentLanguage), nameof(BookPuzzleDto.CommentLanguages), nameof(BookPuzzleDto.CommentMachine),
            "NeedsShareLink", nameof(BookPuzzleDto.CanBrowseBook),
        };
        var full = BookPuzzleService.MapToDto(line);
        var dto = (await new BookPuzzleService(_db, NullLogger<BookPuzzleService>.Instance, new NoOpTaskQueue()).GetByIdAsync(line.Id))!;
        foreach (var field in typeof(BookPuzzleDto).GetProperties().Where(p => !harmless.Contains(p.Name)))
        {
            Assert.False(Empty(field.GetValue(full)), $"{field.Name}: der Test muss dieses Feld füllen");
            Assert.True(Empty(field.GetValue(dto)), $"{field.Name} gehört zur Lösung und darf nicht ausgeliefert werden");
        }

        static bool Empty(object? v) => v is null or "";
    }

    /// <summary>Eine Aufgabe aus einer Woche, deren Termin noch kommt, gibt es auch einzeln erst mit der Freigabe — außer für Besitzer,
    /// Admin und (ab der Vorschau) Tester. Dieselbe Regel wie in Kapitelliste und Kalkulations-Modus.</summary>
    [Fact]
    public async Task SinglePuzzle_OfAWeekNotYetPublished_IsOnlyVisibleToOwnerAdminAndTesters()
    {
        var book = await SeedBookAsync(isCalculation: true);
        book.OwnerUserId = 41;
        var open = await SeedLineAsync(book, "1", "Woche 1", infoOnly: true);
        var locked = await SeedLineAsync(book, "2", " Woche 2 ", infoOnly: true);
        _db.CalcEditions.Add(new CalcEdition
            { BookId = book.Id, Chapter = "Woche 2", PublishAt = DateTime.UtcNow.AddDays(3), TesterPreviewAt = DateTime.UtcNow.AddDays(-1) });
        _db.CalcSeriesMembers.Add(new CalcSeriesMember { BookId = book.Id, UserId = 42, IsTester = true });
        await _db.SaveChangesAsync();
        var puzzles = new BookPuzzleService(_db, NullLogger<BookPuzzleService>.Instance, new NoOpTaskQueue());

        Assert.NotNull(await puzzles.GetByIdAsync(open.Id));
        Assert.Null(await puzzles.GetByIdAsync(locked.Id));
        Assert.Null(await puzzles.GetByIdAsync(locked.Id, userId: 43));
        await Assert.ThrowsAsync<KeyNotFoundException>(() => puzzles.RequireVisibleAsync(locked.Id, 43, false));
        Assert.NotNull(await puzzles.GetByIdAsync(locked.Id, userId: 41));
        Assert.NotNull(await puzzles.GetByIdAsync(locked.Id, userId: 42));
        Assert.NotNull(await puzzles.GetByIdAsync(locked.Id, userId: 43, isAdmin: true));

        (await _db.CalcEditions.SingleAsync()).PublishAt = DateTime.UtcNow.AddMinutes(-1);
        await _db.SaveChangesAsync();
        Assert.NotNull(await puzzles.GetByIdAsync(locked.Id));
    }
}
