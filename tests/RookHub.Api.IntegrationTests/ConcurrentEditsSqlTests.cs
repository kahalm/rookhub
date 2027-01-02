using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.DependencyInjection;
using RookHub.Api.Data;
using RookHub.Api.DTOs;
using RookHub.Api.DTOs.Courses;
using RookHub.Api.Models;
using RookHub.Api.Services.Courses;
using RookHub.Api.Services.Games;
using Xunit;

namespace RookHub.Api.IntegrationTests;

/// <summary>
/// Gleichzeitige Änderungen gegen ECHTES MariaDB: das Nebenläufigkeits-Kennzeichen der Aufgabenblätter
/// (<c>WHERE Version = @alt</c>) und der eindeutige Index der Partie-Zusammenfassungen (Partie + Sprache).
/// </summary>
[Collection(ApiFactoryCollection.Name)]
public class ConcurrentEditsSqlTests(ConcurrentEditsSqlFixture fixture) : IAsyncLifetime, IClassFixture<ConcurrentEditsSqlFixture>
{
    public Task InitializeAsync() => fixture.ResetAsync();
    public Task DisposeAsync() => Task.CompletedTask;

    private static string Fen(int i) => $"4k3/8/8/8/8/8/8/{(i == 0 ? "" : i.ToString())}K{(i == 7 ? "" : (7 - i).ToString())} w - - 0 1";

    private async Task<T> InScopeAsync<T>(Func<IServiceProvider, Task<T>> action)
    {
        await using var scope = fixture.Factory.Services.CreateAsyncScope();
        return await action(scope.ServiceProvider);
    }

    private Task<int> UserAsync() => InScopeAsync(async sp =>
    {
        var db = sp.GetRequiredService<AppDbContext>();
        var user = new AppUser { Username = "anna", PasswordHash = "x" };
        db.AppUsers.Add(user);
        await db.SaveChangesAsync();
        return user.Id;
    });

    [MySqlFact]
    public async Task Worksheet_ParallelAdds_AllArrive_AndAllCount()
    {
        var user = await UserAsync();
        var sheet = await InScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<AppDbContext>();
            var w = new Worksheet { UserId = user, Name = "Blatt", PerPage = 6 };
            db.Worksheets.Add(w);
            await db.SaveChangesAsync();
            return w.Id;
        });

        await Task.WhenAll(Enumerable.Range(0, 3).Select(i => InScopeAsync(sp => sp.GetRequiredService<WorksheetService>()
            .AddItemsAsync(user, sheet, [new NewWorksheetItemDto { Fen = Fen(i) }]))));

        await InScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<AppDbContext>();
            Assert.Equal(3, await db.WorksheetItems.CountAsync(i => i.WorksheetId == sheet));
            Assert.Equal(3, await db.Worksheets.Where(w => w.Id == sheet).Select(w => w.Version).SingleAsync());
            return 0;
        });
    }

    /// <summary>„Als Aufgabenblatt speichern“, während eine Stellung in der Zwischenablage ankommt: EIN Blatt mit beiden.</summary>
    [MySqlFact]
    public async Task Clipboard_SavedWhileAPositionArrives_BecomesOneSheetWithEverything()
    {
        var user = await UserAsync();
        Task<int> AddAsync(int i) => InScopeAsync(async sp =>
            (await sp.GetRequiredService<WorksheetService>().AddItemsAsync(user, null, [new NewWorksheetItemDto { Fen = Fen(i) }]))!.Added);
        await AddAsync(0);

        var arrives = new BeforeFirstSave(() => AddAsync(1));
        await using (var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>()
                         .UseMySql(fixture.Schema.ConnectionString, DbServerVersion.Current, o => o.EnableRetryOnFailure())
                         .AddInterceptors(arrives).Options))
        {
            await using var scope = fixture.Factory.Services.CreateAsyncScope();
            var saved = await ActivatorUtilities.CreateInstance<WorksheetService>(scope.ServiceProvider, db).SaveClipboardAsAsync(user, "Neu", null);
            Assert.Equal([Fen(0), Fen(1)], saved!.Items.Select(i => i.Fen));
        }

        Assert.True(arrives.Fired);
        await InScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<AppDbContext>();
            Assert.Equal(1, await db.Worksheets.CountAsync(w => w.Name == "Neu"));
            Assert.Equal(2, await db.WorksheetItems.CountAsync(i => !i.Worksheet.IsClipboard));
            Assert.Equal(0, await db.WorksheetItems.CountAsync(i => i.Worksheet.IsClipboard));
            return 0;
        });
    }

    private sealed class BeforeFirstSave(Func<Task> action) : SaveChangesInterceptor
    {
        public bool Fired { get; private set; }

        public override async ValueTask<InterceptionResult<int>> SavingChangesAsync(DbContextEventData eventData,
            InterceptionResult<int> result, CancellationToken cancellationToken = default)
        {
            if (!Fired)
            {
                Fired = true;
                await action();
            }
            return result;
        }
    }

    [MySqlFact]
    public async Task OwnGameSummary_ParallelRequests_CostOnlyOnce()
    {
        var user = await UserAsync();
        var game = await InScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<AppDbContext>();
            db.LichessEngineCredentials.Add(new LichessEngineCredential { UserId = user, EncryptedToken = "enc", BackgroundEngineIds = "eei_a" });
            var g = new SavedGame { UserId = user, Source = "pgn", White = "A", Black = "B", Result = "1-0",
                Pgn = "[White \"A\"]\n[Black \"B\"]\n[Result \"1-0\"]\n\n1. e4 e5 2. Nf3 Nc6 1-0" };
            db.SavedGames.Add(g);
            await db.SaveChangesAsync();
            return g.Id;
        });

        var results = await Task.WhenAll(Enumerable.Range(0, 2).Select(_ => InScopeAsync(sp => sp.GetRequiredService<OwnGameSummaries>()
            .RequestAsync(user, game, false, "de"))));

        Assert.All(results, r => Assert.Equal((OwnGameSummaries.RequestError.None, "requested"), (r.Error, r.Dto?.Status)));
        await InScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<AppDbContext>();
            Assert.Equal(1, await db.OwnGameSummaries.CountAsync());
            Assert.Equal(1, await db.OwnGameSummaryRequests.CountAsync());
            return 0;
        });
    }
}

public sealed class ConcurrentEditsSqlFixture() : MariaDbClassFixture("concedit", withApp: true);
