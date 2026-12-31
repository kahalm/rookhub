using System.Text.Json;
using Chess;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Repertoires;

namespace RookHub.Api.Tests.Repertoires;

public class PositionCommentServiceTests : IDisposable
{
    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
    private readonly IMemoryCache _cache = new MemoryCache(new MemoryCacheOptions());
    private readonly PositionCommentService _svc;

    public PositionCommentServiceTests() => _svc = new PositionCommentService(_db,
        new RepertoirePositionLookupService(new RepertoireLineSource(_db, _cache), _db, new RepertoirePositionIndexer(_db)));

    public void Dispose() { _db.Dispose(); _cache.Dispose(); }

    private async Task<int> CreateUserAsync(string name)
    {
        var u = new AppUser { Username = name, Email = name + "@x.y", PasswordHash = "h" };
        _db.AppUsers.Add(u);
        await _db.SaveChangesAsync();
        return u.Id;
    }

    private async Task<int> AddAsync(int owner, string name, params string[] pgns)
    {
        var rep = new Repertoire { UserId = owner, Name = name, Kind = RepertoireKind.Opening };
        _db.Repertoires.Add(rep);
        await _db.SaveChangesAsync();
        foreach (var pgn in pgns)
            _db.RepertoireFiles.Add(new RepertoireFile { RepertoireId = rep.Id, FileName = "a.pgn", PgnContent = pgn, FileSize = pgn.Length });
        await _db.SaveChangesAsync();
        return rep.Id;
    }

