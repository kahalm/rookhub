using System.Buffers.Binary;
using System.IO.Compression;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Models;
using RookHub.Api.Services.Ebooks;
using SkiaSharp;
using Xunit;

namespace RookHub.Api.Tests.Ebooks;

/// <summary>R3-009: Deckel der EPUB-Verarbeitung — Kapitel/Gesamt in <see cref="EbookEpubContent.Read"/>, Spine-Duplikate,
/// Pixeldeckel vor dem Dekodieren (<see cref="EbookBoardImage.DecodeGray(byte[], int)"/>), Versuchszähler im Worker.</summary>
public class EbookProcessingCapsTests : IDisposable
{
    private readonly EbookTestKit _kit = new();
    public void Dispose() => _kit.Dispose();

    // ── EPUB-Text ──────────────────────────────────────────────────────────────────────────────

    /// <summary>EPUB mit Spine aus <paramref name="spine"/> (idrefs), Kapiteln c1…cN; <paramref name="bigChapterBytes"/> &gt; 0
    /// hängt an c2 so viele Leerzeichen an (gestreamt geschrieben, packt sich auf ~1/1000).</summary>
    private static ZipArchive Epub(string[] spine, int chapters, long bigChapterBytes = 0)
    {
        var ms = new MemoryStream();
        using (var zip = new ZipArchive(ms, ZipArchiveMode.Create, true))
        {
            void Add(string path, string text) { using var s = zip.CreateEntry(path).Open(); s.Write(Encoding.UTF8.GetBytes(text)); }
            Add("META-INF/container.xml", "<?xml version=\"1.0\"?><container xmlns=\"urn:oasis:names:tc:opendocument:xmlns:container\">" +
                "<rootfiles><rootfile full-path=\"OPS/content.opf\"/></rootfiles></container>");
            var items = string.Concat(Enumerable.Range(1, chapters).Select(i => $"<item id=\"c{i}\" href=\"c{i}.xhtml\"/>"));
            var refs = string.Concat(spine.Select(id => $"<itemref idref=\"{id}\"/>"));
            Add("OPS/content.opf", $"<package><manifest>{items}</manifest><spine>{refs}</spine></package>");
            for (var i = 1; i <= chapters; i++)
            {
                using var s = zip.CreateEntry($"OPS/c{i}.xhtml", CompressionLevel.SmallestSize).Open();
                s.Write(Encoding.UTF8.GetBytes($"<html><body><p>Kapitel {i}</p>"));
                if (i == 2 && bigChapterBytes > 0)
                {
                    var spaces = new byte[1 << 20];
                    Array.Fill(spaces, (byte)' ');
                    for (long left = bigChapterBytes; left > 0; left -= spaces.Length) s.Write(spaces, 0, (int)Math.Min(left, spaces.Length));
                }
                s.Write(Encoding.UTF8.GetBytes("</body></html>"));
            }
        }
        ms.Position = 0;
        return new ZipArchive(ms, ZipArchiveMode.Read);
    }

    [Fact]
    public void Read_RepeatedSpineEntry_IsReadOnce_AndNumberingStays()
    {
        // 1 000-fach wiederholtes itemref: vorher 1 000 Mal gelesen und geparst.
        var spine = new[] { "c1" }.Concat(Enumerable.Repeat("c2", 1000)).Append("c3").ToArray();
        using var zip = Epub(spine, 3);
        var blocks = EbookEpubContent.Read(zip);
        Assert.Equal(["Kapitel 1", "Kapitel 2", "Kapitel 3"], blocks.Select(b => b.Text!).ToArray());
        Assert.Equal([1, 2, 1002], blocks.Select(b => b.Spine).ToArray());   // Spine-Nummer wie in der Spine (epub.js zählt gleich)
    }

    [Fact]
    public void Read_ChapterOverTheCap_IsSkipped_WithoutMaterializingIt()
    {
        using var zip = Epub(["c1", "c2", "c3"], 3, bigChapterBytes: 50L * 1024 * 1024);
        var before = GC.GetAllocatedBytesForCurrentThread();
        var blocks = EbookEpubContent.Read(zip);
        var allocated = GC.GetAllocatedBytesForCurrentThread() - before;
        Assert.Equal(["Kapitel 1", "Kapitel 3"], blocks.Select(b => b.Text!).ToArray());
        Assert.True(allocated < 8L * 1024 * 1024, $"Read hat {allocated / 1024 / 1024} MB angelegt");
    }

