using RookHub.Api.Models;
using RookHub.Api.Services.Ebooks;
using Xunit;

namespace RookHub.Api.Tests.Ebooks;

public class EbookFormatLinkerTests
{
    private const string A = "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1";
    private const string B = "r3k3/8/8/8/8/8/8/R3K3 w - - 0 1";
    private const string C = "8/8/3k4/8/8/3K4/3P4/8 w - - 0 1";
    private const string Cmisread = "8/8/3k4/8/8/3K4/3B4/8 w - - 0 1";   // 1 Feld falsch gelesen

    private static EbookDiagram Pdf(int page, string fen) => new() { Page = page, Fen = fen, W = 0.3 };
    private static EbookDiagram Epub(int chapter, string fen, string img) => new() { Page = chapter, Fen = fen, ImageRef = img };

    [Fact]
    public void Similarity_CountsEqualSquares()
    {
        Assert.Equal(1.0, EbookFormatLinker.Similarity(A, A));
        Assert.Equal(2 / 3.0, EbookFormatLinker.Similarity(C, Cmisread), 6);
        Assert.Equal(0, EbookFormatLinker.Similarity(B, "8/8/8/8/8/8/8/8 w - - 0 1"));   // leeres Brett ≠ Endspiel
        Assert.Equal(0, EbookFormatLinker.Similarity(A, "kaputt"));
    }

    [Fact]
    public void Link_FollowsTheBookOrder_ToleratesMisreads_SkipsExtraAndMissingImages()
    {
        var pdf = new List<EbookDiagram> { Pdf(10, A), Pdf(11, B), Pdf(12, C) };
        var epub = new List<EbookDiagram>
        {
            Epub(3, A, "img/a.png"),
            Epub(3, "8/8/8/8/8/8/8/8 w - - 0 1", "img/titelbild.png"),   // kein Diagramm des PDF
            Epub(4, Cmisread, "img/c.png"),                              // B fehlt im EPUB, C falsch gelesen
        };
        Assert.Equal(2, EbookFormatLinker.Link(pdf, epub));
        Assert.Equal(("img/a.png", 3), (pdf[0].ImageRef, pdf[0].EpubChapter));
        Assert.Null(pdf[1].ImageRef);
        Assert.Equal(("img/c.png", 4), (pdf[2].ImageRef, pdf[2].EpubChapter));
        Assert.Equal(10, pdf[0].Page);    // PDF-Lage bleibt
    }

    private const string D = "6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1";
    private const string Garbage = "8/8/8/3q4/8/8/8/8 w - - 0 1";   // misslungene EPUB-Lesung

    [Fact]
    public void Link_FillGaps_PairsEqualSizedGapsBetweenSureAnchors_OnlyWhenAsked()
    {
        List<EbookDiagram> Pdfs() => [Pdf(1, A), Pdf(2, B), Pdf(3, C), Pdf(4, D)];
        var epub = new List<EbookDiagram> { Epub(1, A, "a"), Epub(1, Garbage, "b"), Epub(2, Garbage, "c"), Epub(2, D, "d") };

        var plain = Pdfs();
        Assert.Equal(2, EbookFormatLinker.Link(plain, epub));            // wie bisher: B und C bleiben offen
        Assert.Equal([null, null], plain.Skip(1).Take(2).Select(d => d.ImageRef));

        var filled = Pdfs();
        Assert.Equal(4, EbookFormatLinker.Link(filled, epub, fillGaps: true));
        Assert.Equal(["a", "b", "c", "d"], filled.Select(d => d.ImageRef));
        Assert.Equal([1, 1, 2, 2], filled.Select(d => d.EpubChapter ?? 0));
    }

    [Fact]
    public void Link_FillGaps_LeavesUnequalGapsAndOpenEndsAlone()
    {
        var pdf = new List<EbookDiagram> { Pdf(1, "8/8/8/8/3n4/8/8/8 w - - 0 1"), Pdf(2, A), Pdf(3, B), Pdf(4, D) };
        // vorn ein offenes Ende (kein Anker davor), zwischen A und D ein PDF-Diagramm, aber zwei Bilder
        var epub = new List<EbookDiagram> { Epub(1, C, "x"), Epub(1, A, "a"), Epub(2, Garbage, "g1"), Epub(2, Garbage, "g2"), Epub(3, D, "d") };
        Assert.Equal(2, EbookFormatLinker.Link(pdf, epub, fillGaps: true));
        Assert.Equal([null, "a", null, "d"], pdf.Select(d => d.ImageRef));
    }
}
