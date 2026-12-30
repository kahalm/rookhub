using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using RookHub.Api.Models;
using RookHub.Api.Services.Ebooks;
using Xunit;

namespace RookHub.Api.Tests.Ebooks;

/// <summary>Neue Diagramm-Erkennung über einem Buch, das schon Diagramme hat: was an einem Diagramm hängt, bleibt daran, und ein
/// gescheiterter Lauf ändert nichts am gespeicherten Stand.</summary>
public class EbookDiagramRescanTests : IDisposable
{
    private readonly EbookTestKit _kit = new();
    public void Dispose() => _kit.Dispose();

    private const string A = "8/8/8/8/8/8/8/K6k w - - 0 1";
    private const string B = "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1";
    private const string C = "4k3/8/8/8/8/8/3P4/4K3 w - - 0 1";

    private ServiceProvider Services(bool scanner = false)
    {
        var options = Options.Create(_kit.Options);
        var services = new ServiceCollection();
        services.AddSingleton(_kit.Db);
        services.AddSingleton(_kit.Storage);
        services.AddSingleton(options);
        services.AddSingleton(new EbookDiagramExtractor(NullLogger<EbookDiagramExtractor>.Instance,
            scanner ? new EbookScanDiagramExtractor(options, NullLogger<EbookScanDiagramExtractor>.Instance) : null));
        services.AddSingleton(new EbookEpubDiagramExtractor(NullLogger<EbookEpubDiagramExtractor>.Instance));
        return services.BuildServiceProvider();
    }

    private static EbookDiagram D(int page, double y, string fen, string family = "cnn") =>
        new() { Page = page, X = 0.1, Y = y, W = 0.4, H = 0.3, Fen = fen, FontFamily = family, SideKnown = true };

    private async Task<Ebook> BookAsync(params EbookDiagram[] diagrams)
    {
        var owner = await _kit.UserAsync("leser");
        var book = await _kit.BookAsync("Buch", owner.Id);
        book.DiagramState = EbookDiagramState.Done;
        book.DiagramCount = diagrams.Length;
        foreach (var d in diagrams) { d.EbookId = book.Id; _kit.Db.EbookDiagrams.Add(d); }
        await _kit.Db.SaveChangesAsync();
        book.DiagramState = EbookDiagramState.Pending;
        await _kit.Db.SaveChangesAsync();
        return book;
    }

    private async Task CalcAsync(Ebook book, EbookDiagram d)
    {
        _kit.Db.EbookDiagramCalcs.Add(new EbookDiagramCalc { UserId = book.OwnerUserId!.Value, DiagramId = d.Id, Tree = "T", ClientAt = 1 });
        await _kit.Db.SaveChangesAsync();
    }

    private Task RecognisedAsync(Ebook book, params EbookDiagram[] found)
        => new EbookDiagramResults(Services(), NullLogger.Instance).SucceededAsync(book, new EbookDiagramExtractor.Result([.. found], true, 10), CancellationToken.None);

    private Task<List<EbookDiagram>> StoredAsync() => _kit.Db.EbookDiagrams.OrderBy(d => d.Page).ThenBy(d => d.Y).ToListAsync();

    [Fact]
    public async Task SamePlaceAndPosition_KeepsId_Calculation_GameAndEngineLine()
    {
        var old = D(3, 0.10, A, "scan");
        old.SolutionUci = "a1a2"; old.SolutionSource = "engine"; old.SolutionCheck = EbookSolutionCheck.Engine; old.EngineEval = 300;
        var book = await BookAsync(old, D(4, 0.10, B));
        var game = new EbookGame { EbookId = book.Id, Moves = "e4 e5", Source = "text:pdf" };
        _kit.Db.EbookGames.Add(game);
        await _kit.Db.SaveChangesAsync();
        old.GameId = game.Id; old.GamePly = 1;
        await CalcAsync(book, old);
        var id = old.Id;

        await RecognisedAsync(book, D(3, 0.11, A), D(4, 0.10, C));

        var all = await StoredAsync();
        Assert.Equal([id, all[1].Id], all.Select(d => d.Id).ToArray());
        Assert.Equal(("cnn", 0.11, "a1a2", (int?)300, (int?)game.Id, (int?)1), (all[0].FontFamily, all[0].Y, all[0].SolutionUci, all[0].EngineEval, all[0].GameId, all[0].GamePly));
        Assert.Equal(C, all[1].Fen);   // ohne Kalkulation gilt die neue Lesung
        Assert.Equal(id, (await _kit.Db.EbookDiagramCalcs.SingleAsync()).DiagramId);
        Assert.Equal((EbookDiagramState.Done, 2), (book.DiagramState, book.DiagramCount));
    }

