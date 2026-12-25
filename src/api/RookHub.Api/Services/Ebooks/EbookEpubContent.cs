using System.IO.Compression;
using System.Net;
using System.Text;
using System.Text.RegularExpressions;

namespace RookHub.Api.Services.Ebooks;

/// <summary>Ein Baustein eines EPUB-Kapitels in Lesereihenfolge: ein Textabsatz oder ein Bild (Pfad im ZIP).</summary>
/// <param name="Glued">Bild mitten im Absatz (Text davor im selben Absatz) bzw. Text direkt hinter so einem Bild — für Figurinen
/// als Bild („33.<img/>d1“, Partie-Erkennung 1.111.0).</param>
public sealed record EpubBlock(int Spine, int Order, string? Text, string? Image, bool Glued = false);

/// <summary>
/// Liest ein EPUB für die Diagramm-Erkennung (0.775.0): <c>META-INF/container.xml</c> → OPF → Spine, dann je Kapitel die
/// Blöcke in Lesereihenfolge — Absätze (Block-Tags beenden einen Absatz, Inline-Tags nicht, damit „33.<span>♖</span>d1“
/// zusammenbleibt) und Bilder (<c>&lt;img src&gt;</c>, SVG <c>&lt;image href&gt;</c>) als Pfad im ZIP. Bewusst ohne
/// XML-Parser für die Kapitel: viele EPUBs sind kein wohlgeformtes XHTML.
/// </summary>
public static class EbookEpubContent
{
    private static readonly Regex Src = new(@"\b(?:src|xlink:href|href)\s*=\s*(""[^""]*""|'[^']*')", RegexOptions.NonBacktracking | RegexOptions.IgnoreCase);
    private static readonly HashSet<string> Blocks = new(StringComparer.OrdinalIgnoreCase)
    {
        "p", "div", "br", "li", "tr", "td", "th", "h1", "h2", "h3", "h4", "h5", "h6", "table", "blockquote", "section",
        "figure", "figcaption", "dt", "dd", "pre", "hr", "body", "ul", "ol",
    };

    /// <summary>Längster Pfad im ZIP, der benutzt wird (wie <see cref="EbookEpubEntries.NormalizePath"/>). Ohne Grenze stünde ein
    /// langer Ordnername in jedem Bildpfad seines Kapitels noch einmal.</summary>
    public const int MaxPathChars = 1024;

    /// <summary>Höchstens so viele Zeichen belegen die verschiedenen Bildpfade EINES Kapitels; weitere Bilder entfallen.</summary>
    internal const int MaxImagePathCharsPerChapter = 8_000_000;

    /// <summary>Spine-Kapitel als ZIP-Pfade, in Lesereihenfolge.</summary>
    public static List<string> Spine(ZipArchive zip) => SpinePaths(zip).ToList();

