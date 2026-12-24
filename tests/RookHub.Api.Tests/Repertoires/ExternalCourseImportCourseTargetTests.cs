using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Courses;
using RookHub.Api.Services.Repertoires;

namespace RookHub.Api.Tests.Repertoires;

// course-import mit Ziel „course" (1.173.0): Chessly-Taktik-/Mittelspiel-/Endspielkurse landen als persönlicher RookHub-Kurs.
public class ExternalCourseImportCourseTargetTests : IDisposable
{
    private const int UserA = 991731;
    private const int UserB = 991732;
    private const string CourseUuid = "fd553528-dcac-4f4f-a735-774502af7612";

    // 2 Kapitel, 3 Partien; Partie 1 mit eigener Stellung (SetUp/FEN), die anderen aus der Grundstellung ohne [FEN].
    internal const string Game1 = "[Event \"Tactics Masterclass\"]\n[Round \"1.1\"]\n[White \"Study 1: Forks 101 · Line 1\"]\n"
        + "[Black \"Chapter 1: Forks and Double Attacks\"]\n[Result \"*\"]\n[ChesslyLessonId \"0b5c4d1e-1111-4f9b-9a51-1d6f0a000001\"]\n"
        + "[ChesslyLine \"1\"]\n[ChesslyLessonType \"Study\"]\n[SetUp \"1\"]\n[FEN \"6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1\"]\n\n"
        + "{ [%csl Gd8] Grundreihe! } 1. Rd8# { [%cal Gd1d8] Matt. } *\n";
    internal const string Game2 = "[Event \"Tactics Masterclass\"]\n[Round \"1.2\"]\n[White \"Drill 3\"]\n"
        + "[Black \"Chapter 1: Forks and Double Attacks\"]\n[Result \"*\"]\n[ChesslyLessonId \"0b5c4d1e-1111-4f9b-9a51-1d6f0a000002\"]\n"
        + "[ChesslyLine \"1\"]\n[ChesslyLessonType \"Drill\"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 *\n";
    internal const string Game3 = "[Event \"Tactics Masterclass\"]\n[Round \"2.1\"]\n[White \"Quiz 5\"]\n"
        + "[Black \"Chapter 2: Pins\"]\n[Result \"*\"]\n[ChesslyLessonId \"0b5c4d1e-1111-4f9b-9a51-1d6f0a000003\"]\n"
        + "[ChesslyLine \"1\"]\n[ChesslyLessonType \"Quiz\"]\n\n1. d4 d5 2. c4 e6 3. Nc3 *\n";
    internal const string Pgn2Games = Game1 + "\n" + Game2;
    internal const string Pgn3Games = Game1 + "\n" + Game2 + "\n" + Game3;

    private readonly AppDbContext _db;
    private readonly ExternalCourseImportService _service;

    public ExternalCourseImportCourseTargetTests()
    {
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        _service = new ExternalCourseImportService(_db, TestServices.Repertoire(_db, new MemoryCache(new MemoryCacheOptions())),
            new PgnImportService(_db));
        _db.AppUsers.AddRange(
            new AppUser { Id = UserA, Username = "ct-a", PasswordHash = "h" },
            new AppUser { Id = UserB, Username = "ct-b", PasswordHash = "h" });
        _db.SaveChanges();
    }

    public void Dispose() => _db.Dispose();

    internal static ExternalCourseImportInputDto Input(string pgn, string? kind = "tactics", string? target = "course") => new()
    {
        Source = "chessly", CourseId = CourseUuid, CourseName = "Tactics Masterclass", Kind = kind, Target = target, Pgn = pgn,
    };

