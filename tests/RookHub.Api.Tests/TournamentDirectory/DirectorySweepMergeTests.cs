using System.Text.Json;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Models;
using RookHub.Api.Services.TournamentDirectory;

namespace RookHub.Api.Tests.TournamentDirectory;

/// <summary>
/// Die reinen Teile des Turniersuche-Abgleichs (<see cref="DirectorySweepMerge"/>, <see cref="DirectoryArtPasses"/>),
/// ohne Datenbank. Den ganzen Durchgang decken die Sweep-Tests in <c>TournamentDirectoryServiceTests</c> ab.
/// </summary>
public class DirectorySweepMergeTests
{
    private static readonly DateTime Now = new(2026, 10, 26, 3, 0, 0, DateTimeKind.Utc);

    private static DirectorySearchRows.CrawlerDirectoryRow Row(string id, string name = "Open Graz",
        DateOnly? start = null, string? location = "Graz", string? timeControl = "90 min + 30 sec") =>
        new(id, name, "AUT", "STMK", start ?? new DateOnly(2026, 11, 7), new DateOnly(2026, 11, 8), location,
            timeControl, "Dir", "Org", "Arb", 7, 40, null);

    [Fact]
    public void Map_WritesFieldsKindAndGrouping()
    {
        var entry = new TournamentDirectoryEntry { PublicId = "1", ChessResultsId = "1" };
        var artMap = new Dictionary<string, (TournamentKind Kind, TournamentSystem System)>
        {
            ["1"] = (TournamentKind.Team, TournamentSystem.RoundRobin),
        };

        DirectorySweepMerge.Map(Row("1"), entry, Now, artMap);

        Assert.Equal("Open Graz", entry.Name);
        Assert.Equal("AUT", entry.Federation);
        Assert.True(entry.StartsOnWeekend);   // 2026-11-07 ist ein Samstag
        Assert.Equal(TournamentSpeed.Standard, entry.Speed);
        Assert.Equal(TournamentKind.Team, entry.Kind);
        Assert.Equal(TournamentSystem.RoundRobin, entry.System);
        Assert.Equal(DirectoryKeys.ComputeChangeHash(entry.StartDate, entry.EndDate, "Graz"), entry.ChangeHash);
        Assert.Equal(Now, entry.LastSeenAt);
        Assert.Equal(Now, entry.UpdatedAt);
        Assert.False(string.IsNullOrEmpty(entry.GroupKey));
    }

    // d9-t-region-platzhalter: chess-results liefert für ein fehlendes Bundesland „-" — gespeichert wird nichts
    [Theory]
    [InlineData("-", null)]
    [InlineData(" – ", null)]
    [InlineData("?", null)]
    [InlineData("", null)]
    [InlineData("STMK", "STMK")]
    [InlineData("Baden-Württemberg", "Baden-Württemberg")]
    public void Map_StatePlaceholder_StoredAsNull(string state, string? expected)
    {
        var entry = new TournamentDirectoryEntry { PublicId = "1", ChessResultsId = "1" };

        DirectorySweepMerge.Map(Row("1") with { State = state }, entry, Now, artMap: null);

        Assert.Equal(expected, entry.State);
    }

    [Fact]
    public void Map_WithoutArtMap_KeepsKnownKindAndSystem()
    {
        var entry = new TournamentDirectoryEntry
        {
            PublicId = "1", ChessResultsId = "1", Kind = TournamentKind.Team, System = TournamentSystem.Swiss,
        };

        DirectorySweepMerge.Map(Row("1"), entry, Now, artMap: null);

        Assert.Equal(TournamentKind.Team, entry.Kind);
        Assert.Equal(TournamentSystem.Swiss, entry.System);
    }

    [Fact]
    public void MarkVanished_CountsMissThenRemoves_OnlyEntriesWithNumber()
    {
        var gone = new TournamentDirectoryEntry { PublicId = "2", ChessResultsId = "2", MissedSweeps = 1 };
        var fresh = new TournamentDirectoryEntry { PublicId = "3", ChessResultsId = "3" };
        var external = new TournamentDirectoryEntry { PublicId = "x-1", ChessResultsId = null };
        var seen = new TournamentDirectoryEntry { PublicId = "1", ChessResultsId = "1", MissedSweeps = 1 };

        var removed = DirectorySweepMerge.MarkVanished([Row("1")], [gone, fresh, external, seen], Now,
            truncated: false, missedSweepsUntilRemoved: 2);

        Assert.Equal([gone], removed);
        Assert.Equal(Now, gone.RemovedAt);
        Assert.Equal(1, fresh.MissedSweeps);
        Assert.Null(fresh.RemovedAt);
        Assert.Equal(0, external.MissedSweeps);
        Assert.Equal(1, seen.MissedSweeps);   // geliefert: der Zaehler setzt der Abgleich zurueck, nicht MarkVanished
    }

