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

    // ===== Wiedererkennen der Linien beim erneuten Holen =====

    private static string Lesson(int n) => $"0b5c4d1e-2222-4f9b-9a51-{n:d12}";

    /// <summary>Partie einer Lektion, wie RepCheck sie schickt; <paramref name="line"/> = laufende Linie der Lektion.</summary>
    internal static string Game(int lesson, string round, string title, string moves, int line = 1, string? extra = null, bool withLesson = true)
        => $"[Event \"Kurs\"]\n[Round \"{round}\"]\n[White \"{title}\"]\n[Black \"Kapitel 1\"]\n[Result \"*\"]\n"
            + (withLesson ? $"[ChesslyLessonId \"{Lesson(lesson)}\"]\n[ChesslyLine \"{line}\"]\n" : "")
            + extra + $"[SetUp \"1\"]\n[FEN \"{PgnImportService.StartPositionFen}\"]\n\n{moves} *\n";

    private const string LineA = "1. e4 e5 2. Nf3 Nc6 3. Bb5", LineB = "1. d4 d5 2. c4 e6 3. Nc3", LineC = "1. c4 e5 2. Nc3 Nf6 3. g3",
        LineNew = "1. Nf3 d5 2. g3 Nf6 3. Bg2";

    private async Task<(int CourseId, Dictionary<string, int> Ids)> ImportedAsync(params string[] games)
    {
        var res = await _service.ImportAsync(UserA, Input(string.Join("\n", games)));
        var ids = await _db.BookPuzzles.Where(p => p.BookId == res.CourseId).ToDictionaryAsync(p => p.Title!, p => p.Id);
        foreach (var id in ids.Values)
            _db.CoursePuzzleResults.Add(new CoursePuzzleResult { UserId = UserA, BookId = res.CourseId!.Value, BookPuzzleId = id });
        await _db.SaveChangesAsync();
        _db.ChangeTracker.Clear();
        return (res.CourseId!.Value, ids);
    }

    private Task<List<BookPuzzle>> LinesAsync(int courseId)
        => _db.BookPuzzles.AsNoTracking().Where(p => p.BookId == courseId).OrderBy(p => p.Round).ThenBy(p => p.Id).ToListAsync();

    private static string First(BookPuzzle p) => p.Moves.Split(' ')[0];

    [Fact]
    public async Task Reimport_InsertedLesson_KeepsEveryLineOnItsRow()
    {
        var (course, ids) = await ImportedAsync(Game(1, "1.1", "A", LineA), Game(2, "2.1", "B", LineB), Game(3, "3.1", "C", LineC));

        // Lektion 4 steht jetzt an zweiter Stelle — alle Nummern dahinter rücken nach.
        var res = await _service.ImportAsync(UserA, Input(string.Join("\n",
            Game(1, "1.1", "A", LineA), Game(4, "2.1", "Neu", LineNew), Game(2, "3.1", "B", LineB), Game(3, "4.1", "C", LineC))));

        var lines = await LinesAsync(course);
        Assert.Equal(new[] { "A", "Neu", "B", "C" }, lines.Select(l => l.Title));
        Assert.Equal(ids["A"], lines[0].Id);
        Assert.Equal(ids["B"], lines[2].Id);
        Assert.Equal(ids["C"], lines[3].Id);
        Assert.Equal(new[] { "e2e4", "g1f3", "d2d4", "c2c4" }, lines.Select(First));
        Assert.Equal(4, lines.Select(l => l.LineId).Distinct().Count());
        Assert.Equal((1, 0), (res.Added, res.Kept));
        Assert.Equal(3, await _db.CoursePuzzleResults.CountAsync());
    }

    [Fact]
    public async Task Reimport_NewLessonOnAnOccupiedRound_AddsItAndLosesNothing()
    {
        var (course, ids) = await ImportedAsync(Game(1, "1.1", "A", LineA), Game(2, "2.1", "B", LineB));

        // Zusammengeführter Stand mit alten Nummern und einer neuen Lektion auf derselben Nummer.
        await _service.ImportAsync(UserA, Input(string.Join("\n",
            Game(1, "1.1", "A", LineA), Game(4, "2.1", "Neu", LineNew), Game(2, "2.1", "B", LineB))));

        var lines = await LinesAsync(course);
        Assert.Equal(3, lines.Count);
        Assert.Equal("d2d4", First(lines.Single(l => l.Id == ids["B"])));
        Assert.Equal("g1f3", First(lines.Single(l => l.Title == "Neu")));
    }

    [Fact]
    public async Task FirstImport_TwoLessonsOnTheSameRound_BothArrive()
    {
        var (course, _) = await ImportedAsync(Game(1, "1.1", "A", LineA), Game(2, "1.1", "B", LineB));
        Assert.Equal(new[] { "A", "B" }, (await LinesAsync(course)).Select(l => l.Title));
    }

    [Fact]
    public async Task Reimport_IncompleteCourse_KeepsMissingLinesWithTheirGame_AndTheyReturnToTheirRow()
    {
        var full = new[] { Game(1, "1.1", "A", LineA), Game(2, "2.1", "B", LineB), Game(3, "3.1", "C", LineC) };
        var (course, ids) = await ImportedAsync(full);

        // Ein Kapitel fehlt im Mitschnitt: C rückt auf Nummer 2.
        var res = await _service.ImportAsync(UserA, Input(Game(1, "1.1", "A", LineA) + "\n" + Game(3, "2.1", "C", LineC)));

        var lines = await LinesAsync(course);
        Assert.Equal(3, lines.Count);
        Assert.Equal("d2d4", First(lines.Single(l => l.Id == ids["B"])));
        Assert.Equal("c2c4", First(lines.Single(l => l.Id == ids["C"])));
        Assert.Equal((0, 1), (res.Added, res.Kept));
        var source = (await _db.BookSources.AsNoTracking().SingleAsync(b => b.Id == course)).SourcePgn!;
        Assert.Equal(3, ExternalCourseImportService.CountEventHeaders(source));

        // Später wieder vollständig, B inzwischen verlängert: dieselbe Zeile.
        _db.ChangeTracker.Clear();
        await _service.ImportAsync(UserA, Input(string.Join("\n", full[0], Game(2, "2.1", "B", LineB + " Nf6 4. Bg5"), full[2])));
        lines = await LinesAsync(course);
        Assert.Equal(3, lines.Count);
        Assert.EndsWith("c1g5", lines.Single(l => l.Id == ids["B"]).Moves);
        source = (await _db.BookSources.AsNoTracking().SingleAsync(b => b.Id == course)).SourcePgn!;
        Assert.Equal(3, ExternalCourseImportService.CountEventHeaders(source));
    }

    [Fact]
    public async Task Reimport_LineInsertedInsideALesson_FollowsTheContent()
    {
        var (course, ids) = await ImportedAsync(Game(1, "1.1", "L · Line 1", LineA, 1), Game(1, "1.2", "L · Line 2", LineB, 2));

        await _service.ImportAsync(UserA, Input(string.Join("\n",
            Game(1, "1.1", "L · Line 1", LineNew, 1), Game(1, "1.2", "L · Line 2", LineA, 2), Game(1, "1.3", "L · Line 3", LineB, 3))));

        var lines = await LinesAsync(course);
        Assert.Equal(new[] { "g1f3", "e2e4", "d2d4" }, lines.Select(First));
        Assert.Equal(ids["L · Line 1"], lines[1].Id);
        Assert.Equal(ids["L · Line 2"], lines[2].Id);
    }

    [Fact]
    public async Task Reimport_EditedLine_StaysOnItsRow_AnotherLineDoesNotReplaceIt()
    {
        var (course, ids) = await ImportedAsync(Game(1, "1.1", "A", LineA), Game(2, "2.1", "B", LineB));

        await _service.ImportAsync(UserA, Input(string.Join("\n",
            Game(1, "1.1", "A neu", "{ Neuer Text } " + LineA + " a6 4. Ba4"), Game(2, "2.1", "B", LineNew))));

        var lines = await LinesAsync(course);
        var edited = lines.Single(l => l.Id == ids["A"]);
        Assert.Equal("A neu", edited.Title);
        Assert.Equal("Neuer Text", edited.Comment);
        Assert.EndsWith("b5a4", edited.Moves);
        Assert.Equal("d2d4", First(lines.Single(l => l.Id == ids["B"])));   // andere Zugfolge: eigene Linie daneben
        Assert.Equal(3, lines.Count);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Reimport_CourseStoredWithoutLessonIds_SameContentIsTheSameLine(bool noSource)
    {
        var (course, ids) = await ImportedAsync(Game(1, "1.1", "A", LineA, withLesson: false), Game(2, "2.1", "B", LineB, withLesson: false));
        if (noSource)
        {
            (await _db.BookSources.SingleAsync(b => b.Id == course)).SourcePgn = null;
            await _db.SaveChangesAsync();
            _db.ChangeTracker.Clear();
        }

        await _service.ImportAsync(UserA, Input(string.Join("\n",
            Game(4, "1.1", "Neu", LineNew), Game(1, "2.1", "A", LineA), Game(2, "3.1", "B", LineB))));

        var lines = await LinesAsync(course);
        Assert.Equal(new[] { "Neu", "A", "B" }, lines.Select(l => l.Title));
        Assert.Equal(ids["A"], lines[1].Id);
        Assert.Equal(ids["B"], lines[2].Id);
    }

    [Fact]
    public async Task Reimport_WithoutLessonIds_AnotherLineUnderTheSameRound_IsANewLine()
    {
        var (course, ids) = await ImportedAsync(Game(1, "1", "A", LineA, withLesson: false), Game(2, "2", "B", LineB, withLesson: false));

        await _service.ImportAsync(UserA, Input(string.Join("\n",
            Game(1, "1", "A", LineNew, withLesson: false), Game(2, "2", "B", LineB, withLesson: false))));

        var lines = await LinesAsync(course);
        Assert.Equal(3, lines.Count);
        Assert.Equal("e2e4", First(lines.Single(l => l.Id == ids["A"])));
    }

    [Fact]
    public async Task Import_ChesslyOrder_SetsTheReadingOrder_WhileRoundsStayWithTheirLines()
    {
        static string Order(string v) => $"[ChesslyOrder \"{v}\"]\n";
        var (course, ids) = await ImportedAsync(Game(1, "1.1", "A", LineA, extra: Order("1.1")), Game(2, "2.1", "B", LineB, extra: Order("2.1")));

        await _service.ImportAsync(UserA, Input(string.Join("\n", Game(1, "1.1", "A", LineA, extra: Order("1.1")),
            Game(4, "3.1", "Neu", LineNew, extra: Order("2.1")), Game(2, "2.1", "B", LineB, extra: Order("3.1")))));

        var lines = await LinesAsync(course);
        Assert.Equal(new[] { "A", "Neu", "B" }, lines.Select(l => l.Title));
        Assert.Equal(ids["B"], lines[2].Id);
    }

    [Fact]
    public async Task Reprocess_AfterTheImport_ChangesNothing()
    {
        var (course, _) = await ImportedAsync(Game(1, "1.1", "A", LineA), Game(4, "1.1", "Neu", LineNew), Game(2, "2.1", "B", LineB));
        (await _db.Books.SingleAsync(b => b.Id == course)).ImportVersion = 0;
        await _db.SaveChangesAsync();
        var before = (await LinesAsync(course)).Select(l => (l.Id, l.LineId, l.Round, l.Moves)).ToList();
        _db.ChangeTracker.Clear();

        var res = await new PgnImportService(_db).ReprocessFromStoredSourceAsync(course, playFromStartPosition: true, default);

        Assert.Equal((0, 0), (res.Imported, res.Updated));
        Assert.Equal(before, (await LinesAsync(course)).Select(l => (l.Id, l.LineId, l.Round, l.Moves)).ToList());
    }
}
