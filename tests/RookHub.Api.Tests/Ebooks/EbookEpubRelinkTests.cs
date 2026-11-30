using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Models;
using RookHub.Api.Services.Ebooks;
using Xunit;

namespace RookHub.Api.Tests.Ebooks;

/// <summary>EPUB nach der Erkennung angehängt (1.073.0, Danish Dynamite #1071): PDF-Diagramme nachträglich verknüpfen.</summary>
public class EbookEpubRelinkTests : IDisposable
{
    private const string A = "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1";
    private const string B = "r3k3/8/8/8/8/8/8/R3K3 w - - 0 1";
    private const string C = "8/8/3k4/8/8/3K4/3P4/8 w - - 0 1";
    private const string D = "6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1";

    private readonly EbookTestKit _kit = new();
    public void Dispose() => _kit.Dispose();

    /// <summary>Relinker mit fest vorgegebenen EPUB-Bildern statt echter Bilderkennung.</summary>
    private sealed class FakeRelinker(EbookTestKit kit, List<EbookDiagram> epub) : EbookEpubRelinker(kit.Db, kit.Storage,
        new EbookEpubDiagramExtractor(NullLogger<EbookEpubDiagramExtractor>.Instance), NullLogger<EbookEpubRelinker>.Instance)
    {
        public int Calls { get; private set; }
        protected override EbookDiagramExtractor.Result ExtractEpub(string path, int ebookId, CancellationToken ct)
        {
            Calls++;
            return new EbookDiagramExtractor.Result(epub, true, 0, 0);
        }
    }

    private static EbookDiagram Img(int chapter, string fen, string img) => new() { Page = chapter, Fen = fen, ImageRef = img, FontFamily = "image" };

    private static List<EbookDiagram> Epub() =>
    [
        Img(2, A, "img/a.png"), Img(2, "8/8/8/8/8/8/8/8 w - - 0 1", "img/cover.png"), Img(3, B, "img/b.png"),
        Img(3, C, "img/c.png"), Img(4, D, "img/d.png"),
    ];

    private async Task<Ebook> BookAsync(bool epub = true, EbookDiagramState state = EbookDiagramState.Done, bool curated = false)
    {
        File.WriteAllText(Path.Combine(_kit.Root, "b.epub"), "epub");
        var book = new Ebook { Title = "Danish Dynamite", Source = EbookSource.Upload, DiagramState = state, DiagramsCurated = curated };
        book.Files.Add(new EbookFile { Format = "pdf", RelativePath = "b.pdf", FileName = "b.pdf" });
        if (epub) book.Files.Add(new EbookFile { Format = "epub", RelativePath = "b.epub", FileName = "b.epub" });
        _kit.Db.Ebooks.Add(book);
        await _kit.Db.SaveChangesAsync();
        var page = 10;
        foreach (var fen in new[] { A, B, C, D })
            _kit.Db.EbookDiagrams.Add(new EbookDiagram { EbookId = book.Id, Page = page++, X = 0.1, Y = 0.2, W = 0.4, H = 0.4, Fen = fen, FontFamily = "cnn" });
        await _kit.Db.SaveChangesAsync();
        return book;
    }

    private Task<List<EbookDiagram>> DiagramsAsync(int id) => _kit.Db.EbookDiagrams.AsNoTracking().Where(d => d.EbookId == id).OrderBy(d => d.Page).ToListAsync();

