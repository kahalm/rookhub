using Chess;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Repertoires;

namespace RookHub.Api.Tests.Repertoires;

public class RepertoirePositionLookupServiceTests : IDisposable
{
    private readonly AppDbContext _db;
    private readonly IMemoryCache _cache;
    private readonly RepertoirePositionLookupService _svc;

    public RepertoirePositionLookupServiceTests()
    {
        var options = new DbContextOptionsBuilder<AppDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options;
        _db = new AppDbContext(options);
        _cache = new MemoryCache(new MemoryCacheOptions());
        _svc = new RepertoirePositionLookupService(new RepertoireLineSource(_db, _cache), _db, new RepertoirePositionIndexer(_db));
    }

    public void Dispose() { _db.Dispose(); _cache.Dispose(); }

    private async Task<int> AddUserAsync(string name)
    {
        var u = new AppUser { Username = name, Email = name + "@x.y", PasswordHash = "h" };
        _db.AppUsers.Add(u);
        await _db.SaveChangesAsync();
        return u.Id;
    }

    private async Task<int> AddRepertoireAsync(int ownerId, string name, string pgn)
    {
        var rep = new Repertoire { UserId = ownerId, Name = name, Kind = RepertoireKind.Opening };
        _db.Repertoires.Add(rep);
        await _db.SaveChangesAsync();
        _db.RepertoireFiles.Add(new RepertoireFile
        {
            RepertoireId = rep.Id,
            FileName = "rep.pgn",
            PgnContent = pgn,
            FileSize = pgn.Length,
        });
        await _db.SaveChangesAsync();
        return rep.Id;
    }

    private async Task ShareAsync(int repertoireId, int ownerId, int recipientId)
    {
        _db.RepertoireShares.Add(new RepertoireShare { RepertoireId = repertoireId, OwnerId = ownerId, RecipientId = recipientId });
        await _db.SaveChangesAsync();
    }

    /// <summary>Baut die normalisierte FEN nach einer SAN-Zugfolge — robust gegen FEN-Tippfehler im Test.</summary>
    private static string FenAfter(params string[] sans)
    {
        var b = new ChessBoard();
        foreach (var s in sans) b.Move(s);
        return b.ToFen();
    }

    private const string SicilianPgn =
        "[Event \"Repertoire\"]\n[White \"Open Sicilian: 2...d6\"]\n[Black \"Sicilian Defence\"]\n\n1. e4 c5 2. Nf3 d6 3. d4 cxd4 *\n";

    [Fact]
    public async Task Lookup_PositionOnMainline_ReturnsRepertoireChapterLineAndPly()
    {
        var user = await AddUserAsync("u1");
        await AddRepertoireAsync(user, "My Sicilian", SicilianPgn);

        // Stellung nach 1.e4 c5 2.Nf3 (3 Halbzüge).
        var res = await _svc.LookupAsync(user, FenAfter("e4", "c5", "Nf3"), CancellationToken.None);

        var rep = Assert.Single(res.Repertoires);
        Assert.Equal("My Sicilian", rep.RepertoireName);
        Assert.Equal("Opening", rep.Kind);
        Assert.False(rep.Shared);
        var line = Assert.Single(rep.Lines);
        Assert.Equal("Sicilian Defence", line.Chapter);          // [Black]
        Assert.Equal("Open Sicilian: 2...d6", line.LineName);      // [White]
        Assert.Equal(0, line.GameIndex);
        Assert.Equal(3, line.Ply);
    }

    [Fact]
    public async Task Lookup_IncludesRepertoiresSharedWithMe_FlaggedShared()
    {
        var me = await AddUserAsync("me");
        var owner = await AddUserAsync("owner");
        var repId = await AddRepertoireAsync(owner, "Owner's Sicilian", SicilianPgn);
        await ShareAsync(repId, owner, me);

        var res = await _svc.LookupAsync(me, FenAfter("e4", "c5", "Nf3"), CancellationToken.None);

        var rep = Assert.Single(res.Repertoires);
        Assert.Equal("Owner's Sicilian", rep.RepertoireName);
        Assert.True(rep.Shared);
        Assert.Single(rep.Lines);
    }

    [Fact]
    public async Task Lookup_UnknownPosition_ReturnsEmpty()
    {
        var user = await AddUserAsync("u2");
        await AddRepertoireAsync(user, "My Sicilian", SicilianPgn);

        // Eine Caro-Kann-Stellung, die im Sizilianisch-Repertoire nicht vorkommt.
        var res = await _svc.LookupAsync(user, FenAfter("e4", "c6", "d4", "d5"), CancellationToken.None);

        Assert.Empty(res.Repertoires);
    }

