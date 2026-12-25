using System.Diagnostics;
using System.IO.Compression;
using System.Text;
using System.Text.RegularExpressions;
using RookHub.Api.Services;
using RookHub.Api.Services.Chessable;
using RookHub.Api.Services.Courses;
using RookHub.Api.Services.Ebooks;
using RookHub.Api.Services.Games;
using RookHub.Api.Services.League;
using RookHub.Api.Services.Repertoires;

namespace RookHub.Api.Tests;

/// <summary>
/// Laufzeit der Zerleger, die einen Text bis zu einem schließenden Zeichen absuchen: sie muss mit der Textlänge LINEAR
/// wachsen, auch wenn das schließende Zeichen fehlt. Mit Rückverfolgung sucht jede Startstelle erneut bis zum Textende
/// (quadratisch); <c>RegexOptions.NonBacktracking</c> allein genügt nur bei Mustern ohne Alternativen — steht neben der
/// offenen Stelle ein kürzerer Treffer („{“ ohne „}“, daneben „$1“), liest auch der Automat je Treffer bis zum Ende.
/// Die Grenze lässt der linearen Fassung reichlich Luft für einen langsamen Rechner; die quadratische überschreitet
/// sie deutlich. Geschwister: <see cref="PgnParserHostileInputTests"/>.
/// </summary>
public class LinearTextScanTests
{
    private const int N = 2_000_000;
    private static readonly TimeSpan Limit = TimeSpan.FromSeconds(10);

    private static string Repeat(string s, int length = N) => string.Concat(Enumerable.Repeat(s, length / s.Length));

    private static void AssertLinear(string name, Action<int> run)
    {
        run(1000);                               // Aufwärmen: Automaten und JIT
        // Ein ausgelasteter Rechner bremst einzelne Messungen; zu langsam ist erst, was dreimal hintereinander zu lange braucht.
        var best = TimeSpan.MaxValue;
        for (var attempt = 0; attempt < 3 && best >= Limit; attempt++)
        {
            var sw = Stopwatch.StartNew();
            run(N);
            if (sw.Elapsed < best) best = sw.Elapsed;
        }
        Assert.True(best < Limit, $"{name}: {best.TotalMilliseconds:F0} ms für {N} Zeichen");
    }

    public static TheoryData<string> PgnUnits() => new() { "{", "{(", "{$1 ", "{ab " };

    [Theory]
    [MemberData(nameof(PgnUnits))]
    public void VariationDepthOf_OpenComments_StaysLinear(string unit)
        => AssertLinear(unit, n => PgnMoveTree.VariationDepthOf("1. e4 (1. d4) " + Repeat(unit, n)));

    [Theory]
    [MemberData(nameof(PgnUnits))]
    public void ParseSections_OpenComments_StaysLinear(string unit)
        => AssertLinear(unit, n => PgnMoveTree.ParseSections("[Event \"x\"]\n\n1. e4 " + Repeat(unit, n)));

    [Theory]
    [InlineData("{")]
    [InlineData("{ab ")]
    public void TrainedMainline_OpenComments_StaysLinear(string unit)
        => AssertLinear(unit, n => ChessableTrainedLineService.MainlineSans("1. e4 " + Repeat(unit, n)));

    [Theory]
    [MemberData(nameof(PgnUnits))]
    public void SavedGame_OpenComments_StaysLinear(string unit)
        => AssertLinear(unit, n =>
        {
            var pgn = "[Event \"x\"]\n\n1. e4 " + Repeat(unit, n);
            SavedGamePgn.StoredSans(pgn);
            SavedGamePgn.CountPlies(pgn);
        });

    [Theory]
    [MemberData(nameof(PgnUnits))]
    public void ReconstructionMoves_OpenComments_StaysLinear(string unit)
        => AssertLinear(unit, n => ReconstructionChain.SplitMoves("1. e4 " + Repeat(unit, n)));