    private static string Line(string moves, string chapter = "Kapitel", string color = "white", string name = "Linie", string? fen = null) =>
        $"[Event \"R\"]\n[White \"{name}\"]\n[Black \"{chapter}\"]\n[ChessableColor \"{color}\"]\n{(fen == null ? "" : $"[FEN \"{fen}\"]\n")}\n{moves} *\n\n";

    private static string FenAfter(params string[] sans)
    {
        var b = new ChessBoard();
        foreach (var s in sans) b.Move(s);
        return b.ToFen();
    }

    private Task<PositionCommentsResultDto> AskAsync(int user, string fen, string color = "w", List<int>? include = null, List<int>? exclude = null, List<int>? only = null) =>
        _svc.GetAsync(user, new PositionCommentsRequestDto { Fen = fen, Color = color, Include = include, Exclude = exclude, Only = only }, CancellationToken.None);

    private static string[] Texts(PositionCommentsResultDto r) => r.Comments.Select(c => c.Text).ToArray();

    [Fact]
    public async Task Get_CommentAfterTheMove_BelongsToThatPositionOnly()
    {
        var user = await CreateUserAsync("a");
        await AddAsync(user, "Rep", Line("1. e4 e5 2. Nf3 {Greift e5 an.} 2... Nc6 {Deckt e5.} 3. Bb5"));

        var res = await AskAsync(user, FenAfter("e4", "e5", "Nf3"));

        var comment = Assert.Single(res.Comments);
        Assert.Equal("Greift e5 an.", comment.Text);
        Assert.Equal(PositionCommentKind.Chapter, comment.Kind);
        var place = Assert.Single(comment.Places);
        Assert.Equal(("Rep", "Kapitel", false), (place.RepertoireName, place.Chapter, place.Shared));
        Assert.False(res.Truncated);
        Assert.Equal(["Deckt e5."], Texts(await AskAsync(user, FenAfter("e4", "e5", "Nf3", "Nc6"))));
        Assert.Empty((await AskAsync(user, FenAfter("e4", "e5"))).Comments);
    }

    [Theory]
    [InlineData("1. e4 e5 2. Nf3! Nc6", "g1f3|!|")]
    [InlineData("1. e4 e5 2. Nf3 $1 $16 Nc6", "g1f3|!|±")]
    [InlineData("1. e4 e5 2. Nf3 ?! +/- {Text.} Nc6 $4", "g1f3|?!|±")]
    [InlineData("1. e4 e5 2. Nf3 {Text.} Nc6!", "")]
    [InlineData("1. e4! e5 $2 2. Nf3 $146 Nc6", "")]
    [InlineData("1. e4 e5 2. Nf3 (2. Bc4 $5 = Nf6!) 2... Nc6 $6", "f1c4|!?|=")]
    [InlineData("1. e4 c5 (1... e5 2. Nc3 -+) 2. Nf3!", "b1c3||−+")]
    public void Marks_OfTheMovesFromThePosition(string moves, string expected)
    {
        var marks = PositionCommentReader.Marks(Line(moves)).Where(m => m.From == RepertoirePositionIndexer.HashFen(FenAfter("e4", "e5")));

        Assert.Equal(expected, string.Join(" ", marks.Select(m => $"{m.Uci}|{m.Sign}|{m.Evaluation}")));
    }

    [Fact]
    public void Marks_PlaysOnlyUntilTheLastSign()
    {
        var budget = new ReplayBudget(3);
        Assert.Equal(["g1f3"], PositionCommentReader.Marks(Line("1. e4 e5 2. Nf3! Nc6 3. Bb5 a6 {Text!}"), budget).Select(m => m.Uci));
        Assert.False(budget.Exhausted);
        Assert.Empty(PositionCommentReader.Marks(Line("1. e4 e5 2. Nf3 Nc6 {Gut!} 3. Bb5 a6"), new ReplayBudget(0)));
    }

    [Fact]
    public void Marks_CastlingAndPromotion_AreNamedLikeTheMovesOfTheTree()
    {
        var castling = PositionCommentReader.Marks(Line("1. O-O! Kd7 2. a8=Q $16", fen: "4k3/P7/8/8/8/8/8/4K2R w K - 0 1"));
        Assert.Equal(["e1g1", "a7a8q"], castling.Select(m => m.Uci));
    }

    [Fact]
    public async Task Get_Transposition_FindsTheCommentOfTheOtherMoveOrder()
    {
        var user = await CreateUserAsync("a");
        await AddAsync(user, "Rep", Line("1. Nf3 Nc6 2. e4 e5 {Umgestellt.} 3. Bb5"));

        Assert.Equal(["Umgestellt."], Texts(await AskAsync(user, FenAfter("e4", "e5", "Nf3", "Nc6"))));
    }

    [Fact]
    public async Task Get_ChapterThenIntroductionThenVariation()
    {
        var user = await CreateUserAsync("a");
        await AddAsync(user, "Rep",
            Line("1. e4 {[%info] Aus der Einleitung.}", "Einleitung"),
            Line("1. d4 (1. e4 {Aus der Nebenvariante.}) 1... d5", "Damenbauer"),
            Line("1. e4 {Aus dem Kapitel.} 1... e5", "Königsbauer"));

        var res = await AskAsync(user, FenAfter("e4"));

        Assert.Equal(["Aus dem Kapitel.", "Aus der Einleitung.", "Aus der Nebenvariante."], Texts(res));
        Assert.Equal([PositionCommentKind.Chapter, PositionCommentKind.Info, PositionCommentKind.Variation], res.Comments.Select(c => c.Kind));
    }

    [Fact]
    public async Task Get_SameText_StandsOnceWithAllPlacesAndTheBestKind()
    {
        var user = await CreateUserAsync("a");
        await AddAsync(user, "A", Line("1. d4 (1. e4 {Gleicher Text.}) 1... d5", "Neben"), Line("1. e4 {Gleicher  Text.} 1... e5", "Haupt"),
            Line("1. e4 {Gleicher Text.} 1... c5", "Haupt"));
        await AddAsync(user, "B", Line("1. e4 {[%cal Ge2e4] Gleicher\nText.} 1... e5", "Anderes"));

        var comment = Assert.Single((await AskAsync(user, FenAfter("e4"))).Comments);

        Assert.Equal(("Gleicher Text.", PositionCommentKind.Chapter), (comment.Text, comment.Kind));
        Assert.Equal([("A", "Haupt"), ("B", "Anderes"), ("A", "Neben")], comment.Places.Select(p => (p.RepertoireName, p.Chapter)));
        Assert.Equal(PositionCommentKind.Variation, comment.Places[2].Kind);
    }

    [Fact]
    public async Task Get_Place_NamesTheFirstBestLineAndCountsTheOthers()
    {
        var user = await CreateUserAsync("a");
        await AddAsync(user, "A", Line("1. d4 d5 (1... e5 {Gleich.}) 2. c4", name: "Neben"), Line("1. d4 e5 {Gleich.} 2. dxe5", name: "Erste"),
            Line("1. d4 e5 {Gleich.} (1... e5 {Gleich.}) 2. e4", name: "Zweite"), Line("1. d4 d5 (1... e5 {Nur neben.}) 2. e4", name: "Rand"));

        var res = await AskAsync(user, FenAfter("d4", "e5"));

        Assert.Equal([("Erste", 1, 2, 3), ("Rand", 3, 2, 1)],
            res.Comments.Select(c => Assert.Single(c.Places)).Select(p => (p.LineName, p.GameIndex, p.Ply, p.LineCount)));
    }

    /// <summary>Kurse schreiben Sätze um die Züge herum, jeder Teil steht bei einer anderen Stellung.</summary>
    [Fact]
    public async Task Get_SentenceAroundTheMoves_NamesTheMoveBeforeAndAfter()
    {
        var user = await CreateUserAsync("a");
        await AddAsync(user, "Rep", Line("1. e4 e5 2. Nf3 ({Nicht das 'übliche'} 2. Nc3 {, und das zählt, wenn Schwarz} 2... Nf6! {. Dann ist alles gut.}) 2... Nc6"));
        async Task<(string?, string, string?)> OneAsync(params string[] sans)
        {
            var c = Assert.Single((await AskAsync(user, FenAfter(sans))).Comments);
            return (c.MoveBefore, c.Text, c.MoveAfter);
        }

        Assert.Equal((null, "Nicht das 'übliche'", "2.Nc3"), await OneAsync("e4", "e5"));
        Assert.Equal(("2.Nc3", ", und das zählt, wenn Schwarz", "2...Nf6!"), await OneAsync("e4", "e5", "Nc3"));
        Assert.Equal(("2...Nf6!", ". Dann ist alles gut.", null), await OneAsync("e4", "e5", "Nc3", "Nf6"));
    }

    [Theory]
    [InlineData("1. e4 {Ein ganzer Satz.} 1... e5", null, null)]
    [InlineData("1. e4 {e5 ist die Antwort!} 1... e5", null, null)]
    [InlineData("1. e4 {...c5 ist Sizilianisch.} 1... e5", null, null)]
    [InlineData("1. e4 {Plan: Nf3 und O-O} 1... e5", null, null)]
    [InlineData("1. e4 {Gut für Weiß±} 1... e5", null, null)]
    [InlineData("1. e4 {Jetzt kommt} (1. d4 d5) 1... e5", null, null)]
    [InlineData("1. e4 {Jetzt kommt} *", null, null)]
    [InlineData("1. e4 {Jetzt kommt:} {[%cal Ge7e5]} $1 1... e5", null, "1...e5")]
    [InlineData("1. e4 (1. d4 d5 2. c4) {greift an.} 1... e5", "1.e4", null)]
    [InlineData("1. e4 $5 $16 {greift an.} 1... e5", "1.e4!? ±", null)]
    [InlineData("1. e4! $1 {greift an} 1... e5 $2", "1.e4!", "1...e5?")]
    public async Task Get_OnlyAnUnfinishedSentence_GetsItsMoves(string moves, string? before, string? after)
    {
        var user = await CreateUserAsync("a");
        await AddAsync(user, "Rep", Line(moves));

        var c = Assert.Single((await AskAsync(user, FenAfter("e4"))).Comments);
        Assert.Equal((before, after), (c.MoveBefore, c.MoveAfter));
    }

    /// <summary>Derselbe Satz am selben Zug bleibt einer, auch wenn ihn nur eine Linie bewertet.</summary>
    [Fact]
    public async Task Get_SameSentence_WithAndWithoutEvaluation_IsOneComment()
    {
        var user = await CreateUserAsync("a");
        await AddAsync(user, "Rep", Line("1. e4 {greift an.} 1... e5"), Line("1. e4 $1 $16 {greift an.} 1... c5"));

        Assert.Single((await AskAsync(user, FenAfter("e4"))).Comments);
    }

    [Theory]
    [InlineData(",", false)]
    [InlineData(".", false)]
    [InlineData("(", false)]
    [InlineData("•", false)]
    [InlineData(" … - ", false)]
    [InlineData("!?", true)]
    [InlineData("±", true)]
    [InlineData("oder", true)]
    public async Task Get_OnlyPunctuation_IsNoComment(string text, bool shown)
    {
        var user = await CreateUserAsync("a");
        await AddAsync(user, "Rep", Line($"1. e4 {{{text}}} 1... e5"), Line($"1. d4 (1. e4 {{{text}}} 1... c5) 1... d5"));

        Assert.Equal(shown, (await AskAsync(user, FenAfter("e4"))).Comments.Count > 0);
    }

    [Fact]
    public async Task Get_SentenceAroundTheMoves_CountsFromTheStartFen_AndMergesAcrossMoveOrders()
    {
        var user = await CreateUserAsync("a");
        await AddAsync(user, "Rep", Line("2. Nf3 {und jetzt} 2... Nc6", fen: FenAfter("e4", "e5")), Line("1. Nf3 Nc6 2. e4 e5 {Stark ist} 3. Bb5", name: "B"),
            Line("1. e4 e5 2. Nf3 Nc6 {Stark ist} 3. Bc4", name: "C"), Line("1. e4 e5 2. Nf3 Nc6 {Stark ist} 3. Bb5!", name: "D"));

        var c = Assert.Single((await AskAsync(user, FenAfter("e4", "e5", "Nf3"))).Comments);
        Assert.Equal(("2.Nf3", "2...Nc6"), (c.MoveBefore, c.MoveAfter));
        Assert.Equal([("3.Bb5", 2), ("3.Bc4", 1)], (await AskAsync(user, FenAfter("e4", "e5", "Nf3", "Nc6"))).Comments
            .Select(x => (x.MoveAfter, x.Places.Sum(p => p.LineCount))));
    }

    [Fact]
    public async Task Get_OnlyCommandsOrBlank_IsNoComment_AndMarkupStaysText()
    {
        var user = await CreateUserAsync("a");
        await AddAsync(user, "Rep", Line("1. e4 {[%csl Ge4][%cal Ge2e4]} { } {<b>fett</b> & [mehr]} 1... e5"));

        Assert.Equal(["<b>fett</b> & [mehr]"], Texts(await AskAsync(user, FenAfter("e4"))));
    }

    [Fact]
    public async Task Get_ForeignRepertoireIsInvisible_SharedOnesNeedToBeChosen()
    {
        var me = await CreateUserAsync("me");
        var other = await CreateUserAsync("other");
        var hidden = await AddAsync(other, "Fremd", Line("1. e4 {Fremd.} 1... e5"));
        var shared = await AddAsync(other, "Geteilt", Line("1. e4 {Geteilt.} 1... e5"));
        _db.RepertoireShares.Add(new RepertoireShare { RepertoireId = shared, OwnerId = other, RecipientId = me });
        await _db.SaveChangesAsync();
        var mine = await AddAsync(me, "Meins", Line("1. e4 {Meins.} 1... e5"));

        Assert.Equal(["Meins."], Texts(await AskAsync(me, FenAfter("e4"))));
        Assert.Empty((await AskAsync(me, FenAfter("e4"), exclude: [mine])).Comments);
        var res = await AskAsync(me, FenAfter("e4"), include: [shared, hidden]);
        Assert.Equal(["Geteilt.", "Meins."], Texts(res));
        Assert.True(res.Comments[0].Places[0].Shared);
        Assert.Equal(["Geteilt."], Texts(await AskAsync(me, FenAfter("e4"), only: [shared])));
    }

    [Fact]
    public async Task Get_OnlyLinesOfTheColor_AndInvalidColorIsRejected()
    {
        var user = await CreateUserAsync("a");
        await AddAsync(user, "Rep", Line("1. e4 {Weiß.} 1... e5", "W"), Line("1. e4 {Schwarz.} 1... c5", "S", "black"));

        Assert.Equal(["Weiß."], Texts(await AskAsync(user, FenAfter("e4"))));
        Assert.Equal(["Schwarz."], Texts(await AskAsync(user, FenAfter("e4"), "b")));
        var ex = await Assert.ThrowsAsync<DomainValidationException>(() => AskAsync(user, FenAfter("e4"), "x"));
        Assert.Equal("invalid_color", ex.Code);
    }

    [Fact]
    public async Task Get_StartPosition_ReadsWhatStandsBeforeTheFirstMove()
    {
        var user = await CreateUserAsync("a");
        await AddAsync(user, "Rep", Line("{Vor dem ersten Zug.} 1. e4 {Danach.} 1... e5"), Line("{Schwarz.} 1. e4 c5", "S", "black"));

        Assert.Equal(["Vor dem ersten Zug."], Texts(await AskAsync(user, new ChessBoard().ToFen())));
    }

    [Fact]
    public async Task Get_ChapterIntroductionBehindANullMove_BelongsToTheStartPositionOfItsLine()
    {
        var user = await CreateUserAsync("a");
        var fen = FenAfter("e4", "e5");
        await AddAsync(user, "Rep", Line("{[%info]} 1. -- {Worum es geht.}", "Eins") + Line("1. e4 e5 2. Nf3 Nc6", "Eins")
            + Line("{[%info]} 2. -- {Ab hier.}", "Zwei", fen: fen) + Line("2. Nf3 Nc6", "Zwei", fen: fen));

        var start = Assert.Single((await AskAsync(user, new ChessBoard().ToFen())).Comments);
        Assert.Equal(("Worum es geht.", PositionCommentKind.Info), (start.Text, start.Kind));
        Assert.Equal(["Ab hier."], Texts(await AskAsync(user, fen)));
    }

    [Fact]
    public async Task Get_StartPosition_LinesStartingElsewhereDoNotUseUpTheLimit()
    {
        var user = await CreateUserAsync("a");
        var fen = FenAfter("e4", "e5");
        await AddAsync(user, "A", string.Concat(Enumerable.Range(0, PositionCommentService.MaxLines + 5).Select(_ => Line("2. Nf3 {Endspiel.} 2... Nc6", fen: fen)))
            + Line("{Vorab.} 1. e4 e5"));

        var res = await AskAsync(user, new ChessBoard().ToFen());
        Assert.Equal(["Vorab."], Texts(res));
        Assert.False(res.Truncated);
    }

    [Fact]
    public async Task Get_ALargeRepertoire_LeavesRoomForTheOthers()
    {
        var user = await CreateUserAsync("a");
        await AddAsync(user, "A groß", string.Concat(Enumerable.Range(0, PositionCommentService.MaxLines + 5).Select(i => Line($"1. e4 {{Groß {i}.}} 1... c5"))));
        await AddAsync(user, "B klein", string.Concat(Enumerable.Range(0, 20).Select(i => Line($"1. e4 {{Klein {i}.}} 1... e5"))));

        var res = await AskAsync(user, FenAfter("e4"));
        Assert.Equal(20, res.Comments.Count(c => c.Text.StartsWith("Klein")));
        Assert.Equal(PositionCommentService.MaxLines, res.Comments.Count);
        Assert.StartsWith("Groß", res.Comments[0].Text);
        Assert.True(res.Truncated);
    }

    [Fact]
    public async Task Get_OwnStartPosition_CommentBeforeTheFirstMoveBelongsToIt()
    {
        var user = await CreateUserAsync("a");
        var fen = FenAfter("e4", "e5");
        await AddAsync(user, "Rep", Line("{Ab hier.} 2. Nf3 {Danach.} 2... Nc6", fen: fen));

        Assert.Equal(["Ab hier."], Texts(await AskAsync(user, fen)));
        Assert.Equal(["Danach."], Texts(await AskAsync(user, FenAfter("e4", "e5", "Nf3"))));
    }

    [Fact]
    public async Task Get_CountsSectionsLikeTheIndex_OverFilesAndHiddenGames()
    {
        var user = await CreateUserAsync("a");
        await AddAsync(user, "Rep",
            Line("1. d4 d5", "Eins").Replace("[Event \"R\"]", "[Event \"R\"]\n[RookHubHidden \"1\"]") + Line("", "Leer") + Line("1. d4 {Zwei.} 1... d5", "Zwei"),
            Line("1. e4 {Drei.} 1... e5", "Drei"));

        var comment = Assert.Single((await AskAsync(user, FenAfter("e4"))).Comments);

        Assert.Equal(("Drei.", "Drei"), (comment.Text, comment.Places[0].Chapter));
    }

    [Fact]
    public async Task Get_OneHugeLine_StopsAtTheReplayLimit()
    {
        var user = await CreateUserAsync("a");
        await AddAsync(user, "Rep", Line("1. e4 {Früh.} 1... e5 2. Nf3 Nc6 3. Ng1 Nb8 4. Nf3 Nc6 5. Ng1 Nb8"));

        Assert.False((await AskAsync(user, FenAfter("e4"))).Truncated);
        _svc.ReplayUnits = 4;
        var res = await AskAsync(user, FenAfter("e4"));
        Assert.True(res.Truncated);
        Assert.Equal(["Früh."], Texts(res));
    }

    [Fact]
    public async Task Get_MoreLinesThanTheLimitOrNoTimeLeft_IsTruncated()
    {
        var user = await CreateUserAsync("a");
        await AddAsync(user, "Rep", string.Concat(Enumerable.Range(0, PositionCommentService.MaxLines + 1).Select(i => Line($"1. e4 {{Text {i}.}} 1... e5"))));

        var res = await AskAsync(user, FenAfter("e4"));
        Assert.True(res.Truncated);
        Assert.Equal(PositionCommentService.MaxLines, res.Comments.Count);

        await AddAsync(user, "Klein", Line("1. d4 {Text.} 1... d5"));
        Assert.False((await AskAsync(user, FenAfter("d4"))).Truncated);
        _svc.Budget = TimeSpan.Zero;
        var late = await AskAsync(user, FenAfter("d4"));
        Assert.True(late.Truncated);
        Assert.Empty(late.Comments);
    }

    /// <summary>Zuordnung im Zugtext, je Fall die Stellung als Zugfolge und die erwarteten Texte (V: = aus einer Variante).</summary>
    [Theory]
    [InlineData("1. e4 e5 2. Nf3 (2. f4 {Gambit.}) {Weiter.} 2... Nc6", "e4 e5 Nf3", "Weiter.")]
    [InlineData("1. e4 e5 2. Nf3 (2. f4 {Gambit.}) {Weiter.} 2... Nc6", "e4 e5 f4", "V:Gambit.")]
    [InlineData("1. e4 e5 2. Nf3 ({Schärfer:} 2. f4 {Gambit.}) 2... Nc6", "e4 e5", "V:Schärfer:")]
    [InlineData("1. e4 e5 2. Nf3 ({Schärfer:} 2. f4 {Gambit.}) 2... Nc6", "e4 e5 f4", "V:Gambit.")]
    [InlineData("1. e4 e5 (1... c5 2. Nf3 ({Ruhiger:} {[%cal Gc2c3]} 2. c3 {Alapin.})) 2. Nf3", "e4 c5", "V:Ruhiger:")]
    [InlineData("1. e4 e5 ({•} 1... c5 {Sizilianisch.}) ({•} 1... e6 {•})", "e4", "")]
    [InlineData("1. e4 e5 ({•} 1... c5 {Sizilianisch.}) ({•} 1... e6 {•})", "e4 e6", "")]
    [InlineData("1. e4 e5 (1... c5 2. Nf3 (2. c3 {Alapin.}) 2... d6 {Sizilianisch.}) 2. Nf3 {Offen.}", "e4 c5 c3", "V:Alapin.")]
    [InlineData("1. e4 e5 (1... c5 2. Nf3 (2. c3 {Alapin.}) 2... d6 {Sizilianisch.}) 2. Nf3 {Offen.}", "e4 c5 Nf3 d6", "V:Sizilianisch.")]
    [InlineData("1. e4 e5 (1... c5 2. Nf3 (2. c3 {Alapin.}) 2... d6 {Sizilianisch.}) 2. Nf3 {Offen.}", "e4 e5 Nf3", "Offen.")]
    [InlineData("1.e4 $1 {Eins.} {Zwei.} e5?! 2.Nf3", "e4", "Eins.|Zwei.")]
    [InlineData("1. e4 e5 (1... Qh4 {Unmöglich.} 2. Nf3 {Auch nicht.}) 2. Nf3 {Offen.}", "e4 e5 Nf3", "Offen.")]
    [InlineData("1. e4 e5 (1... -- {Nullzug.} 2. d4 {Danach.}) 2. Nf3 {Offen.}", "e4", "")]
    [InlineData("1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 4... Nf6 {Eins.} 5. O-O = {Ausgleich.} +- {Oder mehr.}", "e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O", "Ausgleich.|Oder mehr.")]
    [InlineData("1. e4 e5 (1. ... c5 {Sizilianisch.}) 2. ... Nf3 {Weiter.}", "e4 c5", "V:Sizilianisch.")]
    [InlineData("1. e4 e5 (1. ... c5 {Sizilianisch.}) 2. ... Nf3 {Weiter.}", "e4 e5 Nf3", "Weiter.")]
    [InlineData("{[%info]} 1. -- {Einleitung.} 1. e4 {Danach.} 1... --", "e4", "Danach.")]
    [InlineData("1. e4 e5 2. Ke3 {Unmöglich.} (2. Nf3 {Verloren.}) 2... Nc6 {Auch.}", "e4 e5", "")]
    [InlineData("1. Nf3 Nf6 2. Ng1 Ng8 {Wieder hier.} 3. Nf3 {Zweites Mal.} (3. e4 {Oder so.})", "Nf3", "Zweites Mal.")]
    public void Read_AssignsCommentsToPositions(string moves, string position, string expected)
    {
        var found = PositionCommentReader.Read(Line(moves), RepertoireReach.Key(FenAfter(position.Split(' '))));

        Assert.Equal(expected, string.Join('|', found.Select(c => (c.IsVariation ? "V:" : "") + c.Text)));
    }

    /// <summary>Das Zeitbudget greift auch mitten in einer Linie, vor dem ersten Zug.</summary>
    [Fact]
    public void Read_TimeSpent_StopsInsideTheLine()
    {
        var time = new RepertoireLineSource.ScanBudget(TimeSpan.Zero);

        Assert.Empty(PositionCommentReader.Read(Line("1. e4 e5 {Hier.}"), RepertoireReach.Key(FenAfter("e4", "e5")), null, time));

        Assert.True(time.Exhausted);
    }

    [Fact]
    public void Read_VeryDeepBrackets_DoNotOverflow() =>
        Assert.Empty(PositionCommentReader.Read(Line("1. e4 " + new string('(', 200_000) + " {x}"), "nichts"));

    [Fact]
    public void Kind_IsLowercaseInJson() =>
        Assert.Contains("\"kind\":\"variation\"", JsonSerializer.Serialize(new PositionCommentDto { Kind = PositionCommentKind.Variation }, JsonSerializerOptions.Web));

    /// <summary>Notiz-Partien zählt der Index nicht mit, auch nicht mitten in einer Datei (exportiert und wieder hochgeladen).</summary>
    [Fact]
    public async Task Get_NoteGameInTheMiddle_DoesNotShiftTheLinesBehindIt()
    {
        var user = await CreateUserAsync("a");
        var note = Line("1. e4 {Notiz.}", name: "Info | Notiz").Replace("[Black", $"[{OwnLineNotes.NoteTag} \"1\"]\n[Black");
        await AddAsync(user, "Rep", Line("1. e4 e5 {Eins.}") + note + Line("1. d4 d5 {Zwei.}") + Line("1. c4 e5 {Drei.}"));

        Assert.Equal(["Zwei."], Texts(await AskAsync(user, FenAfter("d4", "d5"))));
        Assert.Equal(["Drei."], Texts(await AskAsync(user, FenAfter("c4", "e5"))));
    }
}
