using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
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
}

public sealed class RepertoireOwnLinesSqlFixture() : MariaDbClassFixture("ownlines", withApp: false);
