using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Courses;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Courses;

namespace RookHub.Api.Tests.Courses;

/// <summary>Linien-Editor und „Als eigenen Kurs kopieren“: Prüfung, Rechte, geänderter Stand, und dass eine geklickte Linie dieselbe ist wie
/// die aus einem PGN.</summary>
public class CourseLineEditServiceTests : IDisposable
{
    private const string Start = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
    private readonly CourseLineEditService _svc;

    public CourseLineEditServiceTests() => _svc = new CourseLineEditService(_db, NullLogger<CourseLineEditService>.Instance);

    public void Dispose() => _db.Dispose();

    private async Task<int> UserAsync(string name = "owner")
    {
        var user = new AppUser { Username = name, PasswordHash = "x" };
        _db.AppUsers.Add(user);
        await _db.SaveChangesAsync();
        return user.Id;
    }

    private async Task<Book> BookAsync(int? owner, string? pgn = null, bool calc = false, bool isPublic = false)
    {
        var book = new Book
        {
            FileName = $"b-{Guid.NewGuid():N}.pgn", DisplayName = "Kurs", OwnerUserId = owner, IsCalculation = calc, IsPublic = isPublic,
            Source = new BookSource { SourcePgn = pgn },
        };
        _db.Books.Add(book);
        await _db.SaveChangesAsync();
        return book;
    }

    private static SaveCourseLineDto Line(params string[] moves) => new()
    {
        Title = "Italienisch", Chapter = "Kapitel 1", Fen = Start, Moves = moves.Length > 0 ? [.. moves] : ["e2e4", "e7e5", "g1f3", "b8c6", "f1c4"], StartPly = 1,
        Comments = new() { [-1] = "Weiß greift f7 an.", [4] = "Der Läufer zielt auf f7." },
        Shapes = new() { [-1] = [new("e4", null, "red")], [4] = [new("c4", "f7", "green"), new("f7", null, "yellow")] },
        AltMoves = new() { [4] = ["f1b5"] },
    };

    private Task<BookPuzzle> RowAsync(int id) => _db.BookPuzzles.AsNoTracking().SingleAsync(b => b.Id == id);

    /// <summary>Linien 1–5 in A, A, B, B, ohne Kapitel; liefert ihre Ids in dieser Folge.</summary>
    private async Task<(int User, Book Book, int[] Ids)> ChaptersAsync()
    {
        var user = await UserAsync();
        var book = await BookAsync(user);
        var ids = new List<int>();
        foreach (var chapter in new[] { "A", "A", "B", "B", null })
        {
            var line = Line();
            line.Chapter = chapter;
            ids.Add((await _svc.CreateAsync(user, book.Id, line, false)).Id);
        }
        return (user, book, [.. ids]);
    }

    /// <summary>Linien in Lesereihenfolge als „Kapitel+Platz in der Ausgangsfolge“.</summary>
    private async Task<string> OrderAsync(Book book, int[] ids) => string.Join(" ",
        (await _db.BookPuzzles.AsNoTracking().Where(b => b.BookId == book.Id).InReadingOrder().ToListAsync()).Select(l => $"{l.Chapter ?? "-"}{Array.IndexOf(ids, l.Id) + 1}"));

    private Task<int> MoveAsync(int user, Book book, string? chapter, params int[] ids) =>
        _svc.MoveToChapterAsync(user, book.Id, new MoveCourseLinesDto { LineIds = [.. ids], Chapter = chapter }, false);

    [Fact]
    public async Task Move_PutsLinesAtTheEndOfTheChapter_WithoutSwappingChapters()
    {
        var (user, book, ids) = await ChaptersAsync();
        var lineIds = await _db.BookPuzzles.AsNoTracking().OrderBy(b => b.Id).Select(b => b.LineId).ToListAsync();
        Assert.Equal(1, await MoveAsync(user, book, " b ", ids[0], ids[2]));   // Linie 3 steht schon dort; Schreibweise folgt dem Kapitel
        Assert.Equal("A2 B3 B4 B1 -5", await OrderAsync(book, ids));
        Assert.Equal(2, await MoveAsync(user, book, "Neu", ids[2], ids[4]));
        Assert.Equal("A2 B4 B1 Neu3 Neu5", await OrderAsync(book, ids));
        Assert.Equal(1, await MoveAsync(user, book, "  ", ids[1]));
        Assert.Equal("B4 B1 Neu3 Neu5 -2", await OrderAsync(book, ids));
        Assert.Equal(0, await MoveAsync(user, book, "B", ids[0]));
        Assert.Equal(["1", "2", "3", "4", "5"], await _db.BookPuzzles.Where(b => b.BookId == book.Id).InReadingOrder().Select(b => b.Round).ToListAsync());
        Assert.Equal(lineIds, await _db.BookPuzzles.AsNoTracking().OrderBy(b => b.Id).Select(b => b.LineId).ToListAsync());
    }

