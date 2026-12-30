using RookHub.Api.Services.Ebooks;
using Xunit;

namespace RookHub.Api.Tests.Ebooks;

/// <summary>Zugrecht-Marken neben dem Brett werden für das ganze Buch gedeutet: „B“ heißt im englischen Buch Schwarz, im
/// spanischen (Blancas) Weiß — bis 1.200.1 galt es überall als Schwarz (Befund 23.12.2026: 16 Bücher, rund 3 600 falsche Zugrechte).</summary>
public class EbookSideMarksTests
{
    /// <summary>Ein Zeichen mit eigenem Aussehen: gleiche <paramref name="glyph"/> = gleiches Muster.</summary>
    private static SideMark Mark(char glyph, double aspect, int holes, SideMarkShape shape = SideMarkShape.Other, double cy = 0.2, bool right = false)
    {
        var rnd = new Random(glyph);
        var form = new byte[EbookSideMarkReader.FormSize * EbookSideMarkReader.FormSize];
        for (var i = 0; i < form.Length; i++) form[i] = rnd.Next(2) == 0 ? (byte)0 : (byte)255;
        // Form zählt nur bei den Buchstaben, die sich in ihr unterscheiden müssen: Linienzüge in 16 × 16 Feldern.
        (int X, int Y)[]? path = glyph switch
        {
            'N' => [(0, 15), (0, 0), (14, 15), (14, 0)],
            'n' => [(0, 15), (3, 0), (11, 15), (14, 0)],   // kursiv
            'W' => [(0, 0), (4, 15), (7, 4), (10, 15), (14, 0)],
            'w' => [(0, 0), (2, 15), (7, 3), (8, 15), (14, 0)],   // kursiv
            'Ч' => [(0, 0), (0, 7), (13, 7), (14, 0), (14, 15)],
            _ => null,
        };
        if (path != null)
        {
            Array.Clear(form);
            foreach (var (p, q) in path.Zip(path.Skip(1)))
                for (var t = 0; t <= 60; t++)
                {
                    int x = (int)Math.Round(p.X + (q.X - p.X) * t / 60.0), y = (int)Math.Round(p.Y + (q.Y - p.Y) * t / 60.0);
                    form[y * EbookSideMarkReader.FormSize + x] = form[y * EbookSideMarkReader.FormSize + x + 1] = 255;
                }
        }
        return new SideMark(right, 0.05, cy, 0.06, aspect, holes, shape, form);
    }

    private static SideMark B => Mark('B', 0.83, 2);
    private static SideMark N => Mark('N', 0.93, 0);
    private static SideMark W => Mark('W', 1.4, 0);
    private static SideMark S => Mark('S', 0.7, 0);

    /// <summary>Buch aus Wiederholungen; <c>null</c> = Brett ohne Zeichen.</summary>
    private static List<IReadOnlyList<SideMark>> Book(int repeat, params SideMark?[] marks) =>
        Enumerable.Range(0, repeat).SelectMany(_ => marks).Select(m => (IReadOnlyList<SideMark>)(m == null ? [] : [m])).ToList();

    private static string Sides(IReadOnlyList<IReadOnlyList<SideMark>> book, string? language, string votes = "")
    {
        var v = Enumerable.Range(0, book.Count).Select(i => i < votes.Length && votes[i] != '-' ? votes[i] : (char?)null).ToArray();
        return new string(EbookSideMarks.Decide(book, language, v).Sides.Select(s => s ?? '-').ToArray());
    }

    private static string Repeat(string s, int n) => string.Concat(Enumerable.Repeat(s, n));

    [Theory]
    [InlineData("es")]
    [InlineData("fr")]
    [InlineData("it")]
    public void Decide_RomanceBook_BIsWhite_NIsBlack(string language) =>
        Assert.Equal(Repeat("wb", 10), Sides(Book(10, B, N), language));

    [Theory]
    [InlineData("en")]
    [InlineData("cs")]     // Prod #3744: Sprache falsch erkannt, gedruckt ist W/B
    [InlineData("ru")]     // Prod #5046: russischer Text, Marken W/B
    [InlineData(null)]
    public void Decide_WideLetterAgainstB_IsAlwaysWhiteAgainstBlack(string? language) =>
        Assert.Equal(Repeat("wb", 10), Sides(Book(10, W, B), language));

    [Theory]
    [InlineData("cs")]     // Prod #3744, tatsächlich gemessen: 1,03
    [InlineData("es")]
    [InlineData("en")]
    [InlineData(null)]
    public void Decide_NarrowTypewriterW_IsReadByItsShape(string? language) =>
        Assert.Equal(Repeat("wb", 10), Sides(Book(10, Mark('W', 1.03, 0), B), language));