    [Fact]
    public void MarkVanished_OtherSourceWithinSevenDays_HoldsEntry_OlderSightingDoesNot()
    {
        TournamentDirectoryEntry WithCzSighting(string id, int daysAgo) => new()
        {
            PublicId = id, ChessResultsId = id, MissedSweeps = 1,
            Sources =
            [
                new TournamentDirectorySource
                {
                    Kind = DirectorySourceKind.ChessResults, ExternalId = id,
                    FirstSeenAt = Now.AddDays(-30), LastSeenAt = Now.AddDays(-3),
                },
                new TournamentDirectorySource
                {
                    Kind = DirectorySourceKind.CzechChessFederation, ExternalId = "cz-" + id,
                    FirstSeenAt = Now.AddDays(-30), LastSeenAt = Now.AddDays(-daysAgo),
                },
            ],
        };
        var held = WithCzSighting("991511", daysAgo: 2);
        var stale = WithCzSighting("991512", daysAgo: 10);

        var removed = DirectorySweepMerge.MarkVanished([], [held, stale], Now,
            truncated: false, missedSweepsUntilRemoved: 2, out var heldCount);

        Assert.Equal([stale], removed);
        Assert.Equal(1, heldCount);
        Assert.Null(held.RemovedAt);
        Assert.Equal(2, held.MissedSweeps);
        Assert.Equal(Now, stale.RemovedAt);
    }

    [Fact]
    public void MarkVanished_TruncatedOrWithinCooldown_CountsNothing()
    {
        var a = new TournamentDirectoryEntry { PublicId = "2", ChessResultsId = "2" };
        Assert.Empty(DirectorySweepMerge.MarkVanished([], [a], Now, truncated: true, missedSweepsUntilRemoved: 1));
        Assert.Equal(0, a.MissedSweeps);

        var b = new TournamentDirectoryEntry { PublicId = "3", ChessResultsId = "3", LastMissAt = Now.AddHours(-1) };
        Assert.Empty(DirectorySweepMerge.MarkVanished([], [b], Now, truncated: false, missedSweepsUntilRemoved: 1));
        Assert.Equal(0, b.MissedSweeps);
    }

    private static JsonElement Rows(params string[] ids) => JsonDocument.Parse(JsonSerializer.Serialize(
        ids.Select(id => new { chessResultsId = id, name = "T" + id }))).RootElement;

    [Fact]
    public async Task ArtPasses_AllFour_MapsEachIdToItsArt()
    {
        var paths = new List<string>();
        var map = await DirectoryArtPasses.FetchMapAsync((path, _) =>
        {
            paths.Add(path);
            return Task.FromResult(path.EndsWith("&art=2") ? Rows("10") : path.EndsWith("&art=0") ? Rows("11") : Rows());
        }, NullLogger.Instance, "AUT", new DateOnly(2026, 9, 26), new DateOnly(2028, 4, 26), 2000, default);

        Assert.NotNull(map);
        Assert.Equal((TournamentKind.Team, TournamentSystem.RoundRobin), map!["10"]);
        Assert.Equal((TournamentKind.Individual, TournamentSystem.Swiss), map["11"]);
        Assert.Equal(4, paths.Count);
        Assert.Equal("/api/tournament-search?fed=AUT&from=2026-09-26&to=2028-04-26&maxRows=2000&art=0", paths[0]);
    }

    [Fact]
    public async Task ArtPasses_OnePassFailsOrTruncated_ReturnsNull()
    {
        Assert.Null(await DirectoryArtPasses.FetchMapAsync((path, _) => path.EndsWith("&art=3")
                ? throw new HttpRequestException("weg") : Task.FromResult(Rows()),
            NullLogger.Instance, "AUT", default, default, 2000, default));
        Assert.Null(await DirectoryArtPasses.FetchMapAsync((_, _) => Task.FromResult(Rows("1", "2")),
            NullLogger.Instance, "AUT", default, default, 2, default));
    }