    [Theory]
    [InlineData("{")]
    [InlineData("(")]
    [InlineData("{$1 ")]
    [InlineData("($1 ")]
    [InlineData("{(a)")]
    [InlineData("({a}")]
    public void LeagueMoves_OpenAnnotations_StaysLinear(string unit)
        => AssertLinear(unit, n => LeagueGameMoves.Parse("1. e4 " + Repeat(unit, n)));

    [Theory]
    [InlineData("[%")]
    [InlineData("[%a")]
    [InlineData("[%cal ")]
    public void TreeExport_OpenCommands_StaysLinear(string unit)
        => AssertLinear(unit, n => PgnTreeMerger.ToTree("1. e4 {" + Repeat(unit, n) + "} e5 *", "K"));

    [Theory]
    [InlineData('a')]
    [InlineData(' ')]
    public void TreeExport_OneLongOpenCommand_StaysLinear(char fill)
        => AssertLinear(fill.ToString(), n => PgnTreeMerger.ToTree("1. e4 {[%a" + new string(fill, n) + "} e5 *", "K"));

    /// <summary>Leerzeilen vor vielen Kopfzeilen: gemerkt wird, OB Zugtext da ist, statt ihn je Kopfzeile zu kopieren.</summary>
    [Fact]
    public void TreeExport_BlankLinesBeforeManyHeaders_StaysLinear()
        => AssertLinear("Leerzeilen + Kopfzeilen", n => PgnTreeMerger.ToTree(new string('\n', n / 2) + Repeat("[A \"\"]\n", n / 2) + "1. e4 *", "K"));

    /// <summary>Lauter verschiedene Einträge am selben Knoten bzw. lauter verschiedene Bäume.</summary>
    [Theory]
    [InlineData("1. e4 ", "(1. a{0}) ")]
    [InlineData("1. e4 ", "{{t{0}x}} ")]
    [InlineData("1. e4 ", "{{[%c{0} a]}} ")]
    [InlineData("1. e4 ", "{{[%cal {0}]}} ")]
    [InlineData("1. e4 ", "${0} ")]
    [InlineData("", "[FEN \"{0} w - -\"]\n1. e4\n")]
    public void TreeExport_ManyDistinctEntries_StaysLinear(string head, string unit)
        => AssertLinear(unit, n => PgnTreeMerger.ToTree(head + Numbered(unit, n), "K"));

    /// <summary>Zwei lange, sich wiederholende Texte am selben Zug, einer fast im anderen enthalten.</summary>
    [Fact]
    public void TreeExport_LongRepetitiveComments_StaysLinear()
        => AssertLinear("Teiltext", n => PgnTreeMerger.ToTree("1. e4 {" + Repeat("ab", n / 2) + "} {" + Repeat("ab", n / 8) + "b" + Repeat("ab", n / 8) + "} *", "K"));

    /// <summary>Viele Kommentare bzw. Varianten an EINEM Zug, über den ganzen Weg des Kurs-Imports.</summary>
    [Theory]
    [InlineData("{a} ")]
    [InlineData("(1. d4) ")]
    [InlineData("{a} (1. d4) ")]
    public void CourseImport_ManyAnnotationsAtOneMove_StaysLinear(string unit)
        => AssertLinear(unit, n => PgnImportService.ParsePgn("k.pgn",
            "[FEN \"rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1\"]\n[Round \"1\"]\n\n1. e4 " + Repeat(unit, n) + "e5 *",
            keepCommentOnlyAsInfo: true, playFromStartPosition: true));

    [Theory]
    [InlineData("<")]
    [InlineData("<p ")]
    [InlineData("<b ")]
    [InlineData("< / ")]
    public void ChessableComment_OpenTags_StaysLinear(string unit)
        => AssertLinear(unit, n =>
        {
            ChessableCommentText.Clean(Repeat(unit, n));
            ChessableCommentText.CleanStoredPgn("1. e4 {<strong>" + Repeat(unit, n) + "} e5 *");
        });