    [Theory]
    [InlineData("es")]
    [InlineData("fr")]
    [InlineData("it")]
    public void Decide_WideN_IsStillBlack(string language)
    {
        // Fettes oder kursives „N“ ist breiter als hoch (DejaVu Serif Bold 1,14, C059 kursiv 1,24) und galt als „W“.
        foreach (var n in new[] { Mark('N', 1.14, 0), Mark('N', 1.2, 0), Mark('n', 1.24, 0), Mark('n', 1.33, 0) })
            Assert.Equal(Repeat("wb", 20), Sides(Book(20, B, n), language));
    }

    [Theory]
    [InlineData("ru")]     // Prod #5046, tatsächlich gemessen: kursiv, 1,18
    [InlineData("es")]
    [InlineData(null)]
    public void Decide_NarrowItalicW_IsWhite(string? language) =>
        Assert.Equal(Repeat("wb", 10), Sides(Book(10, Mark('w', 1.18, 0), B), language));

    [Fact]
    public void Decide_RussianBook_BIsWhite_ChIsBlack() =>
        Assert.Equal(Repeat("wb", 10), Sides(Book(10, B, Mark('Ч', 0.8, 0)), "ru"));

    [Theory]
    [InlineData("es")]
    [InlineData("ru")]
    [InlineData(null)]
    public void Decide_UnclearLetterBetweenNAndW_StaysUnknown_UntilTheTextProvesIt(string? language)
    {
        // Kein „N“ (ab 1,35 zu breit), kein „W“ (läuft nach unten nicht zu).
        var book = Book(20, B, Mark('N', 1.4, 0));
        Assert.Equal(new string('-', 40), Sides(book, language));
        Assert.Equal(Repeat("wb", 20), Sides(book, language, Repeat("wb", 6)));   // B/N
        Assert.Equal(Repeat("bw", 20), Sides(book, language, Repeat("bw", 6)));   // doch W/B
        Assert.Equal(new string('-', 40), Sides(Book(20, B, Mark('N', 1.2, 0)), null));   // N erkannt, Sprache offen
    }

    [Fact]
    public void Decide_NarrowW_InAnEnglishBook_IsWhite() =>
        Assert.Equal(Repeat("wb", 10), Sides(Book(10, Mark('W', 1.2, 0), B), "en"));

    [Fact]
    public void Decide_GermanBook_WIsWhite_SIsBlack() => Assert.Equal(Repeat("bw", 10), Sides(Book(10, S, W), "de"));

    [Fact]
    public void Decide_NarrowLettersWithoutKnownLanguage_StayUnknown_UntilTheTextProvesThem()
    {
        var book = Book(10, B, N);
        Assert.Equal(new string('-', 20), Sides(book, null));
        Assert.Equal(Repeat("wb", 10), Sides(book, null, Repeat("wb", 6)));
        Assert.Equal(new string('-', 20), Sides(book, null, Repeat("w-", 10)));   // nur Weiß belegt: genügt nicht
    }

    [Fact]
    public void Decide_TextContradicts_TurnsTheWholeBook_MixedTextLeavesItUnknown()
    {
        var book = Book(10, B, N);
        Assert.Equal(Repeat("bw", 10), Sides(book, "es", Repeat("bw", 6)));
        Assert.Equal(Repeat("wb", 10), Sides(book, "es", Repeat("bw", 3) + "wb"));   // 6 : 2 dagegen — zu wenig, um etwas zu ändern
        Assert.Equal(new string('-', 20), Sides(book, "es", Repeat("bw", 7) + Repeat("wb", 3)));   // 14 : 6 dagegen
    }

    [Fact]
    public void Decide_Symbols_HollowIsWhite_FilledIsBlack_InAnyLanguage() =>
        Assert.Equal(Repeat("wb-", 10), Sides(Book(10, Mark('o', 1, 1, SideMarkShape.Hollow), Mark('*', 1, 0, SideMarkShape.Solid), null), "es"));

    [Fact]
    public void Decide_SameSymbolAboveAndBelow_ThePlaceCounts()
    {
        // Prod #4655/#4656: immer ein grauer Punkt, oben = Schwarz, unten = Weiß.
        SideMark Dot(double cy) => Mark('*', 1, 0, SideMarkShape.Solid, cy, right: true);
        Assert.Equal(Repeat("bw", 10), Sides(Book(10, Dot(0.06), Dot(0.94)), "it"));
    }

