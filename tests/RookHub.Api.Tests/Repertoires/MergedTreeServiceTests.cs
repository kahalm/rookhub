using System.Reflection;
using System.Text.Json;
using Chess;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Controllers.Repertoires;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Repertoires;

namespace RookHub.Api.Tests.Repertoires;

/// <summary>
/// Gesamtbaum (Issue #6): Fortsetzungen einer Stellung über alle gewählten Repertoires einer Farbe, mit Herkunft je Zug. Es
/// zählt die Stellung, nicht die Zugfolge.
/// </summary>
public class MergedTreeServiceTests : IDisposable
{
    private const string StartFen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

    private readonly AppDbContext _db;
    private readonly RepertoirePositionIndexer _indexer;
    private readonly MergedTreeService _svc;

    public MergedTreeServiceTests()
    {
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        _indexer = new RepertoirePositionIndexer(_db);
        // Unter Last (ganze Suite parallel) reichten 1,5 s zum Nachbauen nicht.
        _svc = new MergedTreeService(_db, _indexer) { InlineBudget = TimeSpan.FromMinutes(2) };
    }

    public void Dispose() => _db.Dispose();

    // ─── Hilfen ─────────────────────────────────────────────────────────

    private static string Line(string moves, string color = "white", string chapter = "K", string? fen = null, string name = "L") =>
        $"[Event \"R\"]\n[White \"{name}\"]\n[Black \"{chapter}\"]\n[ChessableColor \"{color}\"]\n"
        + (fen == null ? "" : $"[SetUp \"1\"]\n[FEN \"{fen}\"]\n") + $"\n{moves} *\n\n";

    private static string FenAfter(params string[] sans)
    {
        var b = new ChessBoard();
        foreach (var s in sans) b.Move(s);
        return b.ToFen();
    }

    private async Task<int> UserAsync(string name = "u")
    {
        var u = new AppUser { Username = name, Email = name + "@x.y", PasswordHash = "h" };
        _db.AppUsers.Add(u);
        await _db.SaveChangesAsync();
        return u.Id;
    }

    private async Task<int> RepertoireAsync(int owner, string name, string[] pgns, long? size = null, string? opponentJson = null)
    {
        var rep = new Repertoire { UserId = owner, Name = name, Kind = RepertoireKind.Opening, OpponentJson = opponentJson };
        _db.Repertoires.Add(rep);
        await _db.SaveChangesAsync();
        foreach (var pgn in pgns)
            _db.RepertoireFiles.Add(new RepertoireFile { RepertoireId = rep.Id, FileName = "f.pgn", PgnContent = pgn, FileSize = size ?? pgn.Length });
        await _db.SaveChangesAsync();
        return rep.Id;
    }

    private Task<int> RepertoireAsync(int owner, string name, params string[] pgns) => RepertoireAsync(owner, name, pgns, null);

    private async Task ShareAsync(int repertoireId, int owner, int recipient)
    {
        _db.RepertoireShares.Add(new RepertoireShare { RepertoireId = repertoireId, OwnerId = owner, RecipientId = recipient });
        await _db.SaveChangesAsync();
    }

    private async Task OwnColorsAsync(int user, int repertoireId, Dictionary<string, string> colors)
    {
        _db.RepertoireTrainingPrefs.Add(new RepertoireTrainingPref
        {
            UserId = user, RepertoireId = repertoireId, ChapterColorsJson = JsonSerializer.Serialize(colors),
        });
        await _db.SaveChangesAsync();
    }

    private Task<MergedTreeResultDto> TreeAsync(int user, string fen, string color = "w", int[]? include = null, int[]? exclude = null, int[]? only = null) =>
        _svc.GetAsync(user, new MergedTreeRequestDto { Fen = fen, Color = color, Include = include?.ToList(), Exclude = exclude?.ToList(), Only = only?.ToList() },
            CancellationToken.None);

    private static string[] Sans(MergedTreeResultDto r) => r.Moves.Select(m => m.San).ToArray();

    private static int[] Mainlines(MergedTreeResultDto r) => r.Repertoires.Select(x => x.MainlineCount).ToArray();

    // ─── Schreibziel: own / ownFile (C-011) ─────────────────────────────

    private async Task TargetAsync(int repertoireId, RepertoireWriteTarget target, string? courseId = null)
    {
        var rep = await _db.Repertoires.SingleAsync(r => r.Id == repertoireId);
        rep.WriteTarget = target;
        rep.ChessableCourseId = courseId;
        await _db.SaveChangesAsync();
    }

