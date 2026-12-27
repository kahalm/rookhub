using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Puzzles;
using RookHub.Api.Models;
using RookHub.Api.Services.Puzzles;
using Xunit;

namespace RookHub.Api.IntegrationTests;

public sealed class EndgameProgressFixture() : MariaDbClassFixture("endgame", withApp: false);

/// <summary>Endspieltrainer im Konto gegen echtes MariaDB: gleichzeitige Abgleiche (eindeutiger Index, Nebenläufigkeits-Kennzeichen)
/// und die Migration ein zweites Mal.</summary>
public class EndgameProgressSqlTests(EndgameProgressFixture fixture) : IAsyncLifetime, IClassFixture<EndgameProgressFixture>
{
    private const string Phone = "11111111-1111-1111-1111-111111111111", Desktop = "22222222-2222-2222-2222-222222222222";

    public Task InitializeAsync() => fixture.ResetAsync();
    public Task DisposeAsync() => Task.CompletedTask;

    private AppDbContext Db() => new(new DbContextOptionsBuilder<AppDbContext>()
        .UseMySql(fixture.Schema.ConnectionString, DbServerVersion.Current, o => o.EnableRetryOnFailure()).Options);

    private async Task<int> UserAsync()
    {
        await using var db = Db();
        var user = new AppUser { Username = "anna", PasswordHash = "x" };
        db.AppUsers.Add(user);
        await db.SaveChangesAsync();
        return user.Id;
    }

    private async Task<EndgameProgressDto> SyncAsync(int user, string device, int solved, int? best, string? hard = null, int seq = 1)
    {
        await using var db = Db();
        return await new EndgameProgressService(db).SyncAsync(user, new SaveEndgameProgressDto
        {
            DeviceId = device, Progress = new() { ["queen"] = new() { Solved = solved, Best = best } },
            Changed = hard is null ? new() : new() { ["hard"] = new() { Value = hard, Seq = seq } }, Initial = new() { ["tip"] = "on" },
        });
    }

    [MySqlFact]
    public async Task ParallelSyncs_KeepHighestCountAndLowestBest_PerDevice()
    {
        var user = await UserAsync();
        // Runde 1 legt die Zeilen gleichzeitig an, die weiteren ändern sie gleichzeitig.
        for (var round = 0; round < 10; round++)
        {
            var n = round * 10;
            await Task.WhenAll(
                SyncAsync(user, Phone, n + 1, 60 - round, "on", 2 * round + 1), SyncAsync(user, Phone, n + 4, 90 - round, "off", 2 * round + 2),
                SyncAsync(user, Phone, n + 2, null), SyncAsync(user, Desktop, n + 3, 70 - round));
        }

        await using var db = Db();
        var rows = await db.EndgameProgresses.AsNoTracking().OrderBy(p => p.DeviceId).ToListAsync();
        Assert.Equal([(Phone, 94, 51), (Desktop, 93, 61)], rows.Select(r => (r.DeviceId, r.Solved, r.Best ?? -1)));
        // Die spätere der beiden gleichzeitigen Änderungen gilt, egal welche Anfrage zuerst ankam.
        Assert.Equal([("hard", "off"), ("tip", "on")], (await db.EndgameSettings.OrderBy(s => s.Key).ToListAsync()).Select(s => (s.Key, s.Value)));
        Assert.Equal((Phone, 20), (await db.EndgameDevices.ToListAsync()).Select(d => (d.DeviceId, d.Seq)).Single());
        var total = (await new EndgameProgressService(db).GetAsync(user)).Others["queen"];
        Assert.Equal((187, 51), (total.Solved, total.Best ?? -1));
    }

    [MySqlFact]
    public async Task Migration_RunsTwice_KeysAreCaseSensitive_AndGoWithTheAccount()
    {
        var user = await UserAsync();
        await SyncAsync(user, Phone, 1, 0, "on");
        await using var db = Db();
        db.EndgameSettings.AddRange(new EndgameSetting { UserId = user, Key = "a", Value = "1" }, new EndgameSetting { UserId = user, Key = "A", Value = "2" });
        await db.SaveChangesAsync();

        var migrations = db.GetService<IMigrationsAssembly>();
        var type = migrations.Migrations.Single(m => m.Key.EndsWith("_EndgameAccountProgress")).Value;
        foreach (var c in db.GetService<IMigrationsSqlGenerator>().Generate(migrations.CreateMigration(type, db.Database.ProviderName!).UpOperations))
            await db.Database.ExecuteSqlRawAsync(c.CommandText);
        Assert.Equal((4, 1, 1), (await db.EndgameSettings.CountAsync(), await db.EndgameProgresses.CountAsync(), await db.EndgameDevices.CountAsync()));

        await db.AppUsers.Where(u => u.Id == user).ExecuteDeleteAsync();
        Assert.Equal((0, 0, 0), (await db.EndgameSettings.CountAsync(), await db.EndgameProgresses.CountAsync(), await db.EndgameDevices.CountAsync()));
    }
}