    [Fact]
    public async Task Update_WithAnotherChapter_MovesTheLineToo_AndKeepsANewSpelling()
    {
        var (user, book, ids) = await ChaptersAsync();
        var dto = Line();
        dto.Chapter = "B";
        dto.Version = (await _svc.GetAsync(user, book.Id, ids[0], false)).Version;
        var saved = await _svc.UpdateAsync(user, book.Id, ids[0], dto, false);
        Assert.Equal("A2 B3 B4 B1 -5", await OrderAsync(book, ids));
        Assert.Equal(("B", "4"), (saved.Chapter, saved.Round));
        Assert.Equal(1, await MoveAsync(user, book, "a", ids[1]));
        Assert.Equal("a", (await RowAsync(ids[1])).Chapter);
    }

    [Fact]
    public async Task Move_RejectsForeignLines_ImportedCourses_AndStrangers()
    {
        var (user, book, ids) = await ChaptersAsync();
        await Assert.ThrowsAsync<NotFoundException>(() => MoveAsync(user, book, "B", ids[0], 99999));
        Assert.Equal("A1 A2 B3 B4 -5", await OrderAsync(book, ids));
        var stranger = await UserAsync("fremd");
        await Assert.ThrowsAsync<NotFoundException>(() => MoveAsync(stranger, book, "B", ids[0]));
        var imported = await BookAsync(user, "1. e4 *");
        await Assert.ThrowsAsync<DomainValidationException>(() => MoveAsync(user, imported, "B", ids[0]));
    }

    [Fact]
    public async Task Create_StoresEverything_AndAppendsTheRound()
    {
        var user = await UserAsync();
        var book = await BookAsync(user);
        var first = await _svc.CreateAsync(user, book.Id, Line(), false);
        var second = await _svc.CreateAsync(user, book.Id, Line("d2d4", "d7d5"), false).ContinueWith(t => t.Exception?.InnerException);
        Assert.IsType<DomainValidationException>(second);   // Alternative an Zug 5 ohne Zug 5

        var row = await RowAsync(first.Id);
        Assert.Equal(("1", "e2e4 e7e5 g1f3 b8c6 f1c4", 1, false, "Kapitel 1", "Italienisch"), (row.Round, row.Moves, row.StartPly, row.IsInfoOnly, row.Chapter, row.Title));
        Assert.Equal("Weiß greift f7 an.", row.Comment);
        var back = await _svc.GetAsync(user, book.Id, first.Id, false);
        Assert.Equal("Der Läufer zielt auf f7.", back.Comments[4]);
        Assert.Equal(["f1b5"], back.AltMoves[4]);
        Assert.Equal(new CourseLineShapeDto("f7", null, "yellow"), back.Shapes[4][1]);
        Assert.Equal(first.Version, back.Version);
    }

    [Fact]
    public async Task ClickedLine_ExportedAndImported_IsTheSameLine()
    {
        var user = await UserAsync();
        var book = await BookAsync(user);
        var dto = Line();
        dto.Comments[2] = "Text mit {Klammer} und [%cal Ga1a2] Marke\nund neuer Zeile";
        var made = await RowAsync((await _svc.CreateAsync(user, book.Id, dto, false)).Id);

        var parsed = Assert.Single(PgnImportService.ParsePgn("x.pgn", CoursePgnExporter.ToPgn("Kurs", [made]), true, true).Puzzles);

        Assert.Equal((made.Fen, made.Moves, made.StartPly, made.Title, made.Chapter, made.Comment, made.IsInfoOnly),
            (parsed.Fen, parsed.Moves, parsed.StartPly, parsed.Title, parsed.Chapter, parsed.Comment, parsed.IsInfoOnly));
        Assert.Equal(made.MoveComments, System.Text.Json.JsonSerializer.Serialize(parsed.MoveComments));
        Assert.Equal(made.AltMoves, System.Text.Json.JsonSerializer.Serialize(parsed.AltMoves));
        // Felder stehen im PGN vor den Pfeilen — verglichen wird die Menge.
        var shapes = CourseLineContent.Json<List<PgnParser.MoveShape>>(made.MoveShapes);
        Assert.Equal(shapes.Keys.Order(), parsed.MoveShapes!.Keys.Order());
        foreach (var (ply, list) in shapes) Assert.Equal(list.ToHashSet(), parsed.MoveShapes[ply].ToHashSet());
    }