    [Fact]
    public async Task Lookup_Transposition_MatchesRegardlessOfMoveOrder()
    {
        var user = await AddUserAsync("u3");
        // Linie über 1.Nf3 c5 2.e4 — transponiert in dieselbe Stellung wie 1.e4 c5 2.Nf3.
        var pgn = "[Event \"Repertoire\"]\n[White \"Transpo\"]\n[Black \"Sicilian\"]\n\n1. Nf3 c5 2. e4 d6 *\n";
        await AddRepertoireAsync(user, "Move-order Rep", pgn);

        var res = await _svc.LookupAsync(user, FenAfter("e4", "c5", "Nf3"), CancellationToken.None);

        var rep = Assert.Single(res.Repertoires);
        var line = Assert.Single(rep.Lines);
        Assert.Equal("Transpo", line.LineName);
    }

    /// <summary>Meldung 29.11. (Repertoire-Knopf unter dem Brett der Partieansicht): Repertoire 1.d4 d5 2.c4 e6 3.Nf3 Nf6 4.g3,
    /// Partie 1.d4 d5 2.Nf3 Nf6 3.c4 e6 4.g3 — Liste UND Baum finden die Linie, auch wenn sie nur in einer Variante steht.</summary>
    [Theory]
    [InlineData("1. d4 d5 2. c4 e6 3. Nf3 Nf6 4. g3 Be7 5. Bg2 O-O *")]
    [InlineData("1. d4 Nf6 2. c4 e6 (2... d5 3. Nf3 e6 4. g3 Be7 5. Bg2 O-O) 3. Nc3 Bb4 *")]
    [InlineData("1. d4 d5 2. c4 e6 3. Nf3 Nf6 4. g3 *")]
    public async Task LookupAndTree_TranspositionFromTheGame_FindsTheLine(string moves)
    {
        var user = await AddUserAsync("tp");
        await AddRepertoireAsync(user, "QGD", "[Event \"Repertoire\"]\n[White \"Catalan\"]\n[Black \"d4\"]\n\n" + moves + "\n");
        // Gera.Chess setzt nach dem Doppelschritt 3.c4 das e.p.-Feld anders als nach 4.g3 — die Partie endet mit g3
        var fen = FenAfter("d4", "d5", "Nf3", "Nf6", "c4", "e6", "g3");

        var list = await _svc.LookupAsync(user, fen, CancellationToken.None);
        Assert.Single(Assert.Single(list.Repertoires).Lines);

        var tree = await _svc.TreeAsync(user, fen, 4, CancellationToken.None);
        var rep = Assert.Single(tree.Repertoires);
        Assert.True(rep.Occurrences >= 1);
        // dieselbe Stellung über die Zugfolge mit Doppelschritt am Ende (1.d4 Nf6 2.Nf3 e6 3.g3 d5 4.c4 → e.p.-Feld c3)
        var viaDouble = await _svc.LookupAsync(user, FenAfter("d4", "Nf6", "Nf3", "d5", "g3", "e6", "c4"), CancellationToken.None);
        Assert.Single(viaDouble.Repertoires);
    }

    [Fact]
    public async Task Lookup_OnlyReturnsOwnRepertoires()
    {
        var mine = await AddUserAsync("mine");
        var other = await AddUserAsync("other");
        await AddRepertoireAsync(other, "Someone else's", SicilianPgn);

        var res = await _svc.LookupAsync(mine, FenAfter("e4", "c5", "Nf3"), CancellationToken.None);

        Assert.Empty(res.Repertoires);
    }

    [Fact]
    public async Task Lookup_PositionInVariation_ReturnsLineWithPlyMinusOne()
    {
        var user = await AddUserAsync("u4");
        // Hauptlinie 1.e4 e5; Variante (1...c5 2.Nf3) hängt am ersten Zug.
        var pgn = "[Event \"Repertoire\"]\n[White \"e4 with sidelines\"]\n[Black \"Open Games\"]\n\n1. e4 e5 (1... c5 2. Nf3 d6) 2. Nf3 Nc6 *\n";
        await AddRepertoireAsync(user, "e4 Rep", pgn);

        // Stellung nach 1.e4 c5 2.Nf3 kommt NUR in der Variante vor.
        var res = await _svc.LookupAsync(user, FenAfter("e4", "c5", "Nf3"), CancellationToken.None);

        var rep = Assert.Single(res.Repertoires);
        var line = Assert.Single(rep.Lines);
        Assert.Equal(-1, line.Ply);
    }

    // ===== [FEN]-Header: Linien, die NICHT in der Grundstellung beginnen =====
    // piratechess schreibt je Chessable-Linie die Startstellung der Variante als [FEN]-Header.
    // Wird der ignoriert, ist der erste Zug aus der Grundstellung illegal und die ganze Linie
    // fehlt still im Index (Prod: ~7.700 solche Linien).