    /// <summary>Lange Folgen kombinierender Zeichen verschiedener Klassen (Fingerabdruck eines Buchs).</summary>
    [Fact]
    public void FingerprintWords_LongCombiningRuns_StaysLinear()
        => AssertLinear("kombinierende Zeichen", n => Assert.Equal(["ab"], EbookFingerprint.Words("a" + Repeat("\u0301\u0323", n) + "b")));

    [Theory]
    [InlineData("<!--")]
    [InlineData("<a ")]
    [InlineData("<a")]
    [InlineData("</")]
    [InlineData("<!--<b>")]                      // offener Kommentar neben fertigen Tags
    [InlineData("<img src=\"")]
    public void EpubChapter_OpenMarkup_StaysLinear(string unit)
        => AssertLinear(unit, n => EbookEpubContent.Parse(1, "", Repeat(unit, n)));

    [Fact]
    public void EpubChapter_OneLongTagName_StaysLinear()
        => AssertLinear("Name", n => EbookEpubContent.Parse(1, "", "<" + new string('a', n)));

    [Theory]
    [InlineData("src=\"")]
    [InlineData("src='")]
    [InlineData("src =")]
    public void EpubImage_OpenSource_StaysLinear(string unit)
        => AssertLinear(unit, n => EbookEpubContent.Parse(1, "", "<img " + Repeat(unit, n) + ">"));

    // ── Übersetzen eines EPUB-Kapitels ────────────────────────────────────

    [Theory]
    [InlineData("<!--")]
    [InlineData("<!--<b>")]
    [InlineData("<![CDATA[<b>")]
    [InlineData("<a \"")]
    [InlineData("<a '\"")]
    [InlineData("</")]
    [InlineData("<?")]
    public void TranslationBlocks_OpenMarkup_StaysLinear(string unit)
        => AssertLinear(unit, n => EbookTextSegmenter.Parse("<p>Ein Satz.</p>" + Repeat(unit, n)));

    /// <summary>Ein Absatz mit vielen Inline-Tags und sehr viel Text bzw. sehr vielen Zügen dazwischen. Mit mehr Zugfolgen, als es
    /// Platzhalter gibt, bleibt er ganz im Original.</summary>
    [Theory]
    [InlineData("Ein langer Satz. ", 0, 1)]
    [InlineData("12.Sf3 und ", 300, 1)]
    [InlineData("12.Sf3 und ", 0, 0)]
    [InlineData("wort", 0, 1)]
    public void TranslationBlocks_ManyTagsInALongParagraph_StaysLinear(string unit, int padTo, int blocks)
    {
        if (padTo > 0) unit = unit.PadRight(padTo, 'x') + " ";
        AssertLinear(unit, n =>
        {
            var tags = Math.Min(1400, n / 100);
            var doc = EbookTextSegmenter.Parse("<p>" + string.Concat(Enumerable.Repeat("<b>", tags)) + "Text " + Repeat(unit, n)
                + string.Concat(Enumerable.Repeat("x</b> ", tags)) + "</p>");
            if (n == N) Assert.Equal(blocks, doc.Segments.Count());
        });
    }

    [Theory]
    [InlineData("<html ")]
    [InlineData("<meta ")]
    [InlineData("<meta charset")]
    [InlineData("<dc:language>")]
    [InlineData("<")]
    public void TranslationLanguage_OpenMarkup_StaysLinear(string unit)
        => AssertLinear(unit, n =>
        {
            var text = Repeat(unit, n);
            Assert.Equal(text, EbookEpubTranslation.SetHtmlLanguage(text, "en"));
            Assert.Equal(text, EbookEpubTranslation.SetOpfLanguage(text, "en"));
            Assert.Null(EbookNotationLetters.For("de", "en", [text]));
        });

    // ── Textebene einer DjVu, Partiensuche in einem EPUB ──────────────────

    [Fact]
    public void DjvuText_ManyLevels_AndManyWordsInOneLine_StaysLinear()
        => AssertLinear("DjVu-Textebene", n =>
        {
            Assert.Single(EbookDjvuText.Parse("(page 0 0 100 100 " + Repeat("(line 0 0 9 9 ", n) + "(word 0 0 9 9 \"a\")" + Repeat(")", n / 14) + ")")[0]!.Words);
            var words = Enumerable.Range(0, n / 20).Select(i => new DjvuWord(i, 0, i + 1, 10, "a")).ToList();
            Assert.NotEmpty(EbookDjvuText.Lines(new DjvuPage(1, n, 100, words), out _));
        });

