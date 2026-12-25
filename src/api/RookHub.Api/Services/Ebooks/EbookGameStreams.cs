using System.IO.Compression;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Ebooks;

/// <summary>
/// Sammelt, welcher Teil des Buchtexts fehlt: was sich lesen ließ, wird trotzdem ausgewertet, aber der Aufrufer weiß, dass es nicht das
/// ganze Buch ist (<see cref="EbookGameScanService"/>).
/// </summary>
public sealed class EbookTextGaps
{
    /// <summary>Grund der (ersten) Lücke; <c>null</c> = der Text ist vollständig.</summary>
    public string? Reason { get; private set; }

    /// <summary>Ein späterer Lauf kann den fehlenden Teil lesen (Datei, Laufwerk, Werkzeug, Speicher).</summary>
    public bool Passing { get; private set; }

    public void Add(string reason, bool passing)
    {
        if (Reason == null || (passing && !Passing)) Reason = reason;
        Passing |= passing;
    }

    /// <summary>Lücke melden; ohne Sammler ist ein Text mit Lücke ein Fehler.</summary>
    internal static void Report(EbookTextGaps? gaps, string reason, bool passing)
    {
        if (gaps != null) gaps.Add(reason, passing);
        else if (passing) throw new IOException(reason);
    }
}

/// <summary>
/// Buchtext für die Partie-Erkennung (<see cref="EbookGameText"/>, 1.110.0) in Lesereihenfolge, mit den Diagrammen an ihrer
/// Stelle im Text:
/// <list type="bullet">
/// <item>EPUB: je Absatz ein Stück, ein Diagramm dort, wo sein Bild steht (<see cref="EbookDiagram.ImageRef"/>);</item>
/// <item>PDF: Zeilen der Textebene (Spalte, dann von oben nach unten), ein Diagramm vor der ersten Zeile seiner Spalte unter
/// seiner Mitte. Seite = PDF-Seite wie <see cref="EbookDiagram.Page"/>.</item>
/// <item>DjVu (1.141.0): die OCR-Textebene der Original-DjVu (<see cref="EbookDjvuText"/>) — die Lesefassung als PDF hat keine.
/// Seite = DjVu-Seite = Seite der Lesefassung.</item>
/// </list>
/// </summary>
public static class EbookGameStreams
{
    /// <summary>So oft muss ein Bild mitten im Absatz stehen, damit es als Figurine gilt.</summary>
    public const int MinFigurineUses = 20;