    private const string FenHeaderPgn =
        "[Event \"Kurs\"]\n[White \"Turmendspiel\"]\n[Black \"Endspiele\"]\n" +
        "[FEN \"8/8/8/8/8/5k2/4p3/4K2R w K - 0 1\"]\n\n1. Rh3+ Kg2 2. Rh8 *\n";

    [Fact]
    public async Task Lookup_LineStartingFromFenHeader_IsFound()
    {
        var user = await AddUserAsync("f1");
        await AddRepertoireAsync(user, "Endspiel-Rep", FenHeaderPgn);

        // Stellung nach 1.Rh3+ — nur erreichbar, wenn die [FEN]-Startstellung benutzt wird.
        var board = ChessBoard.LoadFromFen("8/8/8/8/8/5k2/4p3/4K2R w K - 0 1");
        board.Move("Rh3+");

        var res = await _svc.LookupAsync(user, board.ToFen(), CancellationToken.None);

        var rep = Assert.Single(res.Repertoires);
        var line = Assert.Single(rep.Lines);
        Assert.Equal("Turmendspiel", line.LineName);
        Assert.Equal("Endspiele", line.Chapter);
    }

    [Fact]
    public async Task Lookup_FenHeaderStartPositionItself_IsFound()
    {
        var user = await AddUserAsync("f2");
        await AddRepertoireAsync(user, "Endspiel-Rep", FenHeaderPgn);

        var res = await _svc.LookupAsync(user, "8/8/8/8/8/5k2/4p3/4K2R w K - 0 1", CancellationToken.None);

        Assert.Single(res.Repertoires);
    }

    [Fact]
    public async Task Tree_LineStartingFromFenHeader_ReturnsContinuation()
    {
        var user = await AddUserAsync("f3");
        await AddRepertoireAsync(user, "Endspiel-Rep", FenHeaderPgn);

        var res = await _svc.TreeAsync(user, "8/8/8/8/8/5k2/4p3/4K2R w K - 0 1", 0, CancellationToken.None);

        var rep = Assert.Single(res.Repertoires);
        var rh3 = Assert.Single(rep.Moves);
        Assert.Equal("Rh3", rh3.San);          // Tokenizer strippt das '+'
    }

    [Fact]
    public async Task Lookup_EmptyFenHeader_FallsBackToStartPosition()
    {
        var user = await AddUserAsync("f5");
        // piratechess schreibt fuer Linien aus der Grundstellung ein LEERES [FEN ""] (PirateChessLib.cs:322)
        // — in Prod ~34 mal. Das darf nicht als unbrauchbare FEN gelten (Linie waere sonst weg),
        // sondern muss auf die Grundstellung zurueckfallen.
        var pgn = "[Event \"Kurs\"]\n[White \"Leerer Header\"]\n[Black \"Kapitel\"]\n[FEN \"\"]\n\n1. e4 c5 2. Nf3 *\n";
        await AddRepertoireAsync(user, "Rep", pgn);

        var res = await _svc.LookupAsync(user, FenAfter("e4", "c5", "Nf3"), CancellationToken.None);

        var rep = Assert.Single(res.Repertoires);
        Assert.Equal("Leerer Header", Assert.Single(rep.Lines).LineName);
    }

    [Fact]
    public async Task Lookup_EmptyFenHeader_DoesNotIndexTheStartPositionAsAMatch()
    {
        var user = await AddUserAsync("f6");
        // Gegenprobe zur Regel "Startstellung nur bei EIGENER [FEN] mitindizieren": ein leerer
        // Header ist keine eigene Startstellung — sonst matchte dieses Repertoire auf die
        // Grundstellung und damit auf jede frische Partie.
        var pgn = "[Event \"Kurs\"]\n[White \"Leerer Header\"]\n[Black \"Kapitel\"]\n[FEN \"\"]\n\n1. e4 c5 *\n";
        await AddRepertoireAsync(user, "Rep", pgn);

        var res = await _svc.LookupAsync(user, new ChessBoard().ToFen(), CancellationToken.None);

        Assert.Empty(res.Repertoires);
    }

    [Fact]
    public async Task Lookup_UnusableFenHeader_SkipsLineInsteadOfIndexingWrongPositions()
    {
        var user = await AddUserAsync("f4");
        // Kaputte FEN: die Linie darf NICHT ersatzweise aus der Grundstellung gespielt werden.
        var pgn = "[Event \"Kurs\"]\n[White \"Kaputt\"]\n[Black \"X\"]\n[FEN \"nonsense\"]\n\n1. e4 e5 *\n";
        await AddRepertoireAsync(user, "Rep", pgn);

        var res = await _svc.LookupAsync(user, FenAfter("e4"), CancellationToken.None);

        Assert.Empty(res.Repertoires);
    }

