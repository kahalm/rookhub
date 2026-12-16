using System.Net;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.Social;
using Xunit;

namespace RookHub.Api.IntegrationTests;

public sealed class OnlineGameTimeFixture() : MariaDbClassFixture("ogt", withApp: false);

/// <summary>Online-Spielzeit gegen echtes MariaDB: Nachholen, Wiederholung, Schalter, Vorgabe der neuen Spalte, Migration zweimal.</summary>
public class OnlineGameTimeSqlTests(OnlineGameTimeFixture fixture) : IAsyncLifetime, IClassFixture<OnlineGameTimeFixture>
{
    private AppDbContext _db = null!;

    public async Task InitializeAsync()
    {
        await fixture.ResetAsync();
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseMySql(fixture.Schema.ConnectionString, DbServerVersion.Current).Options);
    }

    public async Task DisposeAsync()
    {
        if (_db is not null) await _db.DisposeAsync();
    }

    private sealed class Handler(Func<string, string> body) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
            => Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(body(request.RequestUri!.ToString())) });
    }

    [MySqlFact]
    public async Task Backfill_Repeat_Switch_AndTheMigrationRunsTwice()
    {
        var user = new AppUser { Username = "ogt", Email = "ogt@t.local", PasswordHash = "x", Profile = new UserProfile { LichessUsername = "Test" } };
        _db.AppUsers.Add(user);
        await _db.SaveChangesAsync();
        var start = new DateTimeOffset(DateTime.UtcNow.Date, TimeSpan.Zero).ToUnixTimeMilliseconds();
        string Game(int minute, string speed) => $"{{\"speed\":\"{speed}\",\"createdAt\":{start + minute * 60_000},\"lastMoveAt\":{start + minute * 60_000 + 300_000}}}";
        var games = string.Join('\n', Game(0, "bullet"), Game(10, "blitz"), Game(20, "rapid"), Game(30, "classical"), Game(40, "correspondence"));
        PlayTimeService Service() => new(new HttpClient(new Handler(_ => games)), _db, new ConfigurationBuilder().Build(), NullLogger<PlayTimeService>.Instance);

        Assert.Equal([user.Id], await Service().PendingGameTimeUsersAsync(default));
        for (var i = 0; i < 2; i++) await Service().SyncGameTimesAsync(user.Id, GameTimeScope.All, default);
        Assert.Empty(await Service().PendingGameTimeUsersAsync(default));

        var goals = new TrainingGoalService(_db);
        var s = (await goals.GetTrackerAsync(user.Id, 4)).BreakdownBySource;
        Assert.Equal((600, 300, 300), (s.BlitzSeconds, s.RapidSeconds, s.ClassicalSeconds));
        Assert.False((await goals.GetOnlineGamesAsync(user.Id)).Loading);
        await goals.SetOnlineGamesAsync(user.Id, false);
        Assert.Equal(0, (await goals.GetTrackerAsync(user.Id, 4)).BreakdownBySource.BlitzSeconds);

        // Vorgabe der Datenbank für Bestandsprofile: an.
        await _db.Database.ExecuteSqlRawAsync("ALTER TABLE `UserProfiles` DROP COLUMN `CountOnlineGames`");
        var migrations = _db.GetService<IMigrationsAssembly>();
        var type = migrations.Migrations.Single(m => m.Key.EndsWith("_OnlineGameTimes")).Value;
        foreach (var c in _db.GetService<IMigrationsSqlGenerator>().Generate(migrations.CreateMigration(type, _db.Database.ProviderName!).UpOperations))
            await _db.Database.ExecuteSqlRawAsync(c.CommandText);
        Assert.True((await goals.GetOnlineGamesAsync(user.Id)).Count);
        Assert.Equal(3, await _db.OnlineGameTimes.CountAsync());
    }
}
