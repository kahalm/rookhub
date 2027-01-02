using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Games;
using RookHub.Api.Models;
using RookHub.Api.Services.Games;

namespace RookHub.Api.Tests.Games;

/// <summary>
/// Prod-Partie 3120 (09.12.2026): Lichess zeigt Partien unter <c>/game/{id}/white</c>, RepCheck ≤ 1.73.3 erkannte die Adresse
/// nicht und speicherte „*", keine Wertungen und „Rapid Chess • kahalm" als Weiß. Der Server liest die Id jetzt selbst aus dem
/// Link, fragt bei Lücken den Lichess-Export und heilt beim nächsten Speichern auch den Altbestand.
/// </summary>
public class SavedGameLichessTests : IDisposable
{
    private readonly AppDbContext _db;
    private readonly FakeLichessHeaders _lichess = new();
    private readonly SavedGameService _service;

    private static readonly List<string> Moves = ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5"];
    private const string Url = "https://lichess.org/game/jod5CT1N/white#51";

    private static readonly LichessGameHeaderInfo Canonical = new("kahalm", "albert_rus", "1-0", 2141, 1970, "600+5",
        new DateTime(2026, 12, 9, 9, 23, 47, DateTimeKind.Utc));

    public SavedGameLichessTests()
    {
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        _service = new SavedGameService(_db, TestServices.GameAnalyses(_db), TestServices.Analyze(_db), TestServices.LineStudies(_db),
            NullLogger<SavedGameService>.Instance, null, _lichess);
    }

    public void Dispose() => _db.Dispose();

    private static SaveGameInputDto OldExtensionSave() => new()
    {
        Source = "lichess", Moves = [.. Moves], White = "Rapid Chess • kahalm", Black = "albert_rus", SourceUrl = Url,
    };

    [Theory]
    [InlineData("https://lichess.org/game/jod5CT1N/white#51", "jod5CT1N")]
    [InlineData("https://lichess.org/game/jod5CT1N", "jod5CT1N")]
    [InlineData("https://lichess.org/jod5CT1N/black", "jod5CT1N")]
    [InlineData("https://lichess.org/jod5CT1Nabcd", "jod5CT1N")]
    [InlineData("https://lichess.org/analysis", null)]
    [InlineData("https://lichess.org/study/u9Shma4U/VEIjlpgE", null)]
    [InlineData("https://lichess.org/broadcast/x/game-3/fnmEB1kH", null)]
    [InlineData("https://evil.example/jod5CT1N", null)]
    [InlineData(null, null)]
    public void FromUrl_ReadsGameIdFromOldAndNewAddresses(string? url, string? expected)
        => Assert.Equal(expected, LichessGameIds.FromUrl(url));

    [Theory]
    [InlineData("Rapid Chess • kahalm", "kahalm")]
    [InlineData("kahalm", "kahalm")]
    [InlineData(" albert_rus ", "albert_rus")]
    public void CleanName_DropsPageTitlePrefix(string raw, string expected) => Assert.Equal(expected, LichessGameIds.CleanName(raw));

    [Fact]
    public void ParseHeaders_ReadsLichessExport()
    {
        var h = LichessGameIds.ParseHeaders("""
            [Event "rated rapid game"]
            [White "kahalm"]
            [Black "albert_rus"]
            [Result "1-0"]
            [UTCDate "2026.12.09"]
            [UTCTime "09:23:47"]
            [WhiteElo "2141"]
            [BlackElo "1970"]
            [TimeControl "600+5"]

            """);
        Assert.Equal(Canonical, h);
        Assert.Null(LichessGameIds.ParseHeaders("<html>"));
        Assert.Null(LichessGameIds.ParseHeaders("[Result \"*\"]")!.Result);
    }

    [Fact]
    public async Task Save_OldExtensionOnNewLichessAddress_FillsResultEloAndNamesFromExport()
    {
        _lichess.Answer = Canonical;
        var saved = await _service.SaveAsync(1, OldExtensionSave());

        Assert.Equal(["jod5CT1N"], _lichess.Asked);
        var row = _db.SavedGames.AsNoTracking().Single(g => g.Id == saved.Id);
        Assert.Equal("jod5CT1N", row.ExternalId);
        Assert.Equal("1-0", row.Result);
        Assert.Equal((2141, 1970), (row.WhiteElo, row.BlackElo));
        Assert.Equal(("kahalm", "albert_rus"), (row.White, row.Black));
        Assert.Equal("600+5", row.TimeControl);
        Assert.Contains("[Result \"1-0\"]", row.Pgn);
        Assert.Contains("[WhiteElo \"2141\"]", row.Pgn);
        Assert.Contains("[White \"kahalm\"]", row.Pgn);
    }

    [Fact]
    public async Task Save_LichessUnreachable_StillSaves_WithCleanNames()
    {
        var saved = await _service.SaveAsync(1, OldExtensionSave());
        var row = _db.SavedGames.AsNoTracking().Single(g => g.Id == saved.Id);
        Assert.Equal("*", row.Result);
        Assert.Equal("kahalm", row.White);
        Assert.Equal("jod5CT1N", row.ExternalId);
    }