    // ===== Baummodus =====

    /// <summary>Der Weg in den Gesamtbaum: kürzeste Zugfolge je Farbe, auch über eine Umstellung oder aus einer Variante.</summary>
    [Fact]
    public async Task Tree_Paths_ShortestRoutePerColor_FromVariationsToo()
    {
        var user = await AddUserAsync("route");
        await AddRepertoireAsync(user, "Weiß", "[Event \"R\"]\n[White \"A\"]\n[Black \"W\"]\n[ChessableColor \"white\"]\n\n1. e4 e5 2. Nf3 (2. Bc4 Nc6 3. Nf3 Bc5) 2... Nc6 3. Bb5 *\n");
        await AddRepertoireAsync(user, "Schwarz", "[Event \"R\"]\n[White \"B\"]\n[Black \"S\"]\n[ChessableColor \"black\"]\n\n1. Nf3 Nc6 2. e4 e5 3. Bc4 Bc5 *\n");

        var both = await _svc.TreeAsync(user, FenAfter("e4", "e5", "Nf3", "Nc6", "Bc4"), 0, CancellationToken.None);
        Assert.Equal(new[] { "w: e4 e5 Bc4 Nc6 Nf3", "b: Nf3 Nc6 e4 e5 Bc4" }, both.Paths.Select(p => $"{p.Color}: {string.Join(' ', p.Moves)}"));

        var white = await _svc.TreeAsync(user, FenAfter("e4", "e5", "Nf3", "Nc6", "Bb5"), 0, CancellationToken.None);
        Assert.Equal(new[] { "w: e4 e5 Nf3 Nc6 Bb5" }, white.Paths.Select(p => $"{p.Color}: {string.Join(' ', p.Moves)}"));
        Assert.Empty((await _svc.TreeAsync(user, FenAfter("h4"), 0, CancellationToken.None)).Paths);
    }

    [Fact]
    public async Task Tree_Paths_OwnStartPosition_HasNone()
    {
        var user = await AddUserAsync("route-fen");
        await AddRepertoireAsync(user, "Endspiel-Rep", FenHeaderPgn);

        var res = await _svc.TreeAsync(user, "8/8/8/8/8/5k2/4p3/4K2R w K - 0 1", 0, CancellationToken.None);

        Assert.Single(res.Repertoires);
        Assert.Empty(res.Paths);
    }

    [Fact]
    public async Task Tree_Paths_ChosenChapterColor_Wins()
    {
        var user = await AddUserAsync("route-own");
        var rep = await AddRepertoireAsync(user, "Weiß", "[Event \"R\"]\n[White \"A\"]\n[Black \"Kapitel\"]\n[ChessableColor \"white\"]\n\n1. e4 e5 2. Nf3 *\n");
        _db.RepertoireTrainingPrefs.Add(new RepertoireTrainingPref { UserId = user, RepertoireId = rep, ChapterColorsJson = "{\"Kapitel\":\"b\"}" });
        await _db.SaveChangesAsync();

        var res = await _svc.TreeAsync(user, FenAfter("e4"), 0, CancellationToken.None);

        Assert.Equal("b", Assert.Single(res.Paths).Color);
    }

    [Fact]
    public async Task Tree_FromMainlinePosition_ReturnsFollowingMoves()
    {
        var user = await AddUserAsync("t1");
        await AddRepertoireAsync(user, "My Sicilian", SicilianPgn);   // 1.e4 c5 2.Nf3 d6 3.d4 cxd4

        var res = await _svc.TreeAsync(user, FenAfter("e4", "c5", "Nf3"), 0, CancellationToken.None);

        var rep = Assert.Single(res.Repertoires);
        Assert.Equal("My Sicilian", rep.RepertoireName);
        Assert.Equal(1, rep.Occurrences);
        Assert.False(rep.Truncated);
        var d6 = Assert.Single(rep.Moves);
        Assert.Equal("d6", d6.San);
        Assert.Equal(1, d6.Count);
        var d4 = Assert.Single(d6.Children);
        Assert.Equal("d4", d4.San);
        var cxd4 = Assert.Single(d4.Children);
        Assert.Equal("cxd4", cxd4.San);
        Assert.True(cxd4.IsEnd);                                       // Linie endet hier
    }

