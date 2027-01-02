using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Games;
using RookHub.Api.DTOs.Scoresheet;
using RookHub.Api.Models;
using RookHub.Api.Services.Games;

namespace RookHub.Api.Tests.Games;

/// <summary>
/// Erneutes „Partie speichern“, der Lichess-Reparaturlauf und eine korrigierte Vereinspartie ergänzen eine gespeicherte Partie
/// (Züge, Ergebnis, Wertungen, leere Kopfdaten) — was der Nutzer von Hand eingetragen hat, bleibt stehen.
/// </summary>
public class SavedGameResaveKeepsEditsTests : IDisposable
{
    private readonly AppDbContext _db;
    private readonly FakeLichessHeaders _lichess = new();
    private readonly SavedGameService _service;

    public SavedGameResaveKeepsEditsTests()
    {
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        _service = new SavedGameService(_db, TestServices.GameAnalyses(_db), TestServices.Analyze(_db), TestServices.LineStudies(_db),
            NullLogger<SavedGameService>.Instance, null, _lichess);
    }

    public void Dispose() => _db.Dispose();

    private static SaveGameInputDto Live(List<string> moves, string? result = null, int? elo = null) => new()
    {
        Source = "chess.com", ExternalId = "live-1", Moves = moves, White = "kahalm", Black = "gegner77", Result = result,
        WhiteElo = elo, BlackElo = elo, TimeControl = "600", SourceUrl = "https://www.chess.com/game/live/1",
        PlayedAt = new DateTime(2026, 12, 20, 18, 0, 0, DateTimeKind.Utc),
    };

    private Task<SavedGameDetailDto?> CorrectAsync(int id) => _service.UpdateAsync(1, id, new GameUpdateDto
    {
        Moves = [new() { San = "e4", Comment = "[%clk 0:09:58] mein Plan" }, new() { San = "c5" }, new() { San = "Nf3", Comment = "[%cal Gf3d4] Druck" }],
        White = "Oberhuber, Karl", Black = "Muster, Max", Event = "Vereinsabend", Site = "Schwaz", Round = "3", Date = "2026-12-19", Result = "*",
    });

    private Task<SavedGame> RowAsync() => _db.SavedGames.AsNoTracking().SingleAsync();

    [Fact]
    public async Task Resave_WithMoreMovesResultAndElo_KeepsCommentsHeadersAndNames()
    {
        var saved = await _service.SaveAsync(1, Live(["e4", "c5", "Nf3"]));
        await CorrectAsync(saved.Id);

        var healed = await _service.SaveAsync(1, Live(["e4", "c5", "Nf3", "d6", "d4"], "1-0", 1800));

        Assert.Equal(saved.Id, healed.Id);
        var row = await RowAsync();
        Assert.Contains("1. e4 {[%clk 0:09:58] mein Plan} c5 2. Nf3 {[%cal Gf3d4] Druck} d6 3. d4 1-0", row.Pgn);
        foreach (var tag in new[] { "[Event \"Vereinsabend\"]", "[Site \"Schwaz\"]", "[Round \"3\"]", "[Date \"2026.12.19\"]",
                     "[White \"Oberhuber, Karl\"]", "[Black \"Muster, Max\"]", "[Result \"1-0\"]", "[WhiteElo \"1800\"]", "[TimeControl \"600\"]" })
            Assert.Contains(tag, row.Pgn);
        Assert.Equal(("Oberhuber, Karl", "Muster, Max", "1-0", 5), (row.White, row.Black, row.Result, row.MoveCount));
        Assert.Equal((1800, 1800, new DateTime(2026, 12, 19)), (row.WhiteElo, row.BlackElo, row.PlayedAt!.Value.Date));
    }

    [Fact]
    public async Task Resave_KeepsTheStoredResultAndRatings_FillsOnlyTheMissingSide()
    {
        var saved = await _service.SaveAsync(1, Live(["e4", "c5"], "0-1"));
        var row = await _db.SavedGames.SingleAsync(g => g.Id == saved.Id);
        row.WhiteElo = 1700;
        await _db.SaveChangesAsync();

        await _service.SaveAsync(1, Live(["e4", "c5"], "1-0", 1800));

        row = await RowAsync();
        Assert.Equal(("0-1", 1700, 1800), (row.Result, row.WhiteElo, row.BlackElo));
        Assert.Contains("[WhiteElo \"1700\"]", row.Pgn);
        Assert.Contains("[BlackElo \"1800\"]", row.Pgn);
        Assert.EndsWith("0-1", row.Pgn);
    }

