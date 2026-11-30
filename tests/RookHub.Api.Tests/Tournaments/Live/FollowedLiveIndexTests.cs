using System.Security.Claims;
using System.Text;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Controllers.Tournaments;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Tournaments;
using RookHub.Api.Services.Tournaments.Live;

namespace RookHub.Api.Tests.Tournaments.Live;

/// <summary>
/// Live-Bretter verfolgter Spieler (1.066.0, Wunsch 2026-11-30: „ich folge Sindarov und sehe die WM-Partie nirgends“): Lesen der
/// Lichess-Antworten (echte Form, gemessen 30.11.2026), Aufbau des gemeinsamen Index (nur laufende Runden, Gruppen, Cache,
/// Drosselung), Abgleich FIDE-ID vor Name, Grenzen eines Stroms und die beiden Endpunkte.
/// </summary>
public class FollowedLiveIndexTests : IDisposable
{
    private const string WmTour = "qfkdt8mn";
    private const string WmRound = "b0ACq4LF";
    private const string WmGame = "q6Dz7E8d";
    private const string SindarovFide = "14205483";
    private const int UserId = 990301;

    /// <summary>Ausschnitt aus <c>/api/broadcast/top</c> vom 30.11.2026: WM läuft, London (Gruppe) läuft, ein Open noch nicht.</summary>
    private const string TopJson = """
        {"active":[
          {"tour":{"id":"qfkdt8mn","name":"FIDE World Chess Championship 2026","slug":"fide-world-chess-championship-2026","tier":5,"dates":[1795528800000,1796997600000]},
           "round":{"id":"b0ACq4LF","name":"Game 6","slug":"game-6","ongoing":true,"startsAt":1796047200000,"url":"https://lichess.org/broadcast/fide-world-chess-championship-2026/game-6/b0ACq4LF"}},
          {"tour":{"id":"y4zMp0Kj","name":"London Chess Classic 2026 | Pro Biz Cup"},
           "round":{"id":"nh2wGeBS","name":"Round 3","ongoing":true},"group":"London Chess Classic 2026"},
          {"tour":{"id":"YWNPDkS6","name":"5th International President Cup"},"round":{"id":"rS4axQgq","name":"Round 4"}}
        ],"upcoming":[],"past":{"currentPageResults":[]}}
        """;

    /// <summary><c>/api/broadcast/-/-/b0ACq4LF</c> vom 30.11.2026 (gekürzt).</summary>
    private const string WmRoundJson = """
        {"round":{"id":"b0ACq4LF","name":"Game 6","slug":"game-6","ongoing":true},
         "tour":{"id":"qfkdt8mn","name":"FIDE World Chess Championship 2026"},
         "games":[{"id":"q6Dz7E8d","name":"Gukesh D - Sindarov, Javokhir","fen":"r1bq2k1/pp2p1bp/1nn2rp1/3p4/8/2N1BNQ1/PPP2PPP/2KR1B1R b - - 1 13",
           "players":[{"name":"Gukesh D","title":"GM","rating":2710,"fideId":46616543,"fed":"IND","clock":489100},
                      {"name":"Sindarov, Javokhir","title":"GM","rating":2782,"fideId":14205483,"fed":"UZB","clock":597900}],
           "lastMove":"d2e3","thinkTime":454,"status":"*"}]}
        """;

    private readonly FakeLichessLiveSource _src = new();
    private readonly MemoryCache _cache = new(new MemoryCacheOptions());
    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
    private DateTime _now = new(2026, 11, 30, 15, 0, 0, DateTimeKind.Utc);

    public FollowedLiveIndexTests()
    {
        _src.Top = TopJson;
        _src.ToursOfRound[WmRound] = WmRoundJson;
        _src.ToursOfRound["nh2wGeBS"] = """{"games":[{"id":"LoNd0001","players":[{"name":"A","fideId":990401},{"name":"B","fideId":0}],"status":"1-0"}]}""";
        // Gruppe: /top zeigt nur den Pro Biz Cup — die Masters laufen auch.
        _src.Tours["y4zMp0Kj"] = """{"tour":{"id":"y4zMp0Kj","name":"Pro Biz Cup"},"rounds":[],"group":{"name":"London Chess Classic 2026","tours":[{"id":"wCiCBmw1","name":"Masters","live":true},{"id":"y4zMp0Kj","name":"Pro Biz Cup","live":true},{"id":"E3UBW87f","name":"Challengers","live":false}]}}""";
        _src.Tours["wCiCBmw1"] = """{"tour":{"id":"wCiCBmw1","name":"London Chess Classic 2026 | Masters"},"rounds":[{"id":"MaStR001","name":"Round 1","finished":true},{"id":"MaStR002","name":"Round 2","ongoing":true}]}""";
        _src.ToursOfRound["MaStR002"] = """{"games":[{"id":"MaStG001","players":[{"name":"Adams, Michael","fideId":400041},{"name":"Sindarov, Javokhir","fideId":990999}],"status":"*"}]}""";
    }