    [Theory]
    [InlineData("e2e5")]                 // kein legaler Zug
    [InlineData("e2e4", "e2e4")]         // falsche Seite
    public async Task Create_IllegalMove_IsRejected(params string[] moves)
    {
        var user = await UserAsync();
        var book = await BookAsync(user);
        var dto = Line(moves);
        dto.AltMoves.Clear();
        dto.StartPly = -1;
        var ex = await Assert.ThrowsAsync<DomainValidationException>(() => _svc.CreateAsync(user, book.Id, dto, false));
        Assert.Equal(ApiErrorCodes.CourseLineInvalid, ex.Code);
        Assert.Empty(_db.BookPuzzles);
    }

    [Fact]
    public async Task Create_NothingToSolveAfterTheStart_BadAlternativeOrArrow_AreRejected()
    {
        var user = await UserAsync();
        var book = await BookAsync(user);
        foreach (var change in new Action<SaveCourseLineDto>[]
                 {
                     d => d.StartPly = 4, d => d.StartPly = -2, d => d.AltMoves = new() { [4] = ["f1a1"] }, d => d.AltMoves = new() { [9] = ["f1b5"] },
                     d => d.Shapes = new() { [0] = [new("z9", null, "green")] }, d => d.Shapes = new() { [0] = [new("e4", null, "pink")] },
                     d => d.Fen = "8/8/8/8/8/8/8/8 w - - 0 1",
                 })
        {
            var dto = Line();
            change(dto);
            await Assert.ThrowsAsync<DomainValidationException>(() => _svc.CreateAsync(user, book.Id, dto, false));
        }
        Assert.Empty(_db.BookPuzzles);
    }

    [Fact]
    public async Task Create_WithoutMoves_IsAnExplanationLine()
    {
        var user = await UserAsync();
        var book = await BookAsync(user);
        var row = await RowAsync((await _svc.CreateAsync(user, book.Id, new SaveCourseLineDto { Fen = Start, Comments = new() { [-1] = "Vorwort" } }, false)).Id);
        Assert.Equal((true, -1, "Vorwort"), (row.IsInfoOnly, row.StartPly, row.Comment));
    }

    [Fact]
    public async Task Update_ChangedMeanwhile_Conflicts_AndNewSolutionDropsHints()
    {
        var user = await UserAsync();
        var book = await BookAsync(user);
        var made = await _svc.CreateAsync(user, book.Id, Line(), false);
        var row = await _db.BookPuzzles.SingleAsync(b => b.Id == made.Id);
        row.HintsJson = "{}";
        row.HintsVersion = 3;
        await _db.SaveChangesAsync();

        var text = Line();
        text.Version = made.Version;
        text.Title = "Neu";
        var saved = await _svc.UpdateAsync(user, book.Id, made.Id, text, false);
        Assert.Equal("{}", (await RowAsync(made.Id)).HintsJson);   // nur Text: Tipps bleiben

        var stale = await Assert.ThrowsAsync<ConflictException>(() => _svc.UpdateAsync(user, book.Id, made.Id, text, false));
        Assert.Equal(ApiErrorCodes.CourseLineChanged, stale.Code);

        var line = Line("e2e4", "e7e5", "g1f3", "b8c6", "f1b5");
        line.AltMoves.Clear();
        line.Version = saved.Version;
        await _svc.UpdateAsync(user, book.Id, made.Id, line, false);
        var after = await RowAsync(made.Id);
        Assert.Equal((null, 0, "1"), (after.HintsJson, after.HintsVersion, after.Round));
    }

