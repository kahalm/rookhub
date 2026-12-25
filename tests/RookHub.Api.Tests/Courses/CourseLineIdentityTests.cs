using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Courses;
using RookHub.Api.Services.Repertoires;

namespace RookHub.Api.Tests.Courses;

/// <summary>
/// Linien von Kursen anderer Lernseiten an Lektion und Inhalt erkennen (<see cref="CourseLineIdentity"/>) — hier alles NEBEN dem
/// erneuten Holen selbst (<c>ExternalCourseImportCourseTargetTests</c>): PGN-Export, dieselbe Datei noch einmal über den
/// gewöhnlichen Import, Neu-Aufbereitung ohne Kennungen, Linien mehrerer Lektionen.
/// </summary>
public class CourseLineIdentityTests : IDisposable
{
    private const int UserId = 991741;
    private const string LineA = "1. e4 e5 2. Nf3 Nc6 3. Bb5", LineB = "1. d4 d5 2. c4 e6 3. Nc3", LineNew = "1. Nf3 d5 2. g3 Nf6 3. Bg2",
        LineC = "1. c4 e5 2. Nc3 Nf6 3. g3";

    private readonly AppDbContext _db;
    private readonly ExternalCourseImportService _external;
    private readonly CoursePgnExportService _export;

    public CourseLineIdentityTests()
    {
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        _external = new ExternalCourseImportService(_db, TestServices.Repertoire(_db, new MemoryCache(new MemoryCacheOptions())),
            new PgnImportService(_db));
        _export = new CoursePgnExportService(_db);
        _db.AppUsers.Add(new AppUser { Id = UserId, Username = "line-id", PasswordHash = "h" });
        _db.SaveChanges();
    }

    public void Dispose() => _db.Dispose();

    private static string Lesson(int n) => $"0b5c4d1e-3333-4f9b-9a51-{n:d12}";

    /// <summary>Partie wie von RepCheck; <paramref name="order"/> = Stelle im Kurs (neue Form), ohne sie die alte Form,
    /// <paramref name="lesson"/> 0 = ohne Lektionskennung. Der Kommentar steht nur im Roh-PGN, nicht in einer rekonstruierten Linie.</summary>
    private static string Game(int lesson, string round, string title, string moves, string? order = null, string chapter = "Kapitel 1", int[]? alsoIn = null)
        => $"[Event \"Kurs\"]\n[Round \"{round}\"]\n" + (order is null ? "" : $"[ChesslyOrder \"{order}\"]\n")
            + $"[White \"{title}\"]\n[Black \"{chapter}\"]\n[Result \"*\"]\n"
            + (lesson == 0 ? "" : $"[ChesslyLessonId \"{Lesson(lesson)}\"]\n"
                + (alsoIn is null ? "" : $"[ChesslyAlsoIn \"{string.Join(' ', alsoIn.Select(Lesson))}\"]\n") + "[ChesslyLine \"1\"]\n")
            + $"[FEN \"{PgnImportService.StartPositionFen}\"]\n\n{moves} (3. a3) *";

    private async Task<ExternalCourseImportResultDto> FetchAsync(string source, params string[] games)
    {
        var res = await _external.ImportAsync(UserId, new ExternalCourseImportInputDto
        {
            Source = source, CourseId = "kurs-1", CourseName = "Kurs", Kind = "tactics", Target = "course", Pgn = string.Join("\n\n", games) + "\n",
        });
        _db.ChangeTracker.Clear();
        return res;
    }

    private Task<List<BookPuzzle>> LinesAsync(int bookId)
        => _db.BookPuzzles.AsNoTracking().Where(p => p.BookId == bookId).OrderBy(p => p.Round).ThenBy(p => p.Id).ToListAsync();

    private async Task<Dictionary<string, int>> IdsAsync(int bookId) => (await LinesAsync(bookId)).ToDictionary(p => p.Title!, p => p.Id);

    // ===== PGN-Export =====

