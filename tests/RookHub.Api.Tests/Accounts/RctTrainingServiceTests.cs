using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Configuration;
using RookHub.Api.Controllers.Accounts;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Accounts;
using RookHub.Api.Models;
using RookHub.Api.Services.Accounts;
using RookHub.Api.Services.Social;
using RookHub.Api.Services.Social.TrainingGoals;

namespace RookHub.Api.Tests.Accounts;

/// <summary>Rechenzeit aus RCT: wer melden darf, was gespeichert wird und wie sie als Trainingszeit zählt.</summary>
public class RctTrainingServiceTests : IDisposable
{
    private const string Secret = "unit-test-shared-secret-with-enough-length";
    private static readonly DateOnly Day = new(2026, 12, 20);

    private sealed class Clock : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => new(2026, 12, 20, 23, 59, 0, TimeSpan.Zero);
    }

    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>()
        .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
    private readonly MemoryCache _cache = new(new MemoryCacheOptions());
    public void Dispose() { _db.Dispose(); _cache.Dispose(); }

    private RctConnectController Controller(string? secret = Secret)
    {
        var connect = new RctConnectService(_db, new RctConnectCodeStore(TimeProvider.System), new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                [RctConnectOptions.BaseUrlKey] = "https://rct.example.org", [RctConnectOptions.SecretKey] = secret,
            }).Build(), new CapturingLogger<RctConnectService>());
        return new RctConnectController(connect, new RctTrainingService(_db, connect, _cache, new Clock()))
        {
            ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() },
        };
    }

    private async Task<AppUser> CreateUserAsync(string name, bool allowed = true)
    {
        // Das Admin-Flag erfüllt rct.access; die Rollenwege prüft RctConnectServiceTests.
        var user = new AppUser { Username = name, Email = $"{name}@t.com", PasswordHash = "h", IsAdmin = allowed };
        _db.AppUsers.Add(user);
        await _db.SaveChangesAsync();
        return user;
    }

    private async Task<RctTrainingResultDto> SendAsync(params RctTrainingEntry[] days) => Assert.IsType<RctTrainingResultDto>(
        Assert.IsType<OkObjectResult>((await Controller().Training(new() { Days = [.. days] }, Secret, default)).Result).Value);

    [Fact]
    public async Task Training_RepeatedAndLate_KeepsTheLargestSumPerDay()
    {
        var u = await CreateUserAsync("anna");
        await SendAsync(new RctTrainingEntry(u.Id, Day, 600));
        await SendAsync(new RctTrainingEntry(u.Id, Day, 600));
        await SendAsync(new RctTrainingEntry(u.Id, Day, 900), new RctTrainingEntry(u.Id, Day.AddDays(-1), 60));
        await SendAsync(new RctTrainingEntry(u.Id, Day, 700));   // überholte Meldung

        Assert.Equal([(Day.AddDays(-1), 60), (Day, 900)],
            (await _db.RctTrainingDays.OrderBy(d => d.Day).ToListAsync()).Select(d => (d.Day, d.Seconds)));
    }

    [Fact]
    public async Task Training_UnknownOrNotAllowedAccounts_AreNamed_OthersAreStored()
    {
        var ok = await CreateUserAsync("ben");
        var no = await CreateUserAsync("cleo", allowed: false);
        var result = await SendAsync(new(no.Id, Day, 60), new(999_999, Day, 60), new(ok.Id, Day, 60));
        Assert.Equal([no.Id, 999_999], result.IgnoredUsers);
        Assert.Equal(ok.Id, Assert.Single(await _db.RctTrainingDays.ToListAsync()).UserId);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("wrong")]
    public async Task Training_WrongSecret_401_NothingStored(string? provided)
    {
        var u = await CreateUserAsync("dora");
        Assert.IsType<UnauthorizedResult>((await Controller().Training(new() { Days = [new(u.Id, Day, 60)] }, provided, default)).Result);
        Assert.Empty(_db.RctTrainingDays);
    }

    [Fact]
    public async Task Training_NotConfigured_404() =>
        Assert.IsType<NotFoundResult>((await Controller(secret: null).Training(new() { Days = [new(1, Day, 60)] }, Secret, default)).Result);

    [Theory]
    [InlineData(1, "2026-12-20", 0)]
    [InlineData(1, "2026-12-20", -5)]
    [InlineData(1, "2026-12-20", 86401)]
    [InlineData(0, "2026-12-20", 60)]
    [InlineData(1, "2026-12-15", 60)]    // vor der Einführung
    [InlineData(1, "2026-12-22", 60)]    // Zukunft
    public async Task Training_InvalidEntry_RejectsTheWholeMessage(int userId, string day, int seconds)
    {
        var u = await CreateUserAsync("emil");
        var res = await Controller().Training(new() { Days = [new(u.Id, Day, 60), new(userId, DateOnly.Parse(day), seconds)] }, Secret, default);
        Assert.IsType<BadRequestObjectResult>(res.Result);
        Assert.Empty(_db.RctTrainingDays);
    }

    [Fact]
    public async Task Training_EmptyOrTooMany_400_TomorrowIsAllowed()
    {
        var u = await CreateUserAsync("fritz");
        Assert.IsType<BadRequestObjectResult>((await Controller().Training(new(), Secret, default)).Result);
        Assert.IsType<BadRequestObjectResult>((await Controller().Training(new()
            { Days = [.. Enumerable.Repeat(new RctTrainingEntry(u.Id, Day, 1), RctTrainingService.MaxEntries + 1)] }, Secret, default)).Result);
        Assert.Empty((await SendAsync(new RctTrainingEntry(u.Id, Day.AddDays(1), 60))).IgnoredUsers);
    }

    [Fact]
    public async Task Training_CountsAsItsOwnSource_OnItsDay_CappedAndAsTactics()
    {
        var u = await CreateUserAsync("gerda");
        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        _db.RctTrainingDays.AddRange(new RctTrainingDay { UserId = u.Id, Day = today, Seconds = 1200 },
            new RctTrainingDay { UserId = u.Id, Day = today.AddDays(-1), Seconds = 80_000 },
            new RctTrainingDay { UserId = u.Id + 1, Day = today, Seconds = 999 });
        await _db.SaveChangesAsync();

        var tracker = await new TrainingGoalService(_db).GetTrackerAsync(u.Id, 2);
        Assert.Equal([TrainingCaps.RctDayCapSeconds, 1200], tracker.Days.Select(d => d.BySource.RctSeconds));
        Assert.Equal(tracker.BreakdownBySource.RctSeconds, tracker.BreakdownByTheme.TacticsSeconds);
    }

    /// <summary>Rumpf und Antwort genau so, wie RCT sie schreibt und liest (RookHubClient.SendTrainingAsync).</summary>
    [Fact]
    public void Wire_MatchesRct()
    {
        var web = new System.Text.Json.JsonSerializerOptions(System.Text.Json.JsonSerializerDefaults.Web);
        var req = System.Text.Json.JsonSerializer.Deserialize<RctTrainingRequest>("""{"days":[{"userId":5,"day":"2026-12-20","seconds":60}]}""", web)!;
        Assert.Equal(new RctTrainingEntry(5, Day, 60), Assert.Single(req.Days));
        Assert.Equal("""{"ignoredUsers":[7]}""", System.Text.Json.JsonSerializer.Serialize(new RctTrainingResultDto([7]), web));
    }

    [Fact]
    public async Task Training_RefreshesTheCachedSeries()
    {
        var u = await CreateUserAsync("hugo");
        _cache.Set(TrainingGoalService.DailySeriesKey(u.Id), new object());
        await SendAsync(new RctTrainingEntry(u.Id, Day, 60));
        Assert.False(_cache.TryGetValue(TrainingGoalService.DailySeriesKey(u.Id), out _));
    }
}
