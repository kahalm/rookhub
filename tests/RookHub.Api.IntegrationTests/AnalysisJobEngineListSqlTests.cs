using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using RookHub.Api.Models;
using RookHub.Api.Services.Engines;
using Xunit;

namespace RookHub.Api.IntegrationTests;

/// <summary>Aufträge einer Engine, die aus der Hintergrund-Liste gefallen ist, gegen ECHTES MariaDB: Umhängen und Übernehmen sind
/// bedingte UPDATEs (ExecuteUpdate) — InMemory geht einen anderen Weg.</summary>
public class AnalysisJobEngineListSqlTests(AnalysisJobEngineListSqlFixture fixture) : IAsyncLifetime, IClassFixture<AnalysisJobEngineListSqlFixture>
{
    private const string Gone = "rhe_sqlGone00001", A = "rhe_sqlListA0001", B = "rhe_sqlListB0002";
    private const int Owner = 990601;
    private static readonly DateTime Now = DateTime.UtcNow;

    public Task InitializeAsync() => fixture.ResetAsync();
    public Task DisposeAsync() => Task.CompletedTask;

    private async Task SeedAsync(int jobs, Action<AnalysisJob, int>? shape = null)
    {
        await using var db = fixture.Schema.NewContext();
        db.AppUsers.Add(new AppUser { Id = Owner, Username = "sql-liste", PasswordHash = "x" });
        db.LichessEngineCredentials.Add(new LichessEngineCredential { UserId = Owner, BackgroundEngineIds = $"{A},{B}" });
        for (var i = 0; i < jobs; i++)
        {
            var job = new AnalysisJob
            {
                Id = 990610 + i, UserId = Owner, EngineId = Gone, Fen = $"8/8/8/8/8/8/8/K6k w - - 0 {i + 1}", TargetDepth = 30, MultiPv = 1,
                ReachedDepth = 12, Background = true, CreatedAt = Now.AddMinutes(-i - 1), UpdatedAt = Now, LastError = "Broker antwortete 503",
            };
            shape?.Invoke(job, i);
            db.AnalysisJobs.Add(job);
        }
        await db.SaveChangesAsync();
    }

    private Task<int> RebalanceAsync(Data.AppDbContext db) =>
        AnalysisJobRebalancer.RebalanceAsync(db, DateTime.UtcNow, _ => true, new HashSet<string>(), quiet: null);

    [MySqlFact]
    public async Task Rebalance_MovesOnlyAutomaticWaitingJobs()
    {
        await SeedAsync(6, (j, i) =>
        {
            if (i == 4) j.EngineChosen = true;
            if (i == 5) j.Status = AnalysisJobStatus.Running;
        });
        await using (var db = fixture.Schema.NewContext()) Assert.Equal(4, await RebalanceAsync(db));

        await using var read = fixture.Schema.NewContext();
        var after = await read.AnalysisJobs.AsNoTracking().OrderBy(j => j.Id).ToListAsync();
        Assert.Equal([2, 2, 2], after.GroupBy(j => j.EngineId).OrderBy(g => g.Key).Select(g => g.Count()));
        Assert.All(after.Skip(4), j => Assert.Equal(Gone, j.EngineId));
        Assert.All(after, j => Assert.Equal(12, j.ReachedDepth));
        await using (var db = fixture.Schema.NewContext()) Assert.Equal(0, await RebalanceAsync(db));
    }