    public void Dispose()
    {
        _db.Dispose();
        _cache.Dispose();
    }

    private BroadcastFinder Finder() => new(_src, _cache, NullLogger<BroadcastFinder>.Instance) { Pause = TimeSpan.Zero };

    private FollowedLiveIndex Index(BroadcastFinder? finder = null) =>
        new(_src, finder ?? Finder(), _cache, NullLogger<FollowedLiveIndex>.Instance) { Pause = TimeSpan.Zero, Clock = () => _now };

    private static AutoSubscriptionService.FavoriteCandidate Sindarov(string? fide = SindarovFide) => new("Sindarov", "Javokhir", fide);

    // ── Lichess lesen ───────────────────────────────────────────────────────────────────────────────────────────────

    [Fact]
    public void ParseTopActive_RealShape_RoundOngoingAndGroup()
    {
        var a = LichessBroadcasts.ParseTopActive(TopJson);
        Assert.Equal(3, a.Count);
        Assert.Equal((WmTour, "FIDE World Chess Championship 2026", WmRound, "Game 6", true, (string?)null),
            (a[0].TourId, a[0].TourName, a[0].RoundId, a[0].RoundName, a[0].Ongoing, a[0].Group));
        Assert.Equal("London Chess Classic 2026", a[1].Group);
        Assert.False(a[2].Ongoing);
    }

    [Fact]
    public void ParseRoundGames_FideIdsAsNumbers_ZeroIsNone()
    {
        var g = Assert.Single(LichessBroadcasts.ParseRoundGames(WmRoundJson));
        Assert.Equal((WmGame, "Gukesh D", "46616543", "Sindarov, Javokhir", SindarovFide, 2782, "*"),
            (g.Id, g.White.Name, g.White.FideId, g.Black.Name, g.Black.FideId, g.Black.Rating, g.Status));
        var london = Assert.Single(LichessBroadcasts.ParseRoundGames(_src.ToursOfRound["nh2wGeBS"]!));
        Assert.Null(london.Black.FideId);
    }

    [Fact]
    public void ParseLiveGroupTours_OnlyLiveOthers() =>
        Assert.Equal(["wCiCBmw1"], LichessBroadcasts.ParseLiveGroupTours(_src.Tours["y4zMp0Kj"]!));

    // ── Index ───────────────────────────────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task Build_OnlyOngoingRounds_PlusLiveGroupTours()
    {
        var games = await Index().BuildAsync(default);
        Assert.Equal([WmRound, "nh2wGeBS", "MaStR002"], games.Select(g => g.RoundId).Distinct());
        Assert.Equal(3, _src.TourOfRoundCalls);                        // Runde 4 des Opens (nicht laufend) nicht gefragt
        var wm = games.Single(g => g.GameId == WmGame);
        Assert.Equal(("FIDE World Chess Championship 2026", "Game 6"), (wm.TourName, wm.RoundName));
        Assert.Equal("https://lichess.org/broadcast/-/-/b0ACq4LF/q6Dz7E8d", wm.Url);
        Assert.Equal("London Chess Classic 2026 | Masters", games.Single(g => g.GameId == "MaStG001").TourName);
    }