    [Fact]
    public async Task Tree_MergesBranchesAcrossLines_AndCountsPaths()
    {
        var user = await AddUserAsync("t2");
        // Zwei Linien mit gemeinsamem Anfang, die nach 2...d6 bzw. 2...Nc6 auseinanderlaufen.
        var pgn =
            "[Event \"R\"]\n[White \"Najdorf\"]\n[Black \"Sicilian\"]\n\n1. e4 c5 2. Nf3 d6 3. d4 *\n\n" +
            "[Event \"R\"]\n[White \"Sveshnikov\"]\n[Black \"Sicilian\"]\n\n1. e4 c5 2. Nf3 Nc6 3. d4 *\n";
        await AddRepertoireAsync(user, "Sicilian Rep", pgn);

        var res = await _svc.TreeAsync(user, FenAfter("e4", "c5", "Nf3"), 0, CancellationToken.None);

        var rep = Assert.Single(res.Repertoires);
        Assert.Equal(2, rep.Occurrences);
        Assert.Equal(2, rep.Moves.Count);
        Assert.Equal(new[] { "d6", "Nc6" }, rep.Moves.Select(m => m.San).ToArray());
        Assert.All(rep.Moves, m => Assert.Equal(1, m.Count));
        // Jeder Zweig ist eindeutig EINER Linie zuzuordnen → Kapitel/Linie fürs „Trainieren".
        Assert.Equal("Najdorf", rep.Moves[0].LineName);
        Assert.Equal("Sicilian", rep.Moves[0].Chapter);
        Assert.Equal(0, rep.Moves[0].GameIndex);
        Assert.Equal("Sveshnikov", rep.Moves[1].LineName);
        Assert.Equal(1, rep.Moves[1].GameIndex);
    }

    [Fact]
    public async Task Tree_SharedPrefixFromTwoLines_IsAmbiguous_NoLineReference()
    {
        var user = await AddUserAsync("t3");
        // Beide Linien spielen 2...d6, trennen sich erst im 4. Zug.
        var pgn =
            "[Event \"R\"]\n[White \"A\"]\n[Black \"Sicilian\"]\n\n1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 *\n\n" +
            "[Event \"R\"]\n[White \"B\"]\n[Black \"Sicilian\"]\n\n1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Qxd4 Nc6 *\n";
        await AddRepertoireAsync(user, "Sicilian Rep", pgn);

        var res = await _svc.TreeAsync(user, FenAfter("e4", "c5", "Nf3"), 0, CancellationToken.None);

        var rep = Assert.Single(res.Repertoires);
        var d6 = Assert.Single(rep.Moves);
        Assert.Equal(2, d6.Count);                                     // beide Linien laufen hier durch
        Assert.Null(d6.LineName);                                      // mehrdeutig → keine Linien-Referenz
        Assert.Null(d6.GameIndex);
        var cxd4 = Assert.Single(Assert.Single(d6.Children).Children); // 3.d4 → 3...cxd4
        Assert.Equal(2, cxd4.Children.Count);                          // 4.Nxd4 / 4.Qxd4
        Assert.Equal("A", cxd4.Children[0].LineName);                  // ab hier wieder eindeutig
        Assert.Equal("B", cxd4.Children[1].LineName);
    }

    [Fact]
    public async Task Tree_IncludesVariations_NotJustMainline()
    {
        var user = await AddUserAsync("t4");
        // Nach 1.e4 c5 2.Nf3 stehen Hauptzug d6 und die Variante Nc6 zur Wahl.
        var pgn = "[Event \"R\"]\n[White \"Open Sicilian\"]\n[Black \"Sicilian\"]\n\n1. e4 c5 2. Nf3 d6 (2... Nc6 3. Bb5) 3. d4 *\n";
        await AddRepertoireAsync(user, "e4 Rep", pgn);

        var res = await _svc.TreeAsync(user, FenAfter("e4", "c5", "Nf3"), 0, CancellationToken.None);

        var rep = Assert.Single(res.Repertoires);
        Assert.Equal(new[] { "d6", "Nc6" }, rep.Moves.Select(m => m.San).ToArray());
        Assert.Equal("Bb5", Assert.Single(rep.Moves[1].Children).San);
    }

    [Fact]
    public async Task Tree_RespectsMaxDepth()
    {
        var user = await AddUserAsync("t5");
        await AddRepertoireAsync(user, "My Sicilian", SicilianPgn);   // ab der Stellung: d6, d4, cxd4

        var res = await _svc.TreeAsync(user, FenAfter("e4", "c5", "Nf3"), 2, CancellationToken.None);

        var rep = Assert.Single(res.Repertoires);
        var d6 = Assert.Single(rep.Moves);
        var d4 = Assert.Single(d6.Children);
        Assert.Empty(d4.Children);                                     // 3...cxd4 liegt jenseits der Tiefe
    }

