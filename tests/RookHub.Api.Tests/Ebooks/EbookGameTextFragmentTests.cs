using RookHub.Api.Services.Ebooks;

namespace RookHub.Api.Tests.Ebooks;

/// <summary>Fragmente ab Zug N (1.112.0): eine Zugfolge, die nicht bei Zug 1 beginnt, wird ab dem Diagramm davor angespielt.</summary>
public class EbookGameTextFragmentTests
{
    private static List<GameTextItem> Lines(int page, params string[] lines) => lines.Select(l =>
        l.StartsWith("[D") ? new GameTextItem(page, null, int.Parse(l[2..^1])) : new GameTextItem(page, l)).ToList();

    // Bogdanov, Rook Endgames from Morphy to Carlsen (Prod #718), Zukertort – Steinitz, London 1872: Kopf, Diagramm mit
    // Schwarz am Zug, Partie ab Zug 32, Anmerkung mit eigenen Zugnummern, zweites Diagramm nach „43 Kg1 (D)“.
    private const string D1 = "4r3/1p3k1p/p7/6p1/8/8/PP1R2KP/8 b - - 0 1";
    private const string D2 = "8/1p6/p7/6k1/7p/1R6/PPr5/6K1 b - - 0 1";

    private static readonly string[] Zukertort =
    [
        "2) Zukertort – Steinitz",
        "Match (1), London 1872",
        "[D1]",
        "Black to play",
        "This is from Steinitz’s first (non-championship) match with Zukertort. Black has an extra pawn and it is enough to win.",
        "32...Kf6 33 Kf3 h5 34 h4 gxh4! 35 Rd4 Kg5 36 Rd5+ Kg6 37 Rd6+ Kf5 38 Rd4 h3 39 Rh4 Kg5 40 Rxh3 h4 41 Kf2 Rc8 42 Rb3 Rc2+?!",
        "Up to this point Black played well, but here 42...b5!? would have been more accurate. Then 43 a4 would be a real sacrifice in view of 43...Rf8+ 44 Kg2 bxa4! 45 Rb4 Rf4! 46 Rb6 a5.",
        "43 Kg1 (D)",
        "[D2]",
        "Black to play",
        "43...b5?",
        "A serious error, after which White can draw.",
    ];

    private static Dictionary<int, string> Fens(params (int Id, string Fen)[] d) => d.ToDictionary(x => x.Id, x => x.Fen);

    [Fact]
    public void Games_FragmentAfterDiagram_StartsAtDiagramWithMoveNumberAndSide()
    {
        var g = Assert.Single(EbookGameText.Games(Lines(8, Zukertort), Fens((1, D1), (2, D2))));
        Assert.Equal("4r3/1p3k1p/p7/6p1/8/8/PP1R2KP/8 b - - 0 32", g.StartFen);
        Assert.Equal("Zukertort", g.White);
        Assert.Equal("Steinitz", g.Black);
        Assert.Equal("Match (1), London 1872", g.Event);
        Assert.False(g.Line);
        // 32...Kf6 … 42...Rc2+ 43 Kg1 43...b5 — die Anmerkung (42...b5, 43 a4 …) gehört nicht dazu.
        Assert.Equal(["Kf6", "Kf3", "h5", "h4", "gxh4", "Rd4"], g.Sans.Take(6));
        Assert.Equal(["Rc2+", "Kg1", "b5"], g.Sans.TakeLast(3));
        Assert.Equal(23, g.Sans.Count);
        Assert.Equal(0, g.Markers[1]);
        Assert.Equal(22, g.Markers[2]);
    }

    [Fact]
    public void Link_Fragment_StartDiagramAtPlyZero_LaterDiagramOnlyExact()
    {
        var items = Lines(8, Zukertort);
        var games = EbookGameText.Games(items, Fens((1, D1), (2, D2)));
        var links = EbookGameText.Link(games, [(1, 8, D1), (2, 8, D2)], nearbyPages: false);
        Assert.Equal([new GameTextLink(1, 0, 0, 0), new GameTextLink(2, 0, 22, 0)], links.OrderBy(l => l.DiagramId));
        // Ein Feld anders im zweiten Diagramm (Bauer b7 fehlt): bei einer Partie ab Zug 1 ginge das als Lesefehler durch, beim
        // Fragment nicht.
        var misread = "8/8/p7/6k1/7p/1R6/PPr5/6K1 b - - 0 1";
        var g2 = EbookGameText.Games(items, Fens((1, D1), (2, misread)));
        Assert.Equal([1], EbookGameText.Link(g2, [(1, 8, D1), (2, 8, misread)], nearbyPages: false).Select(l => l.DiagramId));
    }