    [Fact]
    public async Task Get_CachedForRefreshInterval_TopSharedWithFinder()
    {
        var finder = Finder();
        var index = Index(finder);
        Assert.NotEmpty(await index.GetAsync(default));
        Assert.NotEmpty(await index.GetAsync(default));
        Assert.Equal(1, index.Refreshes);
        Assert.Equal(1, _src.TopCalls);
        await finder.TopJsonAsync(default);                           // der Finder nutzt denselben /top-Abruf
        Assert.Equal(1, _src.TopCalls);

        _now += FollowedLiveIndex.RefreshEvery;
        await index.GetAsync(default);
        await WaitIdle(index);
        Assert.Equal(2, index.Refreshes);
        Assert.Equal(3, _src.TourOfRoundCalls);                        // Runden noch im Cache (RoundTtl) — kein neuer Abruf
    }

    [Fact]
    public async Task Get_RateLimited_KeepsOldIndex_AndPauses()
    {
        var index = Index();
        var first = await index.GetAsync(default);
        Assert.Contains(first, g => g.GameId == WmGame);
        _cache.Remove("followed-live-round:" + WmRound);
        _cache.Remove("live-find-top-json");
        _src.TourOfRoundRateLimited = true;
        _now += FollowedLiveIndex.RefreshEvery;
        await index.GetAsync(default);
        await WaitIdle(index);
        Assert.Contains(await index.GetAsync(default), g => g.GameId == WmGame);   // alter Stand bleibt
        var refreshes = index.Refreshes;
        _now += FollowedLiveIndex.RefreshEvery;                         // nach 3 min: Pause (5 min) läuft noch
        await index.GetAsync(default);
        Assert.Equal(refreshes, index.Refreshes);
        _now += FollowedLiveIndex.RateLimitPause;
        await index.GetAsync(default);
        Assert.Equal(refreshes + 1, index.Refreshes);
    }

