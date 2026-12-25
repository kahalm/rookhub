using System.Globalization;
using System.Text.RegularExpressions;

namespace RookHub.Api.Services.Ebooks;

/// <summary>Maße einer PDF-Seite in Punkten: <see cref="Width"/> × <see cref="Height"/> = Seitengröße laut <c>pdfinfo</c> (CropBox),
/// <see cref="MediaWidth"/> × <see cref="MediaHeight"/> = MediaBox — die rendert <c>pdftoppm</c>.</summary>
public readonly record struct PdfPageSize(double Width, double Height, double MediaWidth, double MediaHeight)
{
    /// <summary>Lange Seite des gerenderten Bilds in Punkten.</summary>
    public double MediaLongest => Math.Max(MediaWidth, MediaHeight);
}

/// <summary>Wie eine Seite gerendert wird: in <see cref="Dpi"/> oder (<see cref="ScaleTo"/> &gt; 0) auf eine feste Pixelzahl der
/// langen Seite. <see cref="Pixels"/> = Pixel des Ergebnisses, höchstens.</summary>
public readonly record struct PageRender(int Dpi, int ScaleTo, long Pixels)
{
    public string[] Args => ScaleTo > 0
        ? ["-scale-to", ScaleTo.ToString(CultureInfo.InvariantCulture)]
        : ["-r", Dpi.ToString(CultureInfo.InvariantCulture)];

    public bool SameArgs(PageRender other) => Dpi == other.Dpi && ScaleTo == other.ScaleTo;
}

/// <summary>Aufeinanderfolgende Seiten, die EIN <c>pdftoppm</c>-Aufruf rendert.</summary>
public readonly record struct RenderRun(int First, int Last, PageRender Render);

/// <summary>
/// Bildgröße der Seiten, die <c>pdftoppm</c> rendert (Diagrammsuche, Lesefassung, Figurenzeichen). Eine Seite wird höchstens
/// <see cref="MaxPagePixels"/> Pixel lang, egal, welche Größe das PDF angibt.
/// <list type="bullet">
/// <item>Normale Seiten laufen wie eh und je mit <c>-r</c> — das Bild bleibt bitgleich, die gespeicherten Diagrammlagen (Anteile
/// der gerenderten Seite) gelten weiter.</item>
/// <item>Erst wenn die Seite in dieser Auflösung länger würde oder ihre Größe unbekannt ist, gilt <c>-scale-to</c>. Gemessen wird
/// dafür die MediaBox: <c>pdftoppm</c> rendert sie, <c>pdfinfo</c> nennt als Seitengröße die (oft kleinere) CropBox.</item>
/// <item>Ein Aufruf schreibt höchstens <see cref="MaxRunPixels"/> Pixel auf einmal ab (<see cref="Runs"/>).</item>
/// </list>
/// </summary>
public static class EbookPdfRender
{
    /// <summary>Längste Seite einer gerenderten Seite in Pixeln; größere Seiten werden mit weniger dpi gerendert (0.802.3).
    /// Ein Buch mit Scans, die als 61 × 45 Zoll ausgewiesen waren (Troitzky), schrieb 250 MB je Seite und füllte /tmp.</summary>
    public const int MaxPagePixels = 6000;

    /// <summary>Lange Seite in Pixeln, wenn die Größe der Seite nicht zu erfahren ist: A4 in 300 dpi.</summary>
    public const int UnknownPagePixels = 3508;

    /// <summary>So viele Pixel darf ein Aufruf zusammen schreiben (ein Graubild hat ein Byte je Pixel). 20 Seiten A4 oder Letter in
    /// 300 dpi (174 Mio.) passen in einen Aufruf, übergroße Seiten kommen in kleineren Portionen.</summary>
    public const long MaxRunPixels = 200_000_000;

    /// <summary>Größte Graubild-Datei (PGM) einer Seite: ein Byte je Pixel und der Kopf.</summary>
    public const long MaxGrayPageBytes = (long)MaxPagePixels * MaxPagePixels + 1024;

    /// <summary>Argumente für eine Seite, die in <paramref name="dpi"/> gerendert werden soll.</summary>
    public static PageRender Plan(PdfPageSize? size, int dpi)
    {
        if (size is not { } s || !(s.MediaLongest > 0) || dpi < 1) return new PageRender(0, UnknownPagePixels, Square(UnknownPagePixels));
        var pixels = Math.Ceiling(s.MediaLongest * dpi / 72.0 - 1e-6);
        return pixels <= MaxPagePixels ? new PageRender(dpi, 0, Px(s.MediaWidth, dpi) * Px(s.MediaHeight, dpi)) : new PageRender(0, MaxPagePixels, Square(MaxPagePixels));
    }