    [Fact]
    public async Task Update_TextOnADiagramThatIsNoLegalPosition_Works()
    {
        var user = await UserAsync();
        var book = await BookAsync(user);
        var row = new BookPuzzle { BookId = book.Id, BookFileName = book.FileName, LineId = "x:1", Round = "1", Fen = "8/8/8/3N4/8/8/8/8 w - - 0 1", Moves = "d5f6", StartPly = -1, IsInfoOnly = true, Comment = "Springer" };
        _db.BookPuzzles.Add(row);
        await _db.SaveChangesAsync();
        var read = await _svc.GetAsync(user, book.Id, row.Id, false);
        Assert.Equal("Springer", read.Comments[-1]);
        await _svc.UpdateAsync(user, book.Id, row.Id, new SaveCourseLineDto { Version = read.Version, Fen = read.Fen, Moves = read.Moves, IsInfoOnly = true, Title = "Gabel", Comments = read.Comments }, false);
        Assert.Equal(("Gabel", "Springer"), ((await RowAsync(row.Id)).Title, (await RowAsync(row.Id)).Comment));
    }

    [Fact]
    public async Task OnlyOwnerOrAdmin_AndOnlyCoursesWithoutSource()
    {
        var (owner, other) = (await UserAsync(), await UserAsync("other"));
        var own = await BookAsync(owner, isPublic: true);
        await Assert.ThrowsAsync<ForbiddenException>(() => _svc.CreateAsync(other, own.Id, Line(), false));
        await _svc.CreateAsync(other, own.Id, Line(), isAdmin: true);
        await Assert.ThrowsAsync<NotFoundException>(async () => await _svc.CreateAsync(other, (await BookAsync(owner)).Id, Line(), false));

        var imported = await BookAsync(owner, pgn: "[Event \"x\"]");
        var calc = await BookAsync(owner, calc: true);
        foreach (var id in new[] { imported.Id, calc.Id })
            Assert.Equal(ApiErrorCodes.CourseNotEditable, (await Assert.ThrowsAsync<DomainValidationException>(() => _svc.CreateAsync(owner, id, Line(), false))).Code);

        var list = await _svc.GetEditableAsync(owner);
        Assert.DoesNotContain(list, c => c.BookId == imported.Id || c.BookId == calc.Id);
        Assert.Equal(["Kapitel 1"], list.Single(c => c.BookId == own.Id).Chapters);
        Assert.Empty(await _svc.GetEditableAsync(other));
    }

    [Fact]
    public async Task Copy_TakesLinesAndProgress_LeavesTheOriginalAlone_AndIsEditable()
    {
        var (owner, reader) = (await UserAsync(), await UserAsync("reader"));
        var book = await BookAsync(owner, isPublic: true);
        var one = await _svc.CreateAsync(owner, book.Id, Line(), false);
        await _svc.CreateAsync(owner, book.Id, Line(), false);
        _db.BookSources.Single(s => s.Id == book.Id).SourcePgn = "[Event \"x\"]";
        _db.CoursePuzzleResults.Add(new CoursePuzzleResult { UserId = reader, BookId = book.Id, BookPuzzleId = one.Id, TimeSeconds = 90 });
        await _db.SaveChangesAsync();

        var copy = await _svc.CopyAsync(reader, book.Id, new CopyCourseDto { Name = " Meine Kopie " }, false);

        Assert.Equal(("Meine Kopie", 2, true), (copy.DisplayName, copy.PuzzleCount, copy.IsOwned));
        var rows = await _db.BookPuzzles.AsNoTracking().Where(b => b.BookId == copy.BookId).OrderBy(b => b.Round).ToListAsync();
        Assert.Equal(["1", "2"], rows.Select(r => r.Round));
        Assert.All(rows, r => Assert.StartsWith(copy.FileName, r.LineId));
        var result = await _db.CoursePuzzleResults.SingleAsync(r => r.BookId == copy.BookId);
        Assert.Equal((rows[0].Id, 0), (result.BookPuzzleId, result.TimeSeconds));
        await _svc.CreateAsync(reader, copy.BookId, Line(), false);
        Assert.Equal(2, await _db.BookPuzzles.CountAsync(b => b.BookId == book.Id));
    }

    [Fact]
    public async Task Copy_CalculationBookOrForeignCourse_IsNotFound()
    {
        var (owner, other) = (await UserAsync(), await UserAsync("other"));
        var calc = await BookAsync(owner, calc: true);
        var closed = await BookAsync(owner);
        await Assert.ThrowsAsync<NotFoundException>(() => _svc.CopyAsync(owner, calc.Id, new CopyCourseDto { Name = "x" }, false));
        await Assert.ThrowsAsync<NotFoundException>(() => _svc.CopyAsync(other, closed.Id, new CopyCourseDto { Name = "x" }, false));
    }
}
