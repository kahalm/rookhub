using System.IO.Compression;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.DTOs.Ebooks;
using RookHub.Api.Models;
using RookHub.Api.Services.Ebooks;
using Xunit;

namespace RookHub.Api.Tests.Ebooks;

/// <summary>Bildzuordnung berichtigen: Vertauschung in einem Aufruf, je Buch alles oder nichts, sonst wird nichts angefasst.</summary>
public class EbookImageRefCorrectorTests : IDisposable
{
    private const string Fen = "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1";
    private readonly EbookTestKit _kit = new();
    private readonly CapturingLogger<EbookImageRefCorrector> _log = new();
    public void Dispose() => _kit.Dispose();

    /// <summary>Drei Kapitel: Text, dann a/b, dann c/d — alle Pfade unter <c>OPS/img/</c>.</summary>
    internal static void WriteEpub(string path)
    {
        using var zip = ZipFile.Open(path, ZipArchiveMode.Create);
        void Add(string name, string text) { using var w = new StreamWriter(zip.CreateEntry(name).Open()); w.Write(text); }
        Add("META-INF/container.xml", """<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>""");
        Add("OPS/book.opf", """<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf"><manifest><item id="t" href="t.xhtml"/><item id="x" href="x.xhtml"/><item id="y" href="y.xhtml"/></manifest><spine><itemref idref="t"/><itemref idref="x"/><itemref idref="y"/></spine></package>""");
        Add("OPS/t.xhtml", "<p>Title</p>");
        Add("OPS/x.xhtml", "<p>1</p><img src='img/a.gif'/><img src='img/b.gif'/>");
        Add("OPS/y.xhtml", "<p>2</p><img src='img/c.gif'/><img src='img/d.gif'/>");
    }

    private const string A = "OPS/img/a.gif", B = "OPS/img/b.gif", C = "OPS/img/c.gif", D = "OPS/img/d.gif";

