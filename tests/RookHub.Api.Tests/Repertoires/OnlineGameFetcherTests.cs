using System.Net;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.Services.Repertoires;
using static RookHub.Api.Services.Repertoires.OnlineGameFetcher;

namespace RookHub.Api.Tests.Repertoires;

/// <summary>Partien von Lichess und chess.com für „Partien prüfen“, mit nachgestellten Antworten.</summary>
public class OnlineGameFetcherTests
{
    private static readonly HashSet<string> Speeds = ["blitz", "rapid", "daily"];
    private static readonly DateOnly Today = DateOnly.FromDateTime(DateTime.UtcNow);

    private static OnlineGameFetcher Fetcher(HttpMessageHandler handler) =>
        new(new HttpClient(handler), new MemoryCache(new MemoryCacheOptions()), new TestLogger<OnlineGameFetcher>());

    private static string LichessGame(string id, string white, string black, string extra = "") =>
        $$$$"""{"id":"{{{{id}}}}","variant":"standard","speed":"rapid","createdAt":1798000000000,"players":{"white":{"user":{"name":"{{{{white}}}}"}},"black":{"user":{"name":"{{{{black}}}}"}}},"winner":"white","moves":"e4 e5 Nf3"{{{{extra}}}}}""";

    private static string ChessComGame(int id, long end, string speed = "blitz", string rules = "chess", string white = "Ich", string? url = null) =>
        $$$"""{"url":"{{{url ?? $"https://www.chess.com/game/live/{id}"}}}","rules":"{{{rules}}}","time_class":"{{{speed}}}","end_time":{{{end}}},"white":{"username":"{{{white}}}"},"black":{"username":"Gast"},"pgn":"[Event \"Live\"]\n[Result \"0-1\"]\n\n1. e4 {[%clk 0:03:00]} 1... c5 0-1"}""";

    private static long Unix(DateOnly day, int hour = 12) => new DateTimeOffset(day.ToDateTime(new TimeOnly(hour, 0)), TimeSpan.Zero).ToUnixTimeSeconds();
    private static string Month(DateOnly d) => $"/games/{d.Year}/{d.Month:D2}";

    [Fact]
    public async Task Lichess_ReadsGames_AndAsksOnlyForWhatIsNeeded()
    {
        var handler = new RoutingHttpMessageHandler().Map("/api/games/user/", LichessGame("abcd1234", "Ich", "Gast") + "\n"
            + LichessGame("efgh5678", "Gast", "ICH") + "\n" + LichessGame("ijkl9012", "Fremd", "Gast") + "\n");

        var r = await Fetcher(handler).FetchAsync(Lichess, " Ich ", new DateOnly(2026, 12, 1), Speeds, CancellationToken.None);

        Assert.Equal((Status.Ok, false), (r.Status, r.Truncated));
        Assert.Equal(new[] { ("abcd1234", 'w'), ("efgh5678", 'b') }, r.Games.Select(g => (g.Id, g.Color)));
        Assert.Equal(("https://lichess.org/abcd1234", "1-0", "e4 e5 Nf3"), (r.Games[0].Url, r.Games[0].Result, r.Games[0].Pgn));
        Assert.Equal("/api/games/user/ich?since=1796083200000&perfType=blitz,rapid,correspondence&max=200&finished=true", handler.Requests.Single().Path);
    }

    [Theory]
    [InlineData(Lichess)]
    [InlineData(ChessCom)]
    public async Task OnlyUnknownSpeed_AsksNobody(string platform)
    {
        var handler = new RoutingHttpMessageHandler();

        Assert.Empty((await Fetcher(handler).FetchAsync(platform, "ich", Today, new HashSet<string> { "unknown" }, CancellationToken.None)).Games);
        Assert.Equal(0, handler.Total);
    }

    [Fact]
    public async Task Lichess_FullPage_IsMarkedAsTruncated()
    {
        var handler = new RoutingHttpMessageHandler().Map("/api/games/user/",
            string.Join('\n', Enumerable.Range(0, MaxGames).Select(i => LichessGame($"g{i:D7}", "ich", "x"))));

        Assert.True((await Fetcher(handler).FetchAsync(Lichess, "ich", Today, Speeds, CancellationToken.None)).Truncated);
    }

