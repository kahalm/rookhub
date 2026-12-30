using System.Security.Claims;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Controllers.Tournaments;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Tournaments;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Social;
using RookHub.Api.Services.Tournaments;
using RookHub.Api.Services.Tournaments.Live;

namespace RookHub.Api.Tests.Tournaments.Live;

/// <summary>
/// Lichess-Übertragungen im Turnierverlauf (1.068.0, Wunsch 2026-11-30: „Sindarov spielt die WM, im Verlauf steht nichts“):
/// Lesen der Lichess-Antworten (echte Form, gemessen 30.11.2026), gemeinsamer Index aus /top + Ranglisten, Namenssuche mit
/// Bestätigung über die FIDE-ID, Speichern/Fortschreiben, die beiden Verlauf-Endpunkte und die Seite „Lichess-Übertragung live“.
/// </summary>
public class PlayerBroadcastTests : IDisposable
{
    private const string WmTour = "qfkdt8mn";
    private const string WmRound = "b0ACq4LF";
    private const string SindarovFide = "14205483";
    private const int UserId = 990311;
    private const int FriendId = 990312;
    private const int StrangerId = 990313;

    /// <summary>Ausschnitt aus <c>/api/broadcast/top</c> vom 30.11.2026: WM läuft (Game 6), London-Gruppe, ein fertiges Turnier.</summary>
    private const string TopJson = """
        {"active":[
          {"tour":{"id":"qfkdt8mn","name":"FIDE World Chess Championship 2026","info":{"players":"Gukesh Dommaraju vs Javokhir Sindarov"},"dates":[1795528800000,1796997600000]},
           "round":{"id":"b0ACq4LF","name":"Game 6","ongoing":true,"startsAt":1796047200000}},
          {"tour":{"id":"2E2GEqyC","name":"London Chess Classic 2026: Swiss","info":{"standings":"https://s2.chess-results.com/tnr1549254.aspx?lan=1&art=1"}},
           "round":{"id":"h8NfpVP1","name":"Round 5","ongoing":true},"group":"London Chess Classic 2026"}
        ],"upcoming":[],
        "past":{"currentPage":1,"currentPageResults":[
          {"tour":{"id":"GKNIiSLX","name":"Bulgarian Women's Individual Championship 2026","dates":[1795611600000,1796023800000],
                   "info":{"standings":"https://s2.chess-results.com/tnr1535818.aspx?art=1"}},
           "round":{"id":"9mD7sdMr","name":"Round 7","finished":true}}]}}
        """;

    /// <summary><c>/broadcast/qfkdt8mn/players</c> vom 30.11.2026 (gekürzt).</summary>
    private const string WmPlayers = """
        [{"name":"Sindarov, Javokhir","title":"GM","rating":2782,"fideId":14205483,"fed":"UZB","played":5,"score":3,"rank":1},
         {"name":"Gukesh D","title":"GM","rating":2710,"fideId":46616543,"fed":"IND","played":5,"score":2,"rank":2}]
        """;

    private readonly FakeLichessLiveSource _src = new();
    private readonly MemoryCache _cache = new(new MemoryCacheOptions());
    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
    private readonly DateTime _now = new(2026, 11, 30, 15, 0, 0, DateTimeKind.Utc);

    public PlayerBroadcastTests()
    {
        _src.Top = TopJson;
        _src.TourPlayers[WmTour] = WmPlayers;
        _src.TourPlayers["2E2GEqyC"] = """[{"name":"Adams, Michael","fideId":400041,"played":4,"score":3.5,"rank":2}]""";
        _src.TourPlayers["GKNIiSLX"] = """[{"name":"Someone","fideId":990777,"played":7,"score":5.5,"rank":1}]""";
        _src.Tours["2E2GEqyC"] = """{"tour":{"id":"2E2GEqyC","name":"Swiss"},"rounds":[],"group":{"tours":[{"id":"wCiCBmw1","live":true},{"id":"2E2GEqyC","live":true}]}}""";
        _src.Tours["wCiCBmw1"] = """{"tour":{"id":"wCiCBmw1","name":"London Chess Classic 2026 | Masters"},"rounds":[{"id":"MaStR001","name":"Round 1","finished":true},{"id":"MaStR002","name":"Round 2","ongoing":true}]}""";
        _src.TourPlayers["wCiCBmw1"] = """[{"name":"Sindarov, Javokhir","fideId":14205483,"played":1,"score":0.5,"rank":3}]""";
    }

    public void Dispose()
    {
        _db.Dispose();
        _cache.Dispose();
    }