    [Fact]
    public async Task Save_CompleteSave_DoesNotAskLichess()
    {
        await _service.SaveAsync(1, new SaveGameInputDto
        {
            Source = "lichess", Moves = [.. Moves], White = "kahalm", Black = "albert_rus", Result = "1-0", WhiteElo = 2141,
            BlackElo = 1970, ExternalId = "jod5CT1N", SourceUrl = Url,
        });
        Assert.Empty(_lichess.Asked);
    }

    /// <summary>Altbestand wie Prod 3120 (ohne Id gespeichert): ein neuer Save derselben Partie heilt ihn statt eine Dublette
    /// anzulegen — Id und Teilen-Link bleiben.</summary>
    [Fact]
    public async Task Resave_HealsRowStoredWithoutId_InsteadOfDuplicating()
    {
        var old = await SeedOldRowAsync();
        var healed = await _service.SaveAsync(1, new SaveGameInputDto
        {
            Source = "lichess", Moves = [.. Moves], White = "kahalm", Black = "albert_rus", Result = "1-0", WhiteElo = 2141,
            BlackElo = 1970, ExternalId = "jod5CT1N", SourceUrl = Url,
        });

        Assert.Equal(old.Id, healed.Id);
        Assert.Equal(old.ShareToken, healed.ShareToken);
        Assert.Equal(1, _db.SavedGames.Count());
        var row = _db.SavedGames.AsNoTracking().Single();
        Assert.Equal(("1-0", "jod5CT1N", "kahalm"), (row.Result, row.ExternalId, row.White));
        Assert.Equal(2141, row.WhiteElo);
    }

    [Fact]
    public async Task Resave_WithoutResult_KeepsStoredResult()
    {
        await _service.SaveAsync(1, new SaveGameInputDto
        {
            Source = "lichess", Moves = ["e4", "e5"], White = "a", Black = "b", Result = "0-1", ExternalId = "keepRes1",
        });
        var healed = await _service.SaveAsync(1, new SaveGameInputDto
        {
            Source = "lichess", Moves = ["e4", "e5", "Nf3"], White = "a", Black = "b", ExternalId = "keepRes1", WhiteElo = 2000, BlackElo = 2000,
        });
        Assert.Equal("0-1", healed.Result);
        Assert.Contains("[Result \"0-1\"]", healed.Pgn);
    }

    [Fact]
    public async Task Repair_DryRunReports_ApplyHeals()
    {
        var old = await SeedOldRowAsync();
        _db.SavedGames.Add(new SavedGame
        {
            UserId = 1, Source = "lichess", Pgn = "[Event \"RepCheck saved game\"]\n\n1. e4 *", Result = "*", MoveCount = 1,
            SourceUrl = "https://lichess.org/study/u9Shma4U/VEIjlpgE", ShareToken = "tok-study", CreatedAt = DateTime.UtcNow,
        });
        await _db.SaveChangesAsync();
        _lichess.Answer = Canonical;
        var repair = new SavedGameLichessRepair(_db, _lichess) { Pause = TimeSpan.Zero };

        var dry = await repair.RunAsync(apply: false);
        Assert.False(dry.Applied);
        Assert.Equal((2, 1), (dry.Candidates, dry.Heal));
        Assert.Contains(dry.Items, i => i.Action == "no-id");
        Assert.Equal("*", _db.SavedGames.AsNoTracking().Single(g => g.Id == old.Id).Result);

        var applied = await repair.RunAsync(apply: true);
        Assert.Equal(1, applied.Heal);
        var row = _db.SavedGames.AsNoTracking().Single(g => g.Id == old.Id);
        Assert.Equal(("1-0", "kahalm", "jod5CT1N"), (row.Result, row.White, row.ExternalId));
        Assert.Equal((2141, 1970), (row.WhiteElo, row.BlackElo));
        Assert.Contains("[Result \"1-0\"]", row.Pgn);
        Assert.EndsWith("1-0", row.Pgn.TrimEnd());
        Assert.Equal(old.ShareToken, row.ShareToken);

        var again = await repair.RunAsync(apply: false);
        Assert.Equal(0, again.Heal);
    }

    private async Task<SavedGame> SeedOldRowAsync()
    {
        var dto = OldExtensionSave();
        var row = new SavedGame
        {
            UserId = 1, Source = "lichess", ExternalId = null, White = dto.White, Black = dto.Black, Result = "*",
            SourceUrl = Url, Pgn = SavedGamePgn.BuildPgn([.. Moves], dto, "*"), MoveCount = Moves.Count,
            ShareToken = "tok-3120", CreatedAt = DateTime.UtcNow, HeadersScanned = true,
        };
        _db.SavedGames.Add(row);
        await _db.SaveChangesAsync();
        return row;
    }

    private sealed class FakeLichessHeaders : ILichessGameHeaders
    {
        public LichessGameHeaderInfo? Answer { get; set; }
        public List<string> Asked { get; } = [];

        public Task<LichessGameHeaderInfo?> FetchAsync(string gameId, CancellationToken ct = default)
        {
            Asked.Add(gameId);
            return Task.FromResult(Answer);
        }
    }
}