    [Fact]
    public async Task ImportAsync_TargetCourse_CreatesPrivatePersonalCourse()
    {
        var res = await _service.ImportAsync(UserA, Input(Pgn3Games));

        Assert.Equal("course", res.Target);
        Assert.True(res.Created);
        Assert.False(res.Unchanged);
        Assert.Null(res.RepertoireId);
        Assert.NotNull(res.CourseId);
        Assert.Equal(3, res.Games);
        Assert.Equal(3, res.Lines);
        Assert.Equal(0, res.Invalid);
        Assert.Equal("Tactics Masterclass", res.Name);
        Assert.Equal(0, await _db.Repertoires.CountAsync());

        var book = await _db.Books.Include(b => b.Source).SingleAsync();
        Assert.Equal(res.CourseId, book.Id);
        Assert.Equal(UserA, book.OwnerUserId);
        Assert.Equal("chessly-u991731-" + CourseUuid + ".pgn", book.FileName);
        Assert.Equal(BookKind.Study, book.Kind);
        Assert.Equal("tactics", book.Themes);
        Assert.False(book.IsPublic);
        Assert.Equal(Pgn3Games, book.Source.SourcePgn);
        Assert.Equal(ExternalCourseImportService.ContentHash(Pgn3Games), book.SourceContentHash);

        var lines = await _db.BookPuzzles.Where(p => p.BookId == book.Id).OrderBy(p => p.Round).ToListAsync();
        Assert.Equal(new[] { "1.1", "1.2", "2.1" }, lines.Select(l => l.Round));
        Assert.Equal(new[] { "Chapter 1: Forks and Double Attacks", "Chapter 1: Forks and Double Attacks", "Chapter 2: Pins" },
            lines.Select(l => l.Chapter));
        Assert.Equal("Drill 3", lines[1].Title);
        Assert.Equal("6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1", lines[0].Fen);
        Assert.Equal("d1d8", lines[0].Moves);
        Assert.True(PgnParser.IsStartPosition(lines[1].Fen));
        Assert.Equal("e2e4 e7e5 g1f3 b8c6 f1b5", lines[1].Moves);
    }

    /// <summary>Dieselbe Grenze wie beim Repertoire-Upload, für beide Ziele und bevor etwas gespeichert ist.</summary>
    [Theory]
    [InlineData("course", PgnMoveTree.MaxVariationDepth, true)]
    [InlineData("course", PgnMoveTree.MaxVariationDepth + 1, false)]
    [InlineData("repertoire", PgnMoveTree.MaxVariationDepth, true)]
    [InlineData("repertoire", PgnMoveTree.MaxVariationDepth + 1, false)]
    public async Task ImportAsync_VariationDepth_IsCheckedBeforeAnythingIsStored(string target, int levels, bool accepted)
    {
        var pgn = Game2.Replace("3. Bb5", "3. Bb5 " + string.Concat(Enumerable.Repeat("(3. Bc4 ", levels)) + new string(')', levels));

        if (accepted)
        {
            Assert.True((await _service.ImportAsync(UserA, Input(pgn, target: target))).Created);
            return;
        }
        var ex = await Assert.ThrowsAsync<DomainValidationException>(() => _service.ImportAsync(UserA, Input(pgn, target: target)));
        Assert.Equal("PGN variations are nested too deeply (maximum 64 levels).", ex.Message);
        Assert.Empty(_db.Books);
        Assert.Empty(_db.BookPuzzles);
        Assert.Empty(_db.Repertoires);
        Assert.Empty(_db.RepertoireFiles);
    }

    /// <summary>Ein vorhandener Kurs bleibt, wie er ist, wenn der neue Stand abgelehnt wird.</summary>
    [Fact]
    public async Task ImportAsync_TargetCourse_RejectedUpdate_KeepsTheOldState()
    {
        await _service.ImportAsync(UserA, Input(Pgn2Games));
        var deep = Pgn3Games.Replace("3. Nc3", "3. Nc3 " + string.Concat(Enumerable.Repeat("(3. Nf3 ", 65)) + new string(')', 65));

        await Assert.ThrowsAsync<DomainValidationException>(() => _service.ImportAsync(UserA, Input(deep)));

        Assert.Equal(Pgn2Games, (await _db.Books.Include(b => b.Source).SingleAsync()).Source.SourcePgn);
        Assert.Equal(2, await _db.BookPuzzles.CountAsync());
    }

    /// <summary>Viele Partien mit Klammern in den Kopfzeilen sind keine tiefe Schachtelung.</summary>
    [Fact]
    public async Task ImportAsync_TargetCourse_ParenthesesInHeaders_AreNotNesting()
    {
        var pgn = string.Join("\n", Enumerable.Range(1, 100).Select(i => Game2.Replace("[Round \"1.2\"]", $"[Round \"1.{i}\"]")
            .Replace("Drill 3", $"Drill {i} (2. Nf3; Hauptzug)")));
        Assert.Equal(100, (await _service.ImportAsync(UserA, Input(pgn))).Games);
    }

