using System.IO.Compression;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.DTOs.Ebooks;
using RookHub.Api.Models;
using RookHub.Api.Services.Ebooks;
using Xunit;

namespace RookHub.Api.Tests.Ebooks;

/// <summary>Partie-Erkennung im Buchtext je Buch (1.110.0): Warteschlange, Stand je Diagrammstand, Verknüpfung, „manual“.</summary>
public class EbookGameScanServiceTests : IDisposable
{
    private readonly EbookTestKit _kit = new();
    public void Dispose() => _kit.Dispose();

    // Danish Dynamite S. 13 (wie EbookGameTextTests): Diagramm nach 13…Rg8 = Halbzug 26.
    private const string D1Fen = "rnbk2r1/pppp1pBp/8/8/2B2q2/8/P5PP/R2QR1K1 w - - 0 14";
    private static readonly string[] Paragraphs =
    [
        "Linden - Maczuski",
        "Paris 1863",
        "1.e4 e5 2.d4 exd4 3.c3 dxc3 4.Bc4 cxb2 5.Bxb2 Bb4+ 6.Nc3 Nf6 7.Nge2 Nxe4? 8.0-0 Nxc3 9.Nxc3 Bxc3 10.Bxc3 Qg5 11.Re1+ Kd8 12.f4 Qxf4 13.Bxg7 Rg8",
        "<img src=\"img/d1.jpg\"/>",
        "14.Qg4!! Qd6 15.Bf6+ 1–0",
    ];

    private EbookGameScanService Service(EbookGameScanQueue? queue = null) =>
        new(_kit.Db, _kit.Storage, NullLogger<EbookGameScanService>.Instance, queue);

    /// <summary>Buch mit EPUB auf der Platte und einem Diagramm, dessen Bild mitten in der Partie steht.</summary>
    private async Task<(AppUser Owner, Ebook Book, EbookDiagram Diagram)> SetupAsync(string[]? paragraphs = null, string fen = D1Fen)
    {
        var owner = await _kit.UserAsync("owner");
        var book = await _kit.BookAsync("Danish Dynamite", owner.Id, format: "epub");
        book.DiagramState = EbookDiagramState.Done;
        var path = _kit.Storage.ResolveFile(book, book.Files.Single());
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        using (var zip = ZipFile.Open(path, ZipArchiveMode.Create))
        {
            void Add(string name, string text) { using var s = zip.CreateEntry(name).Open(); s.Write(Encoding.UTF8.GetBytes(text)); }
            Add("META-INF/container.xml", "<?xml version=\"1.0\"?><container xmlns=\"urn:oasis:names:tc:opendocument:xmlns:container\">" +
                "<rootfiles><rootfile full-path=\"OPS/content.opf\"/></rootfiles></container>");
            Add("OPS/content.opf", "<package><manifest><item id=\"c1\" href=\"c1.xhtml\"/></manifest><spine><itemref idref=\"c1\"/></spine></package>");
            Add("OPS/c1.xhtml", "<html><body>" + string.Concat((paragraphs ?? Paragraphs).Select(p => p.StartsWith('<') ? p : $"<p>{p}</p>")) + "</body></html>");
        }
        var d = new EbookDiagram { EbookId = book.Id, Page = 13, Fen = fen, ImageRef = "OPS/img/d1.jpg" };
        _kit.Db.EbookDiagrams.Add(d);
        await _kit.Db.SaveChangesAsync();
        return (owner, book, d);
    }

    [Fact]
    public async Task ScanAsync_FragmentFromMoveN_StoresStartFen_ReaderGetsIt()
    {
        // Bogdanov, Rook Endgames (Prod #718): Diagramm, dann „48 Kxc2?“ — Fragment ab Zug 48 (1.112.0).
        var (owner, book, d) = await SetupAsync(
            ["4) Steinitz – Zukertort", "London 1883", "<img src=\"img/d1.jpg\"/>", "White to play", "48 Kxc2? Rxf3 49 Rg1 Re3 50 Kd2 Rxe4"],
            "8/5pk1/7p/6pP/4P1P1/1r1K1P2/2p5/2R5 w - - 0 1");

        var r = await Service().ScanAsync(book.Id);

        Assert.Equal("linked", r.Status);
        Assert.Equal(0, Assert.Single(r.Links).Ply);
        var game = Assert.Single(await _kit.Db.EbookGames.ToListAsync());
        Assert.Equal("8/5pk1/7p/6pP/4P1P1/1r1K1P2/2p5/2R5 w - - 0 48", game.StartFen);
        var dto = await new EbookGameService(_kit.Db).GetForDiagramAsync(owner.Id, false, book.Id, d.Id);
        Assert.Equal(game.StartFen, dto.StartFen);
        Assert.Equal(["Kxc2", "Rxf3", "Rg1", "Re3", "Kd2", "Rxe4"], dto.Moves);
        Assert.Equal("Steinitz", dto.White);
    }