    [Fact]
    public async Task CalculationWithoutMatchingDiagram_KeepsItsDiagram()
    {
        var gone = D(3, 0.10, A); var other = D(4, 0.10, B); var plain = D(5, 0.10, B);
        var book = await BookAsync(gone, other, plain);
        await CalcAsync(book, gone);
        await CalcAsync(book, other);

        // Seite 3: nicht wiedergefunden; Seite 4: an derselben Stelle anders gelesen; Seite 5: nicht wiedergefunden, ohne Kalkulation.
        await RecognisedAsync(book, D(4, 0.10, C), D(6, 0.10, C));

        var all = await StoredAsync();
        Assert.Equal([(gone.Id, 3, A), (other.Id, 4, B), (all[2].Id, 6, C)], all.Select(d => (d.Id, d.Page, d.Fen)).ToArray());
        Assert.Equal(2, await _kit.Db.EbookDiagramCalcs.CountAsync());
    }

    [Fact]
    public async Task NothingFound_WithCalculation_BookStaysReadable()
    {
        var old = D(3, 0.10, A);
        var book = await BookAsync(old);
        await CalcAsync(book, old);

        await new EbookDiagramResults(Services(), NullLogger.Instance).SucceededAsync(book, new EbookDiagramExtractor.Result([], false, 10), CancellationToken.None);

        Assert.Equal((EbookDiagramState.Done, 1), (book.DiagramState, book.DiagramCount));
        Assert.Equal(old.Id, Assert.Single(await StoredAsync()).Id);
    }

    [Fact]
    public async Task CorrectedSideFixedSolutionAndImportedGame_Survive()
    {
        var turned = D(3, 0.10, A.Replace(" w ", " b ")); var line = D(4, 0.10, B); var game = D(5, 0.10, B); var caption = D(6, 0.10, A.Replace(" w ", " b "));
        line.SolutionUci = "e2e4"; line.SolutionSan = "e4"; line.SolutionSource = "book"; line.SolutionFixed = true;
        var book = await BookAsync(turned, line, game, caption);
        _kit.Db.EbookDiagramCorrections.Add(new EbookDiagramCorrection { EbookId = book.Id, DiagramId = turned.Id, Page = 3, OldFen = A, NewFen = turned.Fen, Reason = "bulk-side" });
        var opus = new EbookGame { EbookId = book.Id, Moves = "e4 e5", Source = "opus" };
        _kit.Db.EbookGames.Add(opus);
        await _kit.Db.SaveChangesAsync();
        game.GameId = opus.Id; game.GamePly = 2;
        await _kit.Db.SaveChangesAsync();
        EbookDiagram Unknown(int page) { var d = D(page, 0.10, A); d.SideKnown = false; return d; }

        await RecognisedAsync(book, D(3, 0.10, A), D(4, 0.10, C), D(5, 0.10, C), Unknown(6));

        var all = await StoredAsync();
        Assert.Equal(new[] { turned, line, game, caption }.Select(d => (d.Id, d.Fen)).ToArray(), all.Select(d => (d.Id, d.Fen)).ToArray());
        Assert.Equal(("e2e4", true), (all[1].SolutionUci, all[1].SolutionFixed));
        Assert.Equal((opus.Id, 2), (all[2].GameId, all[2].GamePly));
        Assert.True(all[3].SideKnown);
    }

    /// <summary>Während der Lauf rechnet, ändert jemand das Buch (eigener Kontext, wie eine zweite Anfrage).</summary>
    private async Task MeanwhileAsync(Ebook book, Action<Ebook> change)
    {
        await using var db = _kit.NewContext();
        change(await db.Ebooks.SingleAsync(b => b.Id == book.Id));
        await db.SaveChangesAsync();
    }

    [Fact]
    public async Task CuratedDuringTheRun_NothingIsReplaced()
    {
        var book = await BookAsync(D(3, 0.10, A), D(4, 0.10, B));
        await MeanwhileAsync(book, b => b.DiagramsCurated = true);

        await RecognisedAsync(book, D(3, 0.10, C), D(9, 0.10, C));

        Assert.Equal([(3, A), (4, B)], (await StoredAsync()).Select(d => (d.Page, d.Fen)).ToArray());
        var after = await _kit.Db.Ebooks.AsNoTracking().SingleAsync();
        Assert.Equal((EbookDiagramState.Done, 2, true), (after.DiagramState, after.DiagramCount, after.DiagramsCurated));
    }