    [Fact]
    public void Games_WithoutDiagramFens_NoFragment()
    {
        Assert.Empty(EbookGameText.Games(Lines(8, Zukertort)));
    }

    [Fact]
    public void Games_FragmentWithIllegalMove_Discarded()
    {
        // Das Diagramm zeigt eine andere Stellung (Turm auf e8 fehlt): „41...Rc8“ geht nicht → das ganze Fragment fällt weg.
        var wrong = "8/1p3k1p/p7/6p1/8/8/PP1R2KP/8 b - - 0 1";
        var games = EbookGameText.Games(Lines(8, Zukertort), Fens((1, wrong)));
        Assert.DoesNotContain(games, g => g.Markers.ContainsKey(1));
    }

    [Fact]
    public void Games_SideFromNotation_WhiteToMove()
    {
        // Steinitz – Zukertort, London 1883 (#718): „48 Kxc2?“ — Weiß am Zug, obwohl die FEN „b“ sagt.
        var items = Lines(10,
            "4) Steinitz – Zukertort", "London 1883", "[D7]", "White to play",
            "48 Kxc2? Rxf3 49 Rg1 Re3 50 Kd2 Rxe4");
        var g = Assert.Single(EbookGameText.Games(items, Fens((7, "8/5pk1/7p/6pP/4P1P1/1r1K1P2/2p5/2R5 b - - 0 1"))));
        Assert.Equal("8/5pk1/7p/6pP/4P1P1/1r1K1P2/2p5/2R5 w - - 0 48", g.StartFen);
        Assert.Equal(["Kxc2", "Rxf3", "Rg1", "Re3", "Kd2", "Rxe4"], g.Sans);
    }

    [Fact]
    public void Games_MoveNumberOfDiagramFenContradicts_NoFragment()
    {
        // Die Diagramm-FEN trägt Zug 30 — „48 Kxc2“ gehört dann nicht zu diesem Diagramm.
        var items = Lines(10, "[D7]", "48 Kxc2? Rxf3 49 Rg1 Re3 50 Kd2 Rxe4");
        Assert.Empty(EbookGameText.Games(items, Fens((7, "8/5pk1/7p/6pP/4P1P1/1r1K1P2/2p5/2R5 w - - 0 30"))));
    }

    [Fact]
    public void Games_FragmentMidSentence_IsComment()
    {
        // „Now it looks as if …, since 5 Rxh3? g2 …“ (Prod #1004): eine Anmerkung, kein Fragment.
        var items = Lines(2, "[D3]", "White to move",
            "Now it looks as if White is in trouble, since 5 Rxh3? g2 6 Rh4+ Kf5 7 Rh5+ Kf6 8 Rh6+ Kg7 is winning for Black.");
        Assert.Empty(EbookGameText.Games(items, Fens((3, "8/8/8/7R/2K2k2/6pp/8/8 w - - 0 1"))));
    }

    [Fact]
    public void Games_LabelledVariation_IsNoFragment()
    {
        // „A) 32...b5? 33.b4 …“ (Prod #4221, Analysediagramm): eine Variante, kein Partieverlauf.
        var items = Lines(26, "[D4]", "analysis diagram", "A) 32...b5? 33.b4 Ke4 34.h4 d4 35.h5 h6+ 36.Kg6 f4");
        Assert.Empty(EbookGameText.Games(items, Fens((4, "8/1p4pp/p7/3pkpK1/8/P5P1/1P2PP1P/8 b - - 0 1"))));
    }

    [Fact]
    public void Games_MovesBetweenDiagramAndFragment_NoFragment()
    {
        // Zwischen Diagramm und „48 …“ stehen schon Züge: die Stellung ist eine andere.
        var items = Lines(10, "[D7]", "47...Rb3 is met by", "48 Kxc2? Rxf3 49 Rg1 Re3 50 Kd2 Rxe4");
        Assert.Empty(EbookGameText.Games(items, Fens((7, "8/5pk1/7p/6pP/4P1P1/1r1K1P2/2p5/2R5 w - - 0 1"))));
    }

    [Fact]
    public void Games_TooShortFragment_Dropped()
    {
        var items = Lines(10, "[D7]", "48 Kxc2? Rxf3", "And White resigned a few moves later.");
        Assert.Empty(EbookGameText.Games(items, Fens((7, "8/5pk1/7p/6pP/4P1P1/1r1K1P2/2p5/2R5 w - - 0 1"))));
    }