    private BroadcastFinder Finder() => new(_src, _cache, NullLogger<BroadcastFinder>.Instance) { Pause = TimeSpan.Zero };

    private PlayerBroadcastIndex Index() =>
        new(_src, Finder(), _cache, NullLogger<PlayerBroadcastIndex>.Instance) { Pause = TimeSpan.Zero, Clock = () => _now };

    private PlayerBroadcastService Service(PlayerBroadcastIndex? index = null) =>
        new(_db, index ?? Index(), NullLogger<PlayerBroadcastService>.Instance) { Clock = () => _now };

    // ── Lichess lesen ───────────────────────────────────────────────────────────────────────────────────────────────

    [Fact]
    public void ParsePreviews_Top_ActiveUpcomingPast_WithRoundAndGroup()
    {
        var list = LichessBroadcasts.ParsePreviews(TopJson);
        Assert.Equal(["qfkdt8mn", "2E2GEqyC", "GKNIiSLX"], list.Select(p => p.Tour.Id));
        Assert.True(list[0].Active);
        Assert.Equal(WmRound, list[0].Round!.Id);
        Assert.True(list[0].Round!.Ongoing);
        Assert.Equal("London Chess Classic 2026", list[1].Group);
        Assert.False(list[2].Active);
        Assert.True(list[2].Round!.Finished);
        Assert.Equal(["1535818"], list[2].Tour.ChessResultsIds);
    }

    [Fact]
    public void ParsePreviews_Search_CurrentPageResults()
    {
        var list = LichessBroadcasts.ParsePreviews("""{"currentPage":1,"currentPageResults":[{"tour":{"id":"qfkdt8mn","name":"WM"},"round":{"id":"b0ACq4LF","name":"Game 6"}}],"nextPage":null}""");
        Assert.Equal(WmTour, Assert.Single(list).Tour.Id);
    }

    [Fact]
    public void ParseTourPlayers_ScoreRankPlayed_FideAsString()
    {
        var list = LichessBroadcasts.ParseTourPlayers(WmPlayers);
        var s = list[0];
        Assert.Equal(SindarovFide, s.FideId);
        Assert.Equal(3m, s.Score);
        Assert.Equal(5, s.Played);
        Assert.Equal(1, s.Rank);
        Assert.Equal(2782, s.Rating);
        Assert.Equal(3.5m, LichessBroadcasts.ParseTourPlayers("""[{"name":"A","fideId":1,"score":3.5}]""")[0].Score);
        Assert.Empty(LichessBroadcasts.ParseTourPlayers("""{"error":"x"}"""));
    }

    // ── Index ──────────────────────────────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task Build_FindsSindarov_InWmAndGroupTour_WithScore()
    {
        var map = await Index().BuildAsync(default);
        var hits = map[SindarovFide];
        var wm = Assert.Single(hits, h => h.TourId == WmTour);
        Assert.Equal(3m, wm.Score);
        Assert.Equal(5, wm.Played);
        Assert.Equal(1, wm.Rank);
        Assert.Equal(2, wm.PlayerCount);
        Assert.Equal(WmRound, wm.RoundId);
        Assert.True(wm.RoundOngoing);
        Assert.True(wm.IsLive(_now));
        // Gruppe: /top zeigt nur den Swiss — die Masters über den Turnier-Abruf, Runde = die laufende.
        var masters = Assert.Single(hits, h => h.TourId == "wCiCBmw1");
        Assert.Equal("MaStR002", masters.RoundId);
        Assert.True(masters.Active);
    }

    [Fact]
    public async Task Build_FinishedTourPlayers_CachedLong_LiveShort()
    {
        var index = Index();
        await index.BuildAsync(default);
        var calls = _src.TourPlayersCalls;
        await index.BuildAsync(default);
        Assert.Equal(calls, _src.TourPlayersCalls);              // alles im Cache
        Assert.True(_cache.TryGetValue("player-bc-players:GKNIiSLX", out _));
    }

    [Fact]
    public async Task GetAsync_FirstCall_WaitsForBuild_ThenNoRefreshWithinTenMinutes()
    {
        var index = Index();
        var (hits, _) = await index.GetAsync(SindarovFide, default);
        Assert.Contains(hits, h => h.TourId == WmTour);
        await index.GetAsync(SindarovFide, default);
        Assert.Equal(1, index.Refreshes);
        Assert.Empty((await index.GetAsync("1", default)).Hits);
    }