    [Fact]
    public async Task ChessCom_FiltersVariantSpeedDateAndForeignLinks()
    {
        var from = Today.AddDays(-1);
        var games = string.Join(',', ChessComGame(1, Unix(from.AddDays(-1))), ChessComGame(2, Unix(from)), ChessComGame(3, Unix(from), "bullet"),
            ChessComGame(4, Unix(from), rules: "chess960"), ChessComGame(5, Unix(from), url: "javascript:alert(1)"),
            ChessComGame(6, Unix(from), url: "https://chess.com.example.org/game/6"), ChessComGame(7, Unix(from, 13)));
        // Am Monatsersten liegt „gestern“ im Vormonat; dieselben Partien in beiden Archiven zählen dann doppelt.
        var handler = new RoutingHttpMessageHandler("""{"games":[]}""").Map(Month(Today), $$"""{"games":[{{games}}]}""");

        var r = await Fetcher(handler).FetchAsync(ChessCom, "ICH", from, Speeds, CancellationToken.None);

        Assert.Equal(new[] { "7", "2" }, r.Games.Select(g => g.Id));
        Assert.Equal(("Ich", "Gast", "0-1", 'w'), (r.Games[0].White, r.Games[0].Black, r.Games[0].Result, r.Games[0].Color));
    }

    [Fact]
    public async Task ChessCom_ReadsAtMostTwelveMonths()
    {
        var handler = new RoutingHttpMessageHandler("""{"games":[]}""");

        var r = await Fetcher(handler).FetchAsync(ChessCom, "ich", Today.AddYears(-3), Speeds, CancellationToken.None);

        Assert.Equal(MaxMonths, handler.Total);
        Assert.True(r.Truncated);
    }

    [Fact]
    public async Task ChessCom_StopsAtTheLimit_NewestFirst()
    {
        var games = string.Join(',', Enumerable.Range(0, MaxGames + 5).Select(i => ChessComGame(i, Unix(Today, 0) + i)));
        var handler = new RoutingHttpMessageHandler().Map(Month(Today), $$"""{"games":[{{games}}]}""");

        var r = await Fetcher(handler).FetchAsync(ChessCom, "ich", Today, Speeds, CancellationToken.None);

        Assert.Equal((MaxGames, true, "204"), (r.Games.Count, r.Truncated, r.Games[0].Id));
    }

    [Fact]
    public async Task ChessCom_MonthWithoutGames_IsNotAMissingAccount()
    {
        var known = new RoutingHttpMessageHandler().Map("/games/", "{}", HttpStatusCode.NotFound);
        var unknown = new RoutingHttpMessageHandler().Map("/pub/player/", "{}", HttpStatusCode.NotFound);

        Assert.Equal(Status.Ok, (await Fetcher(known).FetchAsync(ChessCom, "ich", Today, Speeds, CancellationToken.None)).Status);
        Assert.Equal(Status.NotFound, (await Fetcher(unknown).FetchAsync(ChessCom, "ich", Today, Speeds, CancellationToken.None)).Status);
    }

    [Theory]
    [InlineData(HttpStatusCode.NotFound, Status.NotFound)]
    [InlineData(HttpStatusCode.TooManyRequests, Status.Limited)]
    [InlineData(HttpStatusCode.BadGateway, Status.Failed)]
    [InlineData(HttpStatusCode.OK, Status.Failed)]   // unlesbare Antwort
    public async Task Failure_IsReported_AndNotKept(HttpStatusCode code, Status expected)
    {
        var handler = new RoutingHttpMessageHandler().Map("/", "<html>", code);
        var fetcher = Fetcher(handler);

        Assert.Equal(expected, (await fetcher.FetchAsync(Lichess, "ich", Today, Speeds, CancellationToken.None)).Status);
        await fetcher.FetchAsync(Lichess, "ich", Today, Speeds, CancellationToken.None);
        // Nach einer Sperre wartet der Server, statt gleich wieder zu fragen.
        Assert.Equal(expected == Status.Limited ? 1 : 2, handler.Total);
    }

    [Fact]
    public async Task SameRequest_IsAnsweredFromMemory()
    {
        var handler = new RoutingHttpMessageHandler().Map("/api/games/user/", LichessGame("abcd1234", "ich", "x"));
        var fetcher = Fetcher(handler);

        await fetcher.FetchAsync(Lichess, "ich", Today, Speeds, CancellationToken.None);
        await fetcher.FetchAsync(Lichess, "Ich", Today, Speeds, CancellationToken.None);
        Assert.Equal(1, handler.Total);
        await fetcher.FetchAsync(Lichess, "ich", Today, new HashSet<string> { "blitz" }, CancellationToken.None);
        Assert.Equal(2, handler.Total);
    }
}