    private async Task OwnFileAsync(int repertoireId, string pgn)
    {
        _db.RepertoireFiles.Add(new RepertoireFile
        {
            RepertoireId = repertoireId, FileName = "eigene-zuege.pgn", PgnContent = pgn, FileSize = pgn.Length, IsOwnLines = true,
        });
        await _db.SaveChangesAsync();
    }

    private static (string, bool, bool)[] Own(MergedTreeResultDto r) =>
        r.Moves.Select(m => (m.San, m.Own, m.OwnFile)).OrderBy(m => m.San, StringComparer.Ordinal).ToArray();

    [Fact]
    public async Task Tree_WithoutWriteTarget_NothingIsOwn()
    {
        var user = await UserAsync();
        var a = await RepertoireAsync(user, "A", Line("1. e4 e5"));
        await OwnFileAsync(a, Line("1. d4 d5"));

        var res = await TreeAsync(user, StartFen);

        Assert.Equal(new[] { ("d4", false, false), ("e4", false, false) }, Own(res));
        Assert.Equal(RepertoireWriteTarget.None, Assert.Single(res.Repertoires).WriteTarget);
    }

    [Fact]
    public async Task Tree_NormalTarget_EveryMoveOfItIsOwn_OnlyOwnFileMovesAreOwnFile()
    {
        var user = await UserAsync();
        var target = await RepertoireAsync(user, "A", Line("1. e4 e5"));
        await OwnFileAsync(target, Line("1. d4 d5"));
        await RepertoireAsync(user, "B", Line("1. c4 e5"));
        await TargetAsync(target, RepertoireWriteTarget.White);

        var res = await TreeAsync(user, StartFen);

        Assert.Equal(new[] { ("c4", false, false), ("d4", true, true), ("e4", true, false) }, Own(res));
        Assert.Equal(new[] { RepertoireWriteTarget.White, RepertoireWriteTarget.None }, res.Repertoires.Select(r => r.WriteTarget));
        Assert.Equal(new[] { ("d5", true, true) }, Own(await TreeAsync(user, FenAfter("d4"))));
    }

    [Theory]
    [InlineData("12345", false)]
    [InlineData(null, true)]
    public async Task Tree_CourseTarget_OnlyOwnFileMovesAreOwn(string? courseId, bool oid)
    {
        var user = await UserAsync();
        var course = Line("1. e4 e5");
        if (oid) course = course.Replace("[White", "[ChessableOid \"1\"]\n[White");
        var target = await RepertoireAsync(user, "Kurs", course);
        await OwnFileAsync(target, Line("1. d4 d5"));
        await TargetAsync(target, RepertoireWriteTarget.White, courseId);

        Assert.Equal(new[] { ("d4", true, true), ("e4", false, false) }, Own(await TreeAsync(user, StartFen)));
    }

    /// <summary>Kurse anderer Lernseiten erkennt nur der Dateiname. Läuft über alle Quellen: eine neue fehlt sonst in der Regel.</summary>
    [Fact]
    public async Task Tree_ExternalCourseTarget_OnlyOwnFileMovesAreOwn()
    {
        Assert.Equal(new[] { "chesscom", "chessiverse", "chessly" }, ExternalCourseImportService.Sources.Order(StringComparer.Ordinal));
        foreach (var name in ExternalCourseImportService.Sources.Select(s => ExternalCourseImportService.FileNameFor(s, "abc-1")).Append("mein-chessly-kurs.pgn"))
        {
            var user = await UserAsync(name);
            var target = await RepertoireAsync(user, "Kurs", Line("1. e4 e5"));
            (await _db.RepertoireFiles.SingleAsync(f => f.RepertoireId == target)).FileName = name;
            await OwnFileAsync(target, Line("1. d4 d5"));
            await TargetAsync(target, RepertoireWriteTarget.White, null);

            var course = !name.StartsWith("mein");
            Assert.Equal(new[] { ("d4", true, true), ("e4", !course, false) }, Own(await TreeAsync(user, StartFen)));
        }
    }

