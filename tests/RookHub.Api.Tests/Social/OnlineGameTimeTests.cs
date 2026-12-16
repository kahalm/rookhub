using System.Net;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Social;
using RookHub.Api.Models;
using RookHub.Api.Services.Social;
using Xunit;

namespace RookHub.Api.Tests.Social;

/// <summary>Spielzeit auf Lichess/chess.com: Dauer und Kategorie je Partie, Nachholen des Jahres, Wiederholung ohne
/// Doppelzählung, Schalter, Handeinträge der drei Kategorien.</summary>
public class OnlineGameTimeTests : IDisposable
{
    private static readonly DateTime Today = DateTime.UtcNow.Date;
    private static readonly DateOnly Jan = new(Today.Year, 1, 1);

    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
    public void Dispose() => _db.Dispose();

    private sealed class Handler(Func<HttpRequestMessage, HttpResponseMessage> respond) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct) => Task.FromResult(respond(request));
    }

    private readonly List<string> _asked = [];
    private Func<string, HttpResponseMessage> _answer = _ => Text("");

    private static HttpResponseMessage Text(string body) => new(HttpStatusCode.OK) { Content = new StringContent(body, Encoding.UTF8) };

    /// <summary>Immer ein neuer Dienst: der echte lebt auch nur einen Lauf lang.</summary>
    private PlayTimeService Service() => new(new HttpClient(new Handler(r => { _asked.Add(r.RequestUri!.ToString()); return _answer(_asked[^1]); })), _db,
        new ConfigurationBuilder().Build(), NullLogger<PlayTimeService>.Instance) { GameTimePause = TimeSpan.Zero };

    private Task Sync(int user, GameTimeScope scope = GameTimeScope.All) => Service().SyncGameTimesAsync(user, scope, default);

    private async Task<int> UserAsync(string? lichess = null, string? chessCom = null)
    {
        var user = new AppUser { Username = "u", Email = "u@t.com", PasswordHash = "h", Profile = new UserProfile { LichessUsername = lichess, ChessComUsername = chessCom } };
        _db.AppUsers.Add(user);
        await _db.SaveChangesAsync();
        return user.Id;
    }

    private static string Cc(DateTime start, double seconds, string timeClass = "blitz", string endSuffix = "")
    {
        var end = start.AddSeconds(seconds);
        return "{\"time_class\":\"" + timeClass + "\",\"pgn\":\"" + $"[UTCDate \\\"{start:yyyy.MM.dd}\\\"]\\n[UTCTime \\\"{start:HH:mm:ss}\\\"]\\n"
            + $"[EndDate \\\"{end:yyyy.MM.dd}\\\"]\\n[EndTime \\\"{end:HH:mm:ss}{endSuffix}\\\"]\\n\\n1. e4 *" + "\"}";
    }

    private static string Archive(params string[] games) => "{\"games\":[" + string.Join(',', games) + "]}";

    private static long Ms(DateTime utc) => new DateTimeOffset(DateTime.SpecifyKind(utc, DateTimeKind.Utc)).ToUnixTimeMilliseconds();
    private static string Li(DateTime start, double seconds, string speed = "blitz")
        => $"{{\"speed\":\"{speed}\",\"createdAt\":{Ms(start)},\"lastMoveAt\":{Ms(start.AddSeconds(seconds))}}}";

    private Task<List<OnlineGameTime>> Rows() => _db.OnlineGameTimes.AsNoTracking().OrderBy(g => g.Day).ThenBy(g => g.Speed).ToListAsync();
    private Task<PlayTimeSync> State(string platform) => _db.PlayTimeSyncs.AsNoTracking().SingleAsync(s => s.Platform == platform);

    // ----- Partie → Tag, Kategorie, Sekunden -----

    [Theory]
    [InlineData("bullet", GameSpeed.Blitz)]
    [InlineData("blitz", GameSpeed.Blitz)]
    [InlineData("rapid", GameSpeed.Rapid)]
    [InlineData("daily", null)]
    public void ChessCom_TimeClassDecides_DailyNeverCounts(string timeClass, GameSpeed? expected)
        => Assert.Equal(expected, PlayTimeService.ParseChessComTimes(Archive(Cc(Today, 300, timeClass)), Jan).Select(g => (GameSpeed?)g.Speed).SingleOrDefault());

    [Theory]
    [InlineData("ultraBullet", GameSpeed.Blitz)]
    [InlineData("bullet", GameSpeed.Blitz)]
    [InlineData("blitz", GameSpeed.Blitz)]
    [InlineData("rapid", GameSpeed.Rapid)]
    [InlineData("classical", GameSpeed.Classical)]
    [InlineData("correspondence", null)]
    public void Lichess_SpeedDecides_CorrespondenceNeverCounts(string speed, GameSpeed? expected)
        => Assert.Equal(expected, PlayTimeService.ParseLichessTimes(Li(Today, 300, speed)).Games.Select(g => (GameSpeed?)g.Speed).SingleOrDefault());

    [Fact]
    public void Duration_StartToEnd_OnTheDayOfTheStart_CappedAtFourHours_UnusableTimesDoNotCount()
    {
        var start = new DateTime(2026, 5, 31, 23, 50, 0);
        var archive = new DateOnly(2026, 6, 1);
        PlayTimeService.OnlineGame Game(int seconds) => new(archive, new(2026, 5, 31), GameSpeed.Blitz, seconds);
        var games = PlayTimeService.ParseChessComTimes(Archive(Cc(start, 900), Cc(start, 600, endSuffix: " GMT+0000"), Cc(start, 5 * 3600), Cc(start, -5), Cc(start, 0),
            "{\"time_class\":\"blitz\"}", "{\"time_class\":\"blitz\",\"pgn\":\"1. e4 *\"}"), archive);
        Assert.Equal([Game(900), Game(600), Game(4 * 3600)], games);

        var lichess = PlayTimeService.ParseLichessTimes(string.Join('\n', Li(start, 900), Li(start, 5 * 3600), Li(start, -5), Li(start, 0)));
        Assert.Equal([900, 4 * 3600], lichess.Games.Select(g => g.Seconds));
        Assert.Equal((4, Ms(start)), (lichess.Total, lichess.Newest));
    }

    [Fact]
    public void ChessCom_WithoutEndHeaders_UsesTheEndTimeOfTheApi()
    {
        var end = new DateTimeOffset(2026, 3, 1, 10, 7, 0, TimeSpan.Zero).ToUnixTimeSeconds();
        var json = Archive("{\"time_class\":\"rapid\",\"end_time\":" + end + ",\"pgn\":\"[UTCDate \\\"2026.03.01\\\"]\\n[UTCTime \\\"10:00:00\\\"]\"}");
        Assert.Equal(420, Assert.Single(PlayTimeService.ParseChessComTimes(json, new(2026, 3, 1))).Seconds);
    }

    // ----- Nachholen und Wiederholen -----

    private HttpResponseMessage CcYear(string url, int blitzInJanuary = 2)
        => url.EndsWith($"/{Today.Year}/01") ? Text(Archive([.. Enumerable.Range(0, blitzInJanuary).Select(i => Cc(Today.AddDays(1 - Today.DayOfYear).AddHours(i), 300)),
                Cc(Today.AddDays(1 - Today.DayOfYear), 1200, "rapid")]))
            : new HttpResponseMessage(HttpStatusCode.NotFound);

    [Fact]
    public async Task ChessCom_ReadsTheYearOnce_ThenOnlyTheEnd_RepeatsCountNothingTwice()
    {
        var user = await UserAsync(chessCom: "Test");
        _answer = url => CcYear(url);

        await Sync(user);

        Assert.Equal(Today.Month, _asked.Count);
        Assert.Contains("/player/test/games/", _asked[0]);
        Assert.Equal([(Jan, GameSpeed.Blitz, 600, 2), (Jan, GameSpeed.Rapid, 1200, 1)], (await Rows()).Select(g => (g.Day, g.Speed, g.Seconds, g.Games)));
        var state = await State(PlayTimeService.ChessCom);
        Assert.Equal(("Test", Jan, null), (state.TimeAccount, state.TimeFrom, state.TimeError));
        Assert.NotNull(state.TimeBackfilledAt);

        // Noch einmal von vorn (z. B. nach einem Abbruch vor dem Speichern des Fortschritts): gleiche Summen.
        (await _db.PlayTimeSyncs.SingleAsync()).TimeNext = null;
        await _db.SaveChangesAsync();
        await Sync(user);
        Assert.Equal(1800, (await Rows()).Sum(g => g.Seconds));

        _asked.Clear();
        await Sync(user);
        Assert.Equal(Math.Min(2, Today.Month), _asked.Count);
        Assert.Equal(state.TimeBackfilledAt, (await State(PlayTimeService.ChessCom)).TimeBackfilledAt);
    }

    [Fact]
    public async Task GameAcrossTheMonthEnd_StandsInTheLaterArchive_AndKeepsTheOtherGamesOfItsDay()
    {
        var user = await UserAsync(chessCom: "test");
        var feb = new DateTime(Today.Year, 1, 31, 23, 55, 0);
        var service = Service();
        _answer = url => url.EndsWith("/01") ? Text(Archive(Cc(feb.AddHours(-2), 300))) : url.EndsWith("/02") ? Text(Archive(Cc(feb, 600))) : Text(Archive());
        await service.SyncGameTimesAsync(user, GameTimeScope.All, default);
        Assert.Equal(Today.Month == 1 ? 300 : 900, (await Rows()).Where(g => g.Day == new DateOnly(Today.Year, 1, 31)).Sum(g => g.Seconds));
    }

    [Fact]
    public async Task FailureKeepsWhatIsStored_AndTheNextRunContinuesThere()
    {
        var user = await UserAsync(chessCom: "test");
        _answer = url => url.EndsWith("/01") ? CcYear(url) : new HttpResponseMessage(HttpStatusCode.ServiceUnavailable);
        await Sync(user);
        var state = await State(PlayTimeService.ChessCom);
        Assert.Equal(1800, (await Rows()).Sum(g => g.Seconds));
        if (Today.Month == 1) return;      // ein Jahr aus einem Monat hat nichts fortzusetzen
        Assert.Null(state.TimeBackfilledAt);
        Assert.NotNull(state.TimeError);
        Assert.Equal(Jan, state.TimeNext);

        // Eben gescheitert: erst nach der Pause wieder an der Reihe.
        Assert.Empty(await Service().PendingGameTimeUsersAsync(default));
        (await _db.PlayTimeSyncs.SingleAsync()).TimeCheckedAt = DateTime.UtcNow - PlayTimeService.GameTimeRetry - TimeSpan.FromMinutes(1);
        await _db.SaveChangesAsync();
        Assert.Equal([user], await Service().PendingGameTimeUsersAsync(default));

        _answer = _ => Text(Archive());          // Archiv kurz leer: löscht nichts
        await Sync(user, GameTimeScope.Pending);
        state = await State(PlayTimeService.ChessCom);
        Assert.NotNull(state.TimeBackfilledAt);
        Assert.Null(state.TimeError);
        Assert.Equal(1800, (await Rows()).Sum(g => g.Seconds));
        Assert.Empty(await Service().PendingGameTimeUsersAsync(default));
    }

    [Fact]
    public async Task ChessComTimeout_IsAskedOnceMore()
    {
        var user = await UserAsync(chessCom: "test");
        var timeouts = 1;
        _answer = url => timeouts-- > 0 ? throw new TaskCanceledException("Timeout", new TimeoutException()) : CcYear(url);
        await Sync(user);
        var state = await State(PlayTimeService.ChessCom);
        Assert.NotNull(state.TimeBackfilledAt);
        Assert.Null(state.TimeError);
        Assert.Equal(1800, (await Rows()).Sum(g => g.Seconds));

        timeouts = 2;
        await Sync(user);
        Assert.NotNull((await State(PlayTimeService.ChessCom)).TimeError);
    }

    [Fact]
    public async Task AnswerWithFewerGames_DoesNotReplaceTheStoredDay_MoreGamesDo()
    {
        var user = await UserAsync(lichess: "test");
        var day = Today.AddDays(-1);
        async Task<int> After(params string[] games)
        {
            _answer = _ => Text(string.Join('\n', games));
            await Sync(user);
            return (await Rows()).Sum(g => g.Seconds);
        }
        if (day.Year != Today.Year) day = Today;
        Assert.Equal(600, await After(Li(day, 300), Li(day.AddMinutes(1), 300)));
        Assert.Equal(600, await After(Li(day, 300)));
        Assert.Equal(1000, await After(Li(day, 300), Li(day.AddMinutes(1), 300), Li(day.AddMinutes(2), 400)));
    }

    [Fact]
    public async Task TooManyRequests_StopsThePlatformForTheWholeRun()
    {
        var first = await UserAsync(lichess: "a", chessCom: "a");
        var second = await UserAsync(lichess: "b");
        _answer = url => url.Contains("lichess") ? new HttpResponseMessage(HttpStatusCode.TooManyRequests) : Text(Archive());
        var service = Service();
        await service.SyncGameTimesAsync(first, GameTimeScope.All, default);
        await service.SyncGameTimesAsync(second, GameTimeScope.All, default);
        Assert.Single(_asked, u => u.Contains("lichess"));
        Assert.NotNull((await State(PlayTimeService.ChessCom)).TimeBackfilledAt);
    }

    [Fact]
    public async Task Lichess_PagesForward_StoresOnlyCompleteDays_AndResumesAtTheOpenDay()
    {
        var user = await UserAsync(lichess: "test");
        var start = Jan.ToDateTime(TimeOnly.MinValue);
        // Volle Seite: 100 Partien am 1. Jänner, der Rest am 2.; Seite 2 führt den 2. zu Ende.
        var page1 = Enumerable.Range(0, PlayTimeService.GameTimePageSize).Select(i => Li(i < 100 ? start.AddMinutes(i) : start.AddDays(1).AddMinutes(i), 60)).ToArray();
        var page2 = Enumerable.Range(0, 10).Select(i => Li(start.AddDays(1).AddHours(10).AddMinutes(i), 60)).ToArray();
        var fail = true;
        _answer = url => url.Contains($"since={Ms(start)}&") ? Text(string.Join('\n', page1))
            : fail ? new HttpResponseMessage(HttpStatusCode.BadGateway)
            : url.Contains($"since={Ms(start.AddDays(1))}&") ? Text(string.Join('\n', page1.Skip(100).Concat(page2))) : Text("");

        await Sync(user);
        Assert.Equal([(Jan, 100)], (await Rows()).Select(g => (g.Day, g.Games)));
        var state = await State(PlayTimeService.Lichess);
        Assert.Equal((Jan.AddDays(1), null), (state.TimeNext, state.TimeBackfilledAt));

        fail = false;
        await Sync(user);
        Assert.Equal([(Jan, 100), (Jan.AddDays(1), PlayTimeService.GameTimePageSize - 100 + 10)], (await Rows()).Select(g => (g.Day, g.Games)));
        Assert.All(_asked, u => Assert.Contains("sort=dateAsc", u));
        Assert.NotNull((await State(PlayTimeService.Lichess)).TimeBackfilledAt);
    }

    [Fact]
    public async Task UnknownLichessAccount_IsFinished_NotRetriedForever()
    {
        var user = await UserAsync(lichess: "test");
        _answer = _ => new HttpResponseMessage(HttpStatusCode.NotFound);
        await Sync(user);
        Assert.NotNull((await State(PlayTimeService.Lichess)).TimeBackfilledAt);
        Assert.Empty(await Service().PendingGameTimeUsersAsync(default));
    }

    [Fact]
    public async Task OtherAccountName_StartsOver_WithoutTheOldTimes()
    {
        var user = await UserAsync(lichess: "alt");
        _answer = _ => Text(Li(Today, 300));
        await Sync(user);
        (await _db.UserProfiles.SingleAsync()).LichessUsername = "neu";
        await _db.SaveChangesAsync();
        Assert.Equal([user], await Service().PendingGameTimeUsersAsync(default));
        _answer = _ => Text(Li(Today, 100));
        await Sync(user);
        Assert.Equal(100, Assert.Single(await Rows()).Seconds);
        Assert.Equal("neu", (await State(PlayTimeService.Lichess)).TimeAccount);
    }

    [Fact]
    public async Task RefreshButton_ReadsTimesOnlyAfterTheBackfill_AndKeepsTheGameCount()
    {
        var user = await UserAsync(lichess: "test");
        _answer = _ => Text(Li(Today, 900, "rapid"));
        await Service().SyncUserOnRequestAsync(user);
        Assert.Empty(await Rows());
        await Sync(user);
        (await _db.PlayTimeSyncs.SingleAsync()).LastSyncedAt = null;
        await _db.SaveChangesAsync();
        _answer = _ => Text(Li(Today, 900, "rapid") + "\n" + Li(Today.AddHours(1), 900));
        await Service().SyncUserOnRequestAsync(user);
        Assert.Equal(1800, (await Rows()).Sum(g => g.Seconds));
        Assert.All(await _db.PlayTimeDailies.ToListAsync(), d => Assert.Equal(PlayTimeService.Lichess, d.Platform));
    }

    // ----- Rechnen -----

    private async Task<SourceBreakdownDto> TodaySources(int user) => (await new TrainingGoalService(_db).GetTrackerAsync(user, 4)).BreakdownBySource;

    private void Time(int user, GameSpeed speed, int seconds, string platform = PlayTimeService.Lichess) => _db.OnlineGameTimes.Add(new OnlineGameTime
        { UserId = user, Platform = platform, Batch = DateOnly.FromDateTime(Today), Day = DateOnly.FromDateTime(Today), Speed = speed, Seconds = seconds, Games = 1 });

    [Fact]
    public async Task TimesAreTheirOwnSources_PlayGamesStays_SwitchTakesThemOutAgain()
    {
        var user = await UserAsync(lichess: "test", chessCom: "test");
        Time(user, GameSpeed.Blitz, 600);
        Time(user, GameSpeed.Blitz, 300, PlayTimeService.ChessCom);
        Time(user, GameSpeed.Rapid, 1200);
        Time(user, GameSpeed.Classical, 3600);
        await _db.SaveChangesAsync();
        var service = new TrainingGoalService(_db);

        var s = await TodaySources(user);
        Assert.Equal((900, 1200, 3600), (s.BlitzSeconds, s.RapidSeconds, s.ClassicalSeconds));
        var day = Assert.Single((await service.GetDailySeriesAsync(user)).Days);
        Assert.Equal((5700, 0), (day.TotalSeconds, day.PlayGames));

        Assert.Equal(new OnlineGameSettingsDto(true, true, true), await service.GetOnlineGamesAsync(user));
        Assert.Equal(new OnlineGameSettingsDto(false, true, true), await service.SetOnlineGamesAsync(user, false));
        Assert.Empty((await service.GetDailySeriesAsync(user)).Days);       // auch rückwirkend, Zwischenspeicher verworfen
        Assert.Equal(4, await _db.OnlineGameTimes.CountAsync());
    }

    [Fact]
    public async Task Settings_LoadingEndsWhenEveryLinkedPlatformIsDone()
    {
        var user = await UserAsync(lichess: "test", chessCom: "test");
        var service = new TrainingGoalService(_db);
        _db.PlayTimeSyncs.Add(new PlayTimeSync { UserId = user, Platform = PlayTimeService.Lichess, TimeBackfilledAt = DateTime.UtcNow });
        await _db.SaveChangesAsync();
        Assert.True((await service.GetOnlineGamesAsync(user)).Loading);
        _db.PlayTimeSyncs.Add(new PlayTimeSync { UserId = user, Platform = PlayTimeService.ChessCom, TimeBackfilledAt = DateTime.UtcNow });
        await _db.SaveChangesAsync();
        Assert.False((await service.GetOnlineGamesAsync(user)).Loading);
        Assert.Equal(new OnlineGameSettingsDto(true, false, false), await service.GetOnlineGamesAsync(await UserAsync()));
    }

    [Fact]
    public async Task ManualKinds_AreMinutes_InTheirCategory_NotGames_AndIgnoreTheSwitch()
    {
        Assert.Equal((4, 5, 6), ((int)ManualActivityKind.Blitz, (int)ManualActivityKind.Rapid, (int)ManualActivityKind.Classical));   // stehen so in der DB
        var user = await UserAsync();
        var service = new TrainingGoalService(_db);
        await service.SetOnlineGamesAsync(user, false);
        foreach (var (kind, minutes) in new[] { (ManualActivityKind.Blitz, 96), (ManualActivityKind.Rapid, 225), (ManualActivityKind.Classical, 999) })
            await service.AddManualAsync(user, new ManualActivityInputDto { Kind = kind, Amount = minutes, Date = Today.ToString("yyyy-MM-dd") });

        var s = await TodaySources(user);
        Assert.Equal((96 * 60, 225 * 60, 600 * 60, 0), (s.BlitzSeconds, s.RapidSeconds, s.ClassicalSeconds, s.CourseBookSeconds));
        Assert.Equal(0, Assert.Single((await service.GetDailySeriesAsync(user)).Days).PlayGames);
        Assert.Equal(ManualActivityKind.Rapid, (await service.StartTimerAsync(user, new() { Label = "Schnellschach", Kind = ManualActivityKind.Rapid })).Kind);
    }
}