    [Fact]
    public async Task Tree_StartPosition_ReturnsFirstMoves()
    {
        var user = await AddUserAsync("t6");
        await AddRepertoireAsync(user, "My Sicilian", SicilianPgn);

        var res = await _svc.TreeAsync(user, FenAfter(), 0, CancellationToken.None);   // Grundstellung

        var rep = Assert.Single(res.Repertoires);
        Assert.Equal("e4", Assert.Single(rep.Moves).San);
    }

    [Fact]
    public async Task Tree_UnknownPosition_ReturnsEmpty()
    {
        var user = await AddUserAsync("t7");
        await AddRepertoireAsync(user, "My Sicilian", SicilianPgn);

        var res = await _svc.TreeAsync(user, FenAfter("e4", "c6", "d4", "d5"), 0, CancellationToken.None);

        Assert.Empty(res.Repertoires);
    }

    [Fact]
    public async Task Tree_OnlyReturnsReadableRepertoires()
    {
        var mine = await AddUserAsync("t8");
        var other = await AddUserAsync("t8other");
        await AddRepertoireAsync(other, "Someone else's", SicilianPgn);

        var res = await _svc.TreeAsync(mine, FenAfter("e4", "c5", "Nf3"), 0, CancellationToken.None);

        Assert.Empty(res.Repertoires);
    }

    [Fact]
    public async Task Tree_SharedRepertoire_IsFlaggedShared()
    {
        var me = await AddUserAsync("t9");
        var owner = await AddUserAsync("t9owner");
        var repId = await AddRepertoireAsync(owner, "Owner's Sicilian", SicilianPgn);
        await ShareAsync(repId, owner, me);

        var res = await _svc.TreeAsync(me, FenAfter("e4", "c5", "Nf3"), 0, CancellationToken.None);

        var rep = Assert.Single(res.Repertoires);
        Assert.True(rep.Shared);
    }

    // ─── Auswahl und Farbe („Linien dieser Stellung" im Gesamtbaum) ─────────────────────────────────

    private Task<RookHub.Api.DTOs.Repertoires.PositionLookupResultDto> RequestAsync(int user, string? color = null, int[]? include = null,
        int[]? exclude = null, int? repertoireId = null, int[]? only = null) =>
        _svc.LookupAsync(user, new RookHub.Api.DTOs.Repertoires.PositionLookupRequestDto
        {
            Fen = FenAfter("e4", "c5"), Color = color, Include = include?.ToList(), Exclude = exclude?.ToList(), RepertoireId = repertoireId, Only = only?.ToList(),
        }, CancellationToken.None);

    [Fact]
    public async Task Lookup_Only_SearchesExactlyThese()
    {
        var user = await AddUserAsync("only");
        await AddRepertoireAsync(user, "A", "[Event \"R\"]\n[White \"W\"]\n[Black \"K\"]\n\n1. e4 c5 2. Nf3 *");
        var second = await AddRepertoireAsync(user, "B", "[Event \"R\"]\n[White \"W\"]\n[Black \"K\"]\n\n1. e4 c5 2. Nc3 *");

        var res = await RequestAsync(user, only: [second]);

        Assert.Equal(second, Assert.Single(res.Repertoires).RepertoireId);
        Assert.Equal(1, res.ReadableRepertoires);
    }

    [Fact]
    public async Task Lookup_Color_KeepsOnlyLinesOfTheColor_OwnChapterColorFirst()
    {
        var user = await AddUserAsync("col");
        var rep = await AddRepertoireAsync(user, "Gemischt",
            "[Event \"R\"]\n[White \"W\"]\n[Black \"Weiss\"]\n[ChessableColor \"white\"]\n\n1. e4 c5 2. Nf3 *\n\n" +
            "[Event \"R\"]\n[White \"S\"]\n[Black \"Schwarz\"]\n[ChessableColor \"black\"]\n\n1. e4 c5 2. Nc3 *\n\n");

        Assert.Equal(2, (await RequestAsync(user)).TotalLines);
        var white = await RequestAsync(user, "w");
        Assert.Equal(1, white.TotalLines);
        Assert.Equal("W", Assert.Single(Assert.Single(white.Repertoires).Lines).LineName);
        Assert.Equal("S", Assert.Single(Assert.Single((await RequestAsync(user, "b", repertoireId: rep)).Repertoires).Lines).LineName);

        _db.RepertoireTrainingPrefs.Add(new RepertoireTrainingPref { UserId = user, RepertoireId = rep, ChapterColorsJson = "{\"Weiss\":\"b\"}" });
        await _db.SaveChangesAsync();
        Assert.Empty((await RequestAsync(user, "w")).Repertoires);
        Assert.Equal(2, (await RequestAsync(user, "b")).TotalLines);
    }