    /// <summary>Steht der Zug in der eigenen Datei nur auf einem anderen Weg, gibt es hier nichts zu entfernen.</summary>
    [Theory]
    [InlineData(null)]
    [InlineData("12345")]
    public async Task Tree_OwnFile_NeedsAnOwnLineWithBothPositions(string? courseId)
    {
        var user = await UserAsync();
        // Die hochgeladene Linie enthält beide Stellungen, die eigene nur die nach dem Zug.
        var target = await RepertoireAsync(user, "A", Line("1. d4 d5 2. c4 e6 3. Nf3 Nf6"));
        await OwnFileAsync(target, Line("1. d4 Nf6 2. c4 e6 3. Nf3 d5"));
        await TargetAsync(target, RepertoireWriteTarget.White, courseId);

        Assert.Equal(new[] { ("Nf6", true, false) }, Own(await TreeAsync(user, FenAfter("d4", "d5", "c4", "e6", "Nf3"))));
        Assert.Equal(new[] { ("d5", true, true) }, Own(await TreeAsync(user, FenAfter("d4", "Nf6", "c4", "e6", "Nf3"))));
    }

    [Fact]
    public async Task Tree_TargetOfOtherColor_DoesNotCount_AndOwnFollowsTheColorFilter()
    {
        var user = await UserAsync();
        var target = await RepertoireAsync(user, "A", Line("1. e4 e5") + Line("1. d4 d5", "black", "S"));
        await OwnFileAsync(target, Line("1. c4 e5", "black", "S"));
        await TargetAsync(target, RepertoireWriteTarget.Black);

        Assert.Equal(new[] { ("e4", false, false) }, Own(await TreeAsync(user, StartFen)));
        Assert.Equal(new[] { ("c4", true, true), ("d4", true, false) }, Own(await TreeAsync(user, StartFen, "b")));
    }

    [Fact]
    public async Task Tree_WriteTarget_IsSelected_EvenWhenExcludedOrPrep()
    {
        var user = await UserAsync();
        var excluded = await RepertoireAsync(user, "A", Line("1. e4 e5"));
        var prep = await RepertoireAsync(user, "Prep: X", Line("1. d4 d5"));
        await TargetAsync(excluded, RepertoireWriteTarget.White);
        await TargetAsync(prep, RepertoireWriteTarget.Black);

        var white = await TreeAsync(user, StartFen, exclude: [excluded]);
        var black = await TreeAsync(user, StartFen, "b", exclude: [excluded]);

        Assert.Equal(new[] { ("e4", true, false) }, Own(white));
        Assert.Equal(new[] { true, false }, white.Repertoires.Select(r => r.Selected));
        // Für Schwarz ist „A“ kein Ziel und bleibt abgewählt; die Vorbereitung ist als Ziel dabei.
        Assert.Equal(new[] { false, true }, black.Repertoires.Select(r => r.Selected));
    }

    [Fact]
    public async Task Tree_Only_CountsExactlyThese_WithoutTheWriteTarget_AndNeverAForeignOne()
    {
        var (user, other) = (await UserAsync(), await UserAsync("o"));
        var target = await RepertoireAsync(user, "A", Line("1. e4 e5"));
        var course = await RepertoireAsync(user, "B", Line("1. d4 d5"));
        var prep = await RepertoireAsync(user, "Prep: X", Line("1. c4 c5"));
        var foreign = await RepertoireAsync(other, "Fremd", Line("1. g3 g6"));
        await TargetAsync(target, RepertoireWriteTarget.White);

        Assert.Equal(new[] { "d4" }, Sans(await TreeAsync(user, StartFen, only: [course])));
        // Die Abwahl aus dem Gesamtbaum zählt hier nicht, eine Vorbereitung muss nicht extra gewählt sein.
        Assert.Equal(new[] { "c4", "d4" }, Sans(await TreeAsync(user, StartFen, exclude: [course], only: [course, prep])).Order());
        Assert.Empty((await TreeAsync(user, StartFen, only: [foreign])).Moves);
        Assert.Empty((await TreeAsync(user, StartFen, only: [])).Moves);
    }

    [Fact]
    public async Task Tree_SharedRepertoire_NeverIsATarget()
    {
        var owner = await UserAsync("owner");
        var other = await UserAsync("other");
        var shared = await RepertoireAsync(owner, "A", Line("1. e4 e5"));
        await ShareAsync(shared, owner, other);
        await TargetAsync(shared, RepertoireWriteTarget.Both);

        var res = await TreeAsync(other, StartFen, include: [shared]);

        Assert.Equal(new[] { ("e4", false, false) }, Own(res));
        Assert.Equal(RepertoireWriteTarget.None, Assert.Single(res.Repertoires).WriteTarget);
    }

