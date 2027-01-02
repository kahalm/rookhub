using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Repertoires;

namespace RookHub.Api.Tests.Repertoires;

public class LearningGoalServiceTests : IDisposable
{
    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
    private readonly LearningGoalService _goals;
    private static readonly DateOnly Start = new(2027, 1, 4);

    public LearningGoalServiceTests()
    {
        _goals = new LearningGoalService(_db);
        for (var u = 1; u <= 2; u++) _db.AppUsers.Add(new AppUser { Id = u, Username = "u" + u, Email = $"u{u}@example.org", PasswordHash = "x" });
        for (var r = 1; r <= 3; r++) _db.Repertoires.Add(new Repertoire { Id = r, UserId = r == 3 ? 2 : 1, Name = "Rep " + r });
        _db.SaveChanges();
    }

    public void Dispose() => _db.Dispose();

    private static LearningGoalRequest Until(DateOnly? due, params int[] reps) => new() { RepertoireIds = [.. reps], StartDay = Start, DueDay = due };

    [Fact]
    public async Task Create_ListsTheGoalWithNames_OnlyForItsOwner()
    {
        await _goals.CreateAsync(1, Until(Start.AddDays(30), 1, 2, 2));
        var goal = Assert.Single(await _goals.ListAsync(1));
        Assert.Equal(["Rep 1", "Rep 2"], goal.Repertoires.Select(r => r.Name));
        Assert.Equal((Start, Start.AddDays(30), 127), (goal.StartDay, goal.DueDay, goal.Weekdays));
        Assert.Empty(await _goals.ListAsync(2));
    }

    [Fact]
    public async Task Create_ForeignRepertoire_NotFound_SharedOne_Works()
    {
        await Assert.ThrowsAsync<NotFoundException>(() => _goals.CreateAsync(1, Until(Start.AddDays(9), 3)));
        _db.RepertoireShares.Add(new RepertoireShare { RepertoireId = 3, OwnerId = 2, RecipientId = 1 });
        await _db.SaveChangesAsync();
        await _goals.CreateAsync(1, Until(Start.AddDays(9), 3));

        _db.RepertoireShares.RemoveRange(_db.RepertoireShares);   // Freigabe zurückgenommen: das Ziel bleibt, der Name nicht
        await _db.SaveChangesAsync();
        Assert.Empty(Assert.Single(await _goals.ListAsync(1)).Repertoires);
    }

    [Fact]
    public async Task Save_NeedsExactlyOneOfDayAndPace_AndADayAfterTheStart()
    {
        await Assert.ThrowsAsync<DomainValidationException>(() => _goals.CreateAsync(1, Until(null, 1)));
        await Assert.ThrowsAsync<DomainValidationException>(() => _goals.CreateAsync(1, Until(Start, 1)));
        var both = Until(Start.AddDays(9), 1);
        both.LinesPerDay = 3;
        await Assert.ThrowsAsync<DomainValidationException>(() => _goals.CreateAsync(1, both));
    }

    [Fact]
    public async Task Save_RepertoireInAnotherGoal_Conflicts()
    {
        await _goals.CreateAsync(1, Until(Start.AddDays(9), 1));
        await Assert.ThrowsAsync<ConflictException>(() => _goals.CreateAsync(1, Until(Start.AddDays(9), 1, 2)));
    }

    [Fact]
    public async Task Update_ReplacesRepertoiresAndMode_ForeignGoal_NotFound()
    {
        var id = (await _goals.CreateAsync(1, Until(Start.AddDays(9), 1))).Id;
        var pace = Until(null, 2);
        pace.LinesPerDay = 4;
        await _goals.UpdateAsync(1, id, pace);
        var goal = Assert.Single(await _goals.ListAsync(1));
        Assert.Equal((2, (DateOnly?)null, (int?)4), (Assert.Single(goal.Repertoires).Id, goal.DueDay, goal.LinesPerDay));
        await Assert.ThrowsAsync<NotFoundException>(() => _goals.UpdateAsync(2, id, pace));
        await Assert.ThrowsAsync<NotFoundException>(() => _goals.DeleteAsync(2, id));
        await _goals.DeleteAsync(1, id);
        Assert.Empty(await _goals.ListAsync(1));
    }

    [Fact]
    public void ScheduleLevel_KeepsTheDatesOfTheLearningPlan()
    {
        var hours = Enumerable.Repeat(1.0, 9).ToArray();
        var day = new DateTime(2027, 1, 4, 12, 0, 0, DateTimeKind.Utc);
        var card = new RepertoireCardState();
        for (var i = 0; i < 6; i++) RepertoireTrainingService.ScheduleLevel(card, true, hours, day.AddDays(i));
        Assert.Equal((6, day, day.AddDays(4)), (card.Level, card.StartedAt, card.LearnedAt));

        RepertoireTrainingService.ScheduleLevel(card, false, hours, day.AddDays(7));
        Assert.Equal((1, day, (DateTime?)null), (card.Level, card.StartedAt, card.LearnedAt));

        var old = new RepertoireCardState { Level = 5 };
        RepertoireTrainingService.ScheduleLevel(old, true, hours, day);
        Assert.Null(old.LearnedAt);   // war schon vor dem Lernplan gelernt
    }
}