    private static IEnumerable<string> SpinePaths(ZipArchive zip)
    {
        if (EbookEpubPackage.Read(zip) is not { } package) yield break;
        var dir = DirOf(package.Path);
        var hrefs = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var i in package.Items)
            if (i.Id != null && i.Href != null) hrefs.TryAdd(i.Id, i.Href);
        // Je Manifest-Eintrag einmal aufgelöst, auch wenn die Spine ihn oft nennt. Zu langer Pfad → leer: das Kapitel wird nicht
        // gelesen, die Nummern der übrigen bleiben.
        var paths = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var id in package.Spine)
        {
            if (!hrefs.TryGetValue(id, out var href)) continue;
            if (!paths.TryGetValue(id, out var path)) paths[id] = path = href.Length > MaxPathChars ? "" : Resolve(dir, Uri.UnescapeDataString(href));
            yield return path;
        }
    }

    /// <summary>Größtes Kapitel (entpackt), das gelesen wird; größere werden übersprungen (R3-009: ein Kapitel aus 1 GB
    /// Leerzeichen packt sich auf 1 MB). Echte Kapitel liegen weit darunter.</summary>
    public const long MaxChapterBytes = 16L * 1024 * 1024;

    /// <summary>Vorgabe für die Summe aller gelesenen Kapitel (entpackt); danach endet <see cref="Read"/> (R3-009).</summary>
    public const long MaxTotalBytes = 128L * 1024 * 1024;

    /// <summary>Alle Blöcke des Buchs; <see cref="EpubBlock.Spine"/> ist 1-basiert. Gedeckelt (R3-009): ein Kapitel über
    /// <see cref="MaxChapterBytes"/> wird übersprungen (gezählt wird beim Lesen, der Längenangabe im ZIP wird nicht
    /// vertraut), nach <paramref name="maxTotalBytes"/> entpackten Bytes endet das Lesen, und ein Spine-Pfad, der mehrfach
    /// in der Spine steht, wird nur beim ersten Mal gelesen (die Nummerierung der übrigen Kapitel bleibt).</summary>
    public static List<EpubBlock> Read(ZipArchive zip, long maxTotalBytes = MaxTotalBytes) => Stream(zip, maxTotalBytes).ToList();

    /// <summary>Wie <see cref="Read"/>, aber Block für Block, ohne das ganze Buch im Speicher zu halten (nur, solange
    /// <paramref name="zip"/> offen ist). <paramref name="images"/> = <c>false</c>: nur die Textblöcke (ein Bild trennt
    /// Absätze weiterhin).</summary>
    public static IEnumerable<EpubBlock> Stream(ZipArchive zip, long maxTotalBytes = MaxTotalBytes, bool images = true)
    {
        var seen = new HashSet<string>(StringComparer.Ordinal);
        long total = 0;
        var s = 0;
        foreach (var path in SpinePaths(zip))
        {
            s++;
            if (total >= maxTotalBytes) yield break;
            if (path.Length is 0 or > MaxPathChars || seen.Contains(path)) continue;
            var entry = zip.GetEntry(path);
            if (entry == null || entry.Length > MaxChapterBytes) continue;
            seen.Add(path);
            var limit = Math.Min(MaxChapterBytes, maxTotalBytes - total);
            var bytes = ReadCapped(entry, limit);
            if (bytes == null) { total += limit; continue; }   // länger als angegeben bzw. über dem Rest: überspringen
            total += bytes.Length;
            foreach (var block in ParseBlocks(s, DirOf(path), DecodeUtf8(bytes), images)) yield return block;
        }
    }

    /// <summary>Eintrag entpacken, höchstens <paramref name="limit"/> Bytes; <c>null</c> = länger.</summary>
    internal static byte[]? ReadCapped(ZipArchiveEntry entry, long limit)
    {
        using var s = entry.Open();
        using var ms = new MemoryStream((int)Math.Min(Math.Max(entry.Length, 0), limit));
        var buf = new byte[81920];
        int n;
        while ((n = s.Read(buf, 0, buf.Length)) > 0)
        {
            if (ms.Length + n > limit) return null;
            ms.Write(buf, 0, n);
        }
        return ms.ToArray();
    }

    /// <summary>Wie zuvor <c>new StreamReader(…, Encoding.UTF8).ReadToEnd()</c>: BOM-Erkennung (UTF-8/UTF-16/UTF-32), sonst UTF-8.</summary>
    internal static string DecodeUtf8(byte[] bytes)
    {
        using var r = new StreamReader(new MemoryStream(bytes), Encoding.UTF8, detectEncodingFromByteOrderMarks: true);
        return r.ReadToEnd();
    }

    internal static List<EpubBlock> Parse(int spine, string dir, string html) => ParseBlocks(spine, dir, html, images: true).ToList();

    private static IEnumerable<EpubBlock> ParseBlocks(int spine, string dir, string html, bool images)
    {
        var paths = new Dictionary<string, string?>(StringComparer.Ordinal);   // Bildquelle → Pfad im ZIP; null = Bild entfällt
        var pathChars = 0;
        var sb = new StringBuilder();
        var order = 0; var skip = 0; var pos = 0;
        var afterImage = false;   // seit dem letzten Bild kein Block-Tag
        string Pending() => Regex.Replace(WebUtility.HtmlDecode(sb.ToString()), @"\s+", " ").Trim();
        EpubBlock? Flush()
        {
            var t = Pending();
            sb.Clear();
            return t.Length > 0 ? new EpubBlock(spine, order++, t, null, afterImage) : null;
        }
        string? ImagePath(string source)
        {
            if (paths.TryGetValue(source, out var known)) return known;
            string? path = null;
            if (source.Length <= MaxPathChars && pathChars < MaxImagePathCharsPerChapter
                && Resolve(dir, Uri.UnescapeDataString(source)) is { Length: <= MaxPathChars } p)
            {
                path = p;
                pathChars += p.Length;
            }
            return paths[source] = path;
        }
        foreach (var m in EbookMarkup.Tags(html))
        {
            if (skip == 0) sb.Append(html, pos, m.Start - pos);
            pos = m.End;
            if (m.Name is not { } name) continue;   // Kommentar
            var local = name.Contains(':') ? name[(name.IndexOf(':') + 1)..] : name;
            var closing = m.Closing;
            if (local is "head" or "script" or "style" or "title")
            {
                if (m.Rest(html).TrimEnd().EndsWith('/')) continue;
                skip = Math.Max(0, skip + (closing ? -1 : 1));
                continue;
            }
            if (skip > 0) continue;
            if (!closing && local.Equals("img", StringComparison.OrdinalIgnoreCase) || !closing && local == "image")
            {
                var src = Src.Match(m.Rest(html).ToString());
                if (src.Success)
                {
                    var before = Flush();
                    var glued = before != null || afterImage;
                    if (before != null) yield return before;
                    var v = WebUtility.HtmlDecode(src.Groups[1].Value[1..^1]);
                    if (images && !v.StartsWith("data:", StringComparison.OrdinalIgnoreCase) && !v.Contains("://")
                        && ImagePath(v.Split('#')[0]) is { } image)
                    {
                        yield return new EpubBlock(spine, order++, null, image, glued);
                        afterImage = true;
                    }
                }
                continue;
            }
            if (Blocks.Contains(local))
            {
                if (Flush() is { } block) yield return block;
                afterImage = false;
            }
        }
        if (skip == 0 && pos < html.Length) sb.Append(html, pos, html.Length - pos);
        if (Flush() is { } last) yield return last;
    }

    /// <summary>Relativen Pfad gegen ein ZIP-Verzeichnis auflösen („../Images/a.jpg“).</summary>
    public static string Resolve(string dir, string href)
    {
        var parts = new List<string>();
        foreach (var p in (href.StartsWith('/') ? href[1..] : dir + href).Split('/'))
        {
            if (p is "" or ".") continue;
            if (p == "..") { if (parts.Count > 0) parts.RemoveAt(parts.Count - 1); continue; }
            parts.Add(p);
        }
        return string.Join('/', parts);
    }

    private static string DirOf(string path) { var i = path.LastIndexOf('/'); return i < 0 ? "" : path[..(i + 1)]; }
}