    // ─── Stellung zählt, nicht Zugfolge ─────────────────────────────────

    [Fact]
    public async Task Tree_SamePositionByDifferentMoveOrders_ShowsBothSourcesAndEveryContinuation()
    {
        var user = await UserAsync();
        var a = await RepertoireAsync(user, "A", Line("1. d4 d5 2. c4 e6 3. Nf3 Nf6 4. g3"));
        var b = await RepertoireAsync(user, "B", Line("1. d4 Nf6 2. c4 e6 3. Nf3 d5"));

        // vor dem letzten Zug von A: 3...Sf6 führt in die gemeinsame Stellung
        var before = await TreeAsync(user, FenAfter("d4", "d5", "c4", "e6", "Nf3"));
        var nf6 = Assert.Single(before.Moves);
        Assert.Equal(("Nf6", "g8f6", 2), (nf6.San, nf6.Uci, nf6.LineCount));
        Assert.Equal(new[] { a, b }, nf6.Repertoires.Select(r => r.Id));
        // In A steht der Zug so geschrieben, in B entsteht die Stellung nur anders herum.
        Assert.False(nf6.Transposition);
        Assert.Equal(new[] { false, true }, nf6.Repertoires.Select(r => r.Transposition));

        // Über die Zugfolge von B erreicht, geht es mit dem Zug aus A weiter.
        var after = await TreeAsync(user, FenAfter("d4", "Nf6", "c4", "e6", "Nf3", "d5"));
        Assert.True(after.Known);
        var g3 = Assert.Single(after.Moves);
        Assert.Equal("g3", g3.San);
        Assert.Equal(a, Assert.Single(g3.Repertoires).Id);
    }

    [Fact]
    public async Task Tree_MoveKnownOnlyByTransposition_IsMarked()
    {
        var user = await UserAsync();
        await RepertoireAsync(user, "A", Line("1. d4 d5 2. c4 e6"));

        // 1.c4 d5 steht nirgends, 2.d4 führt aber in die Stellung nach 1.d4 d5 2.c4.
        var res = await TreeAsync(user, FenAfter("c4", "d5"));

        Assert.False(res.Known);
        var d4 = Assert.Single(res.Moves);
        Assert.Equal("d4", d4.San);
        Assert.True(d4.Transposition);
        Assert.True(Assert.Single(d4.Repertoires).Transposition);
    }

    [Fact]
    public async Task Tree_LineCount_CountsEveryLineThroughThePosition_AndSortsByIt()
    {
        var user = await UserAsync();
        await RepertoireAsync(user, "A", Line("1. e4 c5 2. Nf3") + Line("1. e4 e5 2. Nf3") + Line("1. e4 e5 2. Bc4"));

        var res = await TreeAsync(user, FenAfter("e4"));

        Assert.Equal(new[] { ("e5", 2), ("c5", 1) }, res.Moves.Select(m => (m.San, m.LineCount)));
    }

    [Fact]
    public async Task Tree_PositionOnlyInVariation_IsMarked()
    {
        var user = await UserAsync();
        await RepertoireAsync(user, "A", Line("1. e4 e5 (1... c5 2. Nf3) 2. Nf3"));

        var res = await TreeAsync(user, FenAfter("e4"));

        Assert.Equal(new[] { ("c5", true), ("e5", false) }, res.Moves.OrderBy(m => m.San).Select(m => (m.San, m.VariationOnly)));
        Assert.All(res.Moves, m => Assert.False(m.Transposition));
    }

    // ─── Grundstellung ──────────────────────────────────────────────────

    [Theory]
    [InlineData(null)]
    [InlineData(StartFen)]
    public async Task Tree_StartPosition_IsKnownAndNeverATransposition(string? lineFen)
    {
        var user = await UserAsync();
        await RepertoireAsync(user, "A", Line("1. e4 e5", fen: lineFen) + Line("1. d4 d5", fen: lineFen));

        var res = await TreeAsync(user, StartFen);

        Assert.True(res.Known);
        Assert.Equal(new[] { "d4", "e4" }, Sans(res));
        Assert.All(res.Moves, m => { Assert.False(m.Transposition); Assert.All(m.Repertoires, r => Assert.False(r.Transposition)); });
    }