    [Fact]
    public void Read_StopsAtTheTotalCap()
    {
        using var zip = Epub(["c1", "c2", "c3"], 3, bigChapterBytes: 2L * 1024 * 1024);
        // Gesamtdeckel 1 MB: Kapitel 1 passt, Kapitel 2 (2 MB) sprengt den Rest, danach ist Schluss.
        var blocks = EbookEpubContent.Read(zip, maxTotalBytes: 1024 * 1024);
        Assert.Equal(["Kapitel 1"], blocks.Select(b => b.Text!).ToArray());
        // Ohne Deckel-Argument (Vorgabe 128 MB) kommen alle drei.
        using var zip2 = Epub(["c1", "c2", "c3"], 3, bigChapterBytes: 2L * 1024 * 1024);
        Assert.Equal(3, EbookEpubContent.Read(zip2).Count);
    }

    [Fact]
    public void ReadCapped_CountsTheRealBytes()
    {
        using var zip = Epub(["c1", "c2"], 2, bigChapterBytes: 100_000);
        var entry = zip.GetEntry("OPS/c2.xhtml")!;
        Assert.Null(EbookEpubContent.ReadCapped(entry, 50_000));
        Assert.True(EbookEpubContent.ReadCapped(zip.GetEntry("OPS/c2.xhtml")!, 200_000)!.Length > 100_000);
    }

    private static ZipArchive Zip(params (string Path, string Text)[] files)
    {
        var ms = new MemoryStream();
        using (var zip = new ZipArchive(ms, ZipArchiveMode.Create, true))
            foreach (var (path, text) in files)
            {
                using var s = zip.CreateEntry(path).Open();
                s.Write(Encoding.UTF8.GetBytes(text));
            }
        ms.Position = 0;
        return new ZipArchive(ms, ZipArchiveMode.Read);
    }

    private static string ContainerFor(string opf) => $"<container><rootfiles><rootfile full-path=\"{opf}\"/></rootfiles></container>";

    /// <summary>Kapitel in einem sehr langen Ordnernamen: übersprungen, die Nummern der übrigen bleiben. Der Ordnername stünde
    /// sonst in jedem Bildpfad des Kapitels noch einmal.</summary>
    [Fact]
    public void Read_VeryLongChapterPath_IsSkipped()
    {
        var folder = new string('d', 60_000);
        var images = string.Concat(Enumerable.Range(0, 20_000).Select(i => $"<img src=\"{i}.png\"/>"));
        using var zip = Zip(("META-INF/container.xml", ContainerFor("c.opf")),
            ("c.opf", $"<package><manifest><item id=\"a\" href=\"{folder}/a.xhtml\"/><item id=\"b\" href=\"b.xhtml\"/></manifest><spine><itemref idref=\"a\"/><itemref idref=\"b\"/></spine></package>"),
            (folder + "/a.xhtml", images), ("b.xhtml", "<p>zwei</p>"));
        var before = GC.GetAllocatedBytesForCurrentThread();
        var block = Assert.Single(EbookEpubContent.Read(zip));
        Assert.Equal(("zwei", 2), (block.Text, block.Spine));
        Assert.True(GC.GetAllocatedBytesForCurrentThread() - before < 16L * 1024 * 1024);
    }

    /// <summary>Die verschiedenen Bildpfade eines Kapitels sind zusammen gedeckelt; Text und schon bekannte Bilder bleiben.</summary>
    [Fact]
    public void Parse_ImagePathsAreCappedPerChapter()
    {
        var dir = new string('d', 1000) + "/";
        var html = string.Concat(Enumerable.Range(0, 20_000).Select(i => $"<img src=\"{i}\"/>")) + "<p>Ende</p><img src=\"0\"/><img src=\"" + new string('x', 2000) + "\"/>";
        var blocks = EbookEpubContent.Parse(1, dir, html);
        Assert.InRange(blocks.Where(b => b.Image != null).Distinct().Sum(b => b.Image!.Length), 7_000_000, EbookEpubContent.MaxImagePathCharsPerChapter + 3000);
        Assert.Equal("Ende", blocks[^2].Text);
        Assert.Equal(dir + "0", blocks[^1].Image);
    }