    /// <summary>Stellt die Suche nach: je Kennung ihr Enddatum, gefiltert auf das Fenster der Abfrage (beide Tage
    /// eingeschlossen) und bei <paramref name="cap"/> Zeilen abgeschnitten — wie chess-results.</summary>
    private static JsonElement Search(DateOnly from, DateOnly to, int cap, params (string Id, DateOnly End)[] all) =>
        Rows(all.Where(t => t.End >= from && t.End <= to).Select(t => t.Id).Take(cap).ToArray());

    private static readonly DateOnly Day = new(2026, 9, 1);

    [Fact]
    public async Task Windows_BelowTheLimit_FetchesOnce()
    {
        var result = await DirectorySearchWindows.FetchAsync(
            (f, t) => Task.FromResult(Search(f, t, 3, ("1", Day), ("2", Day))), Day, Day.AddDays(500), 3);

        Assert.Equal((1, false, 2), (result.Fetches, result.Truncated, result.Rows.Count));
    }

    [Fact]
    public async Task Windows_AtTheLimit_SplitsTheDates_AndFindsEveryTournamentOnce()
    {
        var all = Enumerable.Range(0, 10).Select(i => ($"t{i}", Day.AddDays(i * 11))).ToArray();
        var windows = new List<(DateOnly From, DateOnly To)>();
        var result = await DirectorySearchWindows.FetchAsync((f, t) =>
        {
            windows.Add((f, t));
            return Task.FromResult(Search(f, t, 4, all));
        }, Day, Day.AddDays(99), 4);

        Assert.False(result.Truncated);
        Assert.Equal(windows.Count, result.Fetches);
        Assert.Equal(all.Select(t => t.Item1).Order(), result.Rows.Select(r => r.ChessResultsId).Order());
        Assert.Equal((Day, Day.AddDays(49)), windows[1]);
        Assert.Equal((Day.AddDays(49), Day.AddDays(99)), windows[2]);
    }

    [Fact]
    public async Task Windows_OneDayOverTheLimit_StaysTruncated()
    {
        var windows = new List<(DateOnly, DateOnly)>();
        var result = await DirectorySearchWindows.FetchAsync((f, t) =>
        {
            windows.Add((f, t));
            return Task.FromResult(Search(f, t, 2, ("1", Day), ("2", Day), ("3", Day), ("4", Day.AddDays(1))));
        }, Day, Day.AddDays(1), 2);

        Assert.True(result.Truncated);
        Assert.Equal([(Day, Day.AddDays(1)), (Day, Day), (Day.AddDays(1), Day.AddDays(1))], windows);
        Assert.Equal(["1", "2", "4"], result.Rows.Select(r => r.ChessResultsId));
    }

    [Fact]
    public async Task Windows_SourceIgnoresTheDates_StopsAtTheFetchLimit()
    {
        var result = await DirectorySearchWindows.FetchAsync((_, _) => Task.FromResult(Rows("1", "2")), Day, Day.AddDays(570), 2);

        Assert.True(result.Truncated);
        Assert.InRange(result.Fetches, 2, DirectorySearchWindows.MaxFetches);
    }

    [Fact]
    public async Task Windows_UnreadableRowAtTheLimit_StillCountsAsDelivered()
    {
        // Zwei Zeilen geliefert, eine ohne Namen: die Liste IST abgeschnitten.
        var json = JsonDocument.Parse("""[{"chessResultsId":"1","name":"A"},{"chessResultsId":"2"}]""").RootElement;
        var result = await DirectorySearchWindows.FetchAsync((_, _) => Task.FromResult(json), Day, Day, 2);

        Assert.True(result.Truncated);
        Assert.Single(result.Rows);
    }

    [Fact]
    public async Task ArtPasses_AtTheLimit_SplitsAndMapsEverything()
    {
        var all = Enumerable.Range(0, 6).Select(i => ($"t{i}", Day.AddDays(i * 10))).ToArray();
        var map = await DirectoryArtPasses.FetchMapAsync((path, _) =>
        {
            var query = System.Web.HttpUtility.ParseQueryString(path[path.IndexOf('?')..]);
            return Task.FromResult(query["art"] == "3"
                ? Search(DateOnly.Parse(query["from"]!), DateOnly.Parse(query["to"]!), 3, all) : Rows());
        }, NullLogger.Instance, "IND", Day, Day.AddDays(60), 3, default);

        Assert.NotNull(map);
        Assert.Equal(6, map!.Count);
        Assert.All(map.Values, v => Assert.Equal((TournamentKind.Team, TournamentSystem.Swiss), v));
    }
}
