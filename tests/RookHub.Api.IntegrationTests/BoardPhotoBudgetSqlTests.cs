using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using RookHub.Api.Models;
using RookHub.Api.Services.BoardPhoto;
using Xunit;

namespace RookHub.Api.IntegrationTests;

/// <summary>Das gemeinsame Monatslimit von „Stellung aus Bild“ gegen ECHTES MariaDB: die Zeilensperre muss gleichzeitige
/// Reservierungen anstellen (InMemory kennt sie nicht).</summary>
public class BoardPhotoBudgetSqlTests(BoardPhotoBudgetSqlFixture fixture) : IAsyncLifetime, IClassFixture<BoardPhotoBudgetSqlFixture>
{
    public Task InitializeAsync() => fixture.ResetAsync();
    public Task DisposeAsync() => Task.CompletedTask;

    [MySqlFact]
    public async Task GleichzeitigeReservierungen_haltenDasLimit_undAbrechnenGibtFrei()
    {
        int userId;
        await using (var db = fixture.Schema.NewContext())
        {
            var user = new AppUser { Username = "foto", Email = "foto@t.local", PasswordHash = "x" };
            db.AppUsers.Add(user);
            await db.SaveChangesAsync();
            userId = user.Id;
        }
        // drei Reserven zu 0,40 $ passen unter 1,25 $
        var options = new BoardPhotoOptions(new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["BoardPhoto:MonthlyLimitUsd"] = "1.25" }).Build());
        var results = await Task.WhenAll(Enumerable.Range(0, 10).Select(_ => Task.Run(async () =>
        {
            await using var db = fixture.Schema.NewContext();
            return await new BoardPhotoBudget(db, options).ReserveAsync(userId);
        })));
        Assert.Equal(3, results.Count(r => r.Blocked == null));
        Assert.Equal(7, results.Count(r => r.Blocked == BoardPhotoBudget.MonthlyBudget));

        await Task.WhenAll(results.Where(r => r.Blocked == null).Select(r => Task.Run(async () =>
        {
            await using var db = fixture.Schema.NewContext();
            await new BoardPhotoBudget(db, options).SettleAsync(r.ReadId, 60_000, 8000, 900, null);
        })));
        await using var check = fixture.Schema.NewContext();
        Assert.Equal(180_000, (await check.BoardPhotoMonths.SingleAsync()).SpentMicroUsd);
        Assert.Equal((null, 3, false), await new BoardPhotoBudget(check, options).StateAsync(userId));
    }
}

public sealed class BoardPhotoBudgetSqlFixture() : MariaDbClassFixture("boardphoto", withApp: false);
