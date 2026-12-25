using System.IO.Compression;
using System.Net;
using System.Text.RegularExpressions;
using UglyToad.PdfPig;
using UglyToad.PdfPig.Outline;

namespace RookHub.Api.Services.Ebooks;

/// <summary>
/// Kapitel eines Buchs aus seinem eigenen Inhaltsverzeichnis (0.805.0, „Als Kurs anlegen“ gliedert nach Buchkapiteln):
/// beim PDF die Lesezeichen (Position = Seite), beim EPUB das Inhaltsverzeichnis (nav.xhtml oder toc.ncx; Position =
/// Kapitel im Spine, 1-basiert wie <see cref="Models.EbookDiagram.Page"/> der EPUB-Diagramme). Ein Diagramm gehört zum
/// letzten Eintrag, der an oder vor seiner Position beginnt.
/// </summary>
public static class EbookChapterIndex
{
    public sealed record Entry(int Position, int Level, string Label);

    /// <summary>Kapitelname für eine Position — gegliedert nach der obersten Ebene, wenn sie mindestens zwei Einträge hat
    /// (sonst auch die zweite: Bücher mit einem einzigen Titel-Lesezeichen und den Kapiteln darunter). <c>null</c> vor dem
    /// ersten Eintrag oder ohne Verzeichnis.</summary>
    public static string? Pick(IReadOnlyList<Entry> entries, int position)
    {
        if (entries.Count == 0) return null;
        var top = entries.Min(e => e.Level);
        var maxLevel = entries.Count(e => e.Level == top) >= 2 ? top : top + 1;
        Entry? best = null;
        foreach (var e in entries)
            if (e.Level <= maxLevel && e.Position <= position && (best == null || e.Position >= best.Position)) best = e;
        return best?.Label;
    }

    public static IReadOnlyList<Entry> FromPdf(string path)
    {
        var list = new List<Entry>();
        try
        {
            using var doc = PdfDocument.Open(path, new ParsingOptions { UseLenientParsing = true, SkipMissingFonts = true });
            // Gedeckelt und auf eigenem Stapel gelesen (G2-005): tiefe Gliederungen ließen sonst den Stapel überlaufen.
            foreach (var (n, _) in EbookPdfOutline.Read(doc))
                if (n is DocumentBookmarkNode d && d.PageNumber > 0 && Clean(n.Title) is { Length: > 0 } t) list.Add(new Entry(d.PageNumber, n.Level, t));
        }
        catch (Exception e) when (e is not OperationCanceledException) { /* kaputte Lesezeichen: ohne Kapitel */ }
        return list.OrderBy(e => e.Position).ToList();
    }

    // Alle Muster ohne Rückverfolgung: sonst sucht jede offene Startstelle erneut bis zum Textende. Die Einträge von
    // nav.xhtml/toc.ncx liest EbookMarkup — ein Ausdruck mit Alternativen bliebe dort auch ohne Rückverfolgung quadratisch.
    private const RegexOptions Linear = RegexOptions.NonBacktracking | RegexOptions.IgnoreCase | RegexOptions.Singleline;
    private static readonly Regex FullPath = new(@"full-path=""([^""]+)""", RegexOptions.NonBacktracking);
    private static readonly Regex Item = new(@"<item\b[^>]*>", Linear);
    private static readonly Regex Attr = new(@"\b(id|href|media-type|properties)\s*=\s*""([^""]*)""", Linear);
    private static readonly Regex ItemRef = new(@"<itemref\b[^>]*\bidref\s*=\s*""([^""]+)""", Linear);
    private static readonly Regex NavToc = new(@"<nav\b[^>]*epub:type\s*=\s*""[^""]*\btoc\b[^""]*""[^>]*>(.*?)</nav>", Linear);
    private static readonly Regex Tag = new(@"<[^>]+>", RegexOptions.NonBacktracking);

