using System.Diagnostics;
using System.Globalization;
using System.Text;
using RookHub.Api.Services.Ebooks;
using Xunit;

namespace RookHub.Api.Tests.Ebooks;

/// <summary>Rechnung hinter <see cref="EbookPdfRender"/>: Seitengrößen lesen, Argumente je Seite, Portionen je Aufruf.</summary>
public class EbookPdfRenderTests
{
    private static PdfPageSize Page(double w, double h) => new(w, h, w, h);

    [Fact]
    public void ParsePageSizes_ReadsSizeAndMediaBox_AlsoWithExponents()
    {
        var sizes = EbookPdfRender.ParsePageSizes(
            "Page    1 size:  595.276 x 841.89 pts (A4)\nPage    1 rot:   0\nPage    1 MediaBox:     0.00     0.00   595.28   841.89\n" +
            "Page    2 size:  100 x 2e+06 pts\nPage    2 MediaBox:    -10.00    -20.00   90.00   1999980.00\n" +
            "Page    3 size:  595 x 842 pts\nPage    3 MediaBox:     0.00     0.00   14400.00   14400.00\nPage    3 CropBox:     0.00     0.00   595.00   842.00\n" +
            "Page    4 size:  595 x 842 pts\n" +
            "Page    5 size:  nan x inf pts\nPage    5 MediaBox:     0.00     0.00   nan   inf\n");
        Assert.Equal([1, 2, 3], sizes.Keys.Order());   // eine unvollständige Angabe zählt als unbekannt
        Assert.Equal(new PdfPageSize(595.276, 841.89, 595.28, 841.89), sizes[1]);
        Assert.Equal(new PdfPageSize(100, 2_000_000, 100, 2_000_000), sizes[2]);
        Assert.Equal(14400, sizes[3].MediaLongest);
    }

    [Theory]
    [InlineData(595.276, 841.89, 300, "-r 300")]
    [InlineData(1440, 1440, 300, "-r 300")]             // genau 6000 Pixel
    [InlineData(1441, 1440, 300, "-scale-to 6000")]
    [InlineData(4419, 3272.25, 97, "-r 97")]
    [InlineData(2000000, 100, 1, "-scale-to 6000")]
    [InlineData(0, 0, 300, "-scale-to 3508")]
    [InlineData(100, 100, 0, "-scale-to 3508")]
    public void Plan_NeverExceedsTheLongestSide(double w, double h, int dpi, string args)
    {
        var plan = EbookPdfRender.Plan(Page(w, h), dpi);
        Assert.Equal(args, string.Join(' ', plan.Args));
        Assert.InRange(plan.Pixels, 1, (long)EbookPdfRender.MaxPagePixels * EbookPdfRender.MaxPagePixels);
        Assert.Equal("-scale-to 3508", string.Join(' ', EbookPdfRender.Plan(null, dpi).Args));
    }

    [Fact]
    public void Runs_NormalPagesInOneCall_LargePagesInSmallPortions()
    {
        var letter = EbookPdfRender.Plan(Page(612, 792), 300);
        Assert.Equal([new RenderRun(1, 20, letter)], EbookPdfRender.Runs(1, 20, _ => letter));

        var large = EbookPdfRender.Plan(Page(14400, 14400), 300);   // 36 Megapixel je Seite
        Assert.Equal([5, 5, 5, 5], EbookPdfRender.Runs(1, 20, _ => large).Select(r => r.Last - r.First + 1));

        // Eine große Seite mitten im Stapel: eigener Aufruf, Reihenfolge und Vollständigkeit bleiben.
        var mixed = EbookPdfRender.Runs(21, 40, p => p == 30 ? large : letter);
        Assert.Equal([(21, 29), (30, 30), (31, 40)], mixed.Select(r => (r.First, r.Last)));

        // Eine Seite über dem Budget kommt allein, nicht gar nicht.
        Assert.Equal(3, EbookPdfRender.Runs(1, 3, _ => letter, maxPixels: 10).Count);
        Assert.Empty(EbookPdfRender.Runs(2, 1, _ => letter));
    }

    /// <summary>PDF mit leeren Seiten der angegebenen Größen (Punkte).</summary>
    private static byte[] Pdf(params (int W, int H)[] pages)
    {
        var kids = string.Join(' ', Enumerable.Range(3, pages.Length).Select(i => $"{i} 0 R"));
        var objs = new List<string> { "<</Type/Catalog/Pages 2 0 R>>", $"<</Type/Pages/Kids[{kids}]/Count {pages.Length}>>" };
        objs.AddRange(pages.Select(p => $"<</Type/Page/Parent 2 0 R/MediaBox[0 0 {p.W} {p.H}]>>"));
        var sb = new StringBuilder("%PDF-1.4\n");
        var offsets = new List<int>();
        for (var i = 0; i < objs.Count; i++) { offsets.Add(sb.Length); sb.Append(CultureInfo.InvariantCulture, $"{i + 1} 0 obj{objs[i]}endobj\n"); }
        var xref = sb.Length;
        sb.Append(CultureInfo.InvariantCulture, $"xref\n0 {objs.Count + 1}\n0000000000 65535 f \n");
        foreach (var o in offsets) sb.Append(CultureInfo.InvariantCulture, $"{o:D10} 00000 n \n");
        sb.Append(CultureInfo.InvariantCulture, $"trailer<</Size {objs.Count + 1}/Root 1 0 R>>\nstartxref\n{xref}\n%%EOF\n");
        return Encoding.ASCII.GetBytes(sb.ToString());
    }

    /// <summary>Die Rechnung gegen die echten Werkzeuge: gewöhnliche Seite in 300 dpi, große Seite mit genau 6000 Pixeln.</summary>
    [Fact]
    public void Plan_MatchesPdftoppm_WhenToolsExist()
    {
        static bool Tool(string name) => (Environment.GetEnvironmentVariable("PATH") ?? "").Split(Path.PathSeparator).Any(d => d.Length > 0 && File.Exists(Path.Combine(d, name)));
        if (!Tool("pdftoppm") || !Tool("pdfinfo")) return;
        var dir = Directory.CreateTempSubdirectory("rh-render-test-").FullName;
        try
        {
            var pdf = Path.Combine(dir, "a.pdf");
            File.WriteAllBytes(pdf, Pdf((432, 648), (14400, 7200)));
            var sizes = EbookPdfRender.PageSizes("pdfinfo", pdf, 1, 20, default);
            Assert.Equal(2, sizes.Count);
            foreach (var (page, w, h) in new[] { (1, 1800, 2700), (2, 6000, 3000) })
            {
                var plan = EbookPdfRender.Plan(sizes[page], 300);
                using var p = Process.Start(new ProcessStartInfo("pdftoppm", [.. plan.Args, "-gray", "-singlefile", "-f", $"{page}", "-l", $"{page}", pdf, Path.Combine(dir, "p" + page)]))!;
                p.WaitForExit();
                var head = new byte[20];
                using var f = File.OpenRead(Path.Combine(dir, $"p{page}.pgm"));
                f.ReadExactly(head);
                Assert.StartsWith($"P5\n{w} {h}\n255\n", Encoding.ASCII.GetString(head));
                Assert.InRange((long)w * h, 1, plan.Pixels);
                Assert.True(f.Length <= EbookPdfRender.MaxGrayPageBytes);
            }
        }
        finally { Directory.Delete(dir, true); }
    }
}
