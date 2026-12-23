using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Repertoires;
using RookHub.Api.Services.Social;
using Xunit;

namespace RookHub.Api.IntegrationTests;

/// <summary>Schreib-Repertoire gegen ECHTES MariaDB: die neue Sperr-Spalte und ihre Abfragen.</summary>
public class RepertoireOwnLinesSqlTests(RepertoireOwnLinesSqlFixture fixture) : IAsyncLifetime, IClassFixture<RepertoireOwnLinesSqlFixture>
{
    public Task InitializeAsync() => fixture.ResetAsync();
    public Task DisposeAsync() => Task.CompletedTask;

    [MySqlFact]
    public async Task OwnEditsLock_RoundTripsAndKeepsUpdatedAt_OnMariaDb()
    {
        await using var db = fixture.Schema.NewContext();
        var user = new AppUser { Username = "lock", PasswordHash = "x" };
        db.AppUsers.Add(user);
        var rep = new Repertoire { User = user, Name = "Italienisch", UpdatedAt = new DateTime(2020, 1, 1, 0, 0, 0, DateTimeKind.Utc) };
        db.Repertoires.Add(rep);
        await db.SaveChangesAsync();

        var cache = new MemoryCache(new MemoryCacheOptions());
        var notifications = new NotificationService(db);
        var service = new RepertoireService(db, new RepertoireAnalyzeService(db, cache), new FriendService(db, notifications), notifications);
        await service.EnsureOwnEditsAllowedAsync(rep.Id, user.Id);

        await service.UpdateAsync(rep.Id, user.Id, new UpdateRepertoireDto { OwnEditsLocked = true });

        await using var fresh = fixture.Schema.NewContext();
        var stored = await fresh.Repertoires.SingleAsync(r => r.Id == rep.Id);
        Assert.True(stored.OwnEditsLocked);
        Assert.Equal(new DateTime(2020, 1, 1), stored.UpdatedAt);
        Assert.True(Assert.Single(await service.GetAllAsync(user.Id)).OwnEditsLocked);
        var ex = await Assert.ThrowsAsync<ConflictException>(() => service.EnsureOwnEditsAllowedAsync(rep.Id, user.Id));
        Assert.Equal(ApiErrorCodes.OwnEditsLocked, ex.Code);
    }

    /// <summary>Zwei Geräte wählen gleichzeitig je ein anderes Ziel: die Zeilensperre lässt genau eines übrig.</summary>
    [MySqlFact]
    public async Task WriteTarget_TwoDevicesAtOnce_LeaveExactlyOneTarget_OnMariaDb()
    {
        int userId;
        var ids = new List<int>();
        await using (var db = fixture.Schema.NewContext())
        {
            var user = new AppUser { Username = "target", PasswordHash = "x" };
            var reps = Enumerable.Range(1, 6)
                .Select(i => new Repertoire { User = user, Name = $"Italienisch {i}", UpdatedAt = new DateTime(2020, 1, 1, 0, 0, 0, DateTimeKind.Utc) })
                .ToList();
            db.Repertoires.AddRange(reps);
            await db.SaveChangesAsync();
            userId = user.Id;
            ids.AddRange(reps.Select(r => r.Id));
        }

        for (var round = 0; round < 5; round++)
        {
            await Task.WhenAll(ids.Select(async id =>
            {
                await using var db = fixture.Schema.NewContext();
                await new RepertoireWriteTargetService(db).SetAsync(userId, id, RepertoireWriteTarget.White);
            }));

            await using var check = fixture.Schema.NewContext();
            Assert.Equal(1, await check.Repertoires.CountAsync(r => r.WriteTarget == RepertoireWriteTarget.White));
        }

        await using var fresh = fixture.Schema.NewContext();
        Assert.All(await fresh.Repertoires.ToListAsync(), r => Assert.Equal(new DateTime(2020, 1, 1), r.UpdatedAt));
    }

    /// <summary>Die eigene Datei zählt weder für „veraltet" noch für die Bereinigung.</summary>
    [MySqlFact]
    public async Task OwnLinesFile_IsNotStale_OnMariaDb()
    {
        await using var db = fixture.Schema.NewContext();
        var user = new AppUser { Username = "stale", PasswordHash = "x" };
        var onlyOwn = new Repertoire { User = user, Name = "Eigene" };
        var course = new Repertoire { User = user, Name = "Kurs" };
        var empty = new Repertoire { User = user, Name = "Leer" };
        db.Repertoires.AddRange(onlyOwn, course, empty);
        db.RepertoireFiles.AddRange(
            new RepertoireFile { Repertoire = onlyOwn, FileName = "eigene.pgn", PgnContent = "1. e4 *", IsOwnLines = true },
            new RepertoireFile { Repertoire = course, FileName = "eigene.pgn", PgnContent = "1. e4 *", IsOwnLines = true },
            new RepertoireFile { Repertoire = course, FileName = "a.pgn", PgnContent = "1. d4 *" });
        await db.SaveChangesAsync();

        var names = await db.Repertoires.Where(StaleContentRule.RepertoireCanBeStale).Select(r => r.Name).OrderBy(n => n).ToListAsync();

        Assert.Equal(new[] { "Kurs", "Leer" }, names);
    }
}

public sealed class RepertoireOwnLinesSqlFixture() : MariaDbClassFixture("ownlines", withApp: false);