    [Fact]
    public async Task Lookup_Selection_AppliesOnlyWhenAListIsGiven()
    {
        var me = await AddUserAsync("sel");
        var owner = await AddUserAsync("selowner");
        var own = await AddRepertoireAsync(me, "Eigen", SicilianPgn);
        var prep = await AddRepertoireAsync(me, "Prep: Gegner 2026", SicilianPgn);
        var shared = await AddRepertoireAsync(owner, "Geteilt", SicilianPgn);
        await ShareAsync(shared, owner, me);
        static int[] Ids(RookHub.Api.DTOs.Repertoires.PositionLookupResultDto r) => r.Repertoires.Select(x => x.RepertoireId).Order().ToArray();

        Assert.Equal(new[] { own, prep, shared }, Ids(await RequestAsync(me)));
        Assert.Equal(new[] { own, prep, shared }, Ids(await RequestAsync(me, "w")).Concat(Ids(await RequestAsync(me, "b"))).Order());
        var defaults = await RequestAsync(me, include: []);
        Assert.Equal(new[] { own }, Ids(defaults));
        Assert.Equal(1, defaults.ReadableRepertoires);
        Assert.Equal(new[] { prep, shared }, Ids(await RequestAsync(me, include: [prep, shared], exclude: [own])));
    }

    /// <summary>Dieselbe Regel wie im Gesamtbaum: das Schreibziel der Farbe ist immer dabei, für die andere Farbe nicht.</summary>
    [Fact]
    public async Task Lookup_Selection_WriteTargetOfTheColor_IsAlwaysIncluded_ButOnlyTheOwn()
    {
        var me = await AddUserAsync("ziel");
        var owner = await AddUserAsync("zielowner");
        var own = await AddRepertoireAsync(me, "Eigen", SicilianPgn);
        var shared = await AddRepertoireAsync(owner, "Geteilt", SicilianPgn);
        await ShareAsync(shared, owner, me);
        foreach (var rep in _db.Repertoires) rep.WriteTarget = RepertoireWriteTarget.White;
        await _db.SaveChangesAsync();

        var white = await RequestAsync(me, "w", exclude: [own]);
        Assert.Equal(1, white.ReadableRepertoires);
        Assert.Equal(1, (await RequestAsync(me, "w", exclude: [own], repertoireId: own)).ReadableRepertoires);
        Assert.Equal(0, (await RequestAsync(me, "b", exclude: [own])).ReadableRepertoires);
        Assert.Equal(0, (await RequestAsync(me, exclude: [own])).ReadableRepertoires);
    }

    [Fact]
    public async Task Lookup_InvalidColor_IsADomainErrorWithCode()
    {
        var user = await AddUserAsync("badcol");
        var ex = await Assert.ThrowsAsync<RookHub.Api.Exceptions.DomainValidationException>(() => RequestAsync(user, "white"));
        Assert.Equal("invalid_color", ex.Code);
    }

    // ─── Last-Fall: Grundstellung in vielen großen Repertoires (1.138.3) ───────────────────────────────

    private const string StartFen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

    /// <summary>PGN mit <paramref name="lines"/> Linien, alle ab der Grundstellung mit eigener <c>[FEN]</c> wie die
    /// Chessable-Exporte auf Prod (daher stehen dort 63 089 Linien unter der Grundstellung) (unterschiedliche Fortsetzungen).</summary>
    private static string ManyLinesPgn(int lines)
    {
        string[] first = { "e4", "d4", "c4", "Nf3", "g3", "b3" };
        string[] reply = { "e5", "d5", "c5", "Nf6", "e6", "c6", "g6", "d6" };
        var sb = new System.Text.StringBuilder();
        for (int i = 0; i < lines; i++)
            sb.Append($"[Event \"R\"]\n[White \"Line {i}\"]\n[Black \"Chapter {i % 3}\"]\n[SetUp \"1\"]\n[FEN \"{StartFen}\"]\n\n1. {first[i % first.Length]} {reply[(i / first.Length) % reply.Length]} *\n\n");
        return sb.ToString();
    }