    [Fact]
    public async Task Tree_WithoutRepertoires_StartIsKnownAndEmpty()
    {
        var res = await TreeAsync(await UserAsync(), StartFen);

        Assert.True(res.Known);
        Assert.Empty(res.Moves);
        Assert.Empty(res.Repertoires);
    }

    // ─── Farbe ──────────────────────────────────────────────────────────

    [Fact]
    public async Task Tree_MixedRepertoire_ShowsOnlyLinesOfTheColor()
    {
        var user = await UserAsync();
        await RepertoireAsync(user, "A", Line("1. e4 e5", "white", "W") + Line("1. d4 d5", "black", "S"));

        Assert.Equal(new[] { "e4" }, Sans(await TreeAsync(user, StartFen, "w")));
        Assert.Equal(new[] { "d4" }, Sans(await TreeAsync(user, StartFen, "b")));
        // Bekannt ist die Stellung nur in der Farbe, in der sie vorkommt.
        Assert.True((await TreeAsync(user, FenAfter("e4"), "w")).Known);
        Assert.False((await TreeAsync(user, FenAfter("e4"), "b")).Known);
    }

    [Fact]
    public async Task Tree_OwnChapterColor_BeatsTheDetectedOne_ForThisUserOnly()
    {
        var owner = await UserAsync("owner");
        var other = await UserAsync("other");
        var rep = await RepertoireAsync(owner, "A", Line("1. e4 e5", "white", "Caro") + Line("1. d4 d5", "white", "caro"));
        await ShareAsync(rep, owner, other);
        await OwnColorsAsync(owner, rep, new() { [" Caro "] = "b" });

        Assert.Equal(new[] { "e4" }, Sans(await TreeAsync(owner, StartFen, "b")));
        Assert.Equal(new[] { "d4" }, Sans(await TreeAsync(owner, StartFen, "w")));
        Assert.Equal(new[] { "d4", "e4" }, Sans(await TreeAsync(other, StartFen, "w", include: [rep])));
    }

    [Fact]
    public async Task Tree_OwnColorOfALongChapterName_MatchesTheClippedIndexName()
    {
        var user = await UserAsync();
        var name = new string('x', RepertoirePositionIndexer.MaxNameLength + 20);
        var rep = await RepertoireAsync(user, "A", Line("1. e4 e5", "white", name));
        await OwnColorsAsync(user, rep, new() { [name] = "b" });

        Assert.Equal(new[] { "e4" }, Sans(await TreeAsync(user, StartFen, "b")));
        Assert.Empty((await TreeAsync(user, StartFen, "w")).Moves);
    }

    [Fact]
    public async Task Tree_RepertoireOfInfoLinesOnly_CountsForBothColors()
    {
        var user = await UserAsync();
        await RepertoireAsync(user, "A", Line("1. e4 e5", name: "Info | Vorwort"));

        Assert.Equal(new[] { "e4" }, Sans(await TreeAsync(user, StartFen, "w")));
        Assert.Equal(new[] { "e4" }, Sans(await TreeAsync(user, StartFen, "b")));
    }

    [Fact]
    public async Task Tree_IntroductionOfABlackRepertoire_ShowsOnlyForBlack()
    {
        var user = await UserAsync();
        await RepertoireAsync(user, "A",
            "[Event \"R\"]\n[White \"Info | Vorwort\"]\n[Black \"Einleitung\"]\n\n1. d4 d5 *\n\n"
            + Line("1. e4 c5", chapter: "Sizilianisch", color: "black"));

        Assert.Empty((await TreeAsync(user, StartFen, "w")).Moves);
        Assert.Equal(new[] { "d4", "e4" }, Sans(await TreeAsync(user, StartFen, "b")).Order());
    }