    [Fact]
    public void Stream_WithoutImages_SameTextBlocks()
    {
        using var zip = Zip(("META-INF/container.xml", ContainerFor("c.opf")),
            ("c.opf", "<package><manifest><item id=\"a\" href=\"a.xhtml\"/></manifest><spine><itemref idref=\"a\"/></spine></package>"),
            ("a.xhtml", "<p>eins<img src=\"1.png\"/>zwei</p><img src=\"2.png\"/><p>drei</p>"));
        var all = EbookEpubContent.Read(zip);
        Assert.Equal(["eins", null, "zwei", null, "drei"], all.Select(b => b.Text));
        Assert.Equal(["eins", "zwei", "drei"], EbookEpubContent.Stream(zip, images: false).Select(b => b.Text));
    }

    // ── Paketdatei ─────────────────────────────────────────────────────────────────────────────

    [Fact]
    public void Package_ReadsManifestSpineCoverAndLanguage()
    {
        using var zip = Zip(("META-INF/container.xml", "<?xml version=\"1.0\"?><c:container xmlns:c=\"urn:x\"><c:rootfile/><c:rootfile full-path=\"O/p.opf\"/><c:rootfile full-path=\"q\"/></c:container>"),
            ("O/p.opf", """
                <?xml version="1.0"?>
                <!DOCTYPE package PUBLIC "+//ISBN 0-9673008-1-9//DTD OEB 1.2 Package//EN" "http://example.org/oebpkg12.dtd">
                <package xmlns="http://www.idpf.org/2007/opf" xmlns:dc="http://purl.org/dc/elements/1.1/"><metadata>
                <dc:language>de<!-- x -->-DE</dc:language><dc:language>en</dc:language><meta property="x">y</meta><meta name="Cover" content="i"/></metadata>
                <manifest><item id="a" href="a&amp;b.xhtml" media-type="t" properties="p q"/><item href="ohne"/></manifest>
                <spine><itemref idref="a"/><itemref/><itemref idref="fehlt"/></spine></package>
                """));
        var p = EbookEpubPackage.Read(zip)!;
        Assert.Equal(("O/p.opf", "i", "de-DE"), (p.Path, p.CoverId, p.Language));
        Assert.Equal([new EpubItem("a", "a&b.xhtml", "t", "p q"), new EpubItem(null, "ohne", null, null)], p.Items);
        Assert.Equal(["a", "fehlt"], p.Spine);
    }

    [Fact]
    public void Package_DepthAndWellFormedness()
    {
        static string Levels(int n) => string.Concat(Enumerable.Repeat("<a>", n)) + string.Concat(Enumerable.Repeat("</a>", n));
        Assert.NotNull(EbookEpubPackage.Parse(Levels(EbookEpubPackage.MaxDepth)));
        Assert.Null(EbookEpubPackage.Parse(Levels(EbookEpubPackage.MaxDepth + 2)));
        Assert.Null(EbookEpubPackage.Parse("<package><manifest></package>"));
        Assert.Null(EbookEpubPackage.Parse(""));
        Assert.Null(EbookEpubPackage.RootFile(ContainerFor(new string('a', EbookEpubContent.MaxPathChars + 1))));
    }

    // ── Bilder ─────────────────────────────────────────────────────────────────────────────────

    /// <summary>PNG-Kopf (Signatur, IHDR Graustufen 8 bit, ein winziges IDAT, IEND) mit beliebigen Maßen — wenige Bytes,
    /// voll dekodiert wären es Width × Height Bytes.</summary>
    internal static byte[] PngHeader(int width, int height) => GrayPng(width, height, new byte[width + 1]);   // eine Zeile