    // ── Partien zählen ([Event-Kopfzeilen) ───────────────────────────────

    [Theory]
    [InlineData("[Event \"a\"]\n\n1. e4 *\n\n[Event \"b\"]\n\n1. d4 *\n", 2)]
    [InlineData("\n\n  [Event \"a\"]\r\n\r\n1. e4 *\r\n\r\n\t[Event   \"b\"]\r\n", 2)]
    [InlineData("\n\r\u00a0 [Event \"a\"]\n\n\n[Event\n\"b\"]\n", 2)]                // anderer Leerraum davor, Umbruch vor dem Wert
    [InlineData("[EventDate \"a\"]\n1. e4 {[Event \"b\"]} *\n", 0)]
    public void CountGames_CountsEventHeadersAtLineStart(string pgn, int expected)
        => Assert.Equal(expected, ExternalCourseImportService.CountEventHeaders(pgn));

    [Theory]
    [InlineData("\n")]
    [InlineData("\r\n")]
    [InlineData(" ")]
    [InlineData("\n ")]
    [InlineData("[Event ")]
    [InlineData("[Event\n")]
    public void CountGames_LongText_StaysLinear(string unit)
    {
        var pgn = "[Event \"a\"]\n" + string.Concat(Enumerable.Repeat(unit, 1_000_000 / unit.Length));
        ExternalCourseImportService.CountEventHeaders("[Event \"a\"]");
        var sw = System.Diagnostics.Stopwatch.StartNew();
        Assert.Equal(1, ExternalCourseImportService.CountEventHeaders(pgn));
        Assert.True(sw.Elapsed < TimeSpan.FromSeconds(3), $"{sw.ElapsedMilliseconds} ms");
    }

    [Fact]
    public async Task ImportAsync_TargetCourse_SameContent_UnchangedWritesNothing()
    {
        var first = await _service.ImportAsync(UserA, Input(Pgn3Games));
        var updatedAt = (await _db.Books.SingleAsync()).UpdatedAt;

        var again = await _service.ImportAsync(UserA, Input(Pgn3Games));

        Assert.True(again.Unchanged);
        Assert.False(again.Created);
        Assert.Equal(first.CourseId, again.CourseId);
        Assert.Equal(3, again.Lines);
        Assert.Equal(updatedAt, (await _db.Books.SingleAsync()).UpdatedAt);
        Assert.Equal(3, await _db.BookPuzzles.CountAsync());
    }

    [Fact]
    public async Task ImportAsync_TargetCourse_Again_UpdatesSameCourseKeepsLines()
    {
        var first = await _service.ImportAsync(UserA, Input(Pgn2Games));
        var oldIds = await _db.BookPuzzles.OrderBy(p => p.Id).Select(p => p.Id).ToListAsync();

        var second = await _service.ImportAsync(UserA, Input(Pgn3Games));

        Assert.False(second.Created);
        Assert.False(second.Unchanged);
        Assert.Equal(first.CourseId, second.CourseId);
        Assert.Equal(1, await _db.Books.CountAsync());
        Assert.Equal(3, second.Lines);
        var ids = await _db.BookPuzzles.OrderBy(p => p.Id).Select(p => p.Id).ToListAsync();
        Assert.Equal(oldIds, ids.Take(2));
        var src = await _db.Books.Include(b => b.Source).SingleAsync();
        Assert.Equal(Pgn3Games, src.Source.SourcePgn);
    }

    [Fact]
    public async Task ImportAsync_TargetCourse_OtherUser_GetsOwnCourse()
    {
        var a = await _service.ImportAsync(UserA, Input(Pgn2Games));
        var b = await _service.ImportAsync(UserB, Input(Pgn2Games));

        Assert.True(b.Created);
        Assert.NotEqual(a.CourseId, b.CourseId);
        Assert.Equal(UserB, (await _db.Books.SingleAsync(x => x.Id == b.CourseId)).OwnerUserId);
    }

    [Theory]
    [InlineData("middlegame", "middlegame")]
    [InlineData("Endgame", "endgame")]
    [InlineData(null, null)]
    [InlineData("quiz", null)]
    public async Task ImportAsync_TargetCourse_KindBecomesTheme(string? kind, string? theme)
    {
        await _service.ImportAsync(UserA, Input(Pgn2Games, kind));
        var book = await _db.Books.SingleAsync();
        Assert.Equal(theme, book.Themes);
        Assert.Equal(BookKind.Study, book.Kind);
    }

