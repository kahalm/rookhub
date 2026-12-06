using RookHub.Api.Models;
using RookHub.Api.Services.Ebooks;

namespace RookHub.Api.Tests.Ebooks;

/// <summary>Partie-Erkennung im Buchtext (1.110.0) an echten Textausschnitten.</summary>
public class EbookGameTextTests
{
    private static List<GameTextItem> Lines(int page, params string[] lines) => lines.Select(l =>
        l.StartsWith("[D") ? new GameTextItem(page, null, int.Parse(l[2..^1])) : new GameTextItem(page, l)).ToList();

    // Danish Dynamite (Müller/Voigt), S. 13: Miniaturen mit Kopf, Ort, Diagramm mitten in der Partie.
    private static readonly string[] Danish =
    [
        "We all know that the old days have gone, but to whet your appetite we have collected some brilliancies to enjoy (don’t analyze them too deeply):",
        "Linden - Maczuski",
        "Paris 1863",
        "1.e4 e5 2.d4 exd4 3.c3 dxc3 4.Bc4 cxb2 5.Bxb2 Bb4+ 6.Nc3 Nf6 7.Nge2 Nxe4? 8.0-0 Nxc3 9.Nxc3 Bxc3 10.Bxc3 Qg5 11.Re1+ Kd8 12.f4 Qxf4 13.Bxg7 Rg8",
        "[D1]",
        "14.Qg4!! Qd6 15.Bf6+ 1–0",
        "A.Alekhine - B.Verlinsky",
        "Odessa Exhibition 04.11.1918",
        "1.e4 e5 2.d4 exd4 3.c3 dxc3 4.Nxc3 Nc6 5.Bc4 d6 6.Nf3 Nf6 7.Qb3 Qd7 8.Ng5 Ne5 9.Bb5 c6 10.f4 cxb5 11.fxe5 dxe5 12.Be3 Bd6? 13.Nxb5 0-0 14.Rd1 Ne8 15.0-0 Qe7 16.Nxd6 Nxd6 17.Qa3 Rd8 18.Nxf7 Bg4 19.Rxd6 Re8 20.Bg5 Qc7 21.Qb3 Be2 22.Nxe5+ Kh8 23.Rc1 Rf8",
        "[D2]",
        "24.Qd1!! Qa5 25.Qxe2 Qxe5",
        "26.Rd5 1–0",
    ];

    [Fact]
    public void Games_DanishMiniatures_HeaderMovesResultAndMarker()
    {
        var games = EbookGameText.Games(Lines(13, Danish));
        Assert.Equal(2, games.Count);
        var g = games[0];
        Assert.Equal("Linden", g.White);
        Assert.Equal("Maczuski", g.Black);
        Assert.Equal("Paris 1863", g.Event);
        Assert.Equal("1863", g.Date);
        Assert.Equal("1-0", g.Result);
        Assert.Equal(29, g.Sans.Count);
        Assert.Equal("O-O", g.Sans[14]);
        Assert.Equal(26, g.Markers[1]);
        Assert.Equal("A.Alekhine", games[1].White);
        Assert.Equal("B.Verlinsky", games[1].Black);
        Assert.Equal(51, games[1].Sans.Count);
        Assert.Equal(46, games[1].Markers[2]);
    }

    [Fact]
    public void Link_DiagramInGame_GetsPlyOfItsPosition()
    {
        var games = EbookGameText.Games(Lines(13, Danish));
        var links = EbookGameText.Link(games, [(1, 13, "rnbk2r1/pppp1pBp/8/8/2B2q2/8/P5PP/R2QR1K1 w - - 0 14"),
            (2, 14, "r4r1k/ppq3pp/3R4/4N1B1/4P3/1Q6/PP2b1PP/2R3K1 w - - 0 24")]);
        Assert.Equal(2, links.Count);
        Assert.Equal(new GameTextLink(1, 0, 26, 0), links[0]);
        Assert.Equal(new GameTextLink(2, 1, 46, 0), links[1]);
    }