    [Fact]
    public async Task Lookup_StartPositionInManyRepertoires_CapsLinesPerRepertoire_AndCountsAll()
    {
        var user = await AddUserAsync("many");
        const int reps = 30, linesEach = 45;
        var pgn = ManyLinesPgn(linesEach);
        for (int r = 0; r < reps; r++) await AddRepertoireAsync(user, $"Rep {r:D2}", pgn);
        // 30 Repertoires baut die Anfrage selbst in den Index; unter Last (ganze Suite parallel) reichten 1,5 s nicht.
        _svc.InlineBudget = TimeSpan.FromMinutes(2);

        var res = await _svc.LookupAsync(user, new ChessBoard().ToFen(), CancellationToken.None);

        Assert.Equal(0, res.PendingRepertoires);
        Assert.Equal(reps, res.ReadableRepertoires);
        Assert.Equal(reps, res.Repertoires.Count);
        Assert.Equal(reps * linesEach, res.TotalLines);
        Assert.All(res.Repertoires, rep =>
        {
            Assert.Equal(linesEach, rep.LineCount);
            Assert.Equal(RepertoirePositionLookupService.OverviewLinesPerRepertoire, rep.Lines.Count);
            Assert.Equal(Enumerable.Range(0, RepertoirePositionLookupService.OverviewLinesPerRepertoire), rep.Lines.Select(l => l.GameIndex));
            Assert.All(rep.Lines, l => Assert.StartsWith("Line ", l.LineName));
        });
    }

    [Fact]
    public async Task Lookup_SingleRepertoire_PagesThroughLines_AndTakeZeroReturnsAll()
    {
        var user = await AddUserAsync("pager");
        var pgn = ManyLinesPgn(45);
        var a = await AddRepertoireAsync(user, "A", pgn);
        await AddRepertoireAsync(user, "B", pgn);
        var start = new ChessBoard().ToFen();
        _svc.InlineBudget = TimeSpan.FromMinutes(2);

        var page = await _svc.LookupAsync(user, start, a, 20, 15, CancellationToken.None);
        var rep = Assert.Single(page.Repertoires);
        Assert.Equal(a, rep.RepertoireId);
        Assert.Equal(45, rep.LineCount);
        Assert.Equal(Enumerable.Range(20, 15), rep.Lines.Select(l => l.GameIndex));
        Assert.Equal("Line 20", rep.Lines[0].LineName);

        var all = await _svc.LookupAsync(user, start, a, 0, 0, CancellationToken.None);
        Assert.Equal(45, Assert.Single(all.Repertoires).Lines.Count);
    }

    [Fact]
    public async Task Lookup_SingleRepertoire_NotReadable_ReturnsNothing()
    {
        var me = await AddUserAsync("me2");
        var other = await AddUserAsync("other2");
        var foreign = await AddRepertoireAsync(other, "Foreign", SicilianPgn);

        var res = await _svc.LookupAsync(me, FenAfter("e4", "c5", "Nf3"), foreign, 0, 0, CancellationToken.None);

        Assert.Empty(res.Repertoires);
        Assert.Equal(0, res.ReadableRepertoires);
    }

    [Fact]
    public async Task Tree_StartPositionInManyRepertoires_StaysUnderTotalNodeCap()
    {
        var user = await AddUserAsync("tree-many");
        // Je Repertoire viele verschiedene Fortsetzungen → ohne Gesamtdeckel trüge jedes bis zu 1500 Knoten bei.
        var sb = new System.Text.StringBuilder();
        string[] w = { "e4", "d4", "c4", "Nf3", "g3", "b3", "f4", "Nc3" };
        string[] b = { "e5", "d5", "c5", "Nf6", "e6", "c6", "g6", "d6", "b6", "a6" };
        string[] w2 = { "a3", "h3", "a4", "h4", "Na3", "Nh3" };
        int i = 0;
        foreach (var x in w) foreach (var y in b) foreach (var z in w2)
            sb.Append($"[Event \"R\"]\n[White \"L{i++}\"]\n\n1. {x} {y} 2. {z} *\n\n");
        var pgn = sb.ToString();   // 8·10·6 = 480 Linien, ~570 Knoten
        const int reps = 25;
        for (int r = 0; r < reps; r++) await AddRepertoireAsync(user, $"T{r:D2}", pgn);

        _svc.TreeBudget = TimeSpan.FromMinutes(2);   // unter Last darf das Zeitbudget nicht vor dem Knotendeckel greifen
        var res = await _svc.TreeAsync(user, new ChessBoard().ToFen(), 0, CancellationToken.None);

        Assert.Equal(reps, res.Repertoires.Count);
        static int Count(IEnumerable<RookHub.Api.DTOs.Repertoires.PositionTreeNodeDto> n) => n.Sum(x => 1 + Count(x.Children));
        var total = res.Repertoires.Sum(r => Count(r.Moves));
        Assert.True(total <= RepertoirePositionLookupService.MaxTreeNodesTotal
            + reps * RepertoirePositionLookupService.MinTreeNodesPerRepertoire, $"{total} Knoten");
        Assert.False(res.Repertoires[0].Truncated);                 // die ersten bekommen ihren ganzen Baum
        Assert.True(res.Repertoires[^1].Truncated);                 // die letzten nur noch den Anfang, mit Hinweis
        Assert.NotEmpty(res.Repertoires[^1].Moves);
    }
}