    /// <summary>Hat der Nutzer die übrigen Kapitel umgefärbt, folgt ihnen die Einleitung; ohne Einigkeit zählt sie für beide.</summary>
    [Fact]
    public async Task Tree_Introduction_FollowsTheOwnColorsOfTheOtherChapters()
    {
        const string intro = "[Event \"R\"]\n[White \"Info | Vorwort\"]\n[Black \"Einleitung\"]\n\n1. d4 d5 *\n\n";
        var user = await UserAsync();
        var all = await RepertoireAsync(user, "A", intro + Line("1. e4 c5", chapter: "K1") + Line("1. e4 e6", chapter: "K2"));
        await OwnColorsAsync(user, all, new() { ["K1"] = "b", ["K2"] = "b" });
        Assert.Empty((await TreeAsync(user, StartFen, "w")).Moves);
        Assert.Equal(new[] { "d4", "e4" }, Sans(await TreeAsync(user, StartFen, "b")).Order());

        var other = await UserAsync("other");
        var part = await RepertoireAsync(other, "B", intro + Line("1. e4 c5", chapter: "K1") + Line("1. c4 e6", chapter: "K2"));
        await OwnColorsAsync(other, part, new() { ["K1"] = "b" });
        Assert.Equal(new[] { "c4", "d4" }, Sans(await TreeAsync(other, StartFen, "w")).Order());
        Assert.Equal(new[] { "d4", "e4" }, Sans(await TreeAsync(other, StartFen, "b")).Order());
    }

    // ─── Auswahl ────────────────────────────────────────────────────────

    [Fact]
    public async Task Tree_Selection_OwnOnByDefault_PrepAndSharedOnlyWhenIncluded()
    {
        var me = await UserAsync("me");
        var owner = await UserAsync("owner");
        var own = await RepertoireAsync(me, "Eigen", Line("1. e4 e5"));
        var prepByName = await RepertoireAsync(me, "Prep: Gegner 2026", Line("1. d4 d5"));
        var prepByOpponent = await RepertoireAsync(me, "Umbenannt", [Line("1. c4 c5")],
            opponentJson: new RepertoireOpponentDto { Opponent = "prep:7", Color = "w" }.ToJson());
        var shared = await RepertoireAsync(owner, "Geteilt", Line("1. Nf3 d5"));
        await ShareAsync(shared, owner, me);
        var foreign = await RepertoireAsync(owner, "Fremd", Line("1. b3 e5"));

        var res = await TreeAsync(me, StartFen);
        Assert.Equal(new[] { "e4" }, Sans(res));
        Assert.Equal(new[] { own, shared, prepByName, prepByOpponent }, res.Repertoires.Select(r => r.Id));   // nach Namen
        Assert.Equal(new[] { true, false, false, false }, res.Repertoires.Select(r => r.Selected));
        Assert.Equal(new[] { false, true, false, false }, res.Repertoires.Select(r => r.Shared));
        Assert.Equal(new[] { false, false, true, true }, res.Repertoires.Select(r => r.Prep));

        var all = await TreeAsync(me, StartFen, include: [prepByName, prepByOpponent, shared, foreign]);
        Assert.Equal(new[] { "Nf3", "c4", "d4", "e4" }, Sans(all));
        Assert.DoesNotContain(all.Repertoires, r => r.Id == foreign);

        var none = await TreeAsync(me, StartFen, exclude: [own]);
        Assert.Empty(none.Moves);
        Assert.All(none.Repertoires, r => Assert.False(r.Selected));
    }

    // ─── Züge ───────────────────────────────────────────────────────────

    [Fact]
    public async Task Tree_Promotion_KeepsThePieceApart()
    {
        const string fen = "8/P6k/8/8/8/8/8/K7 w - - 0 1";
        var user = await UserAsync();
        await RepertoireAsync(user, "A", Line("1. a8=N Kg7", fen: fen));

        var res = await TreeAsync(user, fen);

        Assert.True(res.Known);
        var move = Assert.Single(res.Moves);
        Assert.Equal("a7a8n", move.Uci);
        Assert.False(move.Transposition);
    }

    [Fact]
    public async Task Tree_CastlingRight_IsPartOfThePosition()
    {
        const string fen = "4k3/8/8/8/8/8/4P3/4K2R w K - 0 1";
        var user = await UserAsync();
        await RepertoireAsync(user, "A", Line("1. O-O Kd7", fen: fen));

        Assert.Equal("e1g1", Assert.Single((await TreeAsync(user, fen)).Moves).Uci);
        // Dieselben Figuren ohne Rochaderecht sind eine andere Stellung.
        var without = await TreeAsync(user, fen.Replace(" K ", " - "));
        Assert.False(without.Known);
        Assert.Empty(without.Moves);
    }