    [Fact]
    public void Link_MisreadDiagram_NearMatchWithinTwoSquares()
    {
        var games = EbookGameText.Games(Lines(13, Danish));
        // Diagramm mit zwei falsch gelesenen Feldern (Bauer h7 fehlt, Turm g8 als Läufer): trotzdem Halbzug 26.
        var links = EbookGameText.Link(games, [(1, 13, "rnbk2b1/pppp1pB1/8/8/2B2q2/8/P5PP/R2QR1K1 w - - 0 14")]);
        Assert.Single(links);
        Assert.Equal(26, links[0].Ply);
        Assert.Equal(2, links[0].Squares);
    }

    [Fact]
    public void Link_DiagramFarOff_NotLinked()
    {
        var games = EbookGameText.Games(Lines(13, Danish));
        var links = EbookGameText.Link(games, [(1, 13, "8/8/8/4k3/8/8/4K3/8 w - - 0 1")]);
        Assert.Empty(links);
    }

    // Danish Dynamite: „10…Kf7!? 11.Bxh8? …“ ist eine eingeschobene Variante ohne Klammer — die Hauptlinie geht erst nach der
    // Klammer mit „11.Qh5+“ weiter.
    [Fact]
    public void Games_InlineVariationWithoutParentheses_IsSkipped()
    {
        var games = EbookGameText.Games(Lines(22,
            "J.Blackburne - C.Hanson",
            "England simul 1876",
            "1.e4 e5 2.d4 exd4 3.c3 dxc3 4.Bc4 cxb2 5.Bxb2 Nf6 6.e5 Bb4+ 7.Kf1?! d5 8.Bb5+ Nfd7 9.e6 fxe6 10.Bxg7 Rg8?! 10…Kf7!? 11.Bxh8? Qxh8 12.Qh5+ Kf8–+ (von der Lasa in Deutsche Schachzeitung July 1867) 11.Qh5+ Ke7 12.Qxh7",
            "[D7]",
            "12…Nf6? (12…Kd6∞) 13.Bxf6+ Kxf6 14.Qh4+ Kf7 15.Qxb4 Qg5 16.Nf3 Qxg2+ 17.Ke2 Qxh1 18.Ne5+ Kg7 1–0"));
        var g = Assert.Single(games);
        Assert.Equal("1-0", g.Result);
        Assert.Equal(36, g.Sans.Count);
        Assert.Equal("Qh5+", g.Sans[20]);
        Assert.Equal(23, g.Markers[7]);
    }

    // Chernev, „The Most Instructive Games“ (EPUB): Züge als Tabellenzellen, Figurinen, Anmerkungen als eigene Absätze mit
    // denselben Zugnummern („But not 3 … ♘c6 when 4 c4 …“).
    [Fact]
    public void Games_ChernevTableCellsWithNotes_MainLineOnly()
    {
        var games = EbookGameText.Games(Lines(9,
            "♖ GAME NINE ♜", "Passed Pawn’s Lust to Expand", "R. Fischer – H. Berliner", "New York 1960, ALEKHINE DEFENSE",
            "“A passed Pawn increases in strength,” says Capablanca, “as the number of pieces on the board diminishes.”",
            "1", "e4", "♘f6",
            "This defense to 1 e4 was first played in serious tournament chess in 1921. Previous to this no master had ever ventured on 1 … ♘f6.",
            "2", "e5", "♘d5", "3", "d4", "[D3]", "3", "…", "d6",
            "But not 3 … ♘c6 when 4 c4 ♘b6 5 d5 ♘xe5 (5 … ♘b4 6 c5 ♘6xd5 7 a3 and Black loses a Knight) 6 c5 ♘bc4 7 f4 wins a Knight.",
            "4", "c4", "♘b6", "5", "exd6", "cxd6", "6", "♘c3", "g6", "7", "♗d3", "♗g7", "8", "♘ge2",
            "Preferable to 8 ♘f3, which allows an annoying pin by 8 … ♗g4.",
            "8", "…", "♘c6", "9", "♗e3", "0–0", "10", "0–0", "e5!", "1-0"));
        var g = Assert.Single(games);
        Assert.Equal("R. Fischer", g.White);
        Assert.Equal("H. Berliner", g.Black);
        Assert.Equal("New York 1960, ALEKHINE DEFENSE", g.Event);
        Assert.Equal("e4 Nf6 e5 Nd5 d4 d6 c4 Nb6 exd6 cxd6 Nc3 g6 Bd3 Bg7 Nge2 Nc6 Be3 O-O O-O e5", string.Join(' ', g.Sans));
        Assert.Equal(5, g.Markers[3]);
    }

