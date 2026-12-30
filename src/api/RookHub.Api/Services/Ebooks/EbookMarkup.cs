using System.Text.RegularExpressions;

namespace RookHub.Api.Services.Ebooks;

/// <summary>
/// Liest Tags und Inhaltsverzeichnis-Einträge aus EPUB-Markup, das oft kein wohlgeformtes XHTML ist — von Hand statt mit
/// EINEM regulären Ausdruck: jede Methode geht einmal durch den Text (lineare Laufzeit). Ein Ausdruck mit Alternativen sucht
/// neben einer nie geschlossenen Stelle für jeden weiteren Treffer erneut bis zum Textende, auch mit
/// <see cref="RegexOptions.NonBacktracking"/>. Fehlt ein schließendes Zeichen, merkt sich der Zerleger das und sucht danach
/// nicht noch einmal. Das Ergebnis entspricht den Ausdrücken, die an den Methoden stehen (frühester Treffer, gierige
/// Quantoren); die kurzen Anfänge („&lt;navPoint“) und Attribute erkennen weiter kleine Ausdrücke.
/// </summary>
internal static partial class EbookMarkup
{
    /// <summary>Ein Tag bzw. ein Kommentar (<see cref="Name"/> = <c>null</c>); [<see cref="Start"/>, <see cref="End"/>) samt Klammern.</summary>
    public readonly record struct MarkupTag(int Start, int End, bool Closing, string? Name, int RestStart)
    {
        /// <summary>Alles zwischen Name und „&gt;“ (Attribute, ein „/“ am Ende).</summary>
        public ReadOnlySpan<char> Rest(string html) => html.AsSpan(RestStart, End - 1 - RestStart);
    }

    /// <summary>Tags und Kommentare in Lesereihenfolge: <c>&lt;(/?)([a-zA-Z][a-zA-Z0-9:]*)([^&gt;]*)&gt;|&lt;!--.*?--&gt;</c>.</summary>
    public static IEnumerable<MarkupTag> Tags(string html)
    {
        bool noComment = false, noTag = false;
        for (var i = html.IndexOf('<'); i >= 0; i = i < html.Length ? html.IndexOf('<', i) : -1)
        {
            if (!noComment && string.CompareOrdinal(html, i, "<!--", 0, 4) == 0)
            {
                var close = html.IndexOf("-->", i + 4, StringComparison.Ordinal);
                if (close < 0) { noComment = true; i++; continue; }
                yield return new MarkupTag(i, close + 3, false, null, 0);
                i = close + 3;
                continue;
            }
            var name = i + 1;
            var closing = name < html.Length && html[name] == '/';
            if (closing) name++;
            if (noTag || name >= html.Length || !char.IsAsciiLetter(html[name])) { i++; continue; }
            var end = html.IndexOf('>', name);
            if (end < 0) { noTag = true; i++; continue; }
            var rest = name + 1;
            while (char.IsAsciiLetterOrDigit(html[rest]) || html[rest] == ':') rest++;   // endet spätestens am „>“
            yield return new MarkupTag(i, end + 1, closing, html[name..rest], rest);
            i = end + 1;
        }
    }

