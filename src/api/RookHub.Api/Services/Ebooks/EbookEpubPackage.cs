using System.IO.Compression;
using System.Text;
using System.Xml;

namespace RookHub.Api.Services.Ebooks;

/// <summary>Ein <c>&lt;item&gt;</c> aus dem Manifest des OPF, Werte wie im Dokument (nicht entschlüsselt).</summary>
public sealed record EpubItem(string? Id, string? Href, string? MediaType, string? Properties);

/// <summary>
/// Was RookHub aus <c>META-INF/container.xml</c> und dem OPF eines EPUB braucht. Gelesen wird EINMAL von vorn nach hinten mit
/// <see cref="XmlReader"/>, ohne einen Dokumentbaum aufzubauen: <c>XDocument</c> braucht bei tief verschachtelten Elementen
/// quadratisch viel Zeit. Namensräume spielen keine Rolle (nur der lokale Name). Kein wohlgeformtes XML, mehr als
/// <see cref="MaxBytes"/> oder mehr als <see cref="MaxDepth"/> Ebenen = nicht lesbar.
/// </summary>
public sealed class EbookEpubPackage
{
    /// <summary>Größtes OPF bzw. container.xml (entpackt, beim Lesen gezählt).</summary>
    public const int MaxBytes = 4_000_000;

    /// <summary>So viele Ebenen dürfen Elemente verschachtelt sein; echte Dateien kommen mit unter zehn aus.</summary>
    public const int MaxDepth = 100;

    /// <summary>Pfad des OPF im ZIP.</summary>
    public string Path { get; private set; } = "";
    public List<EpubItem> Items { get; } = [];
    /// <summary><c>idref</c> der Spine, in Reihenfolge.</summary>
    public List<string> Spine { get; } = [];
    /// <summary><c>&lt;meta name="cover" content="…"&gt;</c> (EPUB 2): Id des Titelbilds.</summary>
    public string? CoverId { get; private set; }
    /// <summary>Erstes <c>dc:language</c>.</summary>
    public string? Language { get; private set; }

    /// <summary>container.xml → OPF; <c>null</c>, wenn eins davon fehlt oder nicht lesbar ist.</summary>
    public static EbookEpubPackage? Read(ZipArchive zip)
    {
        if (Bytes(zip, "META-INF/container.xml") is not { } container) return null;
        var path = RootFile(s => XmlReader.Create(new MemoryStream(container), s));
        if (path == null || Bytes(zip, path) is not { } opf) return null;
        var package = Parse(s => XmlReader.Create(new MemoryStream(opf), s));
        if (package != null) package.Path = path;
        return package;
    }

    /// <summary>Pfad des OPF aus dem Text von container.xml; <c>null</c> = keiner, zu lang oder nicht lesbar.</summary>
    public static string? RootFile(string containerXml) => RootFile(s => XmlReader.Create(new StringReader(containerXml), s));

    /// <summary>Text eines OPF; <c>null</c> = nicht lesbar.</summary>
    public static EbookEpubPackage? Parse(string opfXml) => Parse(s => XmlReader.Create(new StringReader(opfXml), s));

    private static string? RootFile(Func<XmlReaderSettings, XmlReader> open)
    {
        string? path = null;
        var ok = Walk(open, r =>
        {
            if (path == null && r.NodeType == XmlNodeType.Element && r.LocalName == "rootfile" && r.GetAttribute("full-path") is { Length: > 0 } p) path = p;
        });
        return ok && path?.Length <= EbookEpubContent.MaxPathChars ? path : null;
    }

    private static EbookEpubPackage? Parse(Func<XmlReaderSettings, XmlReader> open)
    {
        var package = new EbookEpubPackage();
        StringBuilder? language = null;
        var languageDepth = 0;
        var ok = Walk(open, r =>
        {
            switch (r.NodeType)
            {
                case XmlNodeType.Element:
                    switch (r.LocalName)
                    {
                        case "item":
                            package.Items.Add(new EpubItem(r.GetAttribute("id"), r.GetAttribute("href"), r.GetAttribute("media-type"), r.GetAttribute("properties")));
                            break;
                        case "itemref":
                            if (r.GetAttribute("idref") is { } id) package.Spine.Add(id);
                            break;
                        case "meta":
                            if (package.CoverId == null && string.Equals(r.GetAttribute("name"), "cover", StringComparison.OrdinalIgnoreCase)) package.CoverId = r.GetAttribute("content");
                            break;
                        case "language" when package.Language == null && language == null:
                            if (r.IsEmptyElement) package.Language = "";
                            else (language, languageDepth) = (new StringBuilder(), r.Depth);
                            break;
                    }
                    break;
                case XmlNodeType.Text or XmlNodeType.CDATA or XmlNodeType.SignificantWhitespace:
                    language?.Append(r.Value);
                    break;
                case XmlNodeType.EndElement when language != null && r.Depth == languageDepth:
                    package.Language = language.ToString();
                    language = null;
                    break;
            }
        });
        return ok ? package : null;
    }

    /// <summary>Alle Knoten der Reihe nach; <c>false</c> = kein wohlgeformtes XML oder zu viele Ebenen.</summary>
    private static bool Walk(Func<XmlReaderSettings, XmlReader> open, Action<XmlReader> node)
    {
        try
        {
            // Ein DOCTYPE (alte OEB-Pakete) stört nicht, wird aber nicht ausgewertet.
            using var r = open(new XmlReaderSettings { DtdProcessing = DtdProcessing.Ignore, XmlResolver = null, IgnoreComments = true });
            while (r.Read())
            {
                if (r.Depth > MaxDepth) return false;
                node(r);
            }
            return true;
        }
        catch (XmlException) { return false; }
    }

    private static byte[]? Bytes(ZipArchive zip, string path)
        => zip.GetEntry(path) is { } e && e.Length <= MaxBytes ? EbookEpubContent.ReadCapped(e, MaxBytes) : null;
}