    // Gulko, „Lessons with a Grandmaster“: Zahl ohne Punkt, Anmerkungen in Prosa mit derselben Nummer („If 16 Bxd4 …“).
    [Fact]
    public void Games_ProseNotesWithSameNumbers_AreNotMainLine()
    {
        var games = EbookGameText.Games(Lines(16,
            "E.Geller-K.Lemer, USSR Championship, Minsk 1979",
            "1 e4 d6 2 d4 Nf6 3 Nc3 g6 4 g3 Bg7 5 Bg2 e5 6 dxe5 dxe5 7 Qxd8+ Kxd8",
            "Joel: Wow! Can he capture? If 8 Bxd4 exd4 9 Rxd4 Nf4+ followed by ... Be5 and Black's bishop becomes active.",
            "8 Nf3 Nbd7 9 b3 c6",
            "Boris: Now he plays 10 Bb2 Ke7 11 0-0-0 but I preferred another way.",
            "10 Ba3 Re8 0-1"));
        var g = Assert.Single(games);
        Assert.Equal("E.Geller", g.White);
        Assert.Equal("K.Lemer", g.Black);
        Assert.Equal("USSR Championship, Minsk 1979", g.Event);
        Assert.Equal("1979", g.Date);
        Assert.Equal("0-1", g.Result);
        Assert.Equal("e4 d6 d4 Nf6 Nc3 g6 g3 Bg7 Bg2 e5 dxe5 dxe5 Qxd8+ Kxd8 Nf3 Nbd7 b3 c6 Ba3 Re8", string.Join(' ', g.Sans));
    }

    // Theorie ohne Kopf und ohne Ergebnis ist keine Partie (Danish Dynamite, Kapitelanfang).
    [Fact]
    public void Games_TheoryLineWithoutHeaderOrResult_Ignored()
    {
        var games = EbookGameText.Games(Lines(27,
            "Chapter 1G", "Göring Gambit – Main Line",
            "1.e4 e5 2.d4 exd4 3.c3 dxc3 4.Bc4 cxb2 5.Bxb2 d5!? 6.Bxd5 Nf6 7.Bxf7+ Kxf7 8.Qxd8 Bb4+ 9.Qd2 Bxd2+ 10.Nxd2 Re8"));
        Assert.Empty(games);
    }

    // Deutsche Figurenbuchstaben und OCR-Fehler („NfS“ = Nf5).
    [Fact]
    public void Games_GermanLettersAndOcrDigits_Played()
    {
        var games = EbookGameText.Games(Lines(1,
            "Müller - Schmidt, Wien 1950",
            "1.e4 e5 2.Sf3 Sc6 3.Lb5 a6 4.La4 Sf6 5.0-0 Le7 6.Te1 b5 7.Lb3 d6 8.c3 0-0 9.h3 SaS 10.Lc2 c5 11.d4 Dc7 1/2-1/2"));
        var g = Assert.Single(games);
        Assert.Equal("1/2-1/2", g.Result);
        Assert.Equal("Na5", g.Sans[17]);
        Assert.Equal("Qc7", g.Sans[21]);
    }