    [Fact]
    public async Task Search_ConfirmsByFideId_OnlyMatchingTours()
    {
        _src.Top = """{"active":[],"upcoming":[],"past":{"currentPageResults":[]}}""";
        _src.Searches["Sindarov"] = """
            {"currentPageResults":[
            {"tour":{"id":"qfkdt8mn","name":"FIDE World Chess Championship 2026"},"round":{"id":"b0ACq4LF","name":"Game 6","ongoing":true}},
            {"tour":{"id":"OtHeR001","name":"Sindarov Cup (other Sindarov)"},"round":{"id":"OtHeRr01","name":"Round 1","finished":true}}]}
            """;
        _src.TourPlayers["OtHeR001"] = """[{"name":"Sindarov, Someone","fideId":999999,"score":1}]""";
        var hits = await Index().SearchAsync(SindarovFide, "Sindarov", default);
        Assert.Equal(WmTour, Assert.Single(hits).TourId);
        await Index().SearchAsync(SindarovFide, "sindarov", default);
        Assert.Equal(1, _src.SearchCalls);                         // Suche je Name gecacht (Groß-/Kleinschreibung egal)
        Assert.Empty(await Index().SearchAsync(SindarovFide, "Li", default));
    }

    // ── Dienst ─────────────────────────────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task Service_SavesHits_AndMarksLive()
    {
        var r = await Service().GetAsync(SindarovFide, "Sindarov", default);
        Assert.Equal(SindarovFide, r.FideId);
        var wm = Assert.Single(r.Items, b => b.TourId == WmTour);
        Assert.True(wm.Live);
        Assert.True(wm.RoundOngoing);
        Assert.Equal(3m, wm.Points);
        Assert.Equal(5, wm.GamesPlayed);
        Assert.Equal("1/2", $"{wm.Rank}/{wm.PlayerCount}");
        Assert.Equal(WmRound, wm.RoundId);
        Assert.Equal(new DateOnly(2026, 11, 24), wm.StartDate);
        Assert.Equal(2, await _db.PlayerBroadcastResults.CountAsync(x => x.FideId == SindarovFide));
    }

    [Fact]
    public async Task Service_KeepsRowsAfterTourLeavesLichessLists_NotLiveAfterEnd()
    {
        await Service().GetAsync(SindarovFide, null, default);
        // Später: Lichess führt die WM nirgends mehr, nach dem letzten Tag.
        _cache.Compact(1.0);
        _src.Top = """{"active":[],"upcoming":[],"past":{"currentPageResults":[]}}""";
        var later = new PlayerBroadcastService(_db,
            new PlayerBroadcastIndex(_src, Finder(), _cache, NullLogger<PlayerBroadcastIndex>.Instance) { Pause = TimeSpan.Zero, Clock = () => _now.AddDays(30) },
            NullLogger<PlayerBroadcastService>.Instance) { Clock = () => _now.AddDays(30) };
        var r = await later.GetAsync(SindarovFide, null, default);
        var wm = Assert.Single(r.Items, b => b.TourId == WmTour);
        Assert.False(wm.Live);
        Assert.Equal(3m, wm.Points);
    }

    [Fact]
    public async Task Service_UpdatesScore_WhenLichessMoves()
    {
        await Service().GetAsync(SindarovFide, null, default);
        _cache.Compact(1.0);
        _src.TourPlayers[WmTour] = WmPlayers.Replace("\"played\":5,\"score\":3", "\"played\":6,\"score\":3.5");
        var r = await Service().GetAsync(SindarovFide, null, default);
        var wm = Assert.Single(r.Items, b => b.TourId == WmTour);
        Assert.Equal(3.5m, wm.Points);
        Assert.Equal(6, wm.GamesPlayed);
        Assert.Equal(1, await _db.PlayerBroadcastResults.CountAsync(x => x.TourId == WmTour));
    }

    [Fact]
    public async Task Service_RateLimited_ReturnsStoredWithoutError()
    {
        _db.PlayerBroadcastResults.Add(new PlayerBroadcastResult { FideId = SindarovFide, TourId = "OldTour1", TourName = "Old", UpdatedAt = _now });
        await _db.SaveChangesAsync();
        _src.RateLimited = true;
        _src.Top = null;
        var r = await Service().GetAsync(SindarovFide, "Sindarov", default);
        Assert.Equal("OldTour1", Assert.Single(r.Items).TourId);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("0")]
    [InlineData("12ab")]
    public async Task Service_WithoutFideId_NothingAndNoLichessCall(string? fide)
    {
        var r = await Service().GetAsync(fide, "Sindarov", default);
        Assert.Null(r.FideId);
        Assert.Empty(r.Items);
        Assert.Equal(0, _src.TopCalls);
        Assert.Equal(0, _src.SearchCalls);
    }