    [Fact]
    public void Games_GarbledExpectedMove_EndsFragmentBeforeVariation()
    {
        // „7.к d3“ (OCR, Prod #1068): danach kommt „7.e5“ als Variante — das Fragment endet vorher (hier: zu kurz → weg).
        var items = Lines(304, "[D5]", "6...b5 7.к d3", "By far the most popular way of parrying the threat.", "7.e5",
            "This runs into the typical:", "7...b4 8.exf6 exf6");
        Assert.Empty(EbookGameText.Games(items, Fens((5, "rnbqk2r/pp2ppbp/2pp1np1/6B1/3PPP2/2N5/PPPQ2PP/R3KBNR b KQkq - 0 1"))));
    }

    [Fact]
    public void Games_NextFragmentAfterForeignDiagram_StartsThere()
    {
        // Zwei Aufgaben hintereinander: das erste Fragment endet am zweiten Diagramm (andere Stellung, fremde Zugnummer).
        var items = Lines(10,
            "[D7]", "48 Kxc2? Rxf3 49 Rg1 Re3 50 Kd2 Rxe4",
            "[D1]", "32...Kf6 33 Kf3 h5 34 h4 gxh4");
        var games = EbookGameText.Games(items, Fens((7, "8/5pk1/7p/6pP/4P1P1/1r1K1P2/2p5/2R5 w - - 0 1"), (1, D1)));
        Assert.Equal(2, games.Count);
        Assert.Equal([7], games[0].Markers.Keys);
        Assert.Equal([1], games[1].Markers.Keys);
        Assert.Equal("4r3/1p3k1p/p7/6p1/8/8/PP1R2KP/8 b - - 0 32", games[1].StartFen);
    }

    // Terekhov, The Life & Games of Vasily Smyslov I (Prod #846, EPUB), Dzagurov – Smyslov, Moscow 1935: das Fragment beginnt
    // mitten im Satz („… an interesting idea: 17.Qc1!“); die Diagramm-FEN trägt Zug 17, Weiß am Zug.
    private const string Dz = "r4rk1/1pp2ppp/1n6/4P3/p2Pp1b1/P7/BPP1NqPP/R2QR2K w - - 0 17";

    private static readonly string[] Dzagurov =
    [
        "Dzagurov – Smyslov",
        "Leninsky House of Pioneers championship",
        "Moscow 1935",
        "[D9]",
        "It seems that Black is more active, but White finds an interesting idea: 17.Qc1! The point is that after 17…Bxe2 18.Qd2 Rad8 19.c3, White wins back the piece and then the e4-pawn too. The game continued:",
        "17…Rad8 18.c3 c5? A mistake, but it was not easy to maintain the balance. Black should have played 18…e3!, but to play this, one has to see the trick 19.Ng3 Bf3! and taking the bishop leads only to a draw by perpetual check.",
        "19.Ng3! cxd4 20.Nxe4 (20.Qg5! Be6 21.Nh5 g6 22.Nf6+ Kg7 23.Rxe4 Bxa2 24.Rh4! was winning outright) 20…Qh4 21.Nd6 dxc3 22.Qxc3 Rd7?",
    ];

    [Fact]
    public void Games_FragmentMidProse_FenCarriesMoveNumber_StartsThere()
    {
        var g = Assert.Single(EbookGameText.Games(Lines(9, Dzagurov), Fens((9, Dz))));
        Assert.Equal(Dz, g.StartFen);
        Assert.Equal(("Dzagurov", "Smyslov"), (g.White, g.Black));
        Assert.False(g.Line);
        // Die Variante im ersten Absatz (17…Bxe2 18.Qd2 …) und in der Klammer gehört nicht dazu.
        Assert.Equal(["Qc1", "Rad8", "c3", "c5", "Ng3", "cxd4", "Nxe4", "Qh4", "Nd6", "dxc3", "Qxc3", "Rd7"], g.Sans);
        Assert.Equal(0, g.Markers[9]);
        Assert.Equal([new GameTextLink(9, 0, 0, 0)], EbookGameText.Link([g], [(9, 9, Dz)], nearbyPages: false));
    }

    [Fact]
    public void Games_FragmentMidProse_BlackToMove()
    {
        var items = Lines(8, "[D1]", "Black has an extra pawn, and Steinitz converted it smoothly: 32...Kf6 33 Kf3 h5 34 h4 gxh4! 35 Rd4 Kg5");
        var g = Assert.Single(EbookGameText.Games(items, Fens((1, "4r3/1p3k1p/p7/6p1/8/8/PP1R2KP/8 b - - 0 32"))));
        Assert.Equal("4r3/1p3k1p/p7/6p1/8/8/PP1R2KP/8 b - - 0 32", g.StartFen);
        Assert.Equal(["Kf6", "Kf3", "h5", "h4", "gxh4", "Rd4", "Kg5"], g.Sans);
        Assert.True(g.Line);
    }

