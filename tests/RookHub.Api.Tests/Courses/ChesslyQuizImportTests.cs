using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Models;
using RookHub.Api.Services.Courses;
using RookHub.Api.Services.Repertoires;

namespace RookHub.Api.Tests.Courses;

// Chessly-Nicht-Eröffnungskurse (1.176.0): Zugfolge über [SolverColor] (Gegnerzug wird vorgespielt), Studies als Info-Linien,
// Quizze als Auswahl-/Felderfrage ([RookHubQuiz]) und In-place-Aktualisierung beim erneuten Import aus RepCheck.
public class ChesslyQuizImportTests : IDisposable
{
    private const int User = 991761;
    private const string CourseUuid = "fd553528-dcac-4f4f-a735-774502af7612";

    private readonly AppDbContext _db;

    public ChesslyQuizImportTests()
    {
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        _db.AppUsers.Add(new AppUser { Id = User, Username = "quiz-u", PasswordHash = "h" });
        _db.SaveChanges();
    }

    public void Dispose() => _db.Dispose();

    private static string B64(object o) => Convert.ToBase64String(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(o)));

    private static readonly object SanQuiz = new
    {
        v = 1, kind = "choice", question = "Which capture?",
        shapes = new[] { new { o = "c7", d = "c6", b = "red" } },
        options = new object[]
        {
            new { text = "Rxc5, capturing with the rook.", correct = true, feedback = "Good job!", move = "c1c5",
                  shapes = new[] { new { o = "c5", d = "d5", b = "green" } } },
            new { text = "dxc5", correct = false, feedback = "Black stops the pawn.", move = "d4c5" },
        },
    };

    // Drill 1 (echt, gekürzt): Schwarz am Zug in der FEN, der Lernende spielt Weiß.
    private const string Drill = "[Event \"Tactics Masterclass\"]\n[Round \"10.1\"]\n[White \"Drill 1\"]\n[Black \"Chapter 1\"]\n[Result \"*\"]\n"
        + "[ChesslyLessonId \"e8bd0d9d-b938-4fe8-a194-60a45abe3883\"]\n[ChesslyLessonType \"Drill\"]\n[SolverColor \"white\"]\n[ChesslyFormat \"2\"]\n"
        + "[SetUp \"1\"]\n[FEN \"2b1r1k1/8/2p5/5npp/2P2p2/1PN4P/P4BP1/4R1K1 b - - 1 1\"]\n\n1... Rd8 { Black plays ...Rd8. } 2. Ne4 *\n";

    private static string Quiz(string round, string fen, string moves, object? quiz, string solver = "white") =>
        "[Event \"Tactics Masterclass\"]\n[Round \"" + round + "\"]\n[White \"Quiz\"]\n[Black \"Chapter 1\"]\n[Result \"*\"]\n"
        + "[ChesslyLessonId \"50c98fe6-867d-4d62-9f58-207658942cd4\"]\n[ChesslyLessonType \"Quiz\"]\n[SolverColor \"" + solver + "\"]\n"
        + (quiz is null ? "" : "[RookHubQuiz \"" + B64(quiz) + "\"]\n")
        + "[SetUp \"1\"]\n[FEN \"" + fen + "\"]\n\n" + moves + " *\n";

    private const string SanFen = "r3k1r1/p2n4/1q2pp1p/2Nb4/3P4/4Q1B1/5PPP/R1R3K1 b q - 1 1";

    [Fact]
    public void ParsePgn_DrillWithSolverColor_OpponentMovesFirst()
    {
        var p = Assert.Single(PgnImportService.ParsePgn("c.pgn", Drill, keepCommentOnlyAsInfo: true, playFromStartPosition: true).Puzzles);
        Assert.Equal(0, p.StartPly);
        Assert.False(p.IsInfoOnly);
        Assert.Null(p.Quiz);
    }

    [Fact]
    public void ParsePgn_SolverColorFromStartPosition_UsesColorNotRepertoireRule()
    {
        const string pgn = "[Event \"K\"]\n[Round \"1.1\"]\n[ChesslyLessonId \"x\"]\n[SolverColor \"black\"]\n\n1. e4 e5 2. Nf3 Nc6 *\n";
        var p = Assert.Single(PgnImportService.ParsePgn("c.pgn", pgn, keepCommentOnlyAsInfo: true, playFromStartPosition: true).Puzzles);
        Assert.Equal(0, p.StartPly);   // Weiß am Zug, Schwarz löst → 1. e4 wird vorgespielt
    }

    [Fact]
    public void ParsePgn_StudyWithInfoMarker_IsInfoLine()
    {
        const string pgn = "[Event \"K\"]\n[Round \"3.1\"]\n[ChesslyLessonId \"s\"]\n[ChesslyLessonType \"Study\"]\n[SetUp \"1\"]\n"
            + "[FEN \"6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1\"]\n\n{[%info]} { Grundreihe } 1. Rd8# *\n";
        var p = Assert.Single(PgnImportService.ParsePgn("c.pgn", pgn, keepCommentOnlyAsInfo: true, playFromStartPosition: true).Puzzles);
        Assert.True(p.IsInfoOnly);
        Assert.Equal("d1d8", p.Moves);
    }

    [Fact]
    public void ParsePgn_ChoiceQuiz_StoresQuizAndAsksAfterContextMove()
    {
        var p = Assert.Single(PgnImportService.ParsePgn("c.pgn", Quiz("5", SanFen, "1... Nxc5 { Which capture? } 2. Rxc5", SanQuiz),
            keepCommentOnlyAsInfo: true, playFromStartPosition: true).Puzzles);
        Assert.False(p.IsInfoOnly);
        Assert.Equal(0, p.StartPly);
        Assert.Equal("d7c5 c1c5", p.Moves);
        Assert.NotNull(p.Quiz);
        using var doc = JsonDocument.Parse(p.Quiz!);
        Assert.Equal("choice", doc.RootElement.GetProperty("kind").GetString());
        var opts = doc.RootElement.GetProperty("options");
        Assert.Equal(2, opts.GetArrayLength());
        Assert.True(opts[0].GetProperty("correct").GetBoolean());
        Assert.Equal("c1c5", opts[0].GetProperty("move").GetString());
        Assert.Equal("green", opts[0].GetProperty("shapes")[0].GetProperty("b").GetString());
    }

    [Fact]
    public void ParsePgn_TextQuizWithOnlyContextMove_IsQuizNotInfo()
    {
        var quiz = new { kind = "choice", question = "Does it work?", options = new[] { new { text = "No", correct = true }, new { text = "Yes", correct = false } } };
        var p = Assert.Single(PgnImportService.ParsePgn("c.pgn",
            Quiz("6", "r4rk1/2R2p2/p1n3p1/1p1N4/4PP2/b3B3/P5K1/1R6 b - - 1 1", "1... Rac8 { Does it work? }", quiz),
            keepCommentOnlyAsInfo: true, playFromStartPosition: true).Puzzles);
        Assert.False(p.IsInfoOnly);
        Assert.Equal(0, p.StartPly);
        Assert.Equal("a8c8", p.Moves);
        Assert.NotNull(p.Quiz);
    }

    [Fact]
    public void ParsePgn_QuizWithoutMoves_StaysQuizWithEmptyMoves()
    {
        var quiz = new { kind = "squares", question = "Safe squares?", squares = new[] { "D4", "d2", "x9" }, feedbackCorrect = "Yes" };
        var p = Assert.Single(PgnImportService.ParsePgn("c.pgn", Quiz("7", "8/8/8/8/8/8/5k2/7K w - - 0 1", "{ Safe squares? }", quiz),
            keepCommentOnlyAsInfo: true, playFromStartPosition: true).Puzzles);
        Assert.False(p.IsInfoOnly);
        Assert.Equal(-1, p.StartPly);
        Assert.Equal("", p.Moves);
        using var doc = JsonDocument.Parse(p.Quiz!);
        Assert.Equal(new[] { "d4", "d2" }, doc.RootElement.GetProperty("squares").EnumerateArray().Select(e => e.GetString()));
    }

    [Theory]
    [InlineData("kein-base64!!")]
    [InlineData("e30=")]   // {} — ohne Art
    public void BookQuizHeader_Invalid_ReturnsNull(string value) => Assert.Null(BookQuizHeader.Parse(value));

    [Fact]
    public void BookQuizHeader_ChoiceWithoutCorrectAnswer_ReturnsNull()
    {
        var bad = new { kind = "choice", question = "?", options = new[] { new { text = "a", correct = false }, new { text = "b", correct = false } } };
        Assert.Null(BookQuizHeader.Parse(B64(bad)));
    }

    [Fact]
    public void BookQuizHeader_DropsBadShapesAndMoves()
    {
        var q = new
        {
            kind = "choice", question = "?",
            options = new object[]
            {
                new { text = "a", correct = true, move = "e2e9", shapes = new object[] { new { o = "z9", b = "red" }, new { o = "e4", b = "pink" }, new { o = "e4", b = "red" } } },
                new { text = "b", correct = false },
            },
        };
        using var doc = JsonDocument.Parse(BookQuizHeader.Parse(B64(q))!);
        var o = doc.RootElement.GetProperty("options")[0];
        Assert.False(o.TryGetProperty("move", out _));
        Assert.Equal(1, o.GetProperty("shapes").GetArrayLength());
    }

    [Fact]
    public async Task CourseReimport_UpdatesExistingLinesInPlace_KeepsIdAndProgress()
    {
        var service = new ExternalCourseImportService(_db, TestServices.Repertoire(_db, new MemoryCache(new MemoryCacheOptions())),
            new PgnImportService(_db));
        // Alter Stand (RepCheck 1.82.0): Quiz als gewöhnliche Linie, Drill ohne SolverColor.
        var alt = Quiz("5", SanFen, "1... Nxc5 { Which capture? } 2. Rxc5", null).Replace("[SolverColor \"white\"]\n", "")
            + "\n" + Drill.Replace("[SolverColor \"white\"]\n", "");
        var first = await service.ImportAsync(User, Input(alt));
        var before = await _db.BookPuzzles.Where(p => p.BookId == first.CourseId).OrderBy(p => p.Round).ToListAsync();
        Assert.Equal(2, before.Count);
        Assert.All(before, p => Assert.Null(p.Quiz));
        var drillId = before.Single(p => p.Round == "10.1").Id;
        Assert.Equal(-1, before.Single(p => p.Round == "10.1").StartPly);

        var neu = Quiz("5", SanFen, "1... Nxc5 { Which capture? } 2. Rxc5", SanQuiz) + "\n" + Drill;
        var second = await service.ImportAsync(User, Input(neu));
        Assert.Equal(first.CourseId, second.CourseId);
        Assert.False(second.Unchanged);

        _db.ChangeTracker.Clear();
        var after = await _db.BookPuzzles.Where(p => p.BookId == first.CourseId).OrderBy(p => p.Round).ToListAsync();
        Assert.Equal(2, after.Count);
        Assert.Equal(before.Select(p => p.Id).OrderBy(x => x), after.Select(p => p.Id).OrderBy(x => x));
        Assert.NotNull(after.Single(p => p.Round == "5").Quiz);
        Assert.Equal(0, after.Single(p => p.Id == drillId).StartPly);
        Assert.Equal(0, after.Single(p => p.Round == "5").StartPly);
    }

    private static ExternalCourseImportInputDto Input(string pgn) => new()
    {
        Source = "chessly", CourseId = CourseUuid, CourseName = "Tactics Masterclass", Kind = "tactics", Target = "course", Pgn = pgn,
    };

    [Fact]
    public void MapToDto_CarriesQuiz_WithholdSolutionDropsIt()
    {
        var dto = BookPuzzleService.MapToDto(new BookPuzzle { LineId = "x", BookFileName = "f", Round = "1", Fen = SanFen, Moves = "", Quiz = "{\"kind\":\"choice\"}" });
        Assert.Equal("{\"kind\":\"choice\"}", dto.Quiz);
        BookPuzzleService.WithholdSolution(dto);
        Assert.Null(dto.Quiz);
    }
}