    public static IReadOnlyList<Entry> FromEpub(string path)
    {
        var list = new List<Entry>();
        try
        {
            using var zip = ZipFile.OpenRead(path);
            var container = Text(zip, "META-INF/container.xml");
            var opfPath = container == null ? null : FullPath.Match(container) is { Success: true } m ? m.Groups[1].Value : null;
            var opf = opfPath == null ? null : Text(zip, opfPath);
            if (opf == null || opfPath!.Length > EbookEpubContent.MaxPathChars) return list;
            var opfDir = Dir(opfPath!);
            var items = Item.Matches(opf).Select(x => Attr.Matches(x.Value).ToDictionary(a => a.Groups[1].Value.ToLowerInvariant(), a => a.Groups[2].Value))
                .Where(a => a.ContainsKey("id") && a.ContainsKey("href")).ToList();
            var byId = items.GroupBy(a => a["id"]).ToDictionary(g => g.Key, g => g.First());
            var spine = new Dictionary<string, int>(StringComparer.Ordinal);   // Pfad → erste Position (1-basiert)
            var position = 0;
            var placed = new HashSet<string>(StringComparer.Ordinal);   // je Manifest-Id nur das erste Vorkommen
            foreach (Match x in ItemRef.Matches(opf))
            {
                position++;
                if (!placed.Add(x.Groups[1].Value)) continue;
                if (byId.TryGetValue(x.Groups[1].Value, out var a) && a["href"].Length <= EbookEpubContent.MaxPathChars)
                    spine.TryAdd(Key(Join(opfDir, a["href"])), position);
            }
            // Viele Einträge zeigen auf dasselbe Kapitel (nur der Teil hinter „#“ ist ein anderer): je Datei einmal auflösen.
            var known = new Dictionary<(string Dir, string File), int>();
            int SpineIndex(string baseDir, string href)
            {
                var file = href.Split('#')[0];
                if (file.Length > EbookEpubContent.MaxPathChars) return -1;
                if (!known.TryGetValue((baseDir, file), out var at)) known[(baseDir, file)] = at = spine.GetValueOrDefault(Key(Join(baseDir, file)), -1);
                return at;
            }
            var nav = items.FirstOrDefault(a => a.TryGetValue("properties", out var p) && p.Split(' ').Contains("nav"));
            if (nav != null && nav["href"].Length <= EbookEpubContent.MaxPathChars && Text(zip, Join(opfDir, nav["href"])) is { } navDoc && NavToc.Match(navDoc) is { Success: true } toc)
            {
                var navDir = Dir(Join(opfDir, nav["href"]));
                var depth = 0;
                foreach (var t in EbookMarkup.NavTokens(toc.Groups[1].Value))
                {
                    if (t.Kind == EbookMarkup.TocKind.Link) Add(SpineIndex(navDir, t.Target!), depth - 1, t.Text!);
                    else depth += t.Kind == EbookMarkup.TocKind.Close ? -1 : 1;
                }
            }
            if (list.Count == 0 && items.FirstOrDefault(a => a.TryGetValue("media-type", out var mt) && mt.Contains("ncx")) is { } ncxItem
                && ncxItem["href"].Length <= EbookEpubContent.MaxPathChars
                && Text(zip, Join(opfDir, ncxItem["href"])) is { } ncx)
            {
                var ncxDir = Dir(Join(opfDir, ncxItem["href"]));
                var depth = 0; string? label = null;
                foreach (var t in EbookMarkup.NcxTokens(ncx))
                {
                    if (t.Kind == EbookMarkup.TocKind.Text) label = t.Text;
                    else if (t.Kind == EbookMarkup.TocKind.Link) { if (label != null) Add(SpineIndex(ncxDir, t.Target!), depth - 1, label); label = null; }
                    else depth += t.Kind == EbookMarkup.TocKind.Close ? -1 : 1;
                }
            }
        }
        catch (Exception e) when (e is not OperationCanceledException and not OutOfMemoryException) { /* kaputtes EPUB: ohne Kapitel */ }
        return list.OrderBy(e => e.Position).ToList();

        void Add(int position, int level, string raw)
        {
            if (position < 1) return;
            var label = Clean(WebUtility.HtmlDecode(Tag.Replace(raw, " ")));
            if (label.Length > 0) list.Add(new Entry(position, Math.Max(0, level), label));
        }
    }

    private static string? Text(ZipArchive zip, string path)
    {
        var e = zip.GetEntry(path) ?? zip.Entries.FirstOrDefault(x => string.Equals(x.FullName, path, StringComparison.OrdinalIgnoreCase));
        // Beim Lesen gezählt, der Längenangabe im ZIP wird nicht vertraut.
        return e != null && EbookEpubContent.ReadCapped(e, 4_000_000) is { } bytes ? EbookEpubContent.DecodeUtf8(bytes) : null;
    }

    private static string Dir(string path) => path.Contains('/') ? path[..path.LastIndexOf('/')] : "";

    /// <summary>Pfad im Archiv auflösen („../“), Vergleich ohne URL-Kodierung und Groß/Klein (calibre kodiert Leerzeichen und Klammern).</summary>
    private static string Join(string dir, string href)
    {
        var parts = new List<string>(dir.Length == 0 ? [] : dir.Split('/'));
        foreach (var p in href.Split('/'))
        {
            if (p == "..") { if (parts.Count > 0) parts.RemoveAt(parts.Count - 1); }
            else if (p != "." && p.Length > 0) parts.Add(p);
        }
        return string.Join('/', parts);
    }

    private static string Key(string path)
    {
        try { path = Uri.UnescapeDataString(path); } catch (UriFormatException) { /* so lassen */ }
        return path.ToLowerInvariant();
    }

    private static string Clean(string s) => Regex.Replace(s.Replace('\0', ' '), @"\s+", " ").Trim() is var t && t.Length > 200 ? t[..200] : t;
}
