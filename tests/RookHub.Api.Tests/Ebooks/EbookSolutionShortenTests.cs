using Microsoft.EntityFrameworkCore;
using RookHub.Api.DTOs.Ebooks;
using RookHub.Api.Models;
using RookHub.Api.Services.Ebooks;
using RookHub.Api.Services.Puzzles;
using Xunit;

namespace RookHub.Api.Tests.Ebooks;

/// <summary>Gespeicherte Stockfish-Linien kürzen und wiederherstellen: nur hinten weg, sonst bleibt alles am Diagramm und am Buch.</summary>
public class EbookSolutionShortenTests : IDisposable
{
    private readonly EbookTestKit _kit = new();
    public void Dispose() => _kit.Dispose();

    // Buch 32, Problem 1: die Gabel 2.Tb6 ist der letzte eindeutige Zug.
    private const string Fen = "8/1b6/p6k/4p1p1/4P1Pp/3P1R1P/1b4K1/8 w - - 0 1";
    private const string Uci = "f3f6 h6g7 f6b6 b2c1 b6b7 g7f6 b7a7";
    private const string San = "Rf6+ Kg7 Rb6 Bc1 Rxb7+ Kf6 Ra7";

    private async Task<(AppUser Admin, Ebook Book, EbookDiagram D)> SetupAsync(Action<EbookDiagram>? change = null)
    {
        var admin = await _kit.UserAsync("admin", admin: true);
        var book = await _kit.BookAsync("Polgar", admin.Id);
        book.DiagramState = EbookDiagramState.Done; book.SolutionCheckState = EbookDiagramState.Done;
        var d = new EbookDiagram { EbookId = book.Id, Fen = Fen, Page = 1, SolutionUci = Uci, SolutionSan = San, SolutionSource = "engine",
            SolutionCheck = EbookSolutionCheck.Engine, EngineEval = 630 };
        change?.Invoke(d);
        _kit.Db.EbookDiagrams.Add(d);
        await _kit.Db.SaveChangesAsync();
        return (admin, book, d);
    }

    private async Task<EbookShortenSolutionItemResultDto> ShortenAsync(int userId, int id, int plies = 3, string uci = Uci, bool dryRun = false)
        => (await EbookSolutionShorten.ApplyAsync(_kit.Db, userId, new() { Items = [new() { DiagramId = id, Uci = uci, Plies = plies }], DryRun = dryRun })).Items[0];

    [Fact]
    public async Task Shorten_OnlyCutsTheLine_ThenRestoreBringsItBack()
    {
        var (admin, book, d) = await SetupAsync();
        var bookStamp = book.UpdatedAt;
        Assert.Equal(("ok", "Rf6+ Kg7 Rb6"), (await ShortenAsync(admin.Id, d.Id, dryRun: true)) is var dry ? (dry.Status, dry.NewSan) : default);
        Assert.Equal(Uci, d.SolutionUci);
        Assert.Empty(_kit.Db.EbookSolutionCorrections);

        Assert.Equal("ok", (await ShortenAsync(admin.Id, d.Id)).Status);
        Assert.Equal(("f3f6 h6g7 f6b6", "Rf6+ Kg7 Rb6"), (d.SolutionUci, d.SolutionSan));
        Assert.Equal(("engine", EbookSolutionCheck.Engine, 630, false), (d.SolutionSource, d.SolutionCheck, d.EngineEval, d.SolutionFixed));
        Assert.Equal((EbookDiagramState.Done, bookStamp), (book.SolutionCheckState, book.UpdatedAt));
        var log = await _kit.Db.EbookSolutionCorrections.SingleAsync();
        Assert.Equal((Uci, San, "f3f6 h6g7 f6b6", EbookSolutionShorten.Reason), (log.OldUci, log.OldSan, log.NewUci, log.Reason));

        // Fortgesetzter Lauf: schon gekürzt.
        Assert.Equal("unchanged", (await ShortenAsync(admin.Id, d.Id)).Status);

        Assert.Equal(1, (await EbookSolutionShorten.RestoreAsync(_kit.Db, new() { DiagramIds = [d.Id], DryRun = true })).Ok);
        Assert.Equal("f3f6 h6g7 f6b6", d.SolutionUci);
        Assert.Equal(1, (await EbookSolutionShorten.RestoreAsync(_kit.Db, new() { DiagramIds = [d.Id] })).Ok);
        Assert.Equal((Uci, San), (d.SolutionUci, d.SolutionSan));
        Assert.Empty(_kit.Db.EbookSolutionCorrections);
        Assert.Equal(1, (await EbookSolutionShorten.RestoreAsync(_kit.Db, new() { DiagramIds = [d.Id] })).NotFound);
    }

