using System.IO.Compression;
using RookHub.Api.Models;
using UglyToad.PdfPig;

namespace RookHub.Api.Services.Ebooks;

/// <summary>
/// Buchtext für die Partie-Erkennung (<see cref="EbookGameText"/>, 1.110.0) in Lesereihenfolge, mit den Diagrammen an ihrer
/// Stelle im Text:
/// <list type="bullet">
/// <item>EPUB: je Absatz ein Stück, ein Diagramm dort, wo sein Bild steht (<see cref="EbookDiagram.ImageRef"/>);</item>
/// <item>PDF: Zeilen der Textebene (Spalte, dann von oben nach unten), ein Diagramm vor der ersten Zeile seiner Spalte unter
/// seiner Mitte. Seite = PDF-Seite wie <see cref="EbookDiagram.Page"/>.</item>
/// </list>
/// </summary>
public static class EbookGameStreams
{
    /// <summary>EPUB-Text mit den Diagrammen, deren Bild im Buch steht. Seite = Kapitel (Spine).</summary>
    public static List<GameTextItem> FromEpub(string epubPath, IReadOnlyList<EbookDiagram> diagrams, CancellationToken ct)
    {
        using var zip = ZipFile.OpenRead(epubPath);
        var blocks = EbookEpubContent.Read(zip);
        ct.ThrowIfCancellationRequested();
        return FromEpubBlocks(blocks, diagrams);
    }

    internal static List<GameTextItem> FromEpubBlocks(IReadOnlyList<EpubBlock> blocks, IReadOnlyList<EbookDiagram> diagrams)
    {
        var byImage = diagrams.Where(d => d.ImageRef != null).GroupBy(d => d.ImageRef!).ToDictionary(g => g.Key, g => g.Select(d => d.Id).ToList());
        var items = new List<GameTextItem>(blocks.Count);
        foreach (var b in blocks)
        {
            if (b.Text != null) items.Add(new GameTextItem(b.Spine, b.Text));
            else if (b.Image != null && byImage.TryGetValue(b.Image, out var ids))
                foreach (var id in ids) items.Add(new GameTextItem(b.Spine, null, id));
        }
        return items;
    }

    /// <summary>PDF-Textebene mit den PDF-Diagrammen (<c>W &gt; 0</c>) an ihrer Stelle. Ohne Textebene: leere Liste.</summary>
    public static List<GameTextItem> FromPdf(string pdfPath, IReadOnlyList<EbookDiagram> diagrams, CancellationToken ct)
    {
        var items = new List<GameTextItem>();
        var byPage = diagrams.Where(d => d.W > 0).GroupBy(d => d.Page).ToDictionary(g => g.Key, g => g.ToList());
        using var doc = PdfDocument.Open(pdfPath, new ParsingOptions { UseLenientParsing = true, SkipMissingFonts = true });
        foreach (var page in doc.GetPages())
        {
            ct.ThrowIfCancellationRequested();
            var lines = page.Width > 0 && page.Height > 0
                ? EbookDiagramExtractor.ToLines(page.Number, page.Width, EbookDiagramExtractor.PageWords(page))
                : [];
            byPage.TryGetValue(page.Number, out var ds);
            Place(items, page.Number, lines, ds, page.Width, page.Height);
        }
        return items;
    }

    /// <summary>Zeilen einer Seite in Lesereihenfolge, Diagramme davor eingereiht (Spalte; Mitte des Bretts über der Zeile).</summary>
    internal static void Place(List<GameTextItem> items, int page, IReadOnlyList<PageLine> lines, IReadOnlyList<EbookDiagram>? diagrams,
        double width, double height)
    {
        var pending = (diagrams ?? [])
            .Select(d => (d.Id, Column: d.X >= 0.48 ? 1 : 0, Mid: (d.Y + d.H / 2) * height))
            .OrderBy(d => d.Column).ThenBy(d => d.Mid).ToList();
        var k = 0;
        foreach (var l in lines)
        {
            while (k < pending.Count && (pending[k].Column < l.Column || (pending[k].Column == l.Column && pending[k].Mid <= l.Y0)))
                items.Add(new GameTextItem(page, null, pending[k++].Id));
            items.Add(new GameTextItem(page, l.Text));
        }
        while (k < pending.Count) items.Add(new GameTextItem(page, null, pending[k++].Id));
    }
}
