using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.Chessable;
using RookHub.Api.Services.Repertoires;
using Xunit;

namespace RookHub.Api.IntegrationTests;

/// <summary>Übernahme des Lernstands auf Stellungen gegen ECHTES MariaDB: Abfrage der Offenen, Schreiben in Portionen, Zurücksetzen.</summary>
public class RepertoirePositionTakeoverSqlTests(RepertoirePositionTakeoverSqlFixture fixture)
    : IAsyncLifetime, IClassFixture<RepertoirePositionTakeoverSqlFixture>
{
    public Task InitializeAsync() => fixture.ResetAsync();
    public Task DisposeAsync() => Task.CompletedTask;

    [MySqlFact]
    public async Task TakeOver_Repeat_Reset_OnMariaDb()
    {
        var now = new DateTime(2026, 12, 20, 12, 0, 0, DateTimeKind.Utc);
        await using var db = fixture.Schema.NewContext();
        var user = new AppUser { Username = "takeover", PasswordHash = "x" };
        // 7 erste, 280 zweite und 1120 dritte eigene Züge: mehr als eine Portion.
        const int positions = 7 + 7 * 8 * 5 + 7 * 8 * 5 * 4;
        var lines = (from w in new[] { "a4", "b3", "b4", "d3", "d4", "e3", "e4" }
                     from b in new[] { "a6", "a5", "b6", "b5", "c6", "c5", "d6", "d5" }
                     from l in new[] { "Nf3", "h3", "h4", "g3", "g4" }
                     from r in new[] { "h6", "h5", "g6", "g5" }
                     select new[] { w, b, l, r, "Na3" }).ToList();
        var rep = new Repertoire { User = user, Name = "Groß" };
        rep.Files.Add(new RepertoireFile { FileName = "a.pgn", PgnContent = string.Concat(lines.Select((m, i) =>
            $"[Event \"R\"]\n[White \"L{i}\"]\n[Black \"K\"]\n[ChessableColor \"white\"]\n\n1. {m[0]} {m[1]} 2. {m[2]} {m[3]} 3. {m[4]} *\n\n")) });
        db.Repertoires.Add(rep);
        await db.SaveChangesAsync();
        var keys = lines.Select(m => ChessableTrainedLineService.LineKeyFromSans(m)).ToList();
        db.RepertoireCardStates.AddRange(keys.Select((k, i) => new RepertoireCardState
        {
            UserId = user.Id, RepertoireId = rep.Id, CardKey = k, InPool = true, Level = 1 + i % 9,
            DueAt = now, LastReviewedAt = now.AddDays(-2),
        }));
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        var takeover = new RepertoirePositionTakeover(db);

        Assert.Equal([(user.Id, rep.Id)], await takeover.PendingAsync(now, CancellationToken.None));
        Assert.Equal(positions, await takeover.RunAsync(user.Id, rep.Id, now, CancellationToken.None));
        Assert.Equal(positions, await db.RepertoirePositionStates.CountAsync());
        Assert.Empty(await takeover.PendingAsync(now, CancellationToken.None));
        Assert.Equal(positions, await takeover.RunAsync(user.Id, rep.Id, now, CancellationToken.None));
        Assert.Equal(positions, await db.RepertoirePositionStates.CountAsync());

        await new RepertoireTrainingService(db).ResetLinesAsync(user.Id, rep.Id, keys.Take(5).ToList());
        Assert.True(await db.RepertoirePositionStates.CountAsync() < positions);
        Assert.Equal([(user.Id, rep.Id)], await takeover.PendingAsync(now, CancellationToken.None));

        await new RepertoireTrainingService(db).ResetAsync(user.Id, rep.Id);
        Assert.Equal(0, await db.RepertoirePositionStates.CountAsync());
    }

    /// <summary>Der Trainer legt die Einstellungen an, während die Übernahme ihren Stand festhalten will: seine Zeile bleibt.</summary>
    [MySqlFact]
    public async Task TakeOver_PrefCreatedMeanwhile_KeepsThatRow_OnMariaDb()
    {
        var now = new DateTime(2026, 12, 20, 12, 0, 0, DateTimeKind.Utc);
        var user = new AppUser { Username = "rival", PasswordHash = "x" };
        var rep = new Repertoire { User = user, Name = "R" };
        rep.Files.Add(new RepertoireFile { FileName = "a.pgn", PgnContent = "[Event \"R\"]\n[White \"L\"]\n[Black \"K\"]\n[ChessableColor \"white\"]\n\n1. e4 e5 *\n\n" });
        await using (var seed = fixture.Schema.NewContext())
        {
            seed.Repertoires.Add(rep);
            await seed.SaveChangesAsync();
            seed.RepertoireCardStates.Add(new RepertoireCardState
            {
                UserId = user.Id, RepertoireId = rep.Id, CardKey = ChessableTrainedLineService.LineKeyFromSans(["e4", "e5"]), InPool = true,
                Level = 3, DueAt = now, LastReviewedAt = now.AddDays(-2),
            });
            await seed.SaveChangesAsync();
        }
        var rival = new InsertRivalBeforePref(async () =>
        {
            await using var other = fixture.Schema.NewContext();
            other.RepertoireTrainingPrefs.Add(new RepertoireTrainingPref { UserId = user.Id, RepertoireId = rep.Id, LineOrder = "random" });
            await other.SaveChangesAsync();
        });
        await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>()
            .UseMySql(fixture.Schema.ConnectionString, DbServerVersion.Current).AddInterceptors(rival).Options);

        Assert.Equal(1, await new RepertoirePositionTakeover(db).RunAsync(user.Id, rep.Id, now, CancellationToken.None));

        Assert.True(rival.Ran);
        var row = await db.RepertoireTrainingPrefs.AsNoTracking().SingleAsync();
        Assert.Equal(("random", now), (row.LineOrder, row.PositionsTakenOverAt));
    }

    private sealed class InsertRivalBeforePref(Func<Task> insertRival) : SaveChangesInterceptor
    {
        public bool Ran { get; private set; }

        public override async ValueTask<InterceptionResult<int>> SavingChangesAsync(
            DbContextEventData eventData, InterceptionResult<int> result, CancellationToken cancellationToken = default)
        {
            if (!Ran && eventData.Context!.ChangeTracker.Entries<RepertoireTrainingPref>().Any(e => e.State == EntityState.Added)) { Ran = true; await insertRival(); }
            return result;
        }
    }
}

public sealed class RepertoirePositionTakeoverSqlFixture() : MariaDbClassFixture("takeover", withApp: false);