    private static async Task WaitIdle(FollowedLiveIndex index)
    {
        // Das Auffrischen läuft im Hintergrund — ein weiterer Aufruf mit Uhr in Ruhe zeigt, ob es fertig ist.
        for (var i = 0; i < 200; i++)
        {
            var field = typeof(FollowedLiveIndex).GetField("_running", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!;
            if (field.GetValue(index) is null) return;
            await Task.Delay(10);
        }
    }

    // ── Abgleich ────────────────────────────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task Match_SindarovByFide_WmGameFound_FollowedIsBlack()
    {
        var games = await Index().BuildAsync(default);
        var r = FollowedLiveIndex.Match(games, [Sindarov()]);
        var g = Assert.Single(r.Games);                                // Masters-Namensvetter (andere FIDE-ID) zählt nicht
        Assert.Equal((WmRound, WmGame, "Gukesh D", "Sindarov, Javokhir", true), (g.RoundId, g.GameId, g.White, g.Black, g.FollowedIsBlack));
        Assert.Equal(["Sindarov, Javokhir"], g.Followed);
        Assert.Equal(0, r.More);
    }

    [Fact]
    public async Task Match_WithoutFide_NameFallback()
    {
        var games = await Index().BuildAsync(default);
        var r = FollowedLiveIndex.Match(games, [Sindarov(fide: null)]);
        Assert.Equal([WmGame, "MaStG001"], r.Games.Select(g => g.GameId));
        Assert.Empty(FollowedLiveIndex.Match(games, [new("Sindarovic", "Javokhir", null)]).Games);
    }

    [Fact]
    public void Match_CappedToOneStream_RestCountsAsMore()
    {
        var games = Enumerable.Range(0, 6).SelectMany(r => Enumerable.Range(0, 4).Select(i =>
            new IndexedLiveGame($"Round00{r}", $"Game00{r}{i}", "T", "R",
                new("Sindarov, Javokhir", SindarovFide, "GM", 2782), new($"Gegner {i}", $"99050{i}", null, null), "*"))).ToList();
        var r = FollowedLiveIndex.Match(games, [Sindarov()]);
        Assert.Equal(ExternalRoundRegistry.MaxBoardsPerStream, r.Games.Count);
        Assert.True(r.Games.Select(g => g.RoundId).Distinct().Count() <= ExternalRoundRegistry.MaxRoundsPerStream);
        Assert.Equal(24 - ExternalRoundRegistry.MaxBoardsPerStream, r.More);
    }

    // ── Endpunkte ───────────────────────────────────────────────────────────────────────────────────────────────────

    private LiveBoardsController Controller(HttpContext ctx) =>
        new(new TournamentLiveService(_db, null!, Finder(), _src, _cache, NullLogger<TournamentLiveService>.Instance))
        { ControllerContext = new ControllerContext { HttpContext = ctx } };

    private static DefaultHttpContext UserCtx() => new()
    {
        User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, UserId.ToString())], "Test")),
    };

    [Fact]
    public async Task Followed_TrackedSindarov_ReturnsWmGame()
    {
        _db.TrackedPlayers.Add(new TrackedPlayer { UserId = UserId, PlayerKey = "fide:" + SindarovFide, DisplayName = "Sindarov, Javokhir",
            LastName = "Sindarov", FirstName = "Javokhir", FideId = SindarovFide });
        await _db.SaveChangesAsync();
        var ok = Assert.IsType<OkObjectResult>(await Controller(UserCtx()).Followed(_db, Index()));
        var r = Assert.IsType<FollowedLiveResponse>(ok.Value);
        Assert.Equal(WmGame, Assert.Single(r.Games).GameId);
    }

    [Fact]
    public async Task Followed_NobodyFollowed_NoLichessCall()
    {
        var ok = Assert.IsType<OkObjectResult>(await Controller(UserCtx()).Followed(_db, Index()));
        Assert.Empty(Assert.IsType<FollowedLiveResponse>(ok.Value).Games);
        Assert.Equal(0, _src.TopCalls);
    }

    [Fact]
    public async Task ExternalBoardsStream_OnlyExtBoards_ThroughHub_FreesSlot()
    {
        _src.ToursOfRound[WmRound] = WmRoundJson;
        _src.RoundPgn[WmRound] = LivePgn.Game(WmGame, "Gukesh D", "Sindarov, Javokhir", "1. e4 { [%clk 1:59:55] }")
                                 + LivePgn.Game("Other001", "X", "Y", "1. d4");
        var body = new RecordingStream();
        using var abort = new CancellationTokenSource();
        var ctx = new DefaultHttpContext { RequestAborted = abort.Token };
        ctx.Response.Body = body;
        await using var hub = new BroadcastLiveHub(_src, null, NullLogger<BroadcastLiveHub>.Instance);
        var reg = new ExternalRoundRegistry(_src, _cache, NullLogger<ExternalRoundRegistry>.Instance);
        var run = Controller(ctx).ExternalBoardsStream($"{WmRound}.{WmGame}", false, hub, new SseConnectionLimiter(), reg);
        for (var i = 0; i < 250 && !body.Text.Contains("event: ext-snapshot"); i++) await Task.Delay(20);
        Assert.Equal(1, reg.WatchedRounds);
        abort.Cancel();
        await run;

        Assert.DoesNotContain("event: snapshot", body.Text);
        var ext = body.Text[body.Text.IndexOf("event: ext-snapshot", StringComparison.Ordinal)..];
        Assert.Contains($"\"id\":\"{WmGame}\"", ext);
        Assert.DoesNotContain("Other001", ext);
        Assert.Equal(0, reg.WatchedRounds);
        Assert.Equal(0, hub.Viewers(WmRound));
    }

    [Fact]
    public async Task ExternalBoardsStream_NoValidBoard_400()
    {
        var ctx = new DefaultHttpContext();
        ctx.Response.Body = new MemoryStream();
        await using var hub = new BroadcastLiveHub(_src, null, NullLogger<BroadcastLiveHub>.Instance);
        await Controller(ctx).ExternalBoardsStream("nonsense", false, hub, new SseConnectionLimiter(),
            new ExternalRoundRegistry(_src, _cache, NullLogger<ExternalRoundRegistry>.Instance));
        Assert.Equal(400, ctx.Response.StatusCode);
        Assert.Equal(0, _src.StreamsOpened);
    }

    private sealed class RecordingStream : MemoryStream
    {
        private readonly StringBuilder _sb = new();
        public string Text { get { lock (_sb) return _sb.ToString(); } }
        public override void Write(byte[] buffer, int offset, int count)
        {
            lock (_sb) _sb.Append(Encoding.UTF8.GetString(buffer, offset, count));
        }
        public override ValueTask WriteAsync(ReadOnlyMemory<byte> buffer, CancellationToken ct = default)
        {
            lock (_sb) _sb.Append(Encoding.UTF8.GetString(buffer.Span));
            return ValueTask.CompletedTask;
        }
        public override Task FlushAsync(CancellationToken ct) => Task.CompletedTask;
    }
}