    [Fact]
    public void Decide_OnlyOneSymbol_NeedsProof_AndSaysNothingAboutBoardsWithoutIt()
    {
        // Prod #5000: nur ● an Brettern mit Schwarz am Zug; das Fehlen heißt nicht „Weiß“.
        var book = Book(12, Mark('*', 1, 0, SideMarkShape.Solid), null);
        Assert.Equal(new string('-', 24), Sides(book, "nl"));
        Assert.Equal(Repeat("b-", 12), Sides(book, "nl", Repeat("bw", 12)));
        Assert.Equal(new string('-', 24), Sides(book, "nl", Repeat("w-", 12)));   // nie auf eine einzige Form hin umdrehen
    }

    [Fact]
    public void Decide_DiagramNumbers_AreNoMarks()
    {
        // Prod #4188: Ziffern links vom Brett — „8“ und „6“ haben Innenräume und galten als „B“.
        var digits = "0123456789".Select(c => (SideMark?)Mark(c, 0.65, c is '0' or '4' or '6' or '9' ? 1 : c == '8' ? 2 : 0)).ToArray();
        Assert.Equal(new string('-', 50), Sides(Book(5, digits), "es"));
    }

    [Fact]
    public void Decide_FewMarksInABigBook_AreIgnored()
    {
        var book = Book(3, B, N).Concat(Book(94, (SideMark?)null)).ToList();
        Assert.All(EbookSideMarks.Decide(book, "es", new char?[book.Count]).Sides, s => Assert.Null(s));
    }

    [Theory]
    [InlineData("17 Cf3 Cd7", "es", 'w')]
    [InlineData("Tras 17. Cf3", "es", 'w')]
    [InlineData("17 Nf3", "en", 'w')]
    [InlineData("17 . . . Sf6 18 Sf3", "de", 'b')]
    [InlineData("17…Кf6", "ru", 'b')]
    [InlineData("17 ... lbf6 18 e4", "en", null)]     // zerlegte Figurine: auch „18 e4“ ist dann kein Beleg
    [InlineData("17 Cf3", "en", null)]                // unbekannter Buchstabe wird nicht zum Bauernzug „f3“
    [InlineData("17 Nh5", "en", null)]                // ab der Stellung nicht spielbar
    [InlineData("kein Zug", "de", null)]
    public void FirstMove_OnlyACleanPlayableMoveCounts(string text, string language, char? side) =>
        Assert.Equal(side, EbookSideVotes.FirstMove("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", text, language));

    [Fact]
    public void LanguageOf_SpanishTextThatLooksPartlyDutch_IsSpanish()
    {
        const string text = "Las blancas juegan en el centro de la posición, pero las negras tienen una buena defensa de peones en el flanco de rey. ";
        var lines = Enumerable.Range(1, 40).Select(p => new PageLine(p, 0, 0, 0, 0, 0, string.Concat(Enumerable.Repeat(text, 3)))).ToList();
        Assert.Equal("es", EbookSideVotes.LanguageOf(lines));
        Assert.Null(EbookSideVotes.LanguageOf([]));
    }

    [Fact]
    public void Collect_CaptionBeatsTheMove()
    {
        const string fen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
        var lines = new List<PageLine> { new(1, 0, 110, 120, 0, 100, "17 Nf3") };
        var asked = Enumerable.Range(0, 2).Select(i => (i, 1, 0, 100.0, fen, false, (string?)null)).ToList();
        Assert.Equal(['b', 'w', null], EbookSideVotes.Collect(['b', null, null], asked, lines, "en"));
    }

    [Fact]
    public void Read_IgnoresNeighbourTextAndFileLetters()
    {
        var g = new float[700, 900];
        for (var y = 0; y < 700; y++) for (var x = 0; x < 900; x++) g[y, x] = 1f;
        void Blob(int x0, int y0, int w, int h) { for (var y = y0; y < y0 + h; y++) for (var x = x0; x < x0 + w; x++) g[y, x] = 0f; }
        var box = (200, 100, 700, 600);
        for (var i = 0; i < 8; i++) Blob(200 + i * 62 + 24, 70, 14, 18);   // a–h über dem Brett
        for (var i = 0; i < 4; i++) Blob(720 + i * 26, 300, 18, 24);       // Textzeile rechts
        Assert.Empty(EbookSideMarkReader.Read(g, box));
        for (var i = 0; i < 8; i++) Blob(170, 100 + i * 62 + 20, 12, 22);  // 8–1 links
        for (var y = 0; y < 700; y++) g[y, 730] = 0f;                      // Rahmenlinie rechts
        Assert.Empty(EbookSideMarkReader.Read(g, box));
        Blob(164, 603, 26, 26);                                            // ■ unter der „1“, im Takt der Ziffern (Prod #306)
        var m = Assert.Single(EbookSideMarkReader.Read(g, box));
        Assert.Equal((false, SideMarkShape.Solid), (m.Right, m.Shape));
    }
}
