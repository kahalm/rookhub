using System.Text;
using System.Text.RegularExpressions;
using RookHub.Api.Services.Ebooks;

namespace RookHub.Api.Tests.Ebooks;

/// <summary><see cref="EbookMarkup"/> liest von Hand, was vorher je EIN regulärer Ausdruck lieferte. Die Ausdrücke stehen hier
/// als Vergleich: auf kurzen, bunt gemischten Texten müssen beide dasselbe finden. Laufzeit: <see cref="LinearTextScanTests"/>.</summary>
public class EbookMarkupTests
{
    private const RegexOptions Options = RegexOptions.IgnoreCase | RegexOptions.Singleline;
    private static readonly Regex TagPattern = new(@"<(/?)([a-zA-Z][a-zA-Z0-9:]*)([^>]*)>|<!--.*?-->", RegexOptions.Singleline);
    private static readonly Regex NodePattern = new(
        @"<!--.*?-->|<!\[CDATA\[.*?\]\]>|<[!?][^>]*>|<(/?)([a-zA-Z][a-zA-Z0-9:_\-.]*)((?:[^>""']|""[^""]*""|'[^']*')*)>", RegexOptions.Singleline);
    private static readonly Regex NavPattern = new(@"<(/?)ol\b[^>]*>|<a\b[^>]*\bhref\s*=\s*""([^""]+)""[^>]*>(.*?)</a>", Options);
    private static readonly Regex NcxPattern = new(@"<(/?)navPoint\b[^>]*>|<text>(.*?)</text>|<content\b[^>]*\bsrc\s*=\s*""([^""]+)""", Options);

    private static List<string> Tags(string html) => EbookMarkup.Tags(html)
        .Select(t => $"{t.Start}-{t.End}:" + (t.Name is null ? "Kommentar" : $"{(t.Closing ? "/" : "")}{t.Name}|{t.Rest(html)}")).ToList();

    private static List<string> Tokens(IEnumerable<EbookMarkup.TocToken> tokens) =>
        tokens.Select(t => $"{t.Kind}|{t.Target}|{t.Text}").ToList();

    private static List<string> Nodes(string html) => EbookMarkup.Nodes(html)
        .Select(t => $"{t.Start}-{t.End}:" + (t.Name is null ? "" : $"{(t.Closing ? "/" : "")}{t.Name}|{t.Rest(html)}")).ToList();

    private static string ListKind(Match m) => m.Groups[1].Value == "/" ? "Close||" : "Open||";

    [Fact]
    public void Tags_NamesAttributesAndComments()
        => Assert.Equal(["0-3:p|", "4-19:img| src=\"a\" /", "19-31:Kommentar", "31-35:/p|", "37-54:svg:image| x='1'"],
            Tags("<p>a<img src=\"a\" /><!-- <b> --></p>< <svg:image x='1'><!-- offen <i"));

    [Fact]
    public void Nodes_QuotedBrackets_CommentsAndInstructions()
        => Assert.Equal(["0-15:a-b.c| t=\"x>y\"", "16-35:", "38-44:", "47-52:", "52-56:/p|"],
            Nodes("<a-b.c t=\"x>y\">z<![CDATA[ <b> > ]]>]]><!-- > -><?x?></p><i t=\"offen> <!-- offen"));

    [Fact]
    public void NavTokens_TakeTheLastTargetOfATag()
        => Assert.Equal(["Open||", "Link|b.xhtml|Teil <b>1</b>", "Close||", "Open||"],
            Tokens(EbookMarkup.NavTokens("<ol class=\"x\"><a href=\"a.xhtml\" HREF = \"b.xhtml\" id=\"1\">Teil <b>1</b></A></ol><a href=\"\">x</a><a <ol>")));

    [Fact]
    public void NcxTokens_LabelsAndTargets()
        => Assert.Equal(["Open||", "Text||Eins", "Link|a.xhtml#1|", "Close||"],
            Tokens(EbookMarkup.NcxTokens("<navPoint id=\"1\"><navLabel><text>Eins</text></navLabel><content src=\"a.xhtml#1\"/></navPoint><text>offen")));

    [Fact]
    public void MixedMarkup_SameResultAsThePatterns()
    {
        string[][] pools =
        [
            ["<", "</", ">", "<a", " ", "\n", "href=\"", "\"", "'", "<!--", "-->", "--", "<img ", "<b>", "x", "1", ":", "/", "é"],
            ["<", "<a ", "</a", ">", "\"", "'", "<!--", "-->", "<![CDATA[", "]]>", "<?", "<!", "x", "-", ".", " ", "/"],
            ["<a ", "<a ", "href=\"q\"", "href=\"", "href", "=", "\"", ">", "</a>", "</A>", "<ol>", "<ol", "</ol>", "x", " ", "-"],
            ["<content ", "src=\"q\"", "src=\"", "\"", ">", "<text>", "</text>", "<navPoint>", "<navPoint ", "</NAVPOINT>", "x", " "],
        ];
        var random = new Random(20261224);
        for (var i = 0; i < 15_000; i++)
        {
            var pool = pools[i % pools.Length];
            var sb = new StringBuilder();
            for (var k = random.Next(1, 30); k > 0; k--) sb.Append(pool[random.Next(pool.Length)]);
            var text = sb.ToString();

            Assert.Equal(TagPattern.Matches(text).Select(m => $"{m.Index}-{m.Index + m.Length}:"
                + (m.Groups[2].Success ? $"{m.Groups[1].Value}{m.Groups[2].Value}|{m.Groups[3].Value}" : "Kommentar")), Tags(text));
            Assert.Equal(NodePattern.Matches(text).Select(m => $"{m.Index}-{m.Index + m.Length}:"
                + (m.Groups[2].Success ? $"{m.Groups[1].Value}{m.Groups[2].Value}|{m.Groups[3].Value}" : "")), Nodes(text));
            Assert.Equal(NavPattern.Matches(text).Select(m => m.Groups[2].Success
                ? $"Link|{m.Groups[2].Value}|{m.Groups[3].Value}" : ListKind(m)), Tokens(EbookMarkup.NavTokens(text)));
            Assert.Equal(NcxPattern.Matches(text).Select(m => m.Groups[2].Success ? $"Text||{m.Groups[2].Value}"
                : m.Groups[3].Success ? $"Link|{m.Groups[3].Value}|" : ListKind(m)), Tokens(EbookMarkup.NcxTokens(text)));
        }
    }
}