    /// <summary>Worker übernimmt, Umverteilung hängt um, beides auf demselben Stand: genau einer gewinnt, nie beide.</summary>
    [MySqlFact]
    public async Task StartAndMove_AtTheSameTime_ExactlyOneWins()
    {
        const int count = 30;
        await SeedAsync(count);
        var results = await Task.WhenAll(Enumerable.Range(0, count).Select(async i =>
        {
            await using var worker = fixture.Schema.NewContext();
            await using var mover = fixture.Schema.NewContext();
            var id = 990610 + i;
            var job = await worker.AnalysisJobs.SingleAsync(j => j.Id == id);
            var start = Task.Run(() => AnalysisJobClaim.TryStartAsync(worker, job, Gone));
            var move = Task.Run(() => AnalysisJobClaim.MoveAsync(mover, [id], Gone, A, DateTime.UtcNow, default));
            return (Id: id, Started: await start, Moved: await move == 1);
        }));
        await using var read = fixture.Schema.NewContext();
        foreach (var (id, started, moved) in results)
        {
            Assert.True(started ^ moved, $"Auftrag {id}: gestartet={started}, umgehängt={moved}");
            var job = await read.AnalysisJobs.AsNoTracking().SingleAsync(j => j.Id == id);
            Assert.Equal(started ? (Gone, AnalysisJobStatus.Running) : (A, AnalysisJobStatus.Queued), (job.EngineId, job.Status));
        }
    }

    /// <summary>Einstellen vor dem Start (Auflösen gescheitert): greift nur, solange der Auftrag noch auf dieser Engine wartet.</summary>
    [MySqlFact]
    public async Task SettleBeforeStart_OnlyWhileTheJobStillWaitsOnThisEngine()
    {
        await SeedAsync(2, (_, _) => { });
        await using (var worker = fixture.Schema.NewContext())
        {
            var jobs = await worker.AnalysisJobs.OrderBy(j => j.Id).ToListAsync();
            await using (var other = fixture.Schema.NewContext())
            {
                Assert.Equal(1, await AnalysisJobClaim.MoveAsync(other, [jobs[0].Id], Gone, A, DateTime.UtcNow, default));
                var moved = await other.AnalysisJobs.SingleAsync(j => j.Id == jobs[0].Id);
                Assert.True(await AnalysisJobClaim.TryStartAsync(other, moved, A));
            }
            foreach (var job in jobs)
                await AnalysisJobClaim.SettleWaitingAsync(worker, job, Gone, AnalysisJobStatus.Paused, "Lichess nicht erreichbar", TimeSpan.FromSeconds(60));
            await AnalysisJobClaim.SettleWaitingAsync(worker, jobs[0], Gone, AnalysisJobStatus.Failed, "Kein Lichess-Token hinterlegt");
        }
        await using var read = fixture.Schema.NewContext();
        var after = await read.AnalysisJobs.AsNoTracking().OrderBy(j => j.Id).ToListAsync();
        Assert.Equal((AnalysisJobStatus.Running, A, (string?)null, (DateTime?)null), (after[0].Status, after[0].EngineId, after[0].LastError, after[0].NextAttemptAt));
        Assert.Equal((AnalysisJobStatus.Paused, Gone, "Lichess nicht erreichbar"), (after[1].Status, after[1].EngineId, after[1].LastError));
        Assert.True(after[1].NextAttemptAt > DateTime.UtcNow.AddSeconds(30));
    }

    [MySqlFact]
    public async Task TryStart_LeavesTheEntityReadyForFurtherSaves()
    {
        await SeedAsync(1);
        await using (var db = fixture.Schema.NewContext())
        {
            var job = await db.AnalysisJobs.SingleAsync();
            Assert.True(await AnalysisJobClaim.TryStartAsync(db, job, Gone));
            Assert.Equal(EntityState.Unchanged, db.Entry(job).State);
            job.Status = AnalysisJobStatus.Paused;      // so legt der Worker am Laufende zurück
            await db.SaveChangesAsync();
        }
        await using var read = fixture.Schema.NewContext();
        var after = await read.AnalysisJobs.AsNoTracking().SingleAsync();
        Assert.Equal((AnalysisJobStatus.Paused, (string?)null), (after.Status, after.LastError));
        Assert.NotNull(after.LastRunAt);
    }
}

public sealed class AnalysisJobEngineListSqlFixture() : MariaDbClassFixture("englist", withApp: false);

