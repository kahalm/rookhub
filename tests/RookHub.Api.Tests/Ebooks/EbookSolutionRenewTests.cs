using Microsoft.EntityFrameworkCore;
using RookHub.Api.DTOs.Ebooks;
using RookHub.Api.Models;
using RookHub.Api.Services.Ebooks;
using Xunit;

namespace RookHub.Api.Tests.Ebooks;

/// <summary>Unpassende Stockfish-Linien ersetzen/entfernen und zurückholen: Stellung und Buch bleiben, passende Linien sind tabu.</summary>
public class EbookSolutionRenewTests : IDisposable
{
    private readonly EbookTestKit _kit = new();
    public void Dispose() => _kit.Dispose();

    private const string Fen = "8/1b6/p6k/4p1p1/4P1Pp/3P1R1P/1b4K1/8 w - - 0 1";
    private const string Illegal = "8/1b6/p6k/4p1p1/4P1Pp/3P3P/1b4K1/7K w - - 0 1";   // zwei weiße Könige
    private const string Stale = "a1a6 b7a6 g2f3";                                    // auf a1 steht kein Turm
    private const string New = "f3f6 h6g7 f6b6";

    private async Task<(AppUser Admin, Ebook Book, EbookDiagram D)> SetupAsync(string fen = Fen)
    {
        var admin = await _kit.UserAsync("admin", admin: true);
        var book = await _kit.BookAsync("Polgar", admin.Id);
        book.DiagramState = EbookDiagramState.Done; book.SolutionCheckState = EbookDiagramState.Done;
        var d = new EbookDiagram { EbookId = book.Id, Fen = fen, Page = 1, SolutionUci = Stale, SolutionSan = "Rxa6 Bxa6 Kf3", SolutionSource = "engine",
            SolutionCheck = EbookSolutionCheck.Confirmed, EngineEval = 410 };
        _kit.Db.EbookDiagrams.Add(d);
        await _kit.Db.SaveChangesAsync();
        return (admin, book, d);
    }

    private async Task<EbookShortenSolutionItemResultDto> RenewAsync(int userId, EbookDiagram d, string? newUci, int? eval, string? fen = null, string uci = Stale, bool dryRun = false)
        => (await EbookSolutionRenew.ApplyAsync(_kit.Db, userId, new() { Items = [new() { DiagramId = d.Id, Fen = fen ?? d.Fen, Uci = uci, NewUci = newUci, EngineEval = eval }], DryRun = dryRun })).Items[0];

    private static (string?, string?, string?, EbookSolutionCheck, int?) Values(EbookDiagram d) => (d.SolutionUci, d.SolutionSan, d.SolutionSource, d.SolutionCheck, d.EngineEval);

    [Theory]
    [InlineData(Fen, New, 630, "Rf6+ Kg7 Rb6", "engine", EbookSolutionCheck.Engine)]
    [InlineData(Fen, null, 50, null, null, EbookSolutionCheck.NoPuzzle)]
    [InlineData(Illegal, null, null, null, null, EbookSolutionCheck.Unchecked)]
    public async Task Renew_ReplacesOrRemoves_ThenRestoreBringsEverythingBack(string fen, string? uci, int? eval, string? san, string? source, EbookSolutionCheck check)
    {
        var (admin, book, d) = await SetupAsync(fen);
        var (before, stamp) = (Values(d), book.UpdatedAt);
        Assert.Equal("ok", (await RenewAsync(admin.Id, d, uci, eval, dryRun: true)).Status);
        Assert.Equal(before, Values(d));
        Assert.Empty(_kit.Db.EbookSolutionCorrections);

        Assert.Equal("ok", (await RenewAsync(admin.Id, d, uci, eval)).Status);
        Assert.Equal((uci, san, source, check, eval), Values(d));
        Assert.Equal((fen, EbookDiagramState.Done, stamp), (d.Fen, book.SolutionCheckState, book.UpdatedAt));
        Assert.Equal((Stale, uci ?? "", 410), (await _kit.Db.EbookSolutionCorrections.SingleAsync()) is var log ? (log.OldUci, log.NewUci, log.OldEngineEval) : default);
        Assert.Equal("unchanged", (await RenewAsync(admin.Id, d, uci, eval)).Status);

        Assert.Equal(1, (await EbookSolutionRenew.RestoreAsync(_kit.Db, new() { DiagramIds = [d.Id] })).Ok);
        Assert.Equal(before, Values(d));
        Assert.Empty(_kit.Db.EbookSolutionCorrections);
    }

