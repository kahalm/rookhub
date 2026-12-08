using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Courses;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Courses;

namespace RookHub.Api.Tests.Courses;

/// <summary>Recaps: fertige Trainings wiederholen, ohne Zyklen, Satz oder das aktive Training zu berühren.</summary>
public class WoodpeckerRecapTests : IDisposable
{
    private sealed class Clock : TimeProvider
    {
        public DateTime Now = new(2026, 12, 8, 12, 0, 0, DateTimeKind.Utc);
        public override DateTimeOffset GetUtcNow() => new(Now);
    }

    private const int UserId = 1;
    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
    private readonly Clock _clock = new();
    private readonly WoodpeckerService _service;
    private readonly List<int> _ids;
    private readonly int _bookId;
    private readonly int _planId;

    /// <summary>Fertiges Training mit drei Aufgaben (Zyklus 1 und 2 bearbeitet, in Zyklus 2 nur die erste gelöst).</summary>
    public WoodpeckerRecapTests()
    {
        _service = new WoodpeckerService(_db, _clock);
        _db.AppUsers.AddRange(new AppUser { Id = UserId, Username = "u", Email = "u@t.com", PasswordHash = "h" },
            new AppUser { Id = 2, Username = "o", Email = "o@t.com", PasswordHash = "h" });
        var book = new Book { FileName = "a.pgn", DisplayName = "a", OwnerUserId = UserId, Source = new BookSource() };
        _db.Books.Add(book);
        _db.SaveChanges();
        _bookId = book.Id;
        var lines = Enumerable.Range(1, 3).Select(i => new BookPuzzle
        {
            LineId = "a" + i, BookFileName = "a.pgn", BookId = book.Id, Round = i.ToString(), Fen = "8/8/8/8/8/8/8/K6k w - - 0 1", Moves = "a1a2",
        }).ToList();
        _db.BookPuzzles.AddRange(lines);
        _db.SaveChanges();
        _ids = lines.Select(l => l.Id).ToList();
        _planId = _service.CreateAsync(UserId, false, new CreateWoodpeckerPlanDto { Sources = new() { new() { BookId = _bookId } } }).Result.Id;
        foreach (var id in _ids) Cycle(id, true);
        _clock.Now = _clock.Now.AddDays(1);
        _service.StartNextCycleAsync(UserId, _planId).Wait();
        foreach (var id in _ids) Cycle(id, id == _ids[0]);
    }

    public void Dispose() => _db.Dispose();

    private void Cycle(int id, bool solved) =>
        _service.RecordAttemptAsync(UserId, _planId, new RecordWoodpeckerAttemptDto { BookPuzzleId = id, Solved = solved, TimeSeconds = 10 }).Wait();

    private Task<WoodpeckerPlanDto> Attempt(int recapId, int id, bool solved = true, int seconds = 4) =>
        _service.RecordRecapAttemptAsync(UserId, _planId, recapId, new RecordWoodpeckerAttemptDto { BookPuzzleId = id, Solved = solved, TimeSeconds = seconds });

    private async Task<WoodpeckerRecapDto> StartAsync() => (await _service.StartRecapAsync(UserId, _planId)).Recaps.Last();

    [Fact]
    public async Task Recap_PlaysWholeSet_EndsByItself_AndLeavesCyclesAlone()
    {
        var before = await _service.GetAsync(UserId, _planId);
        Assert.Equal("completed", before.Status);
        var r = await StartAsync();
        Assert.Equal(r.Id, (await StartAsync()).Id);   // höchstens eine offene Runde
        var seen = new HashSet<int>();
        while ((await _service.GetRecapNextAsync(UserId, _planId, r.Id)).Puzzle is { } p)
        {
            Assert.True(seen.Add(p.Id));
            await Attempt(r.Id, p.Id);
            await Attempt(r.Id, p.Id, solved: false);   // nur der erste zählt
        }
        var after = await _service.GetAsync(UserId, _planId);
        Assert.Equal(3, seen.Count);
        Assert.Equal((1, 3, 3), (after.Recaps[0].Number, after.Recaps[0].Attempted, after.Recaps[0].Solved));
        Assert.NotNull(after.Recaps[0].FinishedAt);
        Assert.Equal((before.Status, before.CompletedAt, before.SetSize), (after.Status, after.CompletedAt, after.SetSize));
        Assert.Equal(2, after.Cycles.Count);
        Assert.Equal(2, (await StartAsync()).Number);
    }