/// <summary>Nachtrag der Migration <c>AnalysisJobEngineChosen</c>: offene Aufträge, deren Engine genannt gewesen sein kann, gelten als
/// gewählt — umgehängt wird nur, was sicher automatisch zugeteilt war.</summary>
public class AnalysisJobEngineChosenMigrationTests
{
    [MySqlFact]
    public async Task OpenJobs_AreClassifiedCautiously_AndTheMigrationRunsTwice()
    {
        await using var schema = await MariaDbSchema.CreateAsync("engchosen");
        await using var db = schema.NewContext();
        var all = db.Database.GetMigrations().ToList();
        var index = all.FindIndex(m => m.EndsWith("AnalysisJobEngineChosen", StringComparison.Ordinal));
        await db.GetService<IMigrator>().MigrateAsync(all[index - 1]);
        await db.Database.ExecuteSqlRawAsync("""
            INSERT INTO AppUsers (Id, Username, PasswordHash, CreatedAt, IsAdmin) VALUES (1, 'u', 'x', NOW(), 0);
            INSERT INTO GameAnalyses (Id, UserId, Pgn, StartFen, Status, Origin, EngineId, TargetDepth, MultiPv, PlyCount, IsPublic, Expedited, CreatedAt, UpdatedAt)
            VALUES (1, 1, '1. e4', 'x', 1, 0, 'eei_x', 20, 1, 1, 0, 0, NOW(), NOW()), (2, 1, '1. d4', 'x', 1, 0, NULL, 20, 1, 1, 0, 0, NOW(), NOW())
            """);
        // Id 1 Hintergrund ohne Hinweis · 2 normaler Auftrag · 3 Knotenziel (Lc0) · 4 fertig · 5/6 Partie mit/ohne genannte Engine
        var rows = new (int Id, int Status, int Background, long? Nodes, bool Chosen)[]
        {
            (1, 0, 1, null, false), (2, 0, 0, null, true), (3, 2, 1, 50_000, true), (4, 3, 0, null, false),
            (5, 0, 1, null, true), (6, 2, 1, null, false),
        };
        foreach (var r in rows)
            await db.Database.ExecuteSqlAsync($"""
                INSERT INTO AnalysisJobs (Id, UserId, Fen, EngineId, TargetDepth, TargetNodes, MultiPv, Status, ReachedDepth, FruitlessAttempts,
                    SecondsSpent, CurrentDepth, CurrentNps, CreatedAt, UpdatedAt, Background, Batch, Priority, Prep)
                VALUES ({r.Id}, 1, 'f', 'rhe_x', 20, {r.Nodes}, 1, {r.Status}, 0, 0, 0, 0, 0, NOW(), NOW(), {r.Background}, 0, 0, 0)
                """);
        await db.Database.ExecuteSqlRawAsync("""
            INSERT INTO GameAnalysisPositions (GameAnalysisId, Ply, Fen, GameMoveUci, GameMoveSan, AnalysisJobId, FailedAttempts, Depth, Refined)
            VALUES (1, 0, 'f', 'e2e4', 'e4', 5, 0, 0, 0), (2, 0, 'f', 'd2d4', 'd4', 6, 0, 0, 0)
            """);

        await db.Database.MigrateAsync();
        // Abgebrochen und noch einmal von vorn (DDL ist in MariaDB nicht zurückrollbar): läuft ohne „Duplicate column“ durch.
        await db.Database.ExecuteSqlRawAsync("DELETE FROM __EFMigrationsHistory WHERE MigrationId = {0}", all[index]);
        await db.Database.MigrateAsync();

        var chosen = await db.AnalysisJobs.AsNoTracking().ToDictionaryAsync(j => j.Id, j => j.EngineChosen);
        Assert.All(rows, r => Assert.True(r.Chosen == chosen[r.Id], $"Auftrag {r.Id}"));
    }
}
