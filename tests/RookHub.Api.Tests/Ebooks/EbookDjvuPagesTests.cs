using System.Buffers.Binary;
using RookHub.Api.Services.Ebooks;
using Xunit;

namespace RookHub.Api.Tests.Ebooks;

/// <summary>Seitenzahl und Seitengrößen aus den Köpfen einer DjVu und die Obergrenzen, die davon abhängen.</summary>
public class EbookDjvuPagesTests
{
    /// <summary>Mehrseitige DjVu nur aus Köpfen: Verzeichnis, eine gemeinsame Komponente, dann die Seiten.</summary>
    private static MemoryStream Bundle(bool bundled, params (int W, int H, int Dpi)[] pages)
    {
        var parts = new List<byte[]> { "FORM\0\0\0\u0004DJVI"u8.ToArray() };
        parts.AddRange(pages.Select(p => EbookRenderLimitsTests.OnePageDjvu(p.W, p.H, p.Dpi)[4..]));
        var dirLength = 3 + (bundled ? parts.Count * 4 : 0);
        var offset = 24 + dirLength + (dirLength & 1);
        var body = new MemoryStream();
        body.Write("AT&TFORM"u8); body.Write(new byte[4]); body.Write("DJVMDIRM"u8);
        Number(4, dirLength);
        body.WriteByte((byte)(bundled ? 0x81 : 0x01));
        Number(2, parts.Count);
        if (bundled)
            foreach (var p in parts) { Number(4, offset); offset += p.Length; }
        if ((dirLength & 1) == 1) body.WriteByte(0);
        foreach (var p in parts) body.Write(p);
        body.Position = 0;
        return body;

        void Number(int bytes, long value)
        {
            var b = new byte[8];
            BinaryPrimitives.WriteInt64BigEndian(b, value);
            body.Write(b, 8 - bytes, bytes);
        }
    }

    [Fact]
    public void Read_OnePage_ManyPages_SeparateFiles()
    {
        Assert.Equal([new DjvuPageSize(2550, 3300, 300)], EbookDjvuPages.Read(new MemoryStream(EbookRenderLimitsTests.OnePageDjvu(2550, 3300, 300))));
        // Die gemeinsame Komponente zählt nicht als Seite; eine unsinnige Auflösung gilt als 300 dpi, wie bei djvulibre.
        Assert.Equal([new DjvuPageSize(100, 200, 300), new DjvuPageSize(3000, 4000, 600), new DjvuPageSize(10, 10, 300)],
            EbookDjvuPages.Read(Bundle(true, (100, 200, 300), (3000, 4000, 600), (10, 10, 0))));
        Assert.Null(EbookDjvuPages.Read(Bundle(false, (100, 200, 300))));
    }

    [Fact]
    public void Read_NotADjvu_OrCutOff_IsInvalid()
    {
        Assert.Throws<InvalidDataException>(() => EbookDjvuPages.Read(new MemoryStream("%PDF-1.4 and some text"u8.ToArray())));
        Assert.Throws<InvalidDataException>(() => EbookDjvuPages.Read(new MemoryStream(EbookRenderLimitsTests.OnePageDjvu(100, 100, 300)[..30])));
        var whole = Bundle(true, (100, 200, 300)).ToArray();
        Assert.Throws<InvalidDataException>(() => EbookDjvuPages.Read(new MemoryStream(whole[..60])));
    }

    [Fact]
    public void Reject_CountsPagesPixelsAndTheWholeBook()
    {
        static List<DjvuPageSize> Book(int pages, int w, int h, int dpi) => Enumerable.Repeat(new DjvuPageSize(w, h, dpi), pages).ToList();
        Assert.Null(EbookDjvuPages.Reject(Book(400, 2550, 3300, 300), 150));
        Assert.Null(EbookDjvuPages.Reject(Book(3_232, 2000, 3000, 75), 150));          // das größte echte Buch, rund 29 Mrd. Bildpunkte, hat Seiten dieser Art
        Assert.Contains("pages", EbookDjvuPages.Reject(Book(20_001, 100, 100, 300), 150));
        Assert.Contains("too large", EbookDjvuPages.Reject(Book(1, 20_000, 20_000, 300), 150));   // auch wenn das Bild in 150 dpi kleiner wäre
        Assert.Contains("too large", EbookDjvuPages.Reject(Book(1, 5_000, 6_000, 25), 150));
        Assert.Contains("billion", EbookDjvuPages.Reject(Book(1_000, 9_000, 10_000, 150), 150));
        // Titelbild: nur die ersten Seiten zählen, in der Auflösung des Scans.
        Assert.Null(EbookDjvuPages.Reject(Book(1_000, 9_000, 10_000, 150), null, firstPages: 8));
        Assert.Null(EbookDjvuPages.Reject([.. Book(8, 100, 100, 300), .. Book(1, 60_000, 60_000, 300)], null, firstPages: 8));
    }
}