    [Fact]
    public async Task Restore_LeavesASolutionThatChangedSince()
    {
        var (admin, _, d) = await SetupAsync();
        await ShortenAsync(admin.Id, d.Id);
        d.SolutionUci = "f3f7"; d.SolutionSan = "Rf7";
        await _kit.Db.SaveChangesAsync();
        Assert.Equal(1, (await EbookSolutionShorten.RestoreAsync(_kit.Db, new() { DiagramIds = [d.Id] })).Invalid);
        Assert.Equal("f3f7", d.SolutionUci);
    }

    [Theory]
    [InlineData(2)]    // endet auf einem Gegnerzug
    [InlineData(0)]
    [InlineData(7)]    // nicht kürzer
    [InlineData(9)]
    public async Task Shorten_RejectsOtherLengths(int plies)
    {
        var (admin, _, d) = await SetupAsync();
        Assert.Equal("invalid", (await ShortenAsync(admin.Id, d.Id, plies)).Status);
        Assert.Equal(Uci, d.SolutionUci);
    }

    [Fact]
    public async Task Shorten_RejectsBookFixedChangedMateAndUnplayableLines()
    {
        var (admin, _, d) = await SetupAsync(x => x.SolutionSource = "book");
        Assert.Equal("invalid", (await ShortenAsync(admin.Id, d.Id)).Status);
        (d.SolutionSource, d.SolutionFixed) = ("engine", true);
        Assert.Equal("invalid", (await ShortenAsync(admin.Id, d.Id)).Status);
        d.SolutionFixed = false;
        Assert.Equal("invalid", (await ShortenAsync(admin.Id, d.Id, 1, "f3f7 h6g6 f7b7")).Status);   // inzwischen andere Linie
        d.Fen = "8/1b6/p6k/4p1p1/4P1Pp/3P3P/1b4K1/8 w - - 0 1";                                         // Stellung ohne den Turm
        Assert.Equal("invalid", (await ShortenAsync(admin.Id, d.Id)).Status);
        (d.Fen, d.SolutionUci, d.SolutionSan) = ("7k/8/5K2/8/8/8/8/6Q1 w - - 0 1", "g1g2 h8h7 g2g7", "Qg2 Kh7 Qg7#");
        Assert.Equal("The line ends in mate.", (await ShortenAsync(admin.Id, d.Id, 1, "g1g2 h8h7 g2g7")).Error);
        Assert.Equal("notfound", (await ShortenAsync(admin.Id, 999_999)).Status);
        Assert.Empty(_kit.Db.EbookSolutionCorrections);
    }

    [Theory]
    [InlineData(3, true)]     // die Gabel ist nach dem zweiten Löserzug eingelöst
    [InlineData(1, false)]    // die Beute fehlt: das Motiv gilt nicht mehr
    public async Task Shorten_UpdatesExistingSignatures_KeepsTheChapter(int plies, bool stillFork)
    {
        // 1.Sc7+ gabelt König und Turm, 2.Sxa8.
        var (admin, _, d) = await SetupAsync(x =>
        {
            (x.Fen, x.SolutionUci, x.SolutionSan) = ("r3k3/8/8/3N4/8/8/8/4K3 w - - 0 1", "d5c7 e8d7 c7a8 d7c6 e1d2", "Nc7+ Kd7 Nxa8 Kc6 Kd2");
        });
        var sig = Assert.Single(BookExercises.SignaturesOf(d.Fen, d.SolutionUci, d.EngineEval));
        _kit.Db.EbookDiagramSignatures.Add(new EbookDiagramSignature { DiagramId = d.Id, EbookId = d.EbookId, Kind = sig.Kind, Version = sig.Version,
            Strict = sig.Strict, Family = sig.Family, LineHash = BookExercises.LineHash(d.Fen, d.SolutionUci), Shuffle = 7, Chapter = "Gabeln" });
        await _kit.Db.SaveChangesAsync();
        Assert.Equal("ok", (await ShortenAsync(admin.Id, d.Id, plies, d.SolutionUci!)).Status);
        var rows = await _kit.Db.EbookDiagramSignatures.AsNoTracking().ToListAsync();
        Assert.Equal(stillFork ? 1 : 0, rows.Count);
        if (stillFork) Assert.Equal((BookExercises.LineHash(d.Fen, d.SolutionUci), "Gabeln", 7), (rows[0].LineHash, rows[0].Chapter, rows[0].Shuffle));
    }
}