    /// <summary>
    /// Alle Tags, Kommentare, CDATA-Abschnitte und Anweisungen (<c>&lt;!…&gt;</c>, <c>&lt;?…&gt;</c>) in Lesereihenfolge; ein „&gt;“ in
    /// Anführungszeichen beendet ein Tag nicht: <c>&lt;!--.*?--&gt;|&lt;!\[CDATA\[.*?\]\]&gt;|&lt;[!?][^&gt;]*&gt;|</c>
    /// <c>&lt;(/?)([a-zA-Z][a-zA-Z0-9:_\-.]*)((?:[^&gt;"']|"[^"]*"|'[^']*')*)&gt;</c>. Nur Tags haben einen <see cref="MarkupTag.Name"/>.
    /// </summary>
    public static IEnumerable<MarkupTag> Nodes(string html)
    {
        bool noComment = false, noCData = false, noGt = false;
        byte[]? endless = null;
        for (var i = html.IndexOf('<'); i >= 0; i = i < html.Length ? html.IndexOf('<', i) : -1)
        {
            var next = i + 1 < html.Length ? html[i + 1] : ' ';
            var end = -1;
            if (next is '!' or '?')
            {
                if (!noComment && string.CompareOrdinal(html, i, "<!--", 0, 4) == 0 && (end = After("-->", i + 4)) < 0) noComment = true;
                if (end < 0 && !noCData && string.CompareOrdinal(html, i, "<![CDATA[", 0, 9) == 0 && (end = After("]]>", i + 9)) < 0) noCData = true;
                if (end < 0 && !noGt && (end = After(">", i + 2)) < 0) noGt = true;
                if (end < 0) { i++; continue; }
                yield return new MarkupTag(i, end, false, null, 0);
                i = end;
                continue;
            }
            var closing = next == '/';
            var name = closing ? i + 2 : i + 1;
            if (name >= html.Length || !char.IsAsciiLetter(html[name])) { i++; continue; }
            var rest = name + 1;
            while (rest < html.Length && (char.IsAsciiLetterOrDigit(html[rest]) || html[rest] is ':' or '_' or '-' or '.')) rest++;
            end = TagEnd(html, rest, ref endless);
            if (end < 0) { i++; continue; }
            yield return new MarkupTag(i, end, closing, html[name..rest], rest);
            i = end;
        }

        int After(string token, int from) => html.IndexOf(token, from, StringComparison.Ordinal) is var at && at >= 0 ? at + token.Length : -1;
    }

    /// <summary>Stelle hinter dem „&gt;“, das ein Tag beendet (nicht in Anführungszeichen), oder −1. <paramref name="endless"/> merkt je
    /// Stelle, von welchem Zustand aus (außerhalb, in " oder in ') es bis zum Textende keines gibt; angelegt erst, wenn das vorkommt.</summary>
    private static int TagEnd(string html, int from, ref byte[]? endless)
    {
        for (var pass = 0; pass < 2; pass++)
        {
            var quote = '\0';
            for (var i = from; i < html.Length; i++)
            {
                if (endless != null)
                {
                    var state = (byte)(quote == '\0' ? 1 : quote == '"' ? 2 : 4);
                    if ((endless[i] & state) != 0) return -1;
                    endless[i] |= state;   // endet das Tag doch, geht es erst dahinter weiter: der Eintrag stört dann nicht
                }
                var c = html[i];
                if (quote != '\0') { if (c == quote) quote = '\0'; }
                else if (c == '>') return i + 1;
                else if (c is '"' or '\'') quote = c;
            }
            if (endless != null) return -1;
            endless = new byte[html.Length];
        }
        return -1;
    }

    public enum TocKind { Open, Close, Text, Link }

    /// <summary>Ein Baustein eines Inhaltsverzeichnisses: Ebene auf/zu, Beschriftung (<see cref="Text"/>) oder Verweis
    /// (<see cref="Target"/>, in nav.xhtml mit Beschriftung).</summary>
    public readonly record struct TocToken(TocKind Kind, string? Target = null, string? Text = null);

    // Feste Länge bzw. nur Leerraum zwischen festen Zeichen: nichts, was sich je Startstelle bis zum Textende zieht.

    [GeneratedRegex(@"<(?:(/?)(ol)|a)\b", RegexOptions.IgnoreCase)]
    private static partial Regex NavStart();

    [GeneratedRegex(@"<(?:(/?)(navPoint)\b|(text)>|content\b)", RegexOptions.IgnoreCase)]
    private static partial Regex NcxStart();

    [GeneratedRegex(@"\bhref\s*=\s*""", RegexOptions.IgnoreCase)]
    private static partial Regex HrefAttribute();

    [GeneratedRegex(@"\bsrc\s*=\s*""", RegexOptions.IgnoreCase)]
    private static partial Regex SrcAttribute();

