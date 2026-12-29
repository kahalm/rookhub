using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Models;
using RookHub.Api.Services.Repertoires;
using Xunit;

namespace RookHub.Api.IntegrationTests;

/// <summary>Lernziele gegen echtes MariaDB: Tage als DATE, eindeutiger Index und Cascades kennt InMemory nicht.</summary>
public class LearningGoalSqlTests(LearningGoalSqlFixture fixture) : IAsyncLifetime, IClassFixture<LearningGoalSqlFixture>
{
    private readonly AppDbContext _db = fixture.Schema?.NewContext()!;

    public Task InitializeAsync() => fixture.ResetAsync();
    public async Task DisposeAsync() { if (_db != null) await _db.DisposeAsync(); }

    [MySqlFact]
    public async Task Ziel_Anlegen_Aendern_StirbtMitRepertoireUndNutzer()
    {
        var user = new AppUser { Username = "plan", Email = "plan@t.local", PasswordHash = "x" };
        var reps = new[] { "A", "B" }.Select(n => new Repertoire { Name = n, User = user }).ToList();
        _db.Repertoires.AddRange(reps);
        await _db.SaveChangesAsync();
        var goals = new LearningGoalService(_db);
        var start = new DateOnly(2027, 1, 4);
        var id = (await goals.CreateAsync(user.Id, new LearningGoalRequest { RepertoireIds = [reps[0].Id], StartDay = start, DueDay = start.AddDays(30) })).Id;

        await goals.UpdateAsync(user.Id, id, new LearningGoalRequest { RepertoireIds = [reps[0].Id, reps[1].Id], StartDay = start, LinesPerDay = 3, Weekdays = 31 });
        _db.ChangeTracker.Clear();
        var goal = Assert.Single(await goals.ListAsync(user.Id));
        Assert.Equal((start, (DateOnly?)null, (int?)3, 31, 2), (goal.StartDay, goal.DueDay, goal.LinesPerDay, goal.Weekdays, goal.Repertoires.Count));

        _db.LearningGoalRepertoires.Add(new LearningGoalRepertoire { GoalId = id, UserId = user.Id, RepertoireId = reps[1].Id });
        await Assert.ThrowsAsync<DbUpdateException>(() => _db.SaveChangesAsync());
        _db.ChangeTracker.Clear();

        await _db.Repertoires.Where(r => r.Id == reps[1].Id).ExecuteDeleteAsync();
        Assert.Equal(1, await _db.LearningGoalRepertoires.CountAsync());
        await _db.LearningGoals.Where(g => g.Id == id).ExecuteDeleteAsync();
        Assert.Equal(0, await _db.LearningGoalRepertoires.CountAsync());
    }
}

public sealed class LearningGoalSqlFixture() : MariaDbClassFixture("lgoal", withApp: false);