    /// <summary>Kuratiertes Buch mit PDF und EPUB und drei Diagrammen: a, b (beide Kapitel 2) und eines ohne Bild.</summary>
    private async Task<(Ebook Book, EbookDiagram[] D)> BookAsync(bool derived = false)
    {
        var book = await _kit.BookAsync("Nunn", null);
        var rel = $"files/{Guid.NewGuid():N}.epub";
        Directory.CreateDirectory(Path.Combine(_kit.Root, "files"));
        WriteEpub(Path.Combine(_kit.Root, rel));
        book.Files.Add(new EbookFile { Format = "epub", RelativePath = rel, FileName = "n.epub", Derived = derived });
        book.DiagramState = book.SolutionCheckState = EbookDiagramState.Done;
        book.DiagramsCurated = true;
        book.UpdatedAt = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc);
        EbookDiagram New(double y, string? image) => new()
        {
            EbookId = book.Id, Page = 5, X = 0.1, Y = y, W = 0.3, H = 0.2, Fen = Fen, FontFamily = "opus", ImageRef = image, EpubChapter = image == null ? null : 2,
            SideKnown = true, SolutionUci = "e2e4", SolutionSource = "book", SolutionCheck = EbookSolutionCheck.Confirmed, EngineEval = 300,
        };
        EbookDiagram[] ds = [New(0.1, A), New(0.4, B), New(0.7, null)];
        _kit.Db.EbookDiagrams.AddRange(ds);
        await _kit.Db.SaveChangesAsync();
        return (book, ds);
    }

    private static EbookBulkImageRefItemDto Item(EbookDiagram d, string? old, string? image, int? chapter)
        => new() { DiagramId = d.Id, OldImageRef = old, ImageRef = image, EpubChapter = chapter };

    private Task<EbookBulkImageRefsResultDto> RunAsync(bool dryRun, params EbookBulkImageRefItemDto[] items)
        => new EbookImageRefCorrector(_kit.Db, _kit.Storage, _log).ApplyAsync(7, new() { Items = [.. items], Reason = "test", DryRun = dryRun });

    private async Task<string> StoredAsync(int ebookId) => string.Join(" ", (await _kit.Db.EbookDiagrams.AsNoTracking().Where(d => d.EbookId == ebookId)
        .OrderBy(d => d.Y).ToListAsync()).Select(d => $"{d.ImageRef?[8..9] ?? "-"}{d.EpubChapter}"));

    [Fact]
    public async Task Swap_AndFillEmpty_InOneCall_ChangesOnlyImageAndChapter()
    {
        var (book, d) = await BookAsync();
        EbookBulkImageRefItemDto[] items = [Item(d[0], A, B, 2), Item(d[1], B, A, 2), Item(d[2], null, C, 3)];

        var dry = await RunAsync(true, items);
        Assert.Equal((3, 0, 0), (dry.Ok, dry.Saved, dry.BlockedBooks.Count));
        Assert.Equal("a2 b2 -", await StoredAsync(book.Id));

        var r = await RunAsync(false, items);
        Assert.Equal((3, 3, 0), (r.Ok, r.Saved, r.BlockedBooks.Count));
        Assert.Equal((A, 2, B, 2, true), (r.Items[0].OldImageRef, r.Items[0].OldEpubChapter, r.Items[0].ImageRef, r.Items[0].EpubChapter, r.Items[0].Saved));
        Assert.Equal("b2 a2 c3", await StoredAsync(book.Id));
        var row = await _kit.Db.EbookDiagrams.AsNoTracking().SingleAsync(x => x.Id == d[0].Id);
        Assert.Equal((Fen, true, "e2e4", EbookSolutionCheck.Confirmed, 300, "opus", 0.1),
            (row.Fen, row.SideKnown, row.SolutionUci, row.SolutionCheck, row.EngineEval, row.FontFamily, row.Y));
        Assert.Equal((EbookDiagramState.Done, true), (book.SolutionCheckState, book.DiagramsCurated));   // keine neue Prüfung
        Assert.True(book.UpdatedAt.Year > 2026 || book.UpdatedAt.Month > 1);
        Assert.Contains($"[{d[0].Id},\"{A}\",2]", Assert.Single(_log.Events).Message);   // alte Werte fürs Zurücknehmen
    }

    [Fact]
    public async Task Null_ClearsImageAndChapter_SameValueIsUnchanged_OldValueMustMatch()
    {
        var (book, d) = await BookAsync();
        var r = await RunAsync(false, Item(d[0], A, null, null), Item(d[1], B, B, 2));
        Assert.Equal(["ok", "unchanged"], r.Items.Select(i => i.Status));
        Assert.Equal("- b2 -", await StoredAsync(book.Id));

        // Zweiter Aufruf mit derselben Datei: der alte Wert stimmt nicht mehr.
        var again = await RunAsync(false, Item(d[0], A, null, null));
        Assert.Equal((1, 0), (again.Conflict, again.Saved));
        Assert.Null(again.Items[0].OldImageRef);
    }

    [Fact]
    public async Task OneBadEntry_BlocksItsBook_OtherBookIsWritten()
    {
        var (bad, x) = await BookAsync();
        var (good, y) = await BookAsync();
        var r = await RunAsync(false, Item(x[2], null, C, 3), Item(x[0], D, B, 2), Item(y[2], null, C, 3), Item(new() { Id = 999_999 }, null, C, 3));

        Assert.Equal(["ok", "conflict", "ok", "notfound"], r.Items.Select(i => i.Status));
        Assert.Equal([false, false, true, false], r.Items.Select(i => i.Saved));
        Assert.Equal(bad.Id, Assert.Single(r.BlockedBooks).EbookId);
        Assert.Equal(1, r.Saved);
        Assert.Equal("a2 b2 -", await StoredAsync(bad.Id));
        Assert.Equal("a2 b2 c3", await StoredAsync(good.Id));
    }

    [Fact]
    public async Task FinalState_NoImageOnTwoDiagrams()
    {
        var (book, d) = await BookAsync();
        var r = await RunAsync(false, Item(d[2], null, A, 2));   // a hängt noch an d[0], das im Aufruf nicht vorkommt
        Assert.Equal((1, 0), (r.Invalid, r.Saved));
        Assert.Contains($"{d[0].Id}, {d[2].Id}", r.Items[0].Error);

        r = await RunAsync(false, Item(d[2], null, A, 2), Item(d[0], A, null, null));   // im selben Aufruf frei gemacht
        Assert.Equal(2, r.Saved);
        Assert.Equal("- b2 a2", await StoredAsync(book.Id));
    }

    [Fact]
    public async Task Invalid_WrongChapter_UnknownImage_NoChapter_TooLong_DuplicateId_EpubDiagram_NoRealEpub()
    {
        var (book, d) = await BookAsync();
        var epubOnly = new EbookDiagram { EbookId = book.Id, Page = 3, Fen = Fen, ImageRef = D, FontFamily = "image" };
        _kit.Db.EbookDiagrams.Add(epubOnly);
        await _kit.Db.SaveChangesAsync();
        async Task<string?> Error(params EbookBulkImageRefItemDto[] i)
        {
            var r = await RunAsync(false, i);
            Assert.Equal(("invalid", 0), (r.Items[^1].Status, r.Saved));
            return r.Items[^1].Error;
        }
        Assert.Contains("chapter 2", await Error(Item(d[2], null, C, 2)));
        Assert.Contains("chapter 3", await Error(Item(d[2], null, "img/c.gif", 3)));
        Assert.Contains("missing", await Error(Item(d[2], null, C, null)));
        Assert.Contains("300", await Error(Item(d[2], null, new string('x', 301), 3)));
        Assert.Contains("Duplicate", await Error(Item(d[2], null, C, 3), Item(d[2], null, D, 3)));
        Assert.Contains("EPUB", await Error(Item(epubOnly, D, null, null)));
        Assert.Equal("d a2 b2 -", await StoredAsync(book.Id));   // vorn das EPUB-Diagramm (Y = 0, Kapitel in Page)

        var (_, reflow) = await BookAsync(derived: true);
        Assert.Contains("no original EPUB", await Error(Item(reflow[2], null, C, 3)));
    }

    /// <summary>Die Auftragsdateien vom 23.12. haben genau diese Form (camelCase, ausdrückliche <c>null</c>).</summary>
    [Fact]
    public void PreparedBody_Deserializes()
    {
        var dto = JsonSerializer.Deserialize<EbookBulkImageRefsDto>("""
            { "items": [ { "diagramId": 923857, "oldImageRef": null, "imageRef": "images/00007.jpg", "epubChapter": 7 },
                         { "diagramId": 301684, "oldImageRef": "images/01126.gif", "imageRef": null, "epubChapter": null } ],
              "reason": "imageref-23-12", "dryRun": true }
            """, JsonSerializerOptions.Web)!;
        Assert.Equal((2, "imageref-23-12", true), (dto.Items.Count, dto.Reason, dto.DryRun));
        Assert.Equal((923857, null, "images/00007.jpg", 7), (dto.Items[0].DiagramId, dto.Items[0].OldImageRef, dto.Items[0].ImageRef, dto.Items[0].EpubChapter));
        Assert.Equal(("images/01126.gif", null, null), (dto.Items[1].OldImageRef, dto.Items[1].ImageRef, dto.Items[1].EpubChapter));
    }
}