    [Fact]
    public async Task SupplementRequestedDuringTheRun_OnlyAdds()
    {
        var book = await BookAsync(D(3, 0.10, A), D(4, 0.10, B));
        await MeanwhileAsync(book, b => { b.DiagramsCurated = true; b.DiagramSupplement = true; });

        await RecognisedAsync(book, D(3, 0.10, C), D(9, 0.10, C));

        Assert.Equal([(3, A), (4, B), (9, C)], (await StoredAsync()).Select(d => (d.Page, d.Fen)).ToArray());
        Assert.False((await _kit.Db.Ebooks.AsNoTracking().SingleAsync()).DiagramSupplement);
    }

    // ── EPUB-Bilder ──────────────────────────────────────────────────────────────────────────

    /// <summary>EPUB mit einem Kapitel und den Bildern <c>b1.png</c> (kein Bild), <c>b2.png</c> (fehlt im Archiv).</summary>
    private static void WriteEpub(string path)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        using var zip = System.IO.Compression.ZipFile.Open(path, System.IO.Compression.ZipArchiveMode.Create);
        void Add(string name, string text) { using var s = zip.CreateEntry(name).Open(); s.Write(System.Text.Encoding.UTF8.GetBytes(text)); }
        Add("META-INF/container.xml", "<?xml version=\"1.0\"?><container xmlns=\"urn:oasis:names:tc:opendocument:xmlns:container\"><rootfiles><rootfile full-path=\"OPS/content.opf\"/></rootfiles></container>");
        Add("OPS/content.opf", "<package><manifest><item id=\"c1\" href=\"c1.xhtml\"/></manifest><spine><itemref idref=\"c1\"/></spine></package>");
        Add("OPS/c1.xhtml", "<html><body><p>Text</p><img src=\"b1.png\"/><img src=\"b2.png\"/></body></html>");
        Add("OPS/b1.png", "kein Bild");
    }

    private static EbookDiagram Image(string name, double y) =>
        new() { Page = 1, Y = y, Fen = A, ImageRef = name, FontFamily = "image", SideKnown = true };

    [Fact]
    public async Task EpubImageNotReadable_KeepsItsDiagram_MissingInTheBook_IsRemoved()
    {
        var book = await BookAsync(Image("OPS/b1.png", 10), Image("OPS/b2.png", 20), Image("OPS/alt.png", 30));
        var path = Path.Combine(_kit.Root, "bilder.epub");
        WriteEpub(path);

        var r = new EbookEpubDiagramExtractor(NullLogger<EbookEpubDiagramExtractor>.Instance).Extract(path, book.Id, CancellationToken.None);
        Assert.Null(r.Incomplete);
        Assert.Equal(["OPS/b1.png", "OPS/b2.png"], r.UnreadImages!.Order());
        await new EbookDiagramResults(Services(), NullLogger.Instance).SucceededAsync(book, r, CancellationToken.None);

        Assert.Equal(["OPS/b1.png", "OPS/b2.png"], (await StoredAsync()).Select(d => d.ImageRef!));   // „alt.png“ verweist das Buch nicht mehr
    }

    [Fact]
    public async Task EpubImagesUnavailableRightNow_RunFails_BookWaitsForTheNextTry()
    {
        var book = await BookAsync(Image("OPS/b1.png", 10), Image("OPS/alt.png", 30));
        var path = Path.Combine(_kit.Root, "bilder.epub");
        WriteEpub(path);

        var r = new EbookEpubDiagramExtractor(NullLogger<EbookEpubDiagramExtractor>.Instance) { Decode = _ => throw new OutOfMemoryException() }
            .Extract(path, book.Id, CancellationToken.None);
        Assert.NotNull(r.Incomplete);
        await new EbookDiagramResults(Services(), NullLogger.Instance).SucceededAsync(book, r, CancellationToken.None);

        Assert.Equal(2, (await StoredAsync()).Count);
        var after = await _kit.Db.Ebooks.AsNoTracking().SingleAsync();
        Assert.Equal((EbookDiagramState.Pending, EbookDiagramLease.RetryOwner), (after.DiagramState, after.DiagramLeaseOwner));
    }

    // ── Gescheiterte Läufe ─────────────────────────────────────────────────────────────────────

    private string Script(string body)
    {
        var path = Path.Combine(_kit.Root, "tool-" + Guid.NewGuid().ToString("N") + ".sh");
        File.WriteAllText(path, "#!/bin/sh\n" + body + "\n");
        if (!OperatingSystem.IsWindows()) File.SetUnixFileMode(path, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
        return path;
    }

    private List<EbookScanDiagramExtractor.ScanBoard> Scan(int pages) =>
        new EbookScanDiagramExtractor(Options.Create(_kit.Options), NullLogger<EbookScanDiagramExtractor>.Instance).Scan("buch.pdf", pages, default);

    /// <summary>pdftoppm-Ersatz: weiße 8×8-Seiten für den verlangten Bereich, außer den Seiten in <paramref name="broken"/>.</summary>
    private string Renderer(string broken) => Script($$"""
        for a; do case "$prev" in -f) f=$a;; -l) l=$a;; esac; prev=$a; done
        p=$f; rc=0
        while [ $p -le $l ]; do
          case " {{broken}} " in *" $p "*) rc=1;; *) { printf 'P5\n8 8\n255\n'; printf '%064d' 0; } > "$prev-$p.pgm";; esac
          p=$((p+1))
        done
        exit $rc
        """);

    [Fact]
    public void Scan_ToolMissing_Fails()
    {
        _kit.Options.PdftoppmPath = Path.Combine(_kit.Root, "gibt-es-nicht");
        Assert.ThrowsAny<IOException>(() => Scan(1));
    }

    [Theory]
    [InlineData("", false)]
    [InlineData("7", false)]                                          // eine kaputte Seite kostet nur diese Seite
    [InlineData("21 22 23 24 25", true)]                              // ein ganzer Stapel ohne Bild
    [InlineData("1 3 5 7 9 11", true)]                                // zu viele fehlende Seiten
    public void Scan_MissingPages_FailWhenTooMany(string broken, bool fails)
    {
        if (!OperatingSystem.IsLinux()) return;
        _kit.Options.PdfinfoPath = Script("exit 1");
        _kit.Options.PdftoppmPath = Renderer(broken);
        if (fails) Assert.ThrowsAny<IOException>(() => Scan(25)); else Assert.Empty(Scan(25));
    }

    [Fact]
    public async Task Worker_RenderingFails_KeepsDiagrams_RetriesLimited()
    {
        var old = D(1, 0.10, A);
        var book = await BookAsync(old);
        var path = _kit.Storage.ResolveFile(book, book.Files.Single());
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        await File.WriteAllBytesAsync(path, EbookTestKit.TinyPdf());
        _kit.Options.PdftoppmPath = Path.Combine(_kit.Root, "gibt-es-nicht");
        var id = old.Id;

        async Task<Ebook> StepAsync()
        {
            Assert.True(await new EbookDiagramWorker(Services(scanner: true).GetRequiredService<IServiceScopeFactory>(), NullLogger<EbookDiagramWorker>.Instance)
                .RunStepAsync(CancellationToken.None));
            _kit.Db.ChangeTracker.Clear();
            return await _kit.Db.Ebooks.SingleAsync();
        }

        for (var i = 1; i < EbookDiagramAttempts.MaxAttempts; i++)
        {
            var b = await StepAsync();
            Assert.Equal(EbookDiagramState.Pending, b.DiagramState);
            Assert.True(b.DiagramLeaseUntil > DateTime.UtcNow.AddMinutes(1));   // erst nach einer Wartezeit wieder
            Assert.Equal(id, Assert.Single(await StoredAsync()).Id);
            Assert.Equal(b.DiagramLeaseUntil, (await StepAsync()).DiagramLeaseUntil);   // bis dahin rührt es niemand an
            b = await _kit.Db.Ebooks.SingleAsync();
            b.DiagramLeaseUntil = DateTime.UtcNow.AddMinutes(-1);
            await _kit.Db.SaveChangesAsync();
        }

        var done = await StepAsync();
        Assert.Equal((EbookDiagramState.Done, 1), (done.DiagramState, done.DiagramCount));   // begrenzt; die vorhandenen gelten weiter
        Assert.Null(done.DiagramLeaseUntil);
        Assert.Equal(id, Assert.Single(await StoredAsync()).Id);
    }
}
