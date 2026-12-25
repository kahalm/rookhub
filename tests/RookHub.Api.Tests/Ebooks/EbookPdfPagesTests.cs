using RookHub.Api.Services.Ebooks;
using UglyToad.PdfPig.Core;
using UglyToad.PdfPig.Fonts.Standard14Fonts;
using UglyToad.PdfPig.Writer;

namespace RookHub.Api.Tests.Ebooks;

/// <summary>Textebene Seite für Seite (1.140.0, #6548): eine Seite mit kaputter Schrift kostet nicht das ganze Buch.</summary>
public class EbookPdfPagesTests
{
    private static readonly List<PageWord> OneWord = [new PageWord(0, 0, 10, 10, "e4", "Times", 10)];

    [Fact]
    public void Read_PageThrows_OnlyThatPageWithoutText_RestContinues()
    {
        var pages = EbookPdfPages.Read(5, n => n == 2 ? throw new InvalidOperationException("Failed to interpret charstring for symbol with name: Ringsmall.") : (null, OneWord),
            null, "test", CancellationToken.None).ToList();
        Assert.Equal([1, 2, 3, 4, 5], pages.Select(p => p.Number));
        Assert.Equal([1, 0, 1, 1, 1], pages.Select(p => p.Words.Count));
    }

    [Fact]
    public void Read_ManyBrokenPages_RestOfTextLayerSkipped_PagesStillCounted()
    {
        var loaded = new List<int>();
        var pages = EbookPdfPages.Read(10, n => { loaded.Add(n); return n is 1 or 3 or 4 ? throw new InvalidOperationException("kaputt") : (null, OneWord); },
            null, "test", CancellationToken.None).ToList();
        Assert.Equal(10, pages.Count);
        Assert.Equal([1, 2, 3, 4], loaded);   // nach dem dritten Fehler wird keine Seite mehr gelesen
        Assert.Equal(1, pages.Sum(p => p.Words.Count));
    }

    [Fact]
    public void Read_OutOfMemoryInside_StopsTextLayerAtOnce()
    {
        var loaded = new List<int>();
        var pages = EbookPdfPages.Read(6, n =>
        {
            loaded.Add(n);
            return n == 2 ? throw new InvalidOperationException("Failed to interpret charstring", new OutOfMemoryException()) : (null, OneWord);
        }, null, "test", CancellationToken.None).ToList();
        Assert.Equal(6, pages.Count);
        Assert.Equal([1, 2], loaded);
        Assert.NotNull(pages[1].Unavailable);
        Assert.All(pages.Skip(2), p => Assert.True(p.Skipped));
    }

    [Fact]
    public void IsPassing_MachineProblemsOnly()
    {
        Assert.True(EbookPdfPages.IsPassing(new InvalidOperationException("x", new OutOfMemoryException())));
        Assert.True(EbookPdfPages.IsPassing(new FileNotFoundException()));
        Assert.True(EbookPdfPages.IsPassing(new UnauthorizedAccessException()));
        Assert.False(EbookPdfPages.IsPassing(new EndOfStreamException()));
        Assert.False(EbookPdfPages.IsPassing(new InvalidOperationException("Schrift")));
    }

    [Fact]
    public void Read_FileDisappearsMidway_RestIsReportedAsUnavailable()
    {
        var builder = new PdfDocumentBuilder();
        var font = builder.AddStandard14Font(Standard14Font.TimesRoman);
        var count = EbookPdfPages.ChunkPages * 3;
        for (var n = 1; n <= count; n++) builder.AddPage(400, 600).AddText($"Seite {n}", 10, new PdfPoint(50, 500), font);
        var path = Path.Combine(Path.GetTempPath(), $"rh-pdfpages-{Guid.NewGuid():N}.pdf");
        try
        {
            File.WriteAllBytes(path, builder.Build());
            var pages = new List<EbookPdfPages.TextPage>();
            foreach (var tp in EbookPdfPages.Read(path, null, "test", CancellationToken.None))
            {
                pages.Add(tp);
                if (tp.Number == 2) File.Delete(path);
            }
            Assert.Equal(count, pages.Count);
            Assert.All(pages.Take(EbookPdfPages.ChunkPages), p => Assert.NotEmpty(p.Words));
            Assert.NotNull(pages[EbookPdfPages.ChunkPages].Unavailable);
            Assert.All(pages.Skip(EbookPdfPages.ChunkPages + 1), p => Assert.True(p.Skipped));
        }
        finally { File.Delete(path); }
    }

    [Fact]
    public void Read_Cancelled_Throws()
    {
        using var cts = new CancellationTokenSource();
        cts.Cancel();
        Assert.Throws<OperationCanceledException>(() => EbookPdfPages.Read(3, _ => (null, OneWord), null, "test", cts.Token).ToList());
    }

    [Fact]
    public void Read_File_ReopensInChunks_AllPagesWithText()
    {
        var builder = new PdfDocumentBuilder();
        var font = builder.AddStandard14Font(Standard14Font.TimesRoman);
        var count = EbookPdfPages.ChunkPages * 2 + 3;
        for (var n = 1; n <= count; n++) builder.AddPage(400, 600).AddText($"Seite {n} 1.e4 e5", 10, new PdfPoint(50, 500), font);
        var path = Path.Combine(Path.GetTempPath(), $"rh-pdfpages-{Guid.NewGuid():N}.pdf");
        try
        {
            File.WriteAllBytes(path, builder.Build());
            var pages = new List<(int Number, string Text)>();
            foreach (var tp in EbookPdfPages.Read(path, null, "test", CancellationToken.None))
                pages.Add((tp.Number, string.Join(' ', tp.Words.Select(w => w.Text))));   // Seite nur innerhalb der Schleife benutzen
            Assert.Equal(Enumerable.Range(1, count), pages.Select(p => p.Number));
            Assert.All(pages, p => Assert.StartsWith($"Seite {p.Number} ", p.Text));
        }
        finally { File.Delete(path); }
    }
}