    [Theory]
    [InlineData("r4rk1/1pp2ppp/1n6/4P3/p2Pp1b1/P7/BPP1NqPP/R2QR2K w - - 0 1")]    // FEN ohne Zugnummer
    [InlineData("r4rk1/1pp2ppp/1n6/4P3/p2Pp1b1/P7/BPP1NqPP/R2QR2K w - - 0 18")]   // andere Zugnummer
    [InlineData("r4rk1/1pp2ppp/1n6/4P3/p2Pp1b1/P7/BPP1NqPP/R2QR2K b - - 0 17")]   // andere Seite am Zug
    public void Games_FragmentMidProse_FenWithoutMatchingNumber_NoFragment(string fen)
    {
        var items = Lines(9, "[D9]", "White finds an interesting idea: 17.Qc1! Rad8 18.c3 c5 19.Ng3 cxd4 and wins.");
        Assert.Empty(EbookGameText.Games(items, Fens((9, fen))));
    }

    [Fact]
    public void Games_FragmentMidProse_InParentheses_NoFragment()
    {
        var items = Lines(9, "[D9]", "White to play (17.Qc1! Rad8 18.c3 c5 19.Ng3 cxd4 was stronger) and the game went on.");
        Assert.Empty(EbookGameText.Games(items, Fens((9, Dz))));
    }

    [Fact]
    public void Games_FragmentMidProse_LaterParagraphWithSameNumber_NotTheVariation()
    {
        // Prosa nennt erst eine Variante („Instead 17.Qd2 …“), der Partieverlauf steht im nächsten Absatz ab „17.Qc1“: die
        // Variante wird kein Fragment (der Absatz selbst auch nicht — zwischen Diagramm und ihm stehen schon Züge).
        var items = Lines(9, "[D9]", "Instead 17.Qd2 Rad8 18.c3 c5 19.Ng3 cxd4 would be bad.", "17.Qc1! Rad8 18.c3 c5 19.Ng3 cxd4");
        Assert.Empty(EbookGameText.Games(items, Fens((9, Dz))));
    }

    [Fact]
    public void Link_DiagramInFullGameOnSamePage_BeatsFragment()
    {
        // Prod #3681: die ganze Partie steht auf der Seite (Diagramm ohne Textstelle in ihr), dahinter beginnt am Diagramm ein
        // Fragment mitten im Satz. Die ganze Partie gewinnt.
        var full = Assert.Single(EbookGameText.Games(Lines(13, "Linden - Maczuski", "Paris 1863",
            "1.e4 e5 2.d4 exd4 3.c3 dxc3 4.Bc4 cxb2 5.Bxb2 Bb4+ 6.Nc3 Nf6 7.Nge2 Nxe4? 8.0-0 Nxc3 9.Nxc3 Bxc3 10.Bxc3 Qg5 11.Re1+ Kd8 12.f4 Qxf4 13.Bxg7 Rg8 14.Qg4 Qd6 15.Bf6+ 1–0")));
        var fen = "rnbk2r1/pppp1pBp/8/8/2B2q2/8/P5PP/R2QR1K1 w - - 0 14";
        var frag = new DetectedGame { StartFen = fen, Line = true, StartPage = 13, EndPage = 13 };
        frag.Placements.AddRange(full.Placements.Skip(26));
        frag.Sans.AddRange(full.Sans.Skip(26));
        frag.Markers[1] = 0;
        var links = EbookGameText.Link([full, frag], [(1, 13, fen)]);
        Assert.Equal([new GameTextLink(1, 0, 26, 0)], links);
    }

    [Fact]
    public void Games_GameFromMoveOne_Unchanged()
    {
        var items = Lines(13, "Linden - Maczuski", "Paris 1863",
            "1.e4 e5 2.d4 exd4 3.c3 dxc3 4.Bc4 cxb2 5.Bxb2 Bb4+ 6.Nc3 Nf6 7.Nge2 Nxe4? 8.0-0 Nxc3 9.Nxc3 Bxc3 10.Bxc3 Qg5 11.Re1+ Kd8 12.f4 Qxf4 13.Bxg7 Rg8",
            "[D1]", "14.Qg4!! Qd6 15.Bf6+ 1–0");
        var g = Assert.Single(EbookGameText.Games(items, Fens((1, "rnbk2r1/pppp1pBp/8/8/2B2q2/8/P5PP/R2QR1K1 w - - 0 14"))));
        Assert.Null(g.StartFen);
        Assert.Equal(29, g.Sans.Count);
    }
}
