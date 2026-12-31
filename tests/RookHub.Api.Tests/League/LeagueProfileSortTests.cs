using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.League;

namespace RookHub.Api.Tests.League;

/// <summary>Reihenfolge der Partien einer Spielerkarte: neueste zuerst, unbekannte Datumsteile zählen als die ältesten.</summary>
public class LeagueProfileSortTests
{
    private static string Game(string black, string date) =>
        $"[Event \"Liga\"]\n[Date \"{date}\"]\n[White \"Muster, Max\"]\n[Black \"{black}\"]\n[Result \"1-0\"]\n\n1. e4 e5 1-0\n\n";

    [Fact]
    public void Merge_UnknownDateParts_SortAfterDatedGames()
    {
        var games = LeagueProfileBuilder.Parse(
            Game("Alt, Anton", "????.??.??") + Game("Huber, Franz", "2025.??.??") + Game("Gast, Gerd", "2025.03.01")
            + Game("Mair, Moritz", "2026.01.05") + Game("Dorn, Dora", "1998.05.06"), "Mega");

        var merged = LeagueProfileBuilder.Merge(games, []);

        Assert.Equal(new[] { "2026.01.05", "2025.03.01", "2025.??.??", "1998.05.06", "????.??.??" }, merged.Select(g => g.Headers["Date"]));
        Assert.Equal("Mair, Moritz", (string?)LeagueProfileBuilder.RecentEntry(
            LeagueProfileBuilder.Recent("", "Muster, Max", merged)[0].G, "w")["vs"]);
    }

    [Fact]
    public void WithClub_UnknownDateParts_SortAfterDatedGames()
    {
        var games = LeagueProfileBuilder.Parse(
            Game("Alt, Anton", "????.??.??") + Game("Huber, Franz", "2025.??.??") + Game("Gast, Gerd", "2025.03.01"), "Mega");

        var all = LeagueProfileStore.WithClub(games, []);

        Assert.Equal(new[] { "2025.03.01", "2025.??.??", "????.??.??" }, all.Select(g => g.Headers["Date"]));
    }

    /// <summary>Eine vor der neuen Reihenfolge gespeicherte Karte zeigt trotzdem dieselben „letzten Partien“ wie die Antwort zum
    /// Nachspielen — sonst fände der Klick auf die undatierte Zeile keine Partie.</summary>
    [Fact]
    public async Task CardAsync_StoredCardWithOldOrder_ShowsTheSameRecentGamesAsRecentAsync()
    {
        using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        db.LeaguePlayerProfiles.Add(new LeaguePlayerProfile
        {
            FideId = "990771", Name = "Muster, Max", GameCount = 10,
            Pgn = Game("Alt, Anton", "????.??.??") + string.Concat(Enumerable.Range(1, 9).Select(i => Game($"Gast{i}, Gerd", $"2025.03.0{i}"))),
            ProfileJson = """{"fide":"990771","n":10,"recent":[{"date":"????.??.??","vs":"Alt, Anton","color":"w"}]}""",
        });
        await db.SaveChangesAsync();
        var svc = new LeagueService(db, LeagueModel.FromEmbedded(), NullLogger<LeagueService>.Instance);

        var card = (await svc.CardAsync("990771", onlySure: false, default))!;
        var recent = (await svc.RecentAsync("990771", default))!["games"]!.AsArray();

        static string[] Rows(JsonNode list) => list.AsArray().Select(g => $"{g!["date"]}|{g["vs"]}|{g["color"]}").ToArray();
        Assert.Equal(10, card["n"]!.GetValue<int>());
        Assert.Equal(LeagueProfileBuilder.RecentCount, recent.Count);
        Assert.Equal("2025.03.09|Gast9, Gerd|w", Rows(card["recent"]!)[0]);
        Assert.Equal(Rows(recent), Rows(card["recent"]!));
        Assert.All(card["recent"]!.AsArray(), g => Assert.False(g!.AsObject().ContainsKey("pgn")));
    }
}