    /// <summary>Einträge von nav.xhtml: <c>&lt;(/?)ol\b[^&gt;]*&gt;|&lt;a\b[^&gt;]*\bhref\s*=\s*"([^"]+)"[^&gt;]*&gt;(.*?)&lt;/a&gt;</c>.</summary>
    public static IEnumerable<TocToken> NavTokens(string text)
    {
        var lastLinkEnd = text.LastIndexOf("</a>", StringComparison.OrdinalIgnoreCase);
        var noLinkBefore = 0;   // bis hierhin ist geprüft: kein Verweis beginnt davor
        var pos = 0;
        while (NavStart().Match(text, pos) is { Success: true } m)
        {
            var isList = m.Groups[2].Success;
            if (!isList && m.Index < noLinkBefore) { pos = m.Index + m.Length; continue; }
            var gt = text.IndexOf('>', m.Index);
            if (gt < 0) yield break;   // beide Formen brauchen ein „>“
            if (isList)
            {
                yield return new TocToken(m.Groups[1].Length > 0 ? TocKind.Close : TocKind.Open);
                pos = gt + 1;
                continue;
            }
            pos = m.Index + m.Length;
            noLinkBefore = gt;
            var values = AttributeValues(HrefAttribute(), text, m.Index, gt);
            for (var k = values.Count - 1; k >= 0; k--)   // „[^>]*“ ist gierig: das LETZTE passende href des Tags gilt
            {
                var quote = text.IndexOf('"', values[k]);
                if (quote < 0 || quote > lastLinkEnd) continue;
                var tagEnd = quote < gt ? gt : text.IndexOf('>', quote);
                if (tagEnd >= 0 && tagEnd < lastLinkEnd)
                {
                    var linkEnd = text.IndexOf("</a>", tagEnd + 1, StringComparison.OrdinalIgnoreCase);
                    yield return new TocToken(TocKind.Link, text[values[k]..quote], text[(tagEnd + 1)..linkEnd]);
                    pos = linkEnd + 4;
                    break;
                }
                if (quote < gt) break;   // jedes frühere href endet am selben „>“
            }
        }
    }

    /// <summary>Einträge von toc.ncx: <c>&lt;(/?)navPoint\b[^&gt;]*&gt;|&lt;text&gt;(.*?)&lt;/text&gt;|&lt;content\b[^&gt;]*\bsrc\s*=\s*"([^"]+)"</c>.</summary>
    public static IEnumerable<TocToken> NcxTokens(string text)
    {
        var noContentBefore = 0;
        bool noText = false, noEntry = false;
        var pos = 0;
        while (NcxStart().Match(text, pos) is { Success: true } m)
        {
            pos = m.Index + m.Length;
            if (m.Groups[3].Success)
            {
                if (noText) continue;
                var close = text.IndexOf("</text>", pos, StringComparison.OrdinalIgnoreCase);
                if (close < 0) { noText = true; continue; }
                yield return new TocToken(TocKind.Text, Text: text[pos..close]);
                pos = close + 7;
                continue;
            }
            var isEntry = m.Groups[2].Success;
            if (isEntry ? noEntry : m.Index < noContentBefore) continue;
            var gt = text.IndexOf('>', m.Index);
            if (isEntry)
            {
                if (gt < 0) { noEntry = true; continue; }
                yield return new TocToken(m.Groups[1].Length > 0 ? TocKind.Close : TocKind.Open);
                pos = gt + 1;
                continue;
            }
            var end = gt < 0 ? text.Length : gt;
            noContentBefore = end;
            var values = AttributeValues(SrcAttribute(), text, m.Index, end);
            for (var k = values.Count - 1; k >= 0; k--)
            {
                var quote = text.IndexOf('"', values[k]);
                if (quote < 0) continue;
                yield return new TocToken(TocKind.Link, text[values[k]..quote]);
                pos = quote + 1;
                break;
            }
        }
    }

    /// <summary>Anfänge der nicht leeren Werte eines Attributs im Tag [<paramref name="start"/>, <paramref name="end"/>).</summary>
    private static List<int> AttributeValues(Regex attribute, string text, int start, int end)
    {
        var values = new List<int>();
        foreach (var m in attribute.EnumerateMatches(text.AsSpan(start, end - start)))
        {
            var value = start + m.Index + m.Length;
            if (value < text.Length && text[value] != '"') values.Add(value);
        }
        return values;
    }
}