    // ChessBase-Ausgabe („Chess Notes“): Spieler je Zeile mit Elo; Prosa mitten in der Zeile unterbricht die Partie, bis eine
    // passende Zugnummer am Zeilenanfang kommt.
    [Fact]
    public void Games_ChessBaseHeader()
    {
        var games = EbookGameText.Games(Lines(917,
            "Sipila,Vilka 2435", "Nyback,Tomi 2561", "TCh-FIN 2023-24 (7.1) 13.01.2024", "[Mon Hokmome]",
            "C89: Closed Ruy Lopez: Marshall Attack",
            "1.e4 e5 2.Nf3 Nc6 3.Bb5 a6 4.Ba4", "Nf6 5.0-0 Be7 6.Re1 b5 7.Bb3 0-0", "8.c3 d5 9.exd5 Nxd5 10.Nxe5 Nxe5",
            "11.Rxe5 c6 12.Re1 Bd6 13.d3 Qh4", "14.g3 Qh3 15.Re4 Nf6 16.Rh4 Qf5", "17.Nd2 Ng4 18.f3 White is slightly",
            "better. 18...Ne3 19.Qe2 Nd5 20.c4", "Nc7 21.Ne4 Be7 22.g4! Qg6 0.80/21", "[ 22...Qd7= 0.24/20 23.Rh5 Rd8 ]",
            "23.Rh5 Ne6", "Deflection 24.Ng3 Bc5+ 0-1"));
        var g = Assert.Single(games);
        Assert.Equal("Sipila,Vilka", g.White);
        Assert.Equal("Nyback,Tomi", g.Black);
        Assert.Equal("TCh-FIN 2023-24 (7.1) 13.01.2024", g.Event);
        // „18.f3 White is slightly better. 18...Ne3“: Prosa mitten in der Zeile, die Fortsetzung steht nicht am Zeilenanfang —
        // die Partie endet hier (Grenze der Erkennung; ein Diagramm danach bekommt keine Partie).
        Assert.Null(g.Result);
        Assert.Equal(35, g.Sans.Count);
        Assert.Equal("f3", g.Sans[^1]);
    }

    [Theory]
    [InlineData("Linden - Maczuski", "Linden", "Maczuski", "")]
    [InlineData("E.Geller-K.Lemer, USSR Championship, Minsk 1979", "E.Geller", "K.Lemer", " USSR Championship, Minsk 1979")]
    [InlineData("J.Blackburne - C.Hanson England simul 1876", "J.Blackburne", "C.Hanson", "England simul 1876")]
    [InlineData("N.Paarley (North London) - F.P.Carr (Athenaeum) London League 1914", "N.Paarley", "F.P.Carr", "London League 1914")]
    [InlineData("J.Zezulkin (2524) A.Karpov (2688)", "J.Zezulkin", "A.Karpov", "")]
    [InlineData("R. Fischer – H. Berliner", "R. Fischer", "H. Berliner", "")]
    public void Names_HeaderForms(string line, string white, string black, string rest)
    {
        var n = EbookGameText.Names(line);
        Assert.NotNull(n);
        Assert.Equal(white, n.Value.White);
        Assert.Equal(black, n.Value.Black);
        Assert.Equal(rest, n.Value.Tail ?? "");
    }

    [Theory]
    [InlineData("Göring Gambit – Main Line")]
    [InlineData("The Danish Gambit - an introduction")]
    [InlineData("1.e4 e5 2.d4 exd4")]
    public void Names_NoHeader(string line) => Assert.Null(EbookGameText.Names(line));

    // Chernev, Spiel 53: ein Satz mit einem Komma über einem anderen ist kein ChessBase-Kopf.
    [Fact]
    public void Games_ProseSentencesAreNoTwoLineHeader()
    {
        var games = EbookGameText.Games(Lines(58,
            "Moves by the Pawns are meaningless and quickly exhausted, White waiting them out by simply moving his Rook.",
            "Botvinnik’s play throughout has been simple, clear and logical.",
            "1.d4 Nf6 2.c4 e6 3.Nc3 Bb4 4.e3 b6 5.Be2 Bb7 6.Bf3 Bxf3"));
        Assert.Empty(games);
    }