    [Fact]
    public void Apply_NoChange_ReportsFalse()
    {
        var hit = new PlayerBroadcastHit(WmTour, "WM", null, null, WmRound, "Game 6", true, true, 3, 5, 1, 2, 2782, ["1"]);
        var row = new PlayerBroadcastResult { Id = 1, FideId = SindarovFide, TourId = WmTour };
        Assert.True(PlayerBroadcastService.Apply(row, hit, _now));
        Assert.False(PlayerBroadcastService.Apply(row, hit, _now.AddMinutes(5)));
        Assert.Equal("1", row.ChessResultsIds);
    }

    // ── Verlauf-Endpunkte ──────────────────────────────────────────────────────────────────────────────────────────

    private TournamentHistoryController History(int userId)
    {
        var notifications = new NotificationService(_db);
        return new TournamentHistoryController(null!, new FriendService(_db, notifications), _db, Service())
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, userId.ToString())], "Test")),
                },
            },
        };
    }

    private async Task SeedUsersAsync()
    {
        foreach (var id in new[] { UserId, FriendId, StrangerId })
            _db.AppUsers.Add(new AppUser { Id = id, Username = "u" + id, Email = $"u{id}@x.test", PasswordHash = "x" });
        _db.UserProfiles.Add(new UserProfile { UserId = FriendId, LastName = "Sindarov", FideId = SindarovFide });
        _db.UserProfiles.Add(new UserProfile { UserId = StrangerId, LastName = "Sindarov", FideId = SindarovFide });
        _db.Friendships.Add(new Friendship { RequesterId = UserId, AddresseeId = FriendId, Status = FriendshipStatus.Accepted });
        await _db.SaveChangesAsync();
    }

    [Fact]
    public async Task TrackedBroadcasts_OwnEntry_ReturnsWm()
    {
        _db.TrackedPlayers.Add(new TrackedPlayer { Id = 77, UserId = UserId, PlayerKey = "fide:" + SindarovFide, DisplayName = "Sindarov",
            LastName = "Sindarov", FideId = SindarovFide });
        await _db.SaveChangesAsync();
        var ok = Assert.IsType<OkObjectResult>((await History(UserId).TrackedBroadcasts(77)).Result);
        var r = Assert.IsType<PlayerBroadcastsDto>(ok.Value);
        Assert.Contains(r.Items, b => b.TourId == WmTour && b.Live);
        Assert.IsType<NotFoundResult>((await History(UserId + 100).TrackedBroadcasts(77)).Result);
    }

    [Fact]
    public async Task Broadcasts_Friend_Ok_Stranger_Forbidden()
    {
        await SeedUsersAsync();
        var ok = Assert.IsType<OkObjectResult>((await History(UserId).Broadcasts(FriendId)).Result);
        Assert.Contains(Assert.IsType<PlayerBroadcastsDto>(ok.Value).Items, b => b.TourId == WmTour);
        Assert.IsType<ForbidResult>((await History(UserId).Broadcasts(StrangerId)).Result);
    }

    [Fact]
    public async Task Broadcasts_OwnWithoutProfile_EmptyNoLichess()
    {
        await SeedUsersAsync();
        var ok = Assert.IsType<OkObjectResult>((await History(UserId).Broadcasts()).Result);
        Assert.Null(Assert.IsType<PlayerBroadcastsDto>(ok.Value).FideId);
        Assert.Equal(0, _src.TopCalls);
    }

    // ── Seite „Lichess-Übertragung live“ ───────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task RoundPage_TourRoundsAndGames_Cached()
    {
        _src.ToursOfRound[WmRound] = """{"round":{"id":"b0ACq4LF","name":"Game 6","ongoing":true},"tour":{"id":"qfkdt8mn","name":"FIDE World Chess Championship 2026"},"games":[]}""";
        _src.Tours[WmTour] = """{"tour":{"id":"qfkdt8mn","name":"FIDE World Chess Championship 2026"},"rounds":[{"id":"ueVpeXxW","name":"Game 5","finished":true},{"id":"b0ACq4LF","name":"Game 6","ongoing":true},{"id":"OZYNuhhF","name":"Game 7"}]}""";
        _src.RoundPgn[WmRound] = LivePgn.Game("q6Dz7E8d", "Gukesh D", "Sindarov, Javokhir", "1. e4 { [%clk 1:59:00] }");
        var reg = new ExternalRoundRegistry(_src, _cache, NullLogger<ExternalRoundRegistry>.Instance);
        await using var hub = new BroadcastLiveHub(_src, null, NullLogger<BroadcastLiveHub>.Instance);
        var page = await reg.RoundPageAsync(WmRound, hub, default);
        Assert.NotNull(page);
        Assert.Equal(WmTour, page.TourId);
        Assert.Equal(["Game 5", "Game 6", "Game 7"], page.Rounds.Select(r => r.Name));
        Assert.True(page.Rounds[1].Ongoing);
        Assert.Equal("q6Dz7E8d", Assert.Single(page.Games).Id);
        await reg.RoundPageAsync(WmRound, hub, default);
        Assert.Equal(1, _src.TourOfRoundCalls);
        Assert.Null(await reg.RoundPageAsync("cc~x~y", hub, default));
        Assert.Null(await reg.RoundPageAsync("UnKnOwN1", hub, default));
    }

    [Fact]
    public async Task RoundPage_And_Lookup_CarryFideIdsPerGame()
    {
        _src.ToursOfRound[WmRound] = """{"tour":{"id":"qfkdt8mn","name":"Open"},"rounds":[{"id":"b0ACq4LF","name":"Round 6","ongoing":true}]}""";
        _src.Tours[WmTour] = _src.ToursOfRound[WmRound];
        _src.RoundPgn[WmRound] = LivePgn.Game("q6Dz7E8d", "Gukesh D", "Sindarov, Javokhir", "1. e4 { [%clk 1:59:00] }", whiteFide: "46616543", blackFide: "14205483")
                                 + LivePgn.Game("NoFide01", "A", "B", "1. d4");
        var reg = new ExternalRoundRegistry(_src, _cache, NullLogger<ExternalRoundRegistry>.Instance);
        await using var hub = new BroadcastLiveHub(_src, null, NullLogger<BroadcastLiveHub>.Instance);

        var page = await reg.RoundPageAsync(WmRound, hub, default);
        Assert.Equal([("46616543", "14205483"), (null, null)], page!.Games.Select(g => (g.WhiteFideId, g.BlackFideId)));
        var (view, _) = await reg.LookupAsync($"https://lichess.org/broadcast/x/y/{WmRound}", hub, default);
        Assert.Equal([("46616543", "14205483"), (null, null)], view!.Games.Select(g => (g.WhiteFideId, g.BlackFideId)));
        // Feldname im JSON = das, was die Seite liest
        Assert.Contains("\"whiteFideId\":\"46616543\"", System.Text.Json.JsonSerializer.Serialize(page.Games[0], LiveBoardsController.Json));
    }

    [Fact]
    public async Task LichessRound_Endpoint_BadIdAndNotFound()
    {
        var reg = new ExternalRoundRegistry(_src, _cache, NullLogger<ExternalRoundRegistry>.Instance);
        await using var hub = new BroadcastLiveHub(_src, null, NullLogger<BroadcastLiveHub>.Instance);
        var c = new LiveBoardsController(null!);
        Assert.IsType<BadRequestObjectResult>(await c.LichessRound("bad", reg, hub));
        Assert.IsType<NotFoundObjectResult>(await c.LichessRound("UnKnOwN1", reg, hub));
    }

    // UI-Sweep 2026-12-13 (d13-t-live-lichess-429-als-nicht-gefunden): die Runde gibt es, Lichess drosselte nur — die Seite meldete
    // „nicht gefunden“ und fragte nie wieder nach.
    [Theory]
    [InlineData("429")]
    [InlineData("502")]
    [InlineData("timeout")]
    public async Task LichessRound_LichessBusy_503_NotCached(string kind)
    {
        Exception error = kind switch
        {
            "429" => new LichessRateLimitedException(),
            "502" => new HttpRequestException("502"),
            _ => new TaskCanceledException("timeout"),
        };
        _src.ToursOfRound[WmRound] = $$"""{"round":{"id":"{{WmRound}}","name":"Game 6","ongoing":true},"tour":{"id":"{{WmTour}}","name":"WM"},"games":[]}""";
        _src.TourOfRoundError = error;
        var reg = new ExternalRoundRegistry(_src, _cache, NullLogger<ExternalRoundRegistry>.Instance);
        await using var hub = new BroadcastLiveHub(_src, null, NullLogger<BroadcastLiveHub>.Instance);
        var c = new LiveBoardsController(null!);
        var busy = Assert.IsType<ObjectResult>(await c.LichessRound(WmRound, reg, hub));
        Assert.Equal(503, busy.StatusCode);
        Assert.Contains("live_lichess_busy", System.Text.Json.JsonSerializer.Serialize(busy.Value));
        Assert.Null(await reg.ResolveAsync(WmRound, default));              // Strom und PGN: weiter still „gerade nicht“
        _src.TourOfRoundError = null;
        Assert.IsType<OkObjectResult>(await c.LichessRound(WmRound, reg, hub));
    }
}