    /// <summary>Kurs mit A und B, danach „Neu" dazwischen eingefügt; <paramref name="withOrder"/> = Form der neuen RepCheck-Version.</summary>
    private async Task<(int BookId, Dictionary<string, string> Games)> InsertedAsync(bool withOrder)
    {
        string? Order(string v) => withOrder ? v : null;
        var a = Game(1, "1.1", "A", LineA, Order("1.1"));
        await FetchAsync("chessly", a, Game(2, "2.1", "B", LineB, Order("2.1"), "Kapitel 2"));
        var neu = Game(4, withOrder ? "3.1" : "2.1", "Neu", LineNew, Order("2.1"));
        var b = Game(2, "2.1", "B", LineB, Order("3.1"), "Kapitel 2");
        var res = await FetchAsync("chessly", a, neu, b);
        return (res.CourseId!.Value, new() { ["A"] = a, ["Neu"] = neu, ["B"] = b });
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Export_AfterAnInsertedLesson_EveryLineGivesItsOwnGame(bool withOrder)
    {
        var (book, games) = await InsertedAsync(withOrder);
        var ids = await IdsAsync(book);

        Assert.Equal(3, ids.Count);
        foreach (var (title, id) in ids)
            Assert.Equal(games[title] + "\n", (await _export.GetLinePgnAsync(UserId, book, id, false)).Pgn);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Export_AfterAnInsertedLesson_ChapterAndCourseHoldEveryGameOnce(bool withOrder)
    {
        var (book, games) = await InsertedAsync(withOrder);

        Assert.Equal(games["A"] + "\n\n" + games["Neu"] + "\n", (await _export.GetChapterPgnAsync(UserId, book, "Kapitel 1", false)).Pgn);
        Assert.Equal(games["B"] + "\n", (await _export.GetChapterPgnAsync(UserId, book, "Kapitel 2", false)).Pgn);
        Assert.Equal(games["A"] + "\n\n" + games["Neu"] + "\n\n" + games["B"] + "\n", (await _export.GetBookPgnAsync(UserId, book, false)).Pgn);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task ConvertToRepertoire_AfterAnInsertedLesson_HoldsEveryLineOnce(bool withOrder)
    {
        var (book, _) = await InsertedAsync(withOrder);

        var rep = await TestServices.Conversion(_db).ConvertCourseToRepertoireAsync(UserId, book, isAdmin: false);

        var pgn = (await _db.RepertoireFiles.AsNoTracking().SingleAsync(f => f.RepertoireId == rep.Id)).PgnContent;
        Assert.Equal(3, ExternalCourseImportService.CountEventHeaders(pgn));
        foreach (var line in new[] { LineA, LineB, LineNew }) Assert.Contains(line + " (3. a3)", pgn);
    }

    [Fact]
    public async Task Export_LineMissingInTheNewText_KeepsItsGame_AndAHandMadeLineIsAppended()
    {
        var b = Game(2, "2.1", "B", LineB);
        var first = await FetchAsync("chessly", Game(1, "1.1", "A", LineA), b);
        var book = first.CourseId!.Value;
        var file = (await _db.Books.AsNoTracking().SingleAsync(x => x.Id == book)).FileName;
        _db.BookPuzzles.Add(new BookPuzzle
        {
            BookId = book, BookFileName = file, LineId = file + ":hand", Round = "2.1", Title = "Von Hand",
            Fen = PgnImportService.StartPositionFen, Moves = "b2b3", StartPly = -1,
        });
        await _db.SaveChangesAsync();
        await FetchAsync("chessly", Game(1, "1.1", "A", LineA), Game(3, "2.1", "C", LineC));   // B fehlt, C steht auf seiner Nummer

        var ids = await IdsAsync(book);
        Assert.Equal(b + "\n", (await _export.GetLinePgnAsync(UserId, book, ids["B"], false)).Pgn);
        var all = (await _export.GetBookPgnAsync(UserId, book, false)).Pgn;
        Assert.Equal(4, ExternalCourseImportService.CountEventHeaders(all));
        Assert.Contains("1. b3", all);
    }

    // ===== Dieselbe Datei über den gewöhnlichen Import =====

    [Fact]
    public async Task ImportFile_SameTextAgain_AddsNothing_AndANewLessonIsAdded()
    {
        var import = new PgnImportService(_db);
        string Text(params string[] games) => string.Join("\n\n", games) + "\n";
        var text = Text(Game(1, "1.1", "A", LineA), Game(2, "2.1", "B", LineB));

        var results = new List<(int, int)>();
        for (var i = 0; i < 3; i++)
        {
            var res = await import.ImportFileAsync("y.pgn", text, default, playFromStartPosition: true);
            results.Add((res.Imported, res.Skipped));
            _db.ChangeTracker.Clear();
        }
        Assert.Equal(new[] { (2, 0), (0, 2), (0, 2) }, results);

        var before = await LinesAsync((await _db.Books.SingleAsync(b => b.FileName == "y.pgn")).Id);
        var more = await import.ImportFileAsync("y.pgn", Text(Game(1, "1.1", "A", LineA), Game(4, "2.1", "Neu", LineNew),
            Game(2, "2.1", "B", LineB)), default, playFromStartPosition: true);
        Assert.Equal((1, 2, 0), (more.Imported, more.Skipped, more.Updated));
        var after = await LinesAsync(more.BookId);
        foreach (var line in before) Assert.Equal(line.Moves, after.Single(l => l.Id == line.Id).Moves);
    }

    [Fact]
    public async Task ImportFile_SamePuzzleFileTwice_AddsNothing()
    {
        // Eigene Stellung statt Grundstellung: auch der gewöhnliche Buch-Import nimmt sie.
        string Puzzle(int lesson, string round, string fen, string moves) => $"[Event \"K\"]\n[Round \"{round}\"]\n[White \"L{lesson}\"]\n"
            + $"[ChesslyLessonId \"{Lesson(lesson)}\"]\n[ChesslyLine \"1\"]\n[SetUp \"1\"]\n[FEN \"{fen}\"]\n\n{moves} *\n\n";
        var text = Puzzle(1, "1.1", "6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1", "1. Rd8#")
            + Puzzle(2, "2.1", "6k1/5ppp/8/8/8/8/5PPP/2R3K1 w - - 0 1", "1. Rc8#");
        var import = new PgnImportService(_db);

        Assert.Equal(2, (await import.ImportFileAsync("p.pgn", text, default)).Imported);
        _db.ChangeTracker.Clear();
        var again = await import.ImportFileAsync("p.pgn", text, default);
        Assert.Equal((0, 2), (again.Imported, again.Skipped));
        Assert.Equal(2, await _db.BookPuzzles.CountAsync());
    }

    [Fact]
    public async Task FirstImport_TheSameGameTwiceInTheText_IsOneLine_AlsoAfterReprocessing()
    {
        var a = Game(1, "1.1", "A", LineA);
        var res = await FetchAsync("chessly", a, a, Game(2, "2.1", "B", LineB));
        Assert.Equal(2, res.Lines);

        await ReprocessAsync(res.CourseId!.Value);
        Assert.Equal(2, (await LinesAsync(res.CourseId.Value)).Count);
    }

    // ===== Neu-Aufbereitung =====

    private async Task ReprocessAsync(int bookId)
    {
        (await _db.Books.SingleAsync(b => b.Id == bookId)).ImportVersion = 0;
        await _db.SaveChangesAsync();
        _db.ChangeTracker.Clear();
        await new PgnImportService(_db).ReprocessFromStoredSourceAsync(bookId, playFromStartPosition: true, default);
        _db.ChangeTracker.Clear();
    }

    [Theory]
    [InlineData("chesscom", 0)]
    [InlineData("chessiverse", 0)]
    [InlineData("chessly", 1)]
    public async Task Reprocess_AfterShiftedRounds_EveryLineKeepsRowAndContent(string source, int withLesson)
    {
        var first = await FetchAsync(source, Game(withLesson, "1", "A", LineA), Game(2 * withLesson, "2", "B", LineB));
        var book = first.CourseId!.Value;
        await FetchAsync(source, Game(withLesson, "1", "A", LineA), Game(4 * withLesson, "2", "Neu", LineNew), Game(2 * withLesson, "3", "B", LineB));
        var before = (await LinesAsync(book)).Select(l => (l.Id, l.LineId, l.Title, l.Round, l.Moves)).ToList();
        Assert.Equal(new[] { "A", "Neu", "B" }, before.Select(l => l.Title));

        await ReprocessAsync(book);

        Assert.Equal(before, (await LinesAsync(book)).Select(l => (l.Id, l.LineId, l.Title, l.Round, l.Moves)).ToList());
    }

    [Fact]
    public async Task FirstImport_WithoutLessonIds_TwoLinesOnTheSameRound_BothArrive()
    {
        var res = await FetchAsync("chesscom", Game(0, "1", "A", LineA), Game(0, "1", "B", LineB));
        Assert.Equal(new[] { "A", "B" }, (await LinesAsync(res.CourseId!.Value)).Select(l => l.Title));
    }

    [Fact]
    public async Task ImportFile_OutdatedBook_AnotherLineUnderAKnownKey_BecomesANewLine()
    {
        var import = new PgnImportService(_db);
        await import.ImportFileAsync("z.pgn", Game(1, "1.1", "A", LineA), default, playFromStartPosition: true);
        (await _db.Books.SingleAsync(b => b.FileName == "z.pgn")).ImportVersion = 0;
        await _db.SaveChangesAsync();
        _db.ChangeTracker.Clear();

        var res = await import.ImportFileAsync("z.pgn", Game(1, "1.1", "A", LineB), default, playFromStartPosition: true);

        Assert.Equal(1, res.Imported);
        Assert.Equal(new[] { "e2e4", "d2d4" }, (await LinesAsync(res.BookId)).Select(l => l.Moves[..4]));
    }

    // ===== Dieselbe Linie in mehreren Lektionen =====

    [Fact]
    public async Task SameContentNowUnderAnotherLesson_NamedInAlsoIn_StaysOnItsRow()
    {
        var first = await FetchAsync("chessly", Game(1, "1.1", "A", LineA), Game(2, "2.1", "B", LineB));
        var book = first.CourseId!.Value;
        var ids = await IdsAsync(book);

        // Vorne kam Lektion 5 mit derselben Zugfolge wie A dazu: RepCheck schickt die Linie einmal, unter der neuen Lektion.
        var res = await FetchAsync("chessly", Game(5, "3.1", "Einstieg", LineA, "1.1", alsoIn: [1]), Game(2, "2.1", "B", LineB, "3.1"));

        Assert.Equal((0, 0), (res.Added, res.Kept));
        var lines = await LinesAsync(book);
        Assert.Equal(new[] { ids["A"], ids["B"] }, lines.Select(l => l.Id));

        // Fällt Lektion 5 wieder weg, steht dieselbe Linie wieder unter der alten — immer noch dieselbe Zeile.
        res = await FetchAsync("chessly", Game(1, "1.1", "A", LineA, "1.1"), Game(2, "2.1", "B", LineB, "2.1"));
        Assert.Equal((0, 0), (res.Added, res.Kept));
        Assert.Equal(ids, await IdsAsync(book));
    }

    [Fact]
    public async Task SameContentInAnUnrelatedLesson_IsALineOfItsOwn()
    {
        var first = await FetchAsync("chessly", Game(1, "1.1", "A", LineA));
        var res = await FetchAsync("chessly", Game(1, "1.1", "A", LineA), Game(5, "2.1", "Einstieg", LineA));
        Assert.Equal((1, 0), (res.Added, res.Kept));
        Assert.Equal(2, (await LinesAsync(first.CourseId!.Value)).Count);
    }

    [Theory]
    [InlineData("chessly-u7-abc.pgn", true)]
    [InlineData("chesscom-u7-my-course.pgn", true)]
    [InlineData("chessable-u7-123.pgn", false)]
    [InlineData("user-u7-abc.pgn", false)]
    [InlineData("mein-buch.pgn", false)]
    public void IsCourseFileName_OnlyCoursesOfOtherSites(string name, bool expected)
        => Assert.Equal(expected, ExternalCourseImportService.IsCourseFileName(name));
}