    /// <summary>Höchstens so viele verschiedene Figurinen-Bilder je Buch (weiße + schwarze Figuren, Varianten).</summary>
    public const int MaxFigurineImages = 24;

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
        // Figurinen als Bild (1.111.0, „My 60 Memorable Games“: 33.<img src="rook.jpg"/>d1): oft benutzte Bilder mitten im Absatz,
        // die kein Diagramm sind, werden je Datei zu einem Platzhalterzeichen im Text — welche Figur es ist, entscheidet die
        // Partie-Erkennung über die Zugregeln.
        var figurines = blocks.Where(b => b.Image != null && b.Glued && !byImage.ContainsKey(b.Image)).GroupBy(b => b.Image!)
            .Where(g => g.Count() >= MinFigurineUses).OrderByDescending(g => g.Count()).Take(MaxFigurineImages)
            .Select((g, i) => (g.Key, Char: (char)(EbookGameText.FigurineImageBase + i))).ToDictionary(x => x.Key, x => x.Char);
        var items = new List<GameTextItem>(blocks.Count);
        var glue = false;   // das letzte Stück endet mit einer Figurine, der Text danach gehört dazu
        System.Text.StringBuilder? open = null;   // Text des letzten Stücks, solange noch etwas angehängt wird
        void Append(string text, bool spaced)
        {
            var last = items[^1];
            open ??= new System.Text.StringBuilder(last.Text);
            if (spaced && open.Length > 0 && char.IsLetterOrDigit(open[^1])) open.Append(' ');
            open.Append(text);
        }
        void Add(GameTextItem item)
        {
            Close();
            items.Add(item);
        }
        void Close()
        {
            if (open != null) items[^1] = items[^1] with { Text = open.ToString() };
            open = null;
        }
        foreach (var b in blocks)
        {
            if (b.Image != null && figurines.TryGetValue(b.Image, out var ch))
            {
                if (b.Glued && items.Count > 0 && items[^1] is { Text: not null } last && last.Page == b.Spine) Append(ch.ToString(), spaced: true);
                else Add(new GameTextItem(b.Spine, ch.ToString()));
                glue = true;
                continue;
            }
            if (b.Text != null)
            {
                if (glue && b.Glued && items[^1] is { Text: not null } last && last.Page == b.Spine) Append(b.Text, spaced: false);
                else Add(new GameTextItem(b.Spine, b.Text));
            }
            else if (b.Image != null && byImage.TryGetValue(b.Image, out var ids))
                foreach (var id in ids) Add(new GameTextItem(b.Spine, null, id));
            glue = false;
        }
        Close();
        return items;
    }

    /// <summary>PDF-Textebene mit den PDF-Diagrammen (<c>W &gt; 0</c>) an ihrer Stelle. Ohne Textebene: leere Liste. Eine kaputte
    /// Seite fehlt nur; fehlt der Rest des Buchs (Datei weg, Speicher, zu viele kaputte Seiten), steht das in <paramref name="gaps"/>.</summary>
    public static List<GameTextItem> FromPdf(string pdfPath, IReadOnlyList<EbookDiagram> diagrams, CancellationToken ct, EbookTextGaps? gaps = null) =>
        // Seite für Seite, Dokument stückweise neu geöffnet (1.140.0, #6548): begrenzt den Speicher, eine kaputte Schrift kostet
        // nur die Textebene ihrer Seite.
        FromPdfPages(EbookPdfPages.Read(pdfPath, null, pdfPath, ct), diagrams, gaps);

    internal static List<GameTextItem> FromPdfPages(IEnumerable<EbookPdfPages.TextPage> pages, IReadOnlyList<EbookDiagram> diagrams, EbookTextGaps? gaps)
    {
        var items = new List<GameTextItem>();
        var byPage = diagrams.Where(d => d.W > 0).GroupBy(d => d.Page).ToDictionary(g => g.Key, g => g.ToList());
        foreach (var tp in pages)
        {
            if (tp.Unavailable != null) EbookTextGaps.Report(gaps, $"Text from page {tp.Number} on could not be read: {tp.Unavailable}", passing: true);
            else if (tp.Skipped) EbookTextGaps.Report(gaps, $"Text from page {tp.Number} on was not read: too many unreadable pages.", passing: false);
            if (tp.Page is not { } page) continue;
            var lines = page.Width > 0 && page.Height > 0
                ? EbookDiagramExtractor.ToLines(page.Number, page.Width, tp.Words)
                : [];
            byPage.TryGetValue(page.Number, out var ds);
            Place(items, page.Number, lines, ds, page.Width, page.Height);
        }
        return items;
    }

    /// <summary>DjVu-Textebene (1.141.0) mit den Diagrammen der Lesefassung (<c>W &gt; 0</c>) an ihrer Stelle; Stapel zu
    /// <see cref="EbookDjvuText.BatchPages"/> Seiten. Ohne Textebene: leere Liste bzw. nur Diagramme. Fehlt ein größerer
    /// Teil, steht das in <paramref name="gaps"/>.</summary>
    public static List<GameTextItem> FromDjvu(string djvuPath, IReadOnlyList<EbookDiagram> diagrams, CancellationToken ct, EbookTextGaps? gaps = null)
    {
        var items = new List<GameTextItem>();
        var byPage = diagrams.Where(d => d.W > 0).GroupBy(d => d.Page).ToDictionary(g => g.Key, g => g.ToList());
        foreach (var page in EbookDjvuText.ReadPages(djvuPath, ct, gaps))
        {
            ct.ThrowIfCancellationRequested();
            var lines = EbookDjvuText.Lines(page, out var split);
            byPage.TryGetValue(page.Number, out var ds);
            Place(items, page.Number, lines, ds, page.Width, page.Height, split);
        }
        return items;
    }

    /// <summary>Zeilen einer Seite in Lesereihenfolge, Diagramme davor eingereiht (Spalte; Mitte des Bretts über der Zeile).
    /// <paramref name="split"/>: ab diesem Anteil der Breite (linker Rand des Bretts) steht ein Diagramm in Spalte 1.</summary>
    internal static void Place(List<GameTextItem> items, int page, IReadOnlyList<PageLine> lines, IReadOnlyList<EbookDiagram>? diagrams,
        double width, double height, double split = 0.48)
    {
        var pending = (diagrams ?? [])
            .Select(d => (d.Id, Column: d.X >= split ? 1 : 0, Mid: (d.Y + d.H / 2) * height))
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