    [Fact]
    public void EpubGameStream_ManyGluedPieces_StaysLinear()
        => AssertLinear("Figurenbilder", n =>
        {
            var blocks = Enumerable.Range(0, n / 10).Select(i => i % 2 == 0
                ? new EpubBlock(1, i, null, "img/wn.gif", i > 0) : new EpubBlock(1, i, "f3 e5 ", null, true)).ToList();
            EbookGameStreams.FromEpubBlocks(blocks, []);
        });

    // ── Gleiche Treffer wie die einfachen Ausdrücke ───────────────────────

    /// <summary>Kommentare und Anmerkungen auf kurzen, bunt gemischten Texten: dasselbe Ergebnis wie der jeweilige Ausdruck
    /// mit Rückverfolgung (nie geschlossene Klammern bleiben stehen, eine Klammer endet an der ersten schließenden).</summary>
    [Fact]
    public void MixedText_SameResultAsThePatterns()
    {
        string[] pool = ["{", "}", "(", ")", "$1", "$", "$12", "a", "1", " ", "\n", "é", "٣", "$٣"];
        var random = new Random(20261224);
        for (var i = 0; i < 15_000; i++)
        {
            var text = string.Concat(Enumerable.Range(0, random.Next(1, 25)).Select(_ => pool[random.Next(pool.Length)]));
            Assert.Equal(Regex.Replace(text, @"\{[^}]*\}", " "), PgnTokens.ReplaceComments(text));
            Assert.Equal(Regex.Replace(text, @"\{[^}]*\}|\([^)]*\)|\$\d+", " "), LeagueGameMoves.StripAnnotations(text));
        }
    }

    private static string Numbered(string format, int length)
    {
        var sb = new StringBuilder(length + 64);
        for (var i = 0; sb.Length < length; i++) sb.AppendFormat(format, i);
        return sb.ToString();
    }

    // ── Paketdatei eines EPUB ─────────────────────────────────────────────

    private static void WithEpub(Action<string> run, params (string Name, string Text)[] files)
    {
        var path = Path.Combine(Path.GetTempPath(), "rh-linear-" + Guid.NewGuid().ToString("N") + ".epub");
        try
        {
            using (var zip = ZipFile.Open(path, ZipArchiveMode.Create))
                foreach (var (name, text) in files)
                {
                    using var w = new StreamWriter(zip.CreateEntry(name).Open(), Encoding.UTF8);
                    w.Write(text);
                }
            run(path);
        }
        finally { File.Delete(path); }
    }

    private static string Nested(int length) => Repeat("<a>", length / 2) + Repeat("</a>", length / 2 / 3 * 4);

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void Package_ManyLevels_StaysLinear(bool inContainer)
        => AssertLinear("viele Ebenen", n => WithEpub(path =>
        {
            using var zip = ZipFile.OpenRead(path);
            Assert.Null(EbookEpubPackage.Read(zip));
            Assert.Empty(EbookEpubContent.Read(zip));
            Assert.Null(EbookCoverRenderer.FindEpubCoverEntry(zip));
            Assert.Null(EbookLanguageDetector.OpfLanguage(zip));
            Assert.Null(EbookFingerprint.Compute(path, "epub").MinHash);
        }, ("META-INF/container.xml", inContainer ? Nested(n) : Container), ("c.opf", inContainer ? "<package/>" : Nested(n))));

    [Fact]
    public void ChapterIndex_LongSpineAndLongContents_StaysLinear()
        => AssertLinear("lange Spine", n => ReadChapters(
            opf: "<item id=\"n\" href=\"nav.xhtml\" properties=\"nav\"/>" + Numbered("<item id=\"{0}\" href=\"{0}\"/>", n / 2) + Numbered("<itemref idref=\"{0}\"/>", n / 2),
            nav: "<nav epub:type=\"toc\"><ol>" + Numbered("<a href=\"{0}\">x</a>", n) + "</ol></nav>"));