    // Danish Dynamite S. 239: Theorie mit Varianten, am Ende „½–½ Schlechter-Spielmann“ hinter einer Nebenlinie — keine Partie.
    [Fact]
    public void Games_ResultAfterSideLineInTheory_NoGame()
    {
        var games = EbookGameText.Games(Lines(239,
            "1.e4 e5 2.d4 exd4 3.c3 dxc3 4.Nxc3 Bb4 5.Bc4 Bxc3+ 6.bxc3 d6 7.Qb3 Qd7 8.Qa4 Nc6",
            "9.Qxc3",
            "9.Qxe7+!? Ngxe7 10.Nxc3 d5! 11.exd5 (11.0-0 and 11.Be3!? come into consideration as well) 11…Nb4 12.0-0 Nbxd5 13.Nxd5 Nxd5 14.Re1 Bg4 15.Ne5 Re8 16.Bd2 Be6 17.Rac1 c6 ½–½ Schlechter-Spielmann, Mannheim 1914."));
        Assert.Empty(games);
    }

    [Fact]
    public void Link_DiagramOutsideGameText_OnlyExactAndOnPdfPages()
    {
        var games = EbookGameText.Games(Lines(13, Danish));
        var fen = "rnbk2r1/pppp1pBp/8/8/2B2q2/8/P5PP/R2QR1K1 w - - 0 14";
        Assert.Single(EbookGameText.Link(games, [(9, 14, fen)]));                       // Nachbarseite
        Assert.Empty(EbookGameText.Link(games, [(9, 30, fen)]));                        // weit weg
        Assert.Empty(EbookGameText.Link(games, [(9, 13, fen)], nearbyPages: false));    // EPUB: Kapitel zu grob
        // Frühe Eröffnungsstellung (Halbzug 9) teilen sich viele Partien und die Theorie → nie über die Seite.
        Assert.Empty(EbookGameText.Link(games, [(9, 13, "rnbqkbnr/pppp1ppp/8/8/2B1P3/8/PB3PPP/RN1QK1NR b KQkq - 0 5")]));
    }

    [Fact]
    public void Streams_EpubDiagramAtItsImage()
    {
        var blocks = new List<EpubBlock>
        {
            new(3, 0, "1.e4 e5", null), new(3, 1, null, "img/a.jpg"), new(3, 2, "2.Nf3", null), new(3, 3, null, "img/other.jpg"),
        };
        var items = EbookGameStreams.FromEpubBlocks(blocks, [new EbookDiagram { Id = 5, ImageRef = "img/a.jpg" }]);
        Assert.Equal(3, items.Count);
        Assert.Equal(5, items[1].DiagramId);
        Assert.Null(items[1].Text);
    }

    [Fact]
    public void Streams_PdfDiagramBeforeFirstLineBelowItsMiddle()
    {
        var items = new List<GameTextItem>();
        var lines = new List<PageLine>
        {
            new(4, 0, 100, 110, 50, 300, "13.Bxg7 Rg8"), new(4, 0, 400, 410, 50, 300, "14.Qg4!! Qd6"), new(4, 1, 100, 110, 320, 500, "right column"),
        };
        // Brett links zwischen 120 und 380 pt (Seite 800 hoch): Mitte 250 → vor „14.Qg4!!“.
        EbookGameStreams.Place(items, 4, lines, [new EbookDiagram { Id = 8, X = 0.1, Y = 0.15, W = 0.3, H = 0.325 }], 600, 800);
        Assert.Equal(new string?[] { "13.Bxg7 Rg8", null, "14.Qg4!! Qd6", "right column" }, items.Select(i => i.Text).ToArray());
        Assert.Equal(8, items[1].DiagramId);
    }
}