    /// <summary>Die Seiten <paramref name="first"/> … <paramref name="last"/> in Aufrufe zerlegt: gleiche Argumente, zusammen höchstens
    /// <paramref name="maxPixels"/> (eine einzelne Seite darf immer).</summary>
    public static List<RenderRun> Runs(int first, int last, Func<int, PageRender> plan, long maxPixels = MaxRunPixels)
    {
        var runs = new List<RenderRun>();
        long pixels = 0;
        for (var page = first; page <= last; page++)
        {
            var r = plan(page);
            if (runs.Count > 0 && runs[^1].Render.SameArgs(r) && pixels + r.Pixels <= maxPixels)
            {
                runs[^1] = runs[^1] with { Last = page };
                pixels += r.Pixels;
                continue;
            }
            runs.Add(new RenderRun(page, page, r));
            pixels = r.Pixels;
        }
        return runs;
    }

    /// <summary>Seitengrößen der Seiten <paramref name="first"/> … <paramref name="last"/>. Fehlt <c>pdfinfo</c>, läuft es zu lange oder
    /// scheitert es → leer (die Seiten gelten als unbekannt groß).</summary>
    public static Dictionary<int, PdfPageSize> PageSizes(string pdfinfoPath, string pdf, int first, int last, CancellationToken ct)
        => ParsePageSizes(ExternalProcess.Run(pdfinfoPath, InfoArgs(pdf, first, last), TimeSpan.FromSeconds(60), ct).StdOut);

    /// <inheritdoc cref="PageSizes"/>
    /// <returns>Dazu die Seitenzahl des ganzen PDFs; <c>null</c>, wenn sie nicht zu erfahren ist.</returns>
    public static async Task<(int? Pages, Dictionary<int, PdfPageSize> Sizes)> PageSizesAsync(string pdfinfoPath, string pdf, int first, int last, CancellationToken ct)
    {
        var info = (await ExternalProcess.RunAsync(pdfinfoPath, InfoArgs(pdf, first, last), TimeSpan.FromSeconds(60), ct)).StdOut;
        return (EbookCoverRenderer.ParsePdfinfoPages(info), ParsePageSizes(info));
    }

    private static string[] InfoArgs(string pdf, int first, int last) =>
        ["-box", "-f", first.ToString(CultureInfo.InvariantCulture), "-l", last.ToString(CultureInfo.InvariantCulture), pdf];

    // Große Werte schreibt pdfinfo mit Exponent („2e+06“).
    private const string Num = @"-?\d+(?:\.\d+)?(?:e[+-]?\d+)?";
    private static readonly Regex SizeLine = new($@"^Page\s+(\d+)\s+size:\s+({Num})\s+x\s+({Num})\s", RegexOptions.Multiline | RegexOptions.NonBacktracking);
    private static readonly Regex MediaLine = new($@"^Page\s+(\d+)\s+MediaBox:\s+({Num})\s+({Num})\s+({Num})\s+({Num})\s", RegexOptions.Multiline | RegexOptions.NonBacktracking);

    /// <summary>„Page    3 size:  772.4 x 1210.35 pts“ und „Page    3 MediaBox:  0.00  0.00  772.40  1210.35“ → Größen je Seite. Eine
    /// Seite, der eine der beiden Angaben fehlt, fehlt auch hier.</summary>
    public static Dictionary<int, PdfPageSize> ParsePageSizes(string pdfinfo)
    {
        var text = pdfinfo + "\n";
        var media = new Dictionary<int, (double W, double H)>();
        foreach (Match m in MediaLine.Matches(text))
            if (int.TryParse(m.Groups[1].Value, out var page))
                media[page] = (Math.Abs(D(m, 4) - D(m, 2)), Math.Abs(D(m, 5) - D(m, 3)));
        var result = new Dictionary<int, PdfPageSize>();
        foreach (Match m in SizeLine.Matches(text))
            if (int.TryParse(m.Groups[1].Value, out var page) && media.TryGetValue(page, out var box))
                result[page] = new PdfPageSize(D(m, 2), D(m, 3), box.W, box.H);
        return result;
    }

    private static double D(Match m, int group) => double.Parse(m.Groups[group].Value, NumberStyles.Float, CultureInfo.InvariantCulture);

    private static long Px(double points, int dpi) => (long)Math.Ceiling(points * dpi / 72.0);

    private static long Square(long side) => side * side;
}