    [Fact]
    public async Task Relink_DryRun_CountsButWritesNothing_ThenRealRun_Links_ThenSecondRunIsUnchanged()
    {
        var book = await BookAsync();
        var relinker = new FakeRelinker(_kit, Epub());

        var dry = await relinker.RelinkAsync(book.Id, dryRun: true, CancellationToken.None);
        Assert.Equal(("dry-run", 4, 0, 4, 0), (dry.Status, dry.Diagrams, dry.LinkedBefore, dry.LinkedAfter, dry.Unmatched));
        Assert.Equal(5, dry.EpubImages);
        Assert.All(await DiagramsAsync(book.Id), d => Assert.Null(d.ImageRef));

        var real = await relinker.RelinkAsync(book.Id, dryRun: false, CancellationToken.None);
        Assert.Equal(("linked", 0, 4), (real.Status, real.LinkedBefore, real.LinkedAfter));
        var after = await DiagramsAsync(book.Id);
        Assert.Equal(["img/a.png", "img/b.png", "img/c.png", "img/d.png"], after.Select(d => d.ImageRef));
        Assert.Equal([2, 3, 3, 4], after.Select(d => d.EpubChapter ?? 0));
        Assert.All(after, d => Assert.Equal(0.4, d.W));   // PDF-Lage bleibt
        Assert.Equal(4, after.Count);                      // nichts gelöscht, nichts dazu

        var again = await relinker.RelinkAsync(book.Id, dryRun: false, CancellationToken.None);
        Assert.Equal(("unchanged", 4, 4), (again.Status, again.LinkedBefore, again.LinkedAfter));
    }

    [Fact]
    public async Task Relink_KeepsExistingLinks_SkipsCorrectedDiagrams_NeverGivesAnImageTwice()
    {
        var book = await BookAsync(curated: true);
        var ds = await _kit.Db.EbookDiagrams.Where(d => d.EbookId == book.Id).OrderBy(d => d.Page).ToListAsync();
        ds[0].ImageRef = "img/hand.png"; ds[0].EpubChapter = 9;   // schon (anders) verknüpft — bleibt
        ds[2].ImageRef = null;
        _kit.Db.EbookDiagramCorrections.Add(new EbookDiagramCorrection { EbookId = book.Id, DiagramId = ds[1].Id, OldFen = A, NewFen = B });
        // Bild d gehört schon einem EPUB-Diagramm desselben Buchs (W = 0) — nicht doppelt vergeben.
        _kit.Db.EbookDiagrams.Add(new EbookDiagram { EbookId = book.Id, Page = 4, Fen = D, ImageRef = "img/d.png", FontFamily = "image" });
        await _kit.Db.SaveChangesAsync();

        var r = await new FakeRelinker(_kit, Epub()).RelinkAsync(book.Id, dryRun: false, CancellationToken.None);

        Assert.Equal(("linked", 4, 1, 2, 2, 1), (r.Status, r.Diagrams, r.LinkedBefore, r.LinkedAfter, r.Unmatched, r.SkippedCorrected));
        var after = await _kit.Db.EbookDiagrams.AsNoTracking().Where(d => d.EbookId == book.Id && d.W > 0).OrderBy(d => d.Page).ToListAsync();
        Assert.Equal(("img/hand.png", 9), (after[0].ImageRef, after[0].EpubChapter ?? 0));
        Assert.Null(after[1].ImageRef);                    // korrigiert → unangetastet
        Assert.Equal("img/c.png", after[2].ImageRef);
        Assert.Null(after[3].ImageRef);                    // d schon vergeben
        Assert.Equal(5, await _kit.Db.EbookDiagrams.CountAsync(d => d.EbookId == book.Id));
    }

    [Fact]
    public async Task Relink_WithoutEpub_OrWhileRecognitionPending_DoesNothing()
    {
        var noEpub = await BookAsync(epub: false);
        var pending = await BookAsync(state: EbookDiagramState.Pending);
        var relinker = new FakeRelinker(_kit, Epub());

        Assert.Equal("no-epub", (await relinker.RelinkAsync(noEpub.Id, false, CancellationToken.None)).Status);
        Assert.Equal("recognition-pending", (await relinker.RelinkAsync(pending.Id, false, CancellationToken.None)).Status);
        Assert.Equal("not-found", (await relinker.RelinkAsync(999_991, false, CancellationToken.None)).Status);
        Assert.Equal(0, relinker.Calls);
    }