    /// <summary>Graustufen-PNG (8 bit) aus fertigen Zeilen (je Filterbyte + Breite), auf Wunsch mit ICC-Profil.</summary>
    private static byte[] GrayPng(int width, int height, byte[] rows, byte[]? icc = null)
    {
        using var ms = new MemoryStream();
        ms.Write([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
        void Chunk(string type, byte[] data)
        {
            Span<byte> len = stackalloc byte[4];
            BinaryPrimitives.WriteInt32BigEndian(len, data.Length);
            ms.Write(len);
            var td = Encoding.ASCII.GetBytes(type).Concat(data).ToArray();
            ms.Write(td);
            Span<byte> crc = stackalloc byte[4];
            BinaryPrimitives.WriteUInt32BigEndian(crc, Crc32(td));
            ms.Write(crc);
        }
        static byte[] Deflate(byte[] data)
        {
            using var z = new MemoryStream();
            using (var zl = new ZLibStream(z, CompressionLevel.SmallestSize, true)) zl.Write(data);
            return z.ToArray();
        }
        var ihdr = new byte[13];
        BinaryPrimitives.WriteInt32BigEndian(ihdr.AsSpan(0), width);
        BinaryPrimitives.WriteInt32BigEndian(ihdr.AsSpan(4), height);
        ihdr[8] = 8; ihdr[9] = 0;   // 8 bit, Graustufen
        Chunk("IHDR", ihdr);
        if (icc != null) Chunk("iCCP", [(byte)'g', 0, 0, .. Deflate(icc)]);
        Chunk("IDAT", Deflate(rows));
        Chunk("IEND", []);
        return ms.ToArray();
    }

    /// <summary>Kleinstes Graustufen-ICC-Profil (Weißpunkt D50) mit Tonkurve als TABELLE, wie „Dot Gain 20 %“: eine Kurve, die sich
    /// als Formel ausdrücken lässt, übernimmt SkiaSharp als Farbraum und rechnet nichts um.</summary>
    private static byte[] TableGrayIcc()
    {
        byte[] d50 = [0, 0, 0xF6, 0xD6, 0, 1, 0, 0, 0, 0, 0xD3, 0x2D];
        const int points = 64;
        var p = new byte[128 + 4 + 2 * 12 + 20 + 12 + 2 * points];
        void Text(int at, string s) => Encoding.ASCII.GetBytes(s).CopyTo(p, at);
        void Int(int at, int v) => BinaryPrimitives.WriteInt32BigEndian(p.AsSpan(at), v);
        Int(0, p.Length); Int(8, 0x02100000); Text(12, "mntr"); Text(16, "GRAY"); Text(20, "XYZ "); Text(36, "acsp"); d50.CopyTo(p, 68);
        Int(128, 2);
        Text(132, "wtpt"); Int(136, 156); Int(140, 20);
        Text(144, "kTRC"); Int(148, 176); Int(152, 12 + 2 * points);
        Text(156, "XYZ "); d50.CopyTo(p, 164);
        Text(176, "curv"); Int(184, points);
        for (var i = 0; i < points; i++)
            BinaryPrimitives.WriteUInt16BigEndian(p.AsSpan(188 + 2 * i), (ushort)(65535 * (0.5 - 0.5 * Math.Cos(Math.PI * i / (points - 1)))));
        return p;
    }

    private static uint Crc32(byte[] data)
    {
        var crc = 0xFFFFFFFFu;
        foreach (var b in data)
        {
            crc ^= b;
            for (var k = 0; k < 8; k++) crc = (crc & 1) != 0 ? 0xEDB88320u ^ (crc >> 1) : crc >> 1;
        }
        return ~crc;
    }

    [Fact]
    public void PngHeader_IsReadableByTheCodec()
    {
        using var codec = SKCodec.Create(new SKMemoryStream(PngHeader(20_000, 20_000)));
        Assert.NotNull(codec);
        Assert.Equal(20_000, codec.Info.Width);
    }

    [Fact]
    public void DecodeGray_HugePixelCount_IsRejectedFromTheHeader()
    {
        // 20 000 × 20 000 px (400 MP) in ~ 100 Bytes: vorher voll dekodiert (SKBitmap.Decode), jetzt nur der Kopf gelesen.
        Assert.Null(EbookBoardImage.DecodeGray(PngHeader(20_000, 20_000)));
        // Über dem Dekodier-Deckel, aber PNG lässt sich nicht verkleinert dekodieren → ebenfalls abgelehnt.
        Assert.Null(EbookBoardImage.DecodeGray(PngHeader(2_000, 2_000), 1600, maxPixels: 10_000_000, maxDecodePixels: 1_000_000));
    }

    [Fact]
    public void DecodeGray_LargeJpeg_IsDecodedScaledDown_SmallOnesAsBefore()
    {
        using var bmp = new SKBitmap(2_000, 2_000);
        using (var canvas = new SKCanvas(bmp)) canvas.Clear(SKColors.Gray);
        using var jpeg = SKImage.FromBitmap(bmp).Encode(SKEncodedImageFormat.Jpeg, 80);
        var data = jpeg.ToArray();

        var scaled = EbookBoardImage.DecodeGray(data, 1600, maxPixels: 10_000_000, maxDecodePixels: 1_000_000);
        Assert.NotNull(scaled);
        Assert.True((long)scaled.GetLength(0) * scaled.GetLength(1) <= 1_000_000);

        var full = EbookBoardImage.DecodeGray(data);   // 4 MP: unter dem Deckel, wie bisher voll dekodiert und auf 1600 verkleinert
        Assert.NotNull(full);
        Assert.Equal(1600, full.GetLength(0));
    }

    /// <summary>SkiaSharp 4 rechnet ein eingebettetes Farbprofil beim Dekodieren um, 2.88 tat das nicht (26.12.2026: „Dot Gain
    /// 20 %“ in einem EPUB → hellere Grautöne → das Modell übersah weiße Bauern). Die Erkennung braucht die Werte der Datei.</summary>
    [Fact]
    public void DecodeGray_EmbeddedColorProfile_KeepsTheRawPixelValues()
    {
        var rows = new byte[101 * 100];
        for (var i = 0; i < rows.Length; i++) rows[i] = i % 101 == 0 ? (byte)0 : (byte)128;
        var data = GrayPng(100, 100, rows, TableGrayIcc());
        using (var managed = SKBitmap.Decode(data))
            Assert.NotEqual(128, managed.GetPixel(50, 50).Red);   // das Profil greift ohne unser Zutun

        var gray = EbookBoardImage.DecodeGray(data);

        Assert.NotNull(gray);
        Assert.Equal(128 / 255f, gray[50, 50], 0.003f);
    }

    // ── Versuchszähler ─────────────────────────────────────────────────────────────────────────

    [Fact]
    public void Attempts_CountOnlyRunsWithoutOrderlyEnd()
    {
        var a = new EbookDiagramAttempts(_kit.Root);
        Assert.True(a.TryBegin(7)); a.End(7);
        Assert.Equal(0, a.Interrupted(7));
        // Drei harte Abbrüche (Marke bleibt stehen) → der vierte Versuch wird verweigert.
        Assert.True(a.TryBegin(7));
        Assert.True(a.TryBegin(7));
        Assert.True(a.TryBegin(7));
        Assert.Equal(3, a.Interrupted(7));
        Assert.False(a.TryBegin(7));
        Assert.Equal(0, a.Interrupted(8));
        Assert.True(new EbookDiagramAttempts(null).TryBegin(7));   // ohne Upload-Wurzel zählt nichts
    }

    private EbookDiagramWorker Worker()
    {
        var services = new ServiceCollection();
        services.AddSingleton(_kit.Db);
        services.AddSingleton(_kit.Storage);
        services.AddSingleton(new EbookDiagramExtractor(NullLogger<EbookDiagramExtractor>.Instance));
        services.AddSingleton(new EbookEpubDiagramExtractor(NullLogger<EbookEpubDiagramExtractor>.Instance));
        var sp = services.BuildServiceProvider();
        return new EbookDiagramWorker(sp.GetRequiredService<IServiceScopeFactory>(), NullLogger<EbookDiagramWorker>.Instance);
    }

    [Theory]
    [InlineData(0, false)]
    [InlineData(2, false)]
    [InlineData(3, true)]
    public async Task Worker_BookThatCrashedTheProcessThreeTimes_IsFailedInsteadOfRetaken(int interrupted, bool failed)
    {
        var owner = await _kit.UserAsync("owner");
        var dto = await _kit.UploadAsync(owner.Id, false, EbookTestKit.TinyPdf(), "a.pdf");
        var book = await _kit.Db.Ebooks.SingleAsync(b => b.Id == dto.Id);
        book.DiagramState = EbookDiagramState.Pending;
        await _kit.Db.SaveChangesAsync();
        var marker = Path.Combine(_kit.Root, "diagram-attempts", dto.Id.ToString());
        if (interrupted > 0)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(marker)!);
            File.WriteAllText(marker, interrupted.ToString());
        }

        await Worker().RunStepAsync(CancellationToken.None);

        var state = (await _kit.Db.Ebooks.AsNoTracking().SingleAsync(b => b.Id == dto.Id)).DiagramState;
        if (failed) Assert.Equal(EbookDiagramState.Failed, state);
        else Assert.NotEqual(EbookDiagramState.Failed, state);
        Assert.NotEqual(EbookDiagramState.Pending, state);
        Assert.False(File.Exists(marker));   // geordnetes Ende: Marke weg
    }
}