    [Fact]
    public async Task ScanAsync_EpubGame_LinksDiagramAtPly_ReaderGetsGame_AndStateStored()
    {
        var (owner, book, d) = await SetupAsync();

        var r = await Service().ScanAsync(book.Id);

        Assert.Equal("linked", r.Status);
        Assert.Equal(1, r.Games);
        Assert.Equal(1, r.Linked);
        var link = Assert.Single(r.Links);
        Assert.Equal(26, link.Ply);
        Assert.Equal("Linden", link.White);
        var game = Assert.Single(await _kit.Db.EbookGames.ToListAsync());
        Assert.Equal("text:epub", game.Source);
        var dto = await new EbookGameService(_kit.Db).GetForDiagramAsync(owner.Id, false, book.Id, d.Id);
        Assert.Equal(26, dto.Ply);
        Assert.Equal("Maczuski", dto.Black);
        Assert.Equal(29, dto.Moves.Count);
        Assert.Null(dto.StartFen);
        var scan = await _kit.Db.EbookGameScans.SingleAsync();
        Assert.Equal(("linked", EbookGameText.Version, 1), (scan.Status, scan.Version, scan.Linked));
        var links = await Service().LinksAsync(owner.Id, false, book.Id);
        Assert.False(links.Pending);
        Assert.Equal([d.Id], links.DiagramIds);
    }

    [Fact]
    public async Task ScanAsync_Unchanged_Skips_Force_ReplacesOldTextGame()
    {
        var (_, book, _) = await SetupAsync();
        await Service().ScanAsync(book.Id);
        var first = await _kit.Db.EbookGames.SingleAsync();

        Assert.Equal("unchanged", (await Service().ScanAsync(book.Id)).Status);
        var again = await Service().ScanAsync(book.Id, force: true);

        Assert.Equal("linked", again.Status);
        var game = await _kit.Db.EbookGames.SingleAsync();
        Assert.NotEqual(first.Id, game.Id);
        Assert.Equal(game.Id, (await _kit.Db.EbookDiagrams.SingleAsync()).GameId);
    }

    [Fact]
    public async Task ScanAsync_DryRun_SavesNothing()
    {
        var (_, book, d) = await SetupAsync();

        var r = await Service().ScanAsync(book.Id, force: true, dryRun: true);

        Assert.Equal(1, r.Linked);
        Assert.Empty(await _kit.Db.EbookGames.ToListAsync());
        Assert.Empty(await _kit.Db.EbookGameScans.ToListAsync());
        Assert.Null((await _kit.Db.EbookDiagrams.FindAsync(d.Id))!.GameId);
    }

    [Fact]
    public async Task ScanAsync_BookWithImportedGames_StaysUntouched()
    {
        var (_, book, d) = await SetupAsync();
        var manual = new EbookGame { EbookId = book.Id, White = "A", Black = "B", Moves = "e4 e5", Source = "prep:7" };
        _kit.Db.EbookGames.Add(manual);
        await _kit.Db.SaveChangesAsync();
        d.GameId = manual.Id;
        d.GamePly = 2;
        await _kit.Db.SaveChangesAsync();

        var r = await Service().ScanAsync(book.Id);

        Assert.Equal("manual", r.Status);
        var game = await _kit.Db.EbookGames.SingleAsync();
        Assert.Equal("prep:7", game.Source);
        Assert.Equal(manual.Id, (await _kit.Db.EbookDiagrams.SingleAsync()).GameId);
        Assert.Equal("manual", (await _kit.Db.EbookGameScans.SingleAsync()).Status);
    }