    [Fact]
    public async Task ImportAsync_UnknownTarget_Throws()
    {
        var ex = await Assert.ThrowsAsync<DomainValidationException>(() => _service.ImportAsync(UserA, Input(Pgn2Games, target: "book")));
        Assert.Equal("Unknown target. Allowed: repertoire, course.", ex.Message);
        Assert.Equal(0, await _db.Books.CountAsync());
        Assert.Equal(0, await _db.Repertoires.CountAsync());
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("Repertoire")]
    public async Task ImportAsync_NoOrRepertoireTarget_StaysRepertoire(string? target)
    {
        var res = await _service.ImportAsync(UserA, Input(Pgn2Games, kind: "endgame", target: target));
        Assert.Equal("repertoire", res.Target);
        Assert.NotNull(res.RepertoireId);
        Assert.Null(res.CourseId);
        Assert.Equal(RepertoireKind.Endgame, (await _db.Repertoires.SingleAsync()).Kind);
        Assert.Equal(0, await _db.Books.CountAsync());
    }

    [Fact]
    public async Task ImportAsync_TargetCourse_NoPlayableLine_NoCourse()
    {
        var ex = await Assert.ThrowsAsync<DomainValidationException>(() => _service.ImportAsync(UserA, Input("[Event \"X\"]\n[Round \"1.1\"]\n[Result \"*\"]\n\n1. e4 *\n")));
        Assert.Equal(ApiErrorCodes.CourseNoLines, ex.Code);
        Assert.Equal(0, await _db.Books.CountAsync());
    }

    [Fact]
    public async Task GetAsync_AfterCourseImport_ReturnsSentPgn_OnlyForOwner()
    {
        var imported = await _service.ImportAsync(UserA, Input(Pgn3Games));

        var res = await _service.GetAsync(UserA, "chessly", CourseUuid);
        Assert.True(res.Found);
        Assert.Equal("course", res.Target);
        Assert.Equal(imported.CourseId, res.CourseId);
        Assert.Null(res.RepertoireId);
        Assert.Equal(Pgn3Games, res.Pgn);
        Assert.Equal(3, res.Games);
        Assert.Equal("Tactics Masterclass", res.Name);

        Assert.False((await _service.GetAsync(UserB, "chessly", CourseUuid)).Found);
    }

    [Fact]
    public async Task GetAsync_RepertoireThenCourse_NewerWins()
    {
        await _service.ImportAsync(UserA, Input(Pgn2Games, target: "repertoire"));
        Assert.Equal("repertoire", (await _service.GetAsync(UserA, "chessly", CourseUuid)).Target);

        await _service.ImportAsync(UserA, Input(Pgn3Games));
        var res = await _service.GetAsync(UserA, "chessly", CourseUuid);
        Assert.Equal("course", res.Target);
        Assert.Equal(Pgn3Games, res.Pgn);
    }

    [Fact]
    public void ParsePgn_ChesslyWithoutFen_StartsFromStartPosition_OtherSourcesStillInvalid()
    {
        var chessly = PgnImportService.ParsePgn("x.pgn", Game2, keepCommentOnlyAsInfo: true, playFromStartPosition: true);
        Assert.Single(chessly.Puzzles);
        Assert.Equal(0, chessly.Invalid);

        var plain = PgnImportService.ParsePgn("x.pgn", Game2.Replace("ChesslyLessonId", "OtherId"), keepCommentOnlyAsInfo: true,
            playFromStartPosition: true);
        Assert.Empty(plain.Puzzles);
        Assert.Equal(1, plain.Invalid);
    }

    [Fact]
    public void Targets_AreLiteral()
    {
        Assert.Equal("repertoire", ExternalCourseImportService.NormalizeTarget(null));
        Assert.Equal("repertoire", ExternalCourseImportService.NormalizeTarget(" REPERTOIRE "));
        Assert.Equal("course", ExternalCourseImportService.NormalizeTarget("Course"));
        Assert.Equal("chessly-u7-abc.pgn", ExternalCourseImportService.CourseFileNameFor("chessly", 7, "abc"));
    }
}