    [Theory]
    [InlineData("rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3")]   // Matt
    [InlineData("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1")]                                   // Patt
    public async Task Tree_MateAndStalemate_HaveNoMoves(string fen)
    {
        var user = await UserAsync();
        await RepertoireAsync(user, "A", Line("1. f3 e5 2. g4 Qh4#"));

        var res = await TreeAsync(user, fen);

        Assert.Empty(res.Moves);
        Assert.Equal(fen.StartsWith("rnb1", StringComparison.Ordinal), res.Known);
    }

    [Theory]
    [InlineData("nonsense")]
    [InlineData("8/8/8/8/8/8/8/8 w - - 0 1")]
    [InlineData("rnbqkbnr/pppppppp/8/8 w KQkq - 0 1")]
    public async Task Tree_InvalidFen_IsADomainErrorWithCode(string fen)
    {
        var user = await UserAsync();

        var ex = await Assert.ThrowsAsync<DomainValidationException>(() => TreeAsync(user, fen));

        Assert.Equal("invalid_fen", ex.Code);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("white")]
    public async Task Tree_InvalidColor_IsADomainErrorWithCode(string? color)
    {
        var user = await UserAsync();

        var ex = await Assert.ThrowsAsync<DomainValidationException>(() => TreeAsync(user, StartFen, color!));

        Assert.Equal("invalid_color", ex.Code);
    }

    // ─── Hauptlinien je Repertoire ──────────────────────────────────────

    [Fact]
    public async Task Tree_MainlineCount_CountsMainLinesThroughThePosition_NotVariations()
    {
        var user = await UserAsync();
        await RepertoireAsync(user, "A", Line("1. e4 e5 2. Nf3 Nc6") + Line("1. e4 e5 2. Bc4") + Line("1. e4 c5 (1... e5 2. d4) 2. Nf3"));
        await RepertoireAsync(user, "B", Line("1. Nf3 e5 2. e4 Nc6"));
        await RepertoireAsync(user, "C", Line("1. d4 d5"));

        // B erreicht die Stellung nach 1.e4 e5 2.Nf3 Nc6 über eine Zugumstellung; in A endet dort eine Linie (kein Zug mehr).
        var res = await TreeAsync(user, FenAfter("e4", "e5", "Nf3", "Nc6"));
        Assert.True(res.Known);
        Assert.Equal(new[] { 1, 1, 0 }, Mainlines(res));

        // In der dritten Linie von A steht 1...e5 nur in der Variante.
        Assert.Equal(new[] { 2, 0, 0 }, Mainlines(await TreeAsync(user, FenAfter("e4", "e5"))));
    }

    [Theory]
    [InlineData(null)]
    [InlineData(StartFen)]
    public async Task Tree_MainlineCount_StartPosition_CountsEveryLineOfTheColor(string? lineFen)
    {
        var user = await UserAsync();
        await RepertoireAsync(user, "A",
            Line("1. e4 e5", "white", "W", lineFen) + Line("1. d4 d5", "white", "W", lineFen) + Line("1. c4 c5", "black", "S", lineFen));

        Assert.Equal(new[] { 2 }, Mainlines(await TreeAsync(user, StartFen, "w")));
        Assert.Equal(new[] { 1 }, Mainlines(await TreeAsync(user, StartFen, "b")));
    }