    // 1.111.0: die Platzhalter-Partie des UI-Sweeps zählt nicht als Partie von außen — die Erkennung läuft, die Text-Partie
    // ersetzt sie am Diagramm, die Sweep-Partie selbst bleibt stehen.
    [Fact]
    public async Task ScanAsync_SweepGame_DoesNotBlockAndIsReplacedAtDiagram()
    {
        var (_, book, d) = await SetupAsync();
        var sweep = new EbookGame { EbookId = book.Id, White = "Sweep, Weiss", Black = "Sweep, Schwarz", Moves = "e4 e5", Source = EbookGameScanService.SweepSource };
        _kit.Db.EbookGames.Add(sweep);
        await _kit.Db.SaveChangesAsync();
        d.GameId = sweep.Id;
        d.GamePly = 2;
        await _kit.Db.SaveChangesAsync();

        var r = await Service().ScanAsync(book.Id);

        Assert.Equal("linked", r.Status);
        var games = await _kit.Db.EbookGames.OrderBy(g => g.Id).ToListAsync();
        Assert.Equal(2, games.Count);
        Assert.Equal(EbookGameScanService.SweepSource, games[0].Source);
        Assert.Equal("text:epub", games[1].Source);
        Assert.Equal(games[1].Id, (await _kit.Db.EbookDiagrams.SingleAsync()).GameId);

        // Zweiter Lauf: nur die Text-Partie wird ersetzt, die Sweep-Partie bleibt.
        var again = await Service().ScanAsync(book.Id, force: true);
        Assert.Equal("linked", again.Status);
        Assert.Contains(await _kit.Db.EbookGames.ToListAsync(), g => g.Source == EbookGameScanService.SweepSource);
        Assert.Equal(2, await _kit.Db.EbookGames.CountAsync());
    }

    [Fact]
    public async Task ScanAsync_UnknownBook_NotFound()
        => Assert.Equal("not-found", (await Service().ScanAsync(999_123)).Status);

    [Fact]
    public async Task RequestIfStale_QueuesOnce_NotAfterScan_AgainWhenDiagramChanges()
    {
        var (owner, book, d) = await SetupAsync();
        var queue = new EbookGameScanQueue();
        var svc = Service(queue);
        async Task<IReadOnlyList<EbookDiagramDto>> Items() => (await _kit.Service.GetDiagramsAsync(owner.Id, false, book.Id)).Items;

        Assert.True(await svc.RequestIfStale(book.Id, await Items()));
        Assert.True(await svc.RequestIfStale(book.Id, await Items()));
        Assert.Equal(1, queue.Pending);
        Assert.True((await svc.LinksAsync(owner.Id, false, book.Id)).Pending);

        Assert.True(queue.TryTake(out var taken));
        Assert.Equal(book.Id, taken);
        Assert.True(queue.IsQueued(book.Id));   // läuft gerade: für den Leser weiter „pending“
        await svc.ScanAsync(taken);
        queue.Done(taken);
        Assert.False(queue.IsQueued(book.Id));

        Assert.False(await svc.RequestIfStale(book.Id, await Items()));
        d.Fen = "8/8/8/8/8/8/8/K6k w - - 0 1";   // Korrektur der Stellung
        await _kit.Db.SaveChangesAsync();
        Assert.True(await svc.RequestIfStale(book.Id, await Items()));
    }

    [Fact]
    public async Task RequestIfStale_NoDiagramsOrNoQueue_False()
    {
        var (owner, book, _) = await SetupAsync();
        var items = (await _kit.Service.GetDiagramsAsync(owner.Id, false, book.Id)).Items;
        Assert.False(await Service(new EbookGameScanQueue()).RequestIfStale(book.Id, []));
        Assert.False(await Service().RequestIfStale(book.Id, items));
    }

    [Fact]
    public void Queue_EnqueueWhileRunning_IsIgnored()
    {
        var q = new EbookGameScanQueue();
        q.Enqueue(5);
        Assert.True(q.TryTake(out _));
        q.Enqueue(5);
        Assert.Equal(0, q.Pending);
        q.Done(5);
        q.Enqueue(5);
        Assert.Equal(1, q.Pending);
    }

    [Fact]
    public void Hash_ChangesWithPlacementAndImage_NotWithSideToMove()
    {
        var a = EbookGameScanService.Hash([(1, 13, D1Fen, "x.jpg")]);
        Assert.Equal(a, EbookGameScanService.Hash([(1, 13, D1Fen.Replace(" w ", " b "), "x.jpg")]));
        Assert.NotEqual(a, EbookGameScanService.Hash([(1, 13, D1Fen, "y.jpg")]));
        Assert.NotEqual(a, EbookGameScanService.Hash([(1, 13, "8/8/8/8/8/8/8/K6k w - - 0 1", "x.jpg")]));
    }
}
