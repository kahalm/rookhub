using System.Buffers.Binary;
using System.IO.Compression;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using RookHub.Api.Models;
using RookHub.Api.Services.Ebooks;
using Xunit;

namespace RookHub.Api.Tests.Ebooks;

/// <summary>Obergrenzen beim Rendern und Auspacken, durch die ganzen Dienste geprüft: Bildgröße der Seiten, Seitengrößen einer
/// DjVu vor dem Aufruf des Werkzeugs, Größe des Titelbilds. Die Werkzeuge sind hier kleine Skripte, die ihre Argumente notieren.</summary>
public class EbookRenderLimitsTests : IDisposable
{
    private readonly EbookTestKit _kit = new();
    public void Dispose() => _kit.Dispose();

    private string CallsOf(string tool) => File.Exists(Log(tool)) ? File.ReadAllText(Log(tool)) : "";
    private string Log(string tool) => Path.Combine(_kit.Root, tool + ".log");

    /// <summary>Skript, das seine Argumente in <c>&lt;tool&gt;.log</c> schreibt und dann <paramref name="body"/> ausführt.</summary>
    private string Fake(string tool, string body = "")
    {
        var path = Path.Combine(_kit.Root, "fake-" + tool + ".sh");
        File.WriteAllText(path, $"#!/bin/sh\necho \"$*\" >> '{Log(tool)}'\n{body}\n");
        if (!OperatingSystem.IsWindows()) File.SetUnixFileMode(path, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
        return path;
    }

    // ── PDF-Seiten ─────────────────────────────────────────────────────────────────────────────

    /// <summary>pdfinfo-Ausgabe einer Seite: Seitengröße (CropBox) und MediaBox, wie das Werkzeug sie schreibt.</summary>
    private void PageSize(string size, string? media)
    {
        var text = $"Pages:           1\nPage    1 size:  {size} pts\nPage    1 rot:   0\n" + (media == null ? "" : $"Page    1 MediaBox: {media}\n");
        _kit.Options.PdfinfoPath = Fake("pdfinfo", $"cat <<'X'\n{text}X");
    }

    [Theory]
    // Gewöhnliche Seiten: dieselben Argumente wie immer, das Bild bleibt also bitgleich.
    [InlineData("595.276 x 841.89", "0.00 0.00 595.28 841.89", "-r 300")]
    [InlineData("432 x 648", "0.00 0.00 432.00 648.00", "-r 300")]
    [InlineData("4419 x 3272.25", "0.00 0.00 4419.00 3272.25", "-r 97")]
    // Größer: höchstens 6000 Pixel, auch wenn die Größe mit Exponent geschrieben ist oder nur der Ausschnitt klein ist.
    [InlineData("14400 x 14400", "0.00 0.00 14400.00 14400.00", "-scale-to 6000")]
    [InlineData("100 x 2e+06", "0.00 0.00 100.00 2000000.00", "-scale-to 6000")]
    [InlineData("595 x 842", "0.00 0.00 14400.00 14400.00", "-scale-to 6000")]
    // Unbekannt: A4 in 300 dpi.
    [InlineData("nan x nan", null, "-scale-to 3508")]
    public void Scan_RendersNormalPagesAsBefore_AndLargeOnesWithinThePixelLimit(string size, string? media, string expected)
    {
        if (!OperatingSystem.IsLinux()) return;
        PageSize(size, media);
        _kit.Options.PdftoppmPath = Fake("pdftoppm");

        new EbookScanDiagramExtractor(Options.Create(_kit.Options), NullLogger<EbookScanDiagramExtractor>.Instance).Scan("buch.pdf", 1, default);

        Assert.StartsWith(expected + " ", CallsOf("pdftoppm"));
    }

    [Fact]
    public async Task ReadingCopy_OfLargePages_StaysWithinThePixelLimit()
    {
        if (!OperatingSystem.IsLinux()) return;
        PageSize("5089 x 3346", "0.00 0.00 5089.00 3346.00");
        _kit.Options.PdftoppmPath = Fake("pdftoppm");
        var book = await PendingAsync("pdf", EbookTestKit.TinyPdf());

        await Converter().RunStepAsync(CancellationToken.None);

        Assert.StartsWith("-scale-to 6000 ", CallsOf("pdftoppm"));   // 5089 pt in 150 dpi wären 10 602 Pixel
        Assert.Equal(EbookConversionState.Failed, (await _kit.Db.Ebooks.SingleAsync(b => b.Id == book.Id)).ConversionState);
    }

    /// <summary>Die Lesefassung hat alle Seiten des Originals oder wird nicht abgelegt; nach der ersten fehlenden Seite wird
    /// nichts mehr gerendert. Ein Fehlercode bei vollständigen Seiten (kaputte Bilddaten) genügt.</summary>
    [Theory]
    [InlineData("", 45)]
    [InlineData("[ $l = 40 ] && end='exit 1'", 45)]
    [InlineData("[ $i = 27 ] && kill -9 $$", 0)]                                       // mitten im zweiten Aufruf beendet
    [InlineData("[ $i = 27 ] && continue", 0)]                                         // eine Seite fehlt, die folgenden sind da
    [InlineData("[ $i = 40 ] && end='kill -9 $$'", 0)]                                 // alle da, aber beendet
    [InlineData("[ $i = 45 ] && { head -c 200 \"$jpeg\" > \"$last-45.jpg\"; exit 1; }", 0)]   // letzte Seite abgeschnitten
    public async Task ReadingCopy_HasAllPages_OrIsNotStored(string perPage, int expected)
    {
        if (!OperatingSystem.IsLinux()) return;
        _kit.Options.PdfinfoPath = Fake("pdfinfo", "echo 'Title: Pages'; echo 'Pages: 3'; echo 'Pages:           45'\n" +
            "for i in $(seq 45); do echo \"Page $i size: 612 x 792 pts\"; echo \"Page $i MediaBox: 0.00 0.00 612.00 792.00\"; done");
        var jpeg = Path.Combine(_kit.Root, "seite.jpg");
        using (var bmp = new SkiaSharp.SKBitmap(40, 60))
        {
            bmp.Erase(SkiaSharp.SKColors.White);
            using var data = bmp.Encode(SkiaSharp.SKEncodedImageFormat.Jpeg, 80);
            await File.WriteAllBytesAsync(jpeg, data.ToArray());
        }
        _kit.Options.PdftoppmPath = Fake("pdftoppm", $"""
            jpeg='{jpeg}'; end=''
            while [ $# -gt 1 ]; do case $1 in -f) f=$2;; -l) l=$2;; esac; shift; done
            last=$1
            for i in $(seq $f $l); do
            {perPage}
            cp "$jpeg" "$last-$(printf %02d $i).jpg"
            done
            eval "$end"
            """);
        var book = await PendingAsync("pdf", EbookTestKit.TinyPdf());

        await Converter().RunStepAsync(CancellationToken.None);

        var reloaded = await _kit.Db.Ebooks.Include(b => b.Files).SingleAsync(b => b.Id == book.Id);
        Assert.Equal(expected > 0 ? EbookConversionState.Done : EbookConversionState.Failed, reloaded.ConversionState);
        var stored = Directory.GetFiles(Path.Combine(_kit.Root, "converted"));
        if (expected > 0)
        {
            using var doc = UglyToad.PdfPig.PdfDocument.Open(Assert.Single(stored));
            Assert.Equal(expected, doc.NumberOfPages);
        }
        else Assert.Empty(stored);
        Assert.Equal(expected > 0 || perPage.Contains("45") ? 3 : 2, CallsOf("pdftoppm").Split('\n', StringSplitOptions.RemoveEmptyEntries).Length);
    }

    [Fact]
    public async Task ReadingCopy_WithoutAPageCount_IsNotStored()
    {
        if (!OperatingSystem.IsLinux()) return;
        _kit.Options.PdfinfoPath = Fake("pdfinfo", "exit 1");
        _kit.Options.PdftoppmPath = Fake("pdftoppm");
        await PendingAsync("pdf", EbookTestKit.TinyPdf());

        await Converter().RunStepAsync(CancellationToken.None);

        Assert.Equal(EbookConversionState.Failed, (await _kit.Db.Ebooks.SingleAsync()).ConversionState);
        Assert.Equal("", CallsOf("pdftoppm"));
    }

    // ── DjVu ───────────────────────────────────────────────────────────────────────────────────

    private EbookDjvuConverter Converter()
    {
        var services = new ServiceCollection();
        services.AddSingleton(_kit.Db);
        services.AddSingleton<IOptions<EbookOptions>>(Options.Create(_kit.Options));
        return new EbookDjvuConverter(services.BuildServiceProvider().GetRequiredService<IServiceScopeFactory>(), _kit.Storage, NullLogger<EbookDjvuConverter>.Instance);
    }

    /// <summary>Bibliotheksbuch mit einer Datei, das auf seine Lesefassung wartet.</summary>
    private async Task<Ebook> PendingAsync(string format, byte[] bytes)
    {
        await File.WriteAllBytesAsync(Path.Combine(_kit.LibraryRoot, "Buch." + format), bytes);
        var admin = await _kit.UserAsync("admin", admin: true);
        var book = new Ebook
        {
            Title = "Buch", OwnerUserId = admin.Id, Source = EbookSource.Library, ConversionState = EbookConversionState.Pending,
            CoverState = EbookCoverState.Pending, DiagramState = EbookDiagramState.Unsupported, PageCount = 1,
            Files = { new EbookFile { Format = format, RelativePath = "Buch." + format, FileName = "Buch." + format, SizeBytes = 5_000_000 } },
        };
        _kit.Db.Ebooks.Add(book);
        await _kit.Db.SaveChangesAsync();
        return book;
    }

    /// <summary>Kopf einer DjVu mit einer Seite: nur der INFO-Block (Breite, Höhe, Auflösung), ohne Bilddaten.</summary>
    internal static byte[] OnePageDjvu(int width, int height, int dpi)
    {
        var info = new byte[10];
        BinaryPrimitives.WriteUInt16BigEndian(info, (ushort)width);
        BinaryPrimitives.WriteUInt16BigEndian(info.AsSpan(2), (ushort)height);
        info[4] = 24;
        BinaryPrimitives.WriteUInt16LittleEndian(info.AsSpan(6), (ushort)dpi);
        info[8] = 22;
        info[9] = 1;
        var ms = new MemoryStream();
        var length = new byte[4];
        BinaryPrimitives.WriteUInt32BigEndian(length, 4 + 8 + 10);
        ms.Write("AT&TFORM"u8); ms.Write(length); ms.Write("DJVUINFO"u8);
        BinaryPrimitives.WriteUInt32BigEndian(length, 10);
        ms.Write(length); ms.Write(info);
        return ms.ToArray();
    }

    /// <summary>Schreibt als „PDF“ ein paar Bytes in die letzte angegebene Datei.</summary>
    private const string WriteLastArgument = "for a; do last=$a; done\nprintf 'pdf' > \"$last\"";

    [Theory]
    [InlineData(2550, 3300, 300, true)]        // Letter in 300 dpi
    [InlineData(8500, 10100, 600, true)]       // größte echte Seiten: 86 Megapixel
    [InlineData(7000, 9000, 100, true)]        // zu klein angegebene Auflösung, 142 Megapixel gerendert
    [InlineData(30000, 40000, 300, false)]
    [InlineData(5000, 6000, 25, false)]        // in 150 dpi das 36-Fache
    public async Task ReadingCopy_OfADjvu_ChecksThePageSizeBeforeRendering(int width, int height, int dpi, bool rendered)
    {
        if (!OperatingSystem.IsLinux()) return;
        _kit.Options.DdjvuPath = Fake("ddjvu", WriteLastArgument);
        await PendingAsync("djvu", OnePageDjvu(width, height, dpi));

        await Converter().RunStepAsync(CancellationToken.None);

        Assert.Equal(rendered, CallsOf("ddjvu").Length > 0);
        Assert.Equal(rendered ? EbookConversionState.Done : EbookConversionState.Failed, (await _kit.Db.Ebooks.SingleAsync()).ConversionState);
    }

    [Theory]
    [InlineData(2550, 3300, true)]
    [InlineData(30000, 40000, false)]
    public async Task Cover_OfADjvu_ChecksThePageSizeBeforeRendering(int width, int height, bool rendered)
    {
        if (!OperatingSystem.IsLinux()) return;
        _kit.Options.DdjvuPath = Fake("ddjvu", WriteLastArgument);
        _kit.Options.PdfinfoPath = Fake("pdfinfo");
        _kit.Options.PdftoppmPath = Fake("pdftoppm", "exit 1");
        var book = await PendingAsync("djvu", OnePageDjvu(width, height, 300));

        var result = await Covers.RenderAsync(book, CancellationToken.None);

        Assert.False(result.Success);
        Assert.Equal(rendered, CallsOf("ddjvu").Length > 0);
    }

    /// <summary>Hat eine Umwandlung den Dienst mehrmals ohne geordnetes Ende abgebrochen, wird sie nicht noch einmal begonnen.</summary>
    [Theory]
    [InlineData(2, true)]
    [InlineData(3, false)]
    public async Task ReadingCopy_InterruptedThreeTimes_IsNotStartedAgain(int interrupted, bool started)
    {
        if (!OperatingSystem.IsLinux()) return;
        _kit.Options.DdjvuPath = Fake("ddjvu", WriteLastArgument);
        var book = await PendingAsync("djvu", OnePageDjvu(2550, 3300, 300));
        Mark("conversion-attempts", book.Id, interrupted);

        await Converter().RunStepAsync(CancellationToken.None);

        Assert.Equal(started, CallsOf("ddjvu").Length > 0);
        Assert.Equal(started ? EbookConversionState.Done : EbookConversionState.Failed, (await _kit.Db.Ebooks.SingleAsync()).ConversionState);
        Assert.False(File.Exists(Path.Combine(_kit.Root, "conversion-attempts", book.Id.ToString())));   // ein neuer Auftrag beginnt bei null
    }

    [Theory]
    [InlineData(2, true)]
    [InlineData(3, false)]
    public async Task Cover_InterruptedThreeTimes_IsNotStartedAgain(int interrupted, bool started)
    {
        if (!OperatingSystem.IsLinux()) return;
        _kit.Options.PdfinfoPath = Fake("pdfinfo");
        _kit.Options.PdftoppmPath = Fake("pdftoppm", "exit 1");
        var book = await PendingAsync("pdf", EbookTestKit.TinyPdf());
        Mark("cover-attempts", book.Id, interrupted);
        var services = new ServiceCollection();
        services.AddSingleton(_kit.Db);
        services.AddSingleton(Covers);
        services.AddSingleton(Options.Create(_kit.Options));

        await new EbookCoverWorker(services.BuildServiceProvider().GetRequiredService<IServiceScopeFactory>(), _kit.Storage, NullLogger<EbookCoverWorker>.Instance)
            .RunStepAsync(CancellationToken.None);

        Assert.Equal(started, CallsOf("pdftoppm").Length > 0);
        Assert.Equal(EbookCoverState.Failed, (await _kit.Db.Ebooks.SingleAsync()).CoverState);
    }

    private void Mark(string folder, int id, int interrupted)
    {
        Directory.CreateDirectory(Path.Combine(_kit.Root, folder));
        File.WriteAllText(Path.Combine(_kit.Root, folder, id.ToString()), interrupted.ToString());
    }

    // ── Titelbild aus dem Zip ──────────────────────────────────────────────────────────────────

    private EbookCoverRenderer Covers => new(_kit.Storage, Options.Create(_kit.Options), NullLogger<EbookCoverRenderer>.Instance);

    /// <summary>Archiv mit einem Bild aus <paramref name="mb"/> MB gleicher Bytes.</summary>
    private static byte[] WithImage(string name, int mb)
    {
        using var ms = new MemoryStream();
        using (var zip = new ZipArchive(ms, ZipArchiveMode.Create, true))
        {
            using var s = zip.CreateEntry(name, CompressionLevel.Fastest).Open();
            var chunk = new byte[1 << 20];
            for (var i = 0; i < mb; i++) s.Write(chunk);
        }
        return ms.ToArray();
    }

    [Theory]
    [InlineData("cbz", 30, true)]
    [InlineData("epub", 30, true)]
    [InlineData("cbz", 41, false)]
    [InlineData("epub", 41, false)]
    public async Task CoverImage_AboveTheLimit_IsRefused_AndLeavesNoFile(string format, int mb, bool accepted)
    {
        var book = await PendingAsync(format, WithImage("img/cover.png", mb));

        var result = await Covers.RenderAsync(book, CancellationToken.None);

        Assert.Equal(accepted, result.Success);
        var left = Directory.GetFiles(Path.GetDirectoryName(_kit.Storage.CoverPath(book.Id))!);
        Assert.Equal(accepted ? [_kit.Storage.CoverPath(book.Id)] : [], left);
    }
}
