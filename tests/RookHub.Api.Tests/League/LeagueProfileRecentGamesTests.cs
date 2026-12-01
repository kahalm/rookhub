using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.League;

namespace RookHub.Api.Tests.League;

/// <summary>
/// Partie eines Bretts aus den Spielerkarten über die gemerkten jüngeren Partien (1.086.2, <see cref="LeagueProfileRecentGames"/>) —
/// dasselbe Ergebnis wie <see cref="LeagueFixtureGames.FromProfiles"/> über die volle Karte, das PGN nur einmal je Kartenstand gelesen.
/// </summary>
public class LeagueProfileRecentGamesTests : IDisposable
{
    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
    private static readonly DateTime Now = new(2026, 12, 1, 12, 0, 0, DateTimeKind.Utc);
    private static readonly DateTime Stamp = new(2026, 11, 30, 3, 0, 0, DateTimeKind.Utc);
    public void Dispose() => _db.Dispose();

    private static string Game(string white, string black, string date, string moves = "1. e4 e5 1-0") =>
        $"[Event \"Liga\"]\n[Date \"{date}\"]\n[White \"{white}\"]\n[Black \"{black}\"]\n[Result \"1-0\"]\n\n{moves}\n\n";

    // Neueste zuerst wie gespeichert; zwei Partien gegen Huber im Fenster (die erste gewinnt), eine alte aus 2023.
    private static readonly string Muster =
        Game("Muster, Max", "Huber, Franz", "2026.11.09", "1. d4 d5 1-0")
        + Game("Muster, Max", "Huber, Franz", "2026.11.08", "1. c4 c5 1-0")
        + Game("Gast, Gerd", "Muster, Max", "2026.11.07")
        + Game("Muster, Max", "Alt, Anton", "2023.05.06", "1. Nf3 Nf6 1-0");
    private static readonly string Huber = Game("Muster, Max", "Huber, Franz", "2026.11.08", "1. g3 g6 1-0");

    private async Task SeedAsync()
    {
        _db.LeaguePlayerProfiles.AddRange(new LeaguePlayerProfile { FideId = "222", Name = "Muster, Max", Pgn = Muster, UpdatedAt = Stamp },
            new LeaguePlayerProfile { FideId = "333", Name = "Huber, Franz", Pgn = Huber, UpdatedAt = Stamp });
        await _db.SaveChangesAsync();
    }

    private static Dictionary<string, string> Full() => new() { ["222"] = Muster, ["333"] = Huber };

    [Theory]
    [InlineData("2026-11-08", "Muster, Max", "222", "Huber, Franz", "333")]   // Weiß zuerst: die erste passende Partie seiner Karte
    [InlineData("2026-11-08", "Muster, Max", null, "Huber, Franz", "333")]    // ohne FIDE-ID Weiß: aus der Karte von Schwarz
    [InlineData("2026-11-12", "Muster, Max", "222", "Huber, Franz", "333")]   // 3 Tage daneben zählt noch
    [InlineData("2026-11-13", "Muster, Max", "222", "Huber, Franz", "333")]   // 4 Tage daneben nicht mehr
    [InlineData("2026-11-20", "Muster, Max", "222", "Huber, Franz", "333")]   // nichts im Fenster
    [InlineData("2026-11-07", "Gast, Gerd", "4711", "Muster, Max", "222")]    // Spieler ohne Karte
    [InlineData("2026-11-08", "Muster, Max", "222", "Mair, Moritz", null)]    // falscher Gegner
    [InlineData("2023-05-06", "Muster, Max", "222", "Alt, Anton", null)]      // alte Saison: Weg über das volle PGN
    public async Task ForDate_SameAsFullCards(string date, string white, string? wf, string black, string? bf)
    {
        await SeedAsync();
        var d = DateOnly.Parse(date);
        var fides = new[] { wf, bf }.OfType<string>().ToList();
        var find = await new LeagueProfileRecentGames(_db, null, () => Now).ForDateAsync(fides, d, default);
        Assert.Equal(LeagueFixtureGames.FromProfiles(Full(), d, white, wf, black, bf), find(white, wf, black, bf));
    }

    [Fact]
    public void Build_KeepsOnlyGamesFromTheCutoff_InCardOrder()
    {
        var r = LeagueProfileRecentGames.Build(Muster, new DateOnly(2025, 1, 1));
        Assert.Equal(new[] { "2026.11.09", "2026.11.08", "2026.11.07" },
            r.Games.Select(g => DateOnly.FromDayNumber(g.Day).ToString("yyyy.MM.dd")));
        Assert.Equal(("muster", "huber"), (r.Games[0].WhiteLast, r.Games[0].BlackLast));
        Assert.Contains("1. d4 d5", r.Games[0].Raw);
        Assert.Empty(LeagueProfileRecentGames.Build(null, new DateOnly(2025, 1, 1)).Games);
    }

    // Der Kartenstand entscheidet: unverändert kommt die Karte aus dem Speicher (das geänderte PGN bleibt ungelesen), mit neuem
    // UpdatedAt wird sie neu gelesen.
    [Fact]
    public async Task ForDate_CachedPerCardStamp_ReloadedWhenTheCardChanges()
    {
        await SeedAsync();
        var cache = new MemoryCache(new MemoryCacheOptions { SizeLimit = LeagueProfileRecentGames.CacheSizeLimit });
        var d = new DateOnly(2026, 11, 8);
        async Task<string?> Find() =>
            (await new LeagueProfileRecentGames(_db, cache, () => Now).ForDateAsync(["222"], d, default))("Muster, Max", "222", "Huber, Franz", null);

        Assert.Contains("1. d4 d5", await Find());
        var row = await _db.LeaguePlayerProfiles.SingleAsync(p => p.FideId == "222");
        row.Pgn = Game("Muster, Max", "Huber, Franz", "2026.11.08", "1. b3 b6 1-0");
        await _db.SaveChangesAsync();
        Assert.Contains("1. d4 d5", await Find());                 // gleicher Stand → gemerkte Fassung
        row.UpdatedAt = Stamp.AddMinutes(1);
        await _db.SaveChangesAsync();
        Assert.Contains("1. b3 b6", await Find());                 // neuer Stand → neu gelesen
    }
}
