using Microsoft.EntityFrameworkCore;
using RookHub.Api.DTOs.Ebooks;
using RookHub.Api.Models;
using RookHub.Api.Services.Ebooks;
using RookHub.Api.Services.Engines;
using Xunit;

namespace RookHub.Api.Tests.Ebooks;

/// <summary>Gedruckte Buchlösungen setzen: Linie legal ab dem Diagramm, Quelle „book“, alter Wert im Protokoll, nur die
/// geänderten Diagramme ungeprüft; Prüfung und „Ergänzen“ lassen die Linie stehen, eine neue Stellung liest sie neu.</summary>
public class EbookSolutionImportTests : IDisposable
{
    private readonly EbookTestKit _kit = new();
    public void Dispose() => _kit.Dispose();

    private const string Fen = "4k3/8/8/8/8/8/4P3/R3K3 w - - 0 1";
    // Aus dem Text allein läse der Finder drei Züge bzw. als Alternative 1.Kd2 — gesetzt ist nur 1.Ra8+.
    private const string Text = "1. Ra8+ Kd7 2. Ra7+ wins. Also 1. Kd2 is playable.";

    private sealed class FakeEngine(Func<string, UciResult?> eval) : IPositionEvaluator
    {
        public Task<UciResult?> EvaluateAsync(string fen, IReadOnlyList<string>? moves, int moveTimeMs, CancellationToken ct)
            => Task.FromResult(eval(moves is { Count: > 0 } ? string.Join(' ', moves) : "root"));
        public Task<IReadOnlyList<UciResult>> EvaluateTopAsync(string fen, IReadOnlyList<string>? moves, int count, int moveTimeMs, CancellationToken ct)
            => Task.FromResult<IReadOnlyList<UciResult>>([]);
        public ValueTask DisposeAsync() => ValueTask.CompletedTask;
    }

    private async Task<(AppUser Admin, Ebook Book, EbookDiagram A, EbookDiagram B)> SetupAsync()
    {
        var admin = await _kit.UserAsync("admin", admin: true);
        var book = await _kit.BookAsync("Polgar", admin.Id);
        book.DiagramState = EbookDiagramState.Done; book.SolutionCheckState = EbookDiagramState.Done;
        EbookDiagram New(int page) => new()
        {
            EbookId = book.Id, Fen = Fen, Page = page, X = 0.1f, Y = 0.1f, W = 0.3f, H = 0.2f, SideKnown = true, SolutionUci = "e1d2", SolutionSan = "Kd2",
            SolutionSource = "engine", SolutionCheck = EbookSolutionCheck.Engine, EngineEval = 700,
        };
        var (a, b) = (New(18), New(19));
        _kit.Db.EbookDiagrams.AddRange(a, b);
        await _kit.Db.SaveChangesAsync();
        return (admin, book, a, b);
    }

    private Task<EbookBulkSolutionsResultDto> SetAsync(int userId, bool dryRun, params EbookBulkSolutionItemDto[] items)
        => EbookSolutionImport.ApplyAsync(_kit.Db, userId, new() { Items = items.ToList(), Reason = "print", DryRun = dryRun });

    [Fact]
    public async Task Set_BookSource_OldValueLogged_OnlyTouchedDiagramUnchecked()
    {
        var (admin, book, a, b) = await SetupAsync();
        var item = new EbookBulkSolutionItemDto { DiagramId = a.Id, Uci = "a1a8", Text = Text, Page = 36, Fen = Fen };
        var r = await SetAsync(admin.Id, false, item);

        Assert.Equal((1, "Ra8+"), (r.Ok, r.Items[0].NewSan));
        Assert.Equal(new[] { book.Id }, r.RequeuedBooks);
        Assert.Equal(("a1a8", "Ra8+", Text, 36, "book", true), (a.SolutionUci, a.SolutionSan, a.SolutionText, a.SolutionPage, a.SolutionSource, a.SolutionFixed));
        Assert.Null(a.EngineEval);
        Assert.Equal(EbookDiagramState.Pending, book.SolutionCheckState);
        Assert.Equal(a.Id, (await EbookSolutionCheckWorker.ToCheck(_kit.Db.EbookDiagrams).SingleAsync()).Id);
        Assert.Equal(("e1d2", "engine"), (b.SolutionUci, b.SolutionSource));
        var log = await _kit.Db.EbookSolutionCorrections.SingleAsync();
        Assert.Equal(("e1d2", "Kd2", "engine", EbookSolutionCheck.Engine, "a1a8", "print", admin.Id),
            (log.OldUci, log.OldSan, log.OldSource, log.OldCheck, log.NewUci, log.Reason, log.UserId));
        Assert.Empty(_kit.Db.EbookDiagramCorrections);

        // Zweiter Lauf mit denselben Daten ändert nichts.
        Assert.Equal(1, (await SetAsync(admin.Id, false, item)).Unchanged);
        Assert.Equal(1, await _kit.Db.EbookSolutionCorrections.CountAsync());
    }

    [Fact]
    public async Task DryRun_SavesNothing()
    {
        var (admin, book, a, _) = await SetupAsync();
        var r = await SetAsync(admin.Id, true, new EbookBulkSolutionItemDto { DiagramId = a.Id, Uci = "a1a8" });
        Assert.Equal((1, "Ra8+", "Kd2"), (r.Ok, r.Items[0].NewSan, r.Items[0].OldSan));
        Assert.False(_kit.Db.ChangeTracker.HasChanges());
        Assert.Equal("e1d2", a.SolutionUci);
        Assert.Equal(EbookDiagramState.Done, book.SolutionCheckState);
        Assert.Empty(_kit.Db.EbookSolutionCorrections);
    }