    [Fact]
    public async Task Resave_WithNothingNew_ChangesNothing()
    {
        var saved = await _service.SaveAsync(1, Live(["e4", "c5", "Nf3"], elo: 1800));
        await CorrectAsync(saved.Id);
        var before = (await RowAsync()).Pgn;

        await _service.SaveAsync(1, Live(["e4", "c5", "Nf3"], elo: 1900));

        Assert.Equal(before, (await RowAsync()).Pgn);
    }

    [Fact]
    public async Task LichessRepair_KeepsCorrectedNamesRoundAndPlace()
    {
        var saved = await _service.SaveAsync(1, new SaveGameInputDto
        {
            Source = "lichess", Moves = ["e4", "e5"], White = "kahalm", Black = "albert_rus", SourceUrl = "https://lichess.org/jod5CT1N",
        });
        await _service.UpdateAsync(1, saved.Id, new GameUpdateDto
        {
            Moves = [new() { San = "e4" }, new() { San = "e5" }], White = "Oberhuber, Karl", Black = "Rus, Albert",
            Event = "RepCheck saved game", Site = "Schwaz", Round = "2", Result = "*",
        });
        _lichess.Answer = new LichessGameHeaderInfo("kahalm", "albert_rus", "1-0", 2141, 1970, "600+5", new DateTime(2026, 12, 9, 9, 0, 0, DateTimeKind.Utc));

        await new SavedGameLichessRepair(_db, _lichess) { Pause = TimeSpan.Zero }.RunAsync(apply: true);

        var row = await RowAsync();
        Assert.Equal(("Oberhuber, Karl", "Rus, Albert", "1-0", 2141), (row.White, row.Black, row.Result, row.WhiteElo));
        Assert.Contains("[Site \"Schwaz\"]", row.Pgn);
        Assert.Contains("[Round \"2\"]", row.Pgn);
    }

    [Fact]
    public async Task ClubCorrection_KeepsTheOwnersComments_AndTakesTheClubClocks()
    {
        _db.SavedGames.Add(new SavedGame
        {
            UserId = 1, Source = "pgn", ShareToken = "t1", LeagueClubGameId = 9, Result = "1-0", White = "A", Black = "B",
            Pgn = "[Event \"Liga\"]\n[White \"A\"]\n[Black \"B\"]\n[Result \"1-0\"]\n\n{Einleitung} 1. e4 {[%clk 1:29:00] solide} e5 2. Nf3 {geht so} Nc6 {[%clk 1:20:00] Schluss} 1-0",
        });
        await _db.SaveChangesAsync();

        await SavedGameService.ApplyClubMovesAsync(_db, 9, ["e4", "e5", "Nc3"], null, default, [5400, 5300, null]);

        Assert.EndsWith("{Einleitung} 1. e4 {[%clk 1:30:00] solide} e5 {[%clk 1:28:20]} 2. Nc3 {geht so Schluss} 1-0", (await RowAsync()).Pgn);
    }

    [Fact]
    public async Task Correction_KeepsIntroCommentAndPartialDate_WhichTheFormDoesNotShow()
    {
        await _service.ImportPgnAsync(1, "[White \"A\"]\n[Black \"B\"]\n[Date \"2019.??.??\"]\n[Result \"1-0\"]\n\n{Einleitung} 1. e4 e5 1-0\n");
        var row = await RowAsync();
        Assert.Contains("[Date \"2019.??.??\"]", row.Pgn);

        await _service.UpdateAsync(1, row.Id, new GameUpdateDto
        {
            Moves = [new() { San = "e4" }, new() { San = "e5", Comment = "neu" }], White = "A", Black = "B", Result = "1-0",
        });

        row = await RowAsync();
        Assert.Contains("[Date \"2019.??.??\"]", row.Pgn);
        Assert.EndsWith("{Einleitung} 1. e4 e5 {neu} 1-0", row.Pgn);
    }

    private sealed class FakeLichessHeaders : ILichessGameHeaders
    {
        public LichessGameHeaderInfo? Answer { get; set; }
        public Task<LichessGameHeaderInfo?> FetchAsync(string gameId, CancellationToken ct = default) => Task.FromResult(Answer);
    }
}
