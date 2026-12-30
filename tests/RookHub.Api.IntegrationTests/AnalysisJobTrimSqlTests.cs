using Microsoft.EntityFrameworkCore;
using RookHub.Api.DTOs.Engines;
using RookHub.Api.Models;
using RookHub.Api.Services.Engines;
using Xunit;

namespace RookHub.Api.IntegrationTests;

/// <summary>Das Aufräumen alter Analyseaufträge (<see cref="AnalysisJobService.MaxJobsPerUser"/>) gegen ECHTES MariaDB: gelöscht
/// wird per ExecuteDelete über die Ids, damit zwei gleichzeitige Läufe sich nicht stören — InMemory geht einen anderen Weg.</summary>
public class AnalysisJobTrimSqlTests(AnalysisJobTrimSqlFixture fixture) : IAsyncLifetime, IClassFixture<AnalysisJobTrimSqlFixture>
{
    private const string Start = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

    public Task InitializeAsync() => fixture.ResetAsync();
    public Task DisposeAsync() => Task.CompletedTask;

    [MySqlFact]
    public async Task Create_DeletesTheOldestFinished_AlsoWhenTheyAreTracked()
    {
        await using var db = fixture.Schema.NewContext();
        var user = new AppUser { Username = "trim", Email = "trim@t.local", PasswordHash = "x" };
        db.AppUsers.Add(user);
        await db.SaveChangesAsync();
        db.LichessEngineCredentials.Add(new LichessEngineCredential { UserId = user.Id, EncryptedToken = "x", BackgroundEngineIds = "eei_bg" });
        var now = DateTime.UtcNow;
        for (var i = 0; i < AnalysisJobService.MaxJobsPerUser; i++)
            db.AnalysisJobs.Add(new AnalysisJob { UserId = user.Id, Fen = $"8/8/8/8/8/8/8/K6k w - - 0 {i}", EngineId = "e", TargetDepth = 30,
                MultiPv = 1, Status = AnalysisJobStatus.Done, FinishedAt = now.AddMinutes(-i), CreatedAt = now, UpdatedAt = now });
        await db.SaveChangesAsync();
        var oldest = await db.AnalysisJobs.OrderBy(j => j.FinishedAt).FirstAsync();   // bleibt im ChangeTracker

        var created = await new AnalysisJobService(db).CreateAsync(user.Id, new CreateAnalysisJobRequest { Fen = Start, TargetDepth = 30, MultiPv = 3 });

        Assert.Equal(EntityState.Detached, db.Entry(oldest).State);
        await db.SaveChangesAsync();
        var ids = await db.AnalysisJobs.AsNoTracking().Where(j => j.UserId == user.Id).Select(j => j.Id).ToListAsync();
        Assert.Equal(AnalysisJobService.MaxJobsPerUser, ids.Count);
        Assert.DoesNotContain(oldest.Id, ids);
        Assert.Contains(created.Id, ids);
    }
}

public sealed class AnalysisJobTrimSqlFixture() : MariaDbClassFixture("jobtrim", withApp: false);