    [Fact]
    public async Task PerItemStatus_IllegalLineOtherPositionEmptyDuplicateUnreadNotFound()
    {
        var (admin, book, a, b) = await SetupAsync();
        var unread = new EbookDiagram { EbookId = book.Id, Fen = Fen, Page = 20, FontFamily = EbookDiagramVisibility.Unread };
        _kit.Db.EbookDiagrams.Add(unread);
        await _kit.Db.SaveChangesAsync();
        async Task<EbookBulkSolutionItemResultDto> One(EbookBulkSolutionItemDto i) => (await SetAsync(admin.Id, false, i)).Items[0];

        var illegal = await One(new() { DiagramId = a.Id, Uci = "a1a8 e8e7 a8a1 e7e5" });
        Assert.Equal("invalid", illegal.Status);
        Assert.Contains("Move 4 (e7e5)", illegal.Error);
        Assert.Equal("invalid", (await One(new() { DiagramId = a.Id, Uci = "a1a8", Fen = Fen.Replace(" w ", " b ") })).Status);
        Assert.Equal("invalid", (await One(new() { DiagramId = a.Id, Uci = " " })).Status);
        Assert.Equal("invalid", (await One(new() { DiagramId = unread.Id, Uci = "a1a8" })).Status);
        Assert.Equal("notfound", (await One(new() { DiagramId = 999_999, Uci = "a1a8" })).Status);
        Assert.Empty(_kit.Db.EbookSolutionCorrections);
        var dup = await SetAsync(admin.Id, false, new() { DiagramId = b.Id, Uci = "a1a8" }, new() { DiagramId = b.Id, Uci = "a1a7" });
        Assert.Equal((1, 1), (dup.Ok, dup.Invalid));
        Assert.Equal("a1a8", b.SolutionUci);
    }

    [Theory]
    [InlineData(700, EbookSolutionCheck.Confirmed)]
    [InlineData(0, EbookSolutionCheck.Doubtful)]   // ohne SolutionFixed würde hier 1.Kd2 aus dem Text eingesetzt
    public async Task Check_JudgesButNeverReplacesOrExtends(int afterBookMove, EbookSolutionCheck expected)
    {
        var (admin, _, a, _) = await SetupAsync();
        await SetAsync(admin.Id, false, new EbookBulkSolutionItemDto { DiagramId = a.Id, Uci = "a1a8", Text = Text });
        var engine = new FakeEngine(k => k switch
        {
            "root" => new UciResult(700, false, ["e1d2", "e8e7"]),
            "a1a8" => new UciResult(-afterBookMove, false, []),
            _ => new UciResult(-700, false, []),
        });
        await EbookSolutionChecker.CheckAsync(engine, a, 10, default);
        Assert.Equal((expected, "a1a8", "Ra8+", "book"), (a.SolutionCheck, a.SolutionUci, a.SolutionSan, a.SolutionSource));
    }

    /// <summary>Buch 32, Seite 19 (Meldung 07.12.2026): gedruckt ist 1.d5 Ne5 2.Qa4+, gespeichert war Stockfishs 1…Nxf2.</summary>
    [Fact]
    public async Task Check_PrintedReplyWinsOverEngineReply()
    {
        var (admin, _, a, _) = await SetupAsync();
        a.Fen = "r2qk2r/ppp2ppp/2np4/8/3Pn3/2P1B3/PP2NPPP/R2QK2R w - - 0 1";
        a.SolutionUci = "d4d5 e4f2 e3f2 c6e5 f2g3 h7h5 g3e5";
        await SetAsync(admin.Id, false, new EbookBulkSolutionItemDto
        {
            DiagramId = a.Id, Uci = "d4d5 c6e5 d1a4", Page = 36,
            Text = "The first step is to chase the Black knight away from c6 with 1. d5 Ne5 and then fork with 2. Qa4+.",
        });
        var engine = new FakeEngine(k => k == "root"
            ? new UciResult(350, false, ["d4d5", "e4f2", "e3f2", "c6e5", "f2g3", "h7h5", "g3e5"]) : new UciResult(-350, false, []));
        await EbookSolutionChecker.CheckAsync(engine, a, 10, default);
        Assert.Equal((EbookSolutionCheck.Confirmed, "d4d5 c6e5 d1a4", "d5 Ne5 Qa4+", "book"),
            (a.SolutionCheck, a.SolutionUci, a.SolutionSan, a.SolutionSource));
    }

    [Fact]
    public async Task Supplement_KeepsSolution_NewPosition_ReadsTextLikeAnyBookSolution()
    {
        var (admin, _, a, _) = await SetupAsync();
        await SetAsync(admin.Id, false, new EbookBulkSolutionItemDto { DiagramId = a.Id, Uci = "a1a8", Text = Text });
        EbookDiagramMerge.Merge([a], [new EbookDiagram { Fen = Fen, Page = a.Page, X = a.X, Y = a.Y, W = a.W, H = a.H, SolutionUci = "e1d2" }]);
        Assert.Equal(("a1a8", true), (a.SolutionUci, a.SolutionFixed));

        a.Fen = "4k3/8/8/8/8/8/4PP2/R3K3 w - - 0 1";
        EbookPositionCorrector.ResetSolutionForNewPosition(a);
        Assert.False(a.SolutionFixed);
        Assert.Equal(("a1a8 e8d7 a8a7", "book"), (a.SolutionUci, a.SolutionSource));
    }
}