    [Fact]
    public async Task FinishEarly_KeepsResultAndSet_LateOfflineAttemptStaysInItsRound_EmptyRoundIsDiscarded()
    {
        var r1 = await StartAsync();
        await Attempt(r1.Id, _ids[0]);
        var plan = await _service.FinishRecapAsync(UserId, _planId, r1.Id);
        Assert.Equal((1, 3), (plan.Recaps[0].Attempted, plan.SetSize));
        var r2 = await StartAsync();
        plan = await Attempt(r1.Id, _ids[1]);
        Assert.Equal(new[] { 2, 0 }, plan.Recaps.Select(r => r.Attempted));
        plan = await _service.FinishRecapAsync(UserId, _planId, r2.Id);
        Assert.Single(plan.Recaps);
        Assert.Equal(2, (await StartAsync()).Number);   // Nummer nicht verbraucht
    }

    [Fact]
    public async Task Compare_UsesOnlyCommonPuzzles()
    {
        var r1 = await StartAsync();
        await Attempt(r1.Id, _ids[0], false, 6);
        await Attempt(r1.Id, _ids[1], true, 5);
        await _service.FinishRecapAsync(UserId, _planId, r1.Id);
        var r2 = await StartAsync();
        await Attempt(r2.Id, _ids[1], true, 3);
        await Attempt(r2.Id, _ids[2], true, 3);
        var list = await _service.GetRecapsAsync(UserId, _planId);
        Assert.Equal(new[] { 2, 1 }, list.Select(r => r.Number));
        var (cycle, previous) = (list[0].VersusCycle!, list[0].VersusPrevious!);
        Assert.Equal((2, 2, 0, 6, 20), (cycle.Count, cycle.Solved, cycle.ThenSolved, cycle.TimeSeconds, cycle.ThenTimeSeconds));
        Assert.Equal((1, 1, 1, 3, 5), (previous.Count, previous.Solved, previous.ThenSolved, previous.TimeSeconds, previous.ThenTimeSeconds));
        Assert.Null(list[1].VersusPrevious);
    }

    [Fact]
    public async Task ArchivedCompletedPlan_PlaysBesideActiveTraining()
    {
        var active = await _service.CreateAsync(UserId, false, new CreateWoodpeckerPlanDto { BookIds = new() { _bookId }, ArchiveCurrent = true });
        var r = await StartAsync();
        await Attempt(r.Id, _ids[0]);
        var plans = await _service.ListAsync(UserId);
        Assert.Equal("solving", plans.Single(p => p.Id == active.Id).Status);
        Assert.Equal("archived", plans.Single(p => p.Id == _planId).Status);
        await Assert.ThrowsAsync<ConflictException>(() => _service.StartRecapAsync(UserId, active.Id));   // nicht fertig
    }

    [Fact]
    public async Task ForeignUser_LostAccess_DeletedLine_AndDeletePlan()
    {
        var r = await StartAsync();
        await Assert.ThrowsAsync<NotFoundException>(() => _service.StartRecapAsync(2, _planId));
        await Assert.ThrowsAsync<NotFoundException>(() => _service.GetRecapNextAsync(2, _planId, r.Id));
        await Assert.ThrowsAsync<NotFoundException>(() => _service.GetRecapsAsync(2, _planId));
        await Attempt(r.Id, _ids[0]);
        await Attempt(r.Id, _ids[1]);

        var book = await _db.Books.FindAsync(_bookId);
        book!.OwnerUserId = 2;
        await _db.SaveChangesAsync();
        var next = await _service.GetRecapNextAsync(UserId, _planId, r.Id);
        Assert.True(next.Resting);
        Assert.Null(next.Puzzle);
        await Assert.ThrowsAsync<NotFoundException>(() => Attempt(r.Id, _ids[2]));

        await BookPuzzleDependents.RemoveForLinesAsync(_db, _db.BookPuzzles.Where(bp => bp.Id == _ids[2]).Select(bp => bp.Id));
        await _db.SaveChangesAsync();
        next = await _service.GetRecapNextAsync(UserId, _planId, r.Id);   // war die letzte offene
        Assert.NotNull(next.Plan.Recaps[0].FinishedAt);

        await _service.DeleteAsync(UserId, _planId);
        Assert.Empty(_db.WoodpeckerRecaps);
        Assert.Empty(_db.WoodpeckerRecapAttempts);
    }

    [Fact]
    public async Task AtMostHundredRounds()
    {
        _db.WoodpeckerRecaps.Add(new WoodpeckerRecap { PlanId = _planId, Number = 100, StartedAt = _clock.Now, FinishedAt = _clock.Now });
        await _db.SaveChangesAsync();
        await Assert.ThrowsAsync<ConflictException>(() => _service.StartRecapAsync(UserId, _planId));
    }
}