    [Fact]
    public async Task AffectedIds_BooksWithLessThanHalfOfTheirPdfDiagramsLinked()
    {
        var affected = await BookAsync();
        var noEpub = await BookAsync(epub: false);
        var partly = await BookAsync();    // 1 von 4 verknüpft (vor einer Neulesung) → noch betroffen
        (await _kit.Db.EbookDiagrams.FirstAsync(d => d.EbookId == partly.Id)).ImageRef = "img/a.png";
        var half = await BookAsync();      // 2 von 4 → der Leser bleibt im EPUB, nicht betroffen
        foreach (var d in await _kit.Db.EbookDiagrams.Where(d => d.EbookId == half.Id).Take(2).ToListAsync()) d.ImageRef = "img/" + d.Id;
        var derived = await BookAsync(epub: false);
        derived.Files.Add(new EbookFile { Format = "epub", Derived = true, RelativePath = "converted/x.epub", FileName = "x.epub" });
        await _kit.Db.SaveChangesAsync();

        Assert.Equal([affected.Id, partly.Id], await EbookEpubRelinker.AffectedIds(_kit.Db).ToListAsync());
        Assert.True(await EbookEpubRelinker.NeedsLinkAsync(_kit.Db, affected.Id, CancellationToken.None));
        Assert.False(await EbookEpubRelinker.NeedsLinkAsync(_kit.Db, noEpub.Id, CancellationToken.None));
    }

    [Fact]
    public async Task LibraryImport_EpubAddedToRecognisedBook_QueuesRelink_NewBookDoesNot()
    {
        var admin = await _kit.UserAsync("admin", admin: true);
        void Put(string rel, string content)
        {
            var full = Path.Combine(_kit.LibraryRoot, rel);
            Directory.CreateDirectory(Path.GetDirectoryName(full)!);
            File.WriteAllText(full, content);
        }
        var queue = new EbookEpubRelinkQueue();
        var importer = new EbookLibraryImporter(_kit.Db, _kit.Storage, NullLogger<EbookLibraryImporter>.Instance, queue);
        Put("Müller, Karsten/Danish Dynamite.pdf", "pdf");
        Put("Kotov, Alexander/Think.pdf", "pdf");
        await importer.ImportAsync(admin.Id);
        var dd = await _kit.Db.Ebooks.SingleAsync(b => b.Title == "Danish Dynamite");
        dd.DiagramState = EbookDiagramState.Done;
        _kit.Db.EbookDiagrams.Add(new EbookDiagram { EbookId = dd.Id, Page = 3, W = 0.3, Fen = A, FontFamily = "cnn" });
        await _kit.Db.SaveChangesAsync();   // Kotov: Erkennung steht noch aus

        Put("Müller, Karsten/Danish Dynamite.epub", "epub");
        Put("Kotov, Alexander/Think.epub", "epub");
        Put("AAAnew/Neu.epub", "epub");
        await importer.ImportAsync(admin.Id);

        Assert.True(queue.TryTake(out var id, out var dry, out var job));
        Assert.Equal((dd.Id, false, (Guid?)null), (id, dry, job));
        Assert.False(queue.TryTake(out _, out _, out _));
    }

    [Fact]
    public void Queue_OneAdminRunAtATime_AutoFirst_ReportsAndCancels()
    {
        var q = new EbookEpubRelinkQueue();
        var started = q.TryStart([1, 2, 3], dryRun: true, singleId: null)!;
        Assert.True(started.Running);
        Assert.Null(q.TryStart([4], false, 4));            // läuft schon
        q.EnqueueAuto([7, 7]);

        Assert.True(q.TryTake(out var id, out var dry, out var job));
        Assert.Equal((7, false, (Guid?)null), (id, dry, job));
        Assert.True(q.TryTake(out id, out dry, out job));
        Assert.Equal((1, true, started.JobId), (id, dry, job!.Value));
        q.Report(started.JobId, new() { EbookId = 1, Status = "dry-run", Diagrams = 10, LinkedAfter = 8, Unmatched = 2 });
        Assert.True(q.Cancel());

        var s = q.Snapshot();
        Assert.Equal((false, true, 3, 1, 10, 8), (s.Running, s.Cancelled, s.Total, s.Done, s.Diagrams, s.LinkedAfter));
        Assert.False(q.TryTake(out _, out _, out _));
        Assert.NotNull(q.TryStart([], false, null));       // leerer Lauf ist sofort fertig
        Assert.False(q.Snapshot().Running);
    }
}