    [Fact]
    public async Task Renew_LeavesBookFixedChangedAndFittingLines()
    {
        var (admin, _, d) = await SetupAsync();
        async Task Rejected(string error, string uci = Stale, string? fen = null) => Assert.Equal(error, (await RenewAsync(admin.Id, d, New, 630, fen, uci)).Error);
        await Rejected("The stored position is a different one.", fen: Illegal);
        await Rejected("The stored line is a different one.", "a1a5");
        d.SolutionSource = "book"; await Rejected("Not a Stockfish line.");
        (d.SolutionSource, d.SolutionFixed) = ("engine", true); await Rejected("Not a Stockfish line.");
        (d.SolutionFixed, d.EngineEval, d.SolutionUci) = (false, 410, "f3f7"); await Rejected("The stored line fits the position.", "f3f7");
        Assert.Empty(_kit.Db.EbookSolutionCorrections);
    }

    [Theory]
    [InlineData(Fen, "a1a6", 630)]         // neue Linie unspielbar
    [InlineData(Fen, "f3f6 h6g7", 630)]    // endet auf einem Gegnerzug
    [InlineData(Fen, New, null)]           // ohne Bewertung
    [InlineData(Fen, null, 630)]           // gewonnen, aber keine Linie
    [InlineData(Illegal, "g2f3", 630)]     // unzulässige Stellung: nur entfernen
    public async Task Renew_RejectsBadNewValues(string fen, string? uci, int? eval)
    {
        var (admin, _, d) = await SetupAsync(fen);
        Assert.Equal("invalid", (await RenewAsync(admin.Id, d, uci, eval)).Status);
        Assert.Equal(Stale, d.SolutionUci);
    }

    /// <summary>Matt-Linien (Bewertung 10000 − n): passend = unantastbar, auch bei vorgespieltem Gegnerzug, Umwandlung, Rochade,
    /// vor dem Matt gekappter Linie oder falscher neuer Bewertung.</summary>
    [Theory]
    [InlineData("7k/8/5K2/8/8/8/8/6Q1 w - - 0 1", "g1g7", 9999)]                       // Dg7 ist matt
    [InlineData("7k/8/5K2/8/8/8/8/6Q1 w - - 0 1", "g1g2 h8h7 g2g7", 9998)]
    [InlineData("7k/8/5K2/8/8/8/8/6Q1 b - - 0 1", "h8h7 g1g7", -9999)]                 // Gegnerzug zuerst
    [InlineData("6k1/4Pppp/8/8/8/8/8/6K1 w - - 0 1", "e7e8q", 9999)]                   // Umwandlung
    [InlineData("8/8/8/8/8/3p1p2/3PkP2/R3K2R w KQ - 0 1", "e1g1", 9999)]               // Rochade
    [InlineData("7k/8/5K2/8/8/8/8/6Q1 w - - 0 1", "g1g2", 9998)]                       // vor dem Matt gekappt, aber spielbar
    public async Task Renew_NeverTouchesAFittingMateLine(string fen, string uci, int eval)
    {
        var (admin, _, d) = await SetupAsync(fen);
        (d.SolutionUci, d.SolutionSan, d.SolutionCheck, d.EngineEval) = (uci, "x", EbookSolutionCheck.Engine, eval);
        await _kit.Db.SaveChangesAsync();
        foreach (var (line, cp) in new (string?, int?)[] { (null, 0), ("g1g3", 500), (null, null) })
            Assert.Equal("The stored line fits the position.", (await RenewAsync(admin.Id, d, line, cp, uci: uci)).Error);
        Assert.Equal((uci, eval), (d.SolutionUci, d.EngineEval));
        Assert.Empty(_kit.Db.EbookSolutionCorrections);
    }

    [Fact]
    public async Task Renew_ReplacesAStaleMateLine_ThenRestoreBringsItBack()
    {
        var (admin, _, d) = await SetupAsync("7k/8/5K2/8/8/8/8/6Q1 w - - 0 1");
        (d.SolutionUci, d.SolutionSan, d.EngineEval) = ("a1a8", "Ra8#", 9999);           // der Turm stand nur auf dem alten Brett
        await _kit.Db.SaveChangesAsync();
        Assert.Equal(("ok", "Qg7#"), (await RenewAsync(admin.Id, d, "g1g7", 9999, uci: "a1a8")) is var r ? (r.Status, r.NewSan) : default);
        Assert.Equal(("g1g7", 9999), (d.SolutionUci, d.EngineEval));
        Assert.Equal(1, (await EbookSolutionRenew.RestoreAsync(_kit.Db, new() { DiagramIds = [d.Id] })).Ok);
        Assert.Equal(("a1a8", "Ra8#", 9999), (d.SolutionUci, d.SolutionSan, d.EngineEval));
    }

    [Fact]
    public async Task Restore_LeavesASolutionThatChangedSince()
    {
        var (admin, _, d) = await SetupAsync();
        await RenewAsync(admin.Id, d, null, 50);
        (d.SolutionUci, d.SolutionSource) = ("f3f7", "book");
        await _kit.Db.SaveChangesAsync();
        Assert.Equal(1, (await EbookSolutionRenew.RestoreAsync(_kit.Db, new() { DiagramIds = [d.Id] })).Invalid);
        Assert.Equal("f3f7", d.SolutionUci);
    }
}