    // ── Inhaltsverzeichnis eines EPUB ─────────────────────────────────────

    private const string Container = """<container><rootfiles><rootfile full-path="c.opf"/></rootfiles></container>""";
    private const string Manifest = """
        <manifest><item id="n" href="nav.xhtml" properties="nav"/><item id="x" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
        <item id="a" href="a.xhtml"/></manifest><spine><itemref idref="a"/></spine>
        """;

    private static void ReadChapters(string container = Container, string opf = Manifest, string nav = "", string ncx = "")
        => WithEpub(path => EbookChapterIndex.FromEpub(path),
            ("META-INF/container.xml", container), ("c.opf", opf), ("nav.xhtml", nav), ("toc.ncx", ncx));

    [Theory]
    [InlineData("full-path=")]
    [InlineData("full-path=\"")]
    public void ChapterIndex_Container_StaysLinear(string unit)
        => AssertLinear(unit, n => ReadChapters(container: Repeat(unit, n)));

    [Theory]
    [InlineData("<item ")]
    [InlineData("<item id=\"")]
    [InlineData("<itemref ")]
    [InlineData("<itemref idref=")]
    [InlineData("<itemref idref=\"a\" ")]
    public void ChapterIndex_Manifest_StaysLinear(string unit)
        => AssertLinear(unit, n => ReadChapters(opf: Manifest + Repeat(unit, n)));

    [Theory]
    [InlineData("<nav ")]
    [InlineData("<nav epub:type=\"toc\">")]
    [InlineData("<nav epub:type=\"toc ")]
    [InlineData("<nav epub:type=")]
    [InlineData("epub:type=\"toc ")]
    public void ChapterIndex_NavStart_StaysLinear(string unit)
        => AssertLinear(unit, n => ReadChapters(nav: "<nav " + Repeat(unit, n)));

    [Theory]
    [InlineData("<a ")]
    [InlineData("<a href=\"a.xhtml\">")]
    [InlineData("<a href=\"a.xhtml\" ")]
    [InlineData("<a href=\"a.xhtml\"><ol>")]     // offener Verweis neben fertigen Listen
    [InlineData("<a href=\"a.xhtml>")]
    [InlineData("<ol ")]
    [InlineData("<ol>")]
    [InlineData("<a <ol>")]
    public void ChapterIndex_NavEntries_StaysLinear(string unit)
        => AssertLinear(unit, n => ReadChapters(nav: "<nav epub:type=\"toc\">" + Repeat(unit, n) + "</nav>"));

    /// <summary>Ein einziger Verweis mit sehr vielen <c>href</c> bzw. sehr viel Text ohne „&gt;“ (Name des Eintrags).</summary>
    [Theory]
    [InlineData("<a ", "href=\"a\" ", "")]
    [InlineData("<a ", "href=\"a\" ", ">")]
    [InlineData("<a href=\"a.xhtml\">", "<", "</a>")]
    [InlineData("<a href=\"a.xhtml\">", "<b", "</a>")]
    public void ChapterIndex_OneLongNavEntry_StaysLinear(string head, string unit, string tail)
        => AssertLinear(unit, n => ReadChapters(nav: "<nav epub:type=\"toc\">" + head + Repeat(unit, n) + tail + "</nav>"));

    [Theory]
    [InlineData("<navPoint ")]
    [InlineData("<text>")]
    [InlineData("<text><navPoint>")]             // offener Text neben fertigen Einträgen
    [InlineData("<content ")]
    [InlineData("<content src=")]
    [InlineData("<content src=\"")]
    [InlineData("<content src=\"a.xhtml\" ")]
    [InlineData("<content <text>a</text>")]
    public void ChapterIndex_Ncx_StaysLinear(string unit)
        => AssertLinear(unit, n => ReadChapters(ncx: Repeat(unit, n)));
}