    [Fact]
    public async Task Tree_MainlineCount_FollowsTheOwnChapterColors()
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user, "A", Line("1. e4 e5", "white", "Caro") + Line("1. e4 c5", "white", "caro"));
        await OwnColorsAsync(user, rep, new() { ["Caro"] = "b" });

        foreach (var fen in new[] { StartFen, FenAfter("e4") })
        {
            Assert.Equal(new[] { 1 }, Mainlines(await TreeAsync(user, fen, "w")));
            Assert.Equal(new[] { 1 }, Mainlines(await TreeAsync(user, fen, "b")));
        }
    }

    [Fact]
    public async Task Tree_MainlineCount_IsZeroWhenDeselectedOrPending()
    {
        var user = await UserAsync();
        var off = await RepertoireAsync(user, "Aus", Line("1. e4 e5"));
        await RepertoireAsync(user, "Gross", [Line("1. e4 c5")], RepertoireIndexReadiness.InlineMaxBytes + 1);
        await RepertoireAsync(user, "Klein", Line("1. e4 e6"));

        foreach (var fen in new[] { StartFen, FenAfter("e4") })
            Assert.Equal(new[] { 0, 0, 1 }, Mainlines(await TreeAsync(user, fen, exclude: [off])));
    }

    // ─── Unfertiger Index ───────────────────────────────────────────────

    [Fact]
    public async Task Tree_LargeRepertoireWithoutFreshIndex_IsPendingAndPreferred()
    {
        var user = await UserAsync();
        await RepertoireAsync(user, "Klein", Line("1. e4 e5"));
        var big = await RepertoireAsync(user, "Gross", [Line("1. d4 d5")], RepertoireIndexReadiness.InlineMaxBytes + 1);
        // Index aus der Zeit vor der Farbspalte
        await _indexer.IndexAsync(big, CancellationToken.None);
        (await _db.RepertoireIndexStates.SingleAsync(s => s.RepertoireId == big)).Version = 1;
        await _db.SaveChangesAsync();

        var res = await TreeAsync(user, StartFen);

        Assert.Equal(new[] { "e4" }, Sans(res));
        Assert.True(res.Repertoires.Single(r => r.Id == big).Pending);
        Assert.False(res.Repertoires.Single(r => r.Id != big).Pending);
        Assert.Contains(big, _indexer.Queue.Snapshot());

        // Abgewählt fehlt nichts.
        Assert.All((await TreeAsync(user, StartFen, exclude: [big])).Repertoires, r => Assert.False(r.Pending));

        await _indexer.IndexAsync(big, CancellationToken.None);
        Assert.Equal(new[] { "d4", "e4" }, Sans(await TreeAsync(user, StartFen)));
    }

    /// <summary>Die Seite fragt bei jedem Zug: das enge Fenster der Durchsuch-Endpunkte passte nicht (wie <c>position-lookup</c>).</summary>
    [Fact]
    public void Endpoint_StaysOnTheGlobalLimiter() =>
        Assert.Null(typeof(RepertoireController).GetMethod(nameof(RepertoireController.MergedTree))!
            .GetCustomAttribute<EnableRateLimitingAttribute>());

    private static string[] MarksOf(MergedTreeResultDto r) => r.Moves.SelectMany(m => m.Marks.Select(k =>
        $"{m.San} {k.Sign}{k.Evaluation} {string.Join(",", k.RepertoireIds.Select(id => r.Repertoires.Single(x => x.Id == id).Name))}")).ToArray();

    [Fact]
    public async Task Marks_OneEntryPerJudgementWithItsRepertoires_AlsoInTheStartPosition()
    {
        var user = await UserAsync();
        await RepertoireAsync(user, "B", Line("1. e4! e5 2. Nf3! Nc6") + Line("1. e4! e5 2. Nf3! Nf6"));
        await RepertoireAsync(user, "A", Line("1. e4 e5 2. Nf3 $1 Nc6"));
        await RepertoireAsync(user, "C", Line("1. e4 $16 e5 2. Nf3 $6 Nc6"));
        await RepertoireAsync(user, "Schwarz", Line("1. e4 e5 2. Nf3?? Nc6", color: "black"));
        Task<MergedTreeResultDto> AskAsync(string color, params string[] sans) => _svc.GetAsync(user,
            new MergedTreeRequestDto { Fen = sans.Length == 0 ? StartFen : FenAfter(sans), Color = color }, CancellationToken.None);

        Assert.Equal(["Nf3 ! A,B", "Nf3 ?! C"], MarksOf(await AskAsync("w", "e4", "e5")));
        Assert.Equal(["Nf3 ?? Schwarz"], MarksOf(await AskAsync("b", "e4", "e5")));
        Assert.Equal(["e4 ! B", "e4 ± C"], MarksOf(await AskAsync("w")));
        Assert.Empty(MarksOf(await AskAsync("w", "e4", "e5", "Nf3")));
    }

    [Fact]
    public async Task Marks_NotReadYet_LeaveTheMovesWithoutSigns()
    {
        var user = await UserAsync();
        await RepertoireAsync(user, "A", Line("1. e4! e5"));
        var request = new MergedTreeRequestDto { Fen = StartFen, Color = "w" };
        Assert.Single(MarksOf(await _svc.GetAsync(user, request, CancellationToken.None)));
        (await _db.RepertoireIndexStates.SingleAsync()).MarksVersion = 0;
        await _db.SaveChangesAsync();

        var result = await _svc.GetAsync(user, request, CancellationToken.None);

        Assert.Equal("e4", Assert.Single(result.Moves).San);
        Assert.Empty(MarksOf(result));
        Assert.False(result.Repertoires[0].Pending);
    }
}
