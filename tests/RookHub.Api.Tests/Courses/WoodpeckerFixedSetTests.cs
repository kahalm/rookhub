using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Courses;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Courses;

namespace RookHub.Api.Tests.Courses;

/// <summary>„Fester Satz“: Auswahl aus Kursen/Kapiteln, Zyklus 1 ohne Frist, Dauer der Folgezyklen aus Zyklus 1.</summary>
public class WoodpeckerFixedSetTests : IDisposable
{
    private sealed class Clock : TimeProvider
    {
        public DateTime Now = new(2026, 12, 8, 12, 0, 0, DateTimeKind.Utc);
        public override DateTimeOffset GetUtcNow() => new(Now);
    }

    private const int UserId = 1;
    private const int OtherUserId = 2;
    private readonly AppDbContext _db;
    private readonly Clock _clock = new();
    private readonly WoodpeckerService _service;

    public WoodpeckerFixedSetTests()
    {
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        _db.AppUsers.Add(new AppUser { Id = UserId, Username = "u", Email = "u@t.com", PasswordHash = "h" });
        _db.AppUsers.Add(new AppUser { Id = OtherUserId, Username = "o", Email = "o@t.com", PasswordHash = "h" });
        _db.SaveChanges();
        _service = new WoodpeckerService(_db, _clock);
    }

    public void Dispose() => _db.Dispose();

    /// <summary>Kurs mit einer Linie je Kapiteleintrag; „!“ am Anfang = Erklärlinie.</summary>
    private async Task<(int BookId, List<int> Ids)> SeedAsync(string name, int? owner, params string?[] chapters)
    {
        var book = new Book
        {
            FileName = name + ".pgn", DisplayName = name, OwnerUserId = owner,
            CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow, Source = new BookSource(),
        };
        _db.Books.Add(book);
        await _db.SaveChangesAsync();
        var lines = chapters.Select((c, i) => new BookPuzzle
        {
            LineId = $"{name}-{i}", BookFileName = book.FileName, BookId = book.Id, Round = (i + 1).ToString(),
            Fen = "8/8/8/8/8/8/8/K6k w - - 0 1", Moves = "a1a2", Chapter = c?.TrimStart('!'), IsInfoOnly = c?.StartsWith('!') == true,
        }).ToList();
        _db.BookPuzzles.AddRange(lines);
        await _db.SaveChangesAsync();
        return (book.Id, lines.Select(l => l.Id).ToList());
    }

    private static WoodpeckerSourceDto Whole(int bookId) => new() { BookId = bookId };
    private static WoodpeckerSourceDto Part(int bookId, params string[] chapters) => new() { BookId = bookId, Chapters = chapters.ToList() };

    private Task<WoodpeckerPlanDto> CreateAsync(DateTime? start, params WoodpeckerSourceDto[] sources) =>
        _service.CreateAsync(UserId, false, new CreateWoodpeckerPlanDto { Sources = sources.ToList(), StartedAt = start });

    private Task<WoodpeckerPlanDto> SolveAsync(int planId, int puzzleId, bool solved = true, int? cycle = null) =>
        _service.RecordAttemptAsync(UserId, planId,
            new RecordWoodpeckerAttemptDto { BookPuzzleId = puzzleId, Solved = solved, TimeSeconds = 30, Cycle = cycle });

    private async Task<int?> NextIdAsync(int planId) => (await _service.GetNextAsync(UserId, planId)).Puzzle?.Id;

    private Task<List<int>> SetIdsAsync(int planId) =>
        _db.WoodpeckerSetItems.Where(i => i.PlanId == planId).OrderBy(i => i.Position).Select(i => i.BookPuzzleId).ToListAsync();

    [Theory]
    [InlineData(28.0, new[] { 14, 7, 4, 2, 1, 1 })]
    [InlineData(45.2, new[] { 23, 12, 6, 3, 2, 1 })]
    [InlineData(0.1, new[] { 1, 1, 1, 1, 1, 1 })]
    public void FixedTargetDays_HalveTheRealFirstCycle(double firstDays, int[] expected)
    {
        var first = TimeSpan.FromDays(firstDays);
        Assert.Null(WoodpeckerRules.FixedTargetDays(1, first));
        Assert.Equal(expected, Enumerable.Range(2, 6).Select(n => WoodpeckerRules.FixedTargetDays(n, first)!.Value));
    }

    [Fact]
    public async Task Create_WholeBookAndChapters_SetIsExactlyTheSelection_WithoutDeadline()
    {
        var (a, aIds) = await SeedAsync("A", UserId, "1", "!1", "1");
        var (b, bIds) = await SeedAsync("B", UserId, "X", "Y", null, "X ");
        // B zuerst gewählt; Kapitel X doppelt genannt, „“ = ohne Kapitel.
        var plan = await CreateAsync(null, Part(b, "X", ""), Whole(a), Part(b, "X"));

        Assert.Equal("fixed", plan.Mode);
        Assert.Equal(5, plan.SetSize);
        Assert.Equal(5, plan.AvailableCount);
        Assert.Equal(new[] { 3, 2 }, plan.Books.Select(x => x.PuzzleCount));
        Assert.Equal(new[] { bIds[0], bIds[2], bIds[3], aIds[0], aIds[2] }, await SetIdsAsync(plan.Id));
        var cycle = Assert.Single(plan.Cycles);
        Assert.Null(cycle.TargetDays);
        Assert.Null(cycle.Deadline);

        // Ein Jahr später noch immer keine Frist, kein Verlängern.
        _clock.Now = _clock.Now.AddDays(365);
        var later = await _service.GetAsync(UserId, plan.Id);
        Assert.Equal("solving", later.Status);
        Assert.False(later.DeadlinePassed);
        Assert.Null(later.SuggestedExtensionDays);
        await Assert.ThrowsAsync<ConflictException>(() => _service.ExtendCycleAsync(UserId, plan.Id, 5));
        Assert.Null((await _service.GetStatsAsync(UserId, plan.Id)).Cycles[0].TargetDays);
    }

    [Fact]
    public async Task Create_WholeBookPlusItsChapter_CountsOnce()
    {
        var (a, _) = await SeedAsync("A", UserId, "1", "2");
        Assert.Equal(2, (await CreateAsync(null, Part(a, "1"), Whole(a))).SetSize);
    }

    [Fact]
    public async Task Create_InvalidSelections_Rejected()
    {
        var (a, _) = await SeedAsync("A", UserId, "1");
        var (onlyInfo, _) = await SeedAsync("Info", UserId, "!1");
        var (foreign, _) = await SeedAsync("Fremd", OtherUserId, "1");
        var (calc, _) = await SeedAsync("Kalk", UserId, "1");
        (await _db.Books.FindAsync(calc))!.IsCalculation = true;
        await _db.SaveChangesAsync();

        await Assert.ThrowsAsync<DomainValidationException>(() => CreateAsync(null));
        await Assert.ThrowsAsync<DomainValidationException>(() => CreateAsync(null, Part(a)));
        await Assert.ThrowsAsync<DomainValidationException>(() => CreateAsync(null, Part(a, "gibt es nicht")));
        await Assert.ThrowsAsync<DomainValidationException>(() => CreateAsync(null, Whole(onlyInfo)));
        await Assert.ThrowsAsync<DomainValidationException>(() => CreateAsync(null, Whole(calc)));
        await Assert.ThrowsAsync<NotFoundException>(() => CreateAsync(null, Whole(a), Whole(foreign)));
        await Assert.ThrowsAsync<DomainValidationException>(() => _service.CreateAsync(UserId, false,
            new CreateWoodpeckerPlanDto { BookIds = { a }, Sources = new() { Whole(a) } }));
        Assert.False(await _db.WoodpeckerPlans.AnyAsync());
        Assert.False(await _db.WoodpeckerCollections.AnyAsync());
    }

    [Fact]
    public async Task Create_SecondTraining_NeedsArchiveConsent()
    {
        var (a, _) = await SeedAsync("A", UserId, "1");
        var first = await CreateAsync(null, Whole(a));
        await Assert.ThrowsAsync<ConflictException>(() => CreateAsync(null, Whole(a)));
        await _service.CreateAsync(UserId, false, new CreateWoodpeckerPlanDto { Sources = new() { Whole(a) }, ArchiveCurrent = true });
        Assert.Equal("archived", (await _service.GetAsync(UserId, first.Id)).Status);
    }

    [Fact]
    public async Task Cycle1_EndsWithLastPuzzle_LaterCyclesHalveItsDuration_EvenAfterExtension()
    {
        var (a, ids) = await SeedAsync("A", UserId, "1", "1");
        var plan = await CreateAsync(null, Whole(a));
        Assert.Equal(ids[0], await NextIdAsync(plan.Id));
        await SolveAsync(plan.Id, ids[0], solved: false);   // nicht gelöst zählt als bearbeitet
        _clock.Now = _clock.Now.AddDays(40);
        Assert.Equal(ids[1], await NextIdAsync(plan.Id));
        plan = await SolveAsync(plan.Id, ids[1]);
        Assert.Equal("break", plan.Status);
        Assert.Equal(20, plan.NextTargetDays);

        _clock.Now = _clock.Now.AddDays(1);
        plan = await _service.StartNextCycleAsync(UserId, plan.Id);
        Assert.Equal(20, plan.Cycles[1].TargetDays);
        Assert.Equal(_clock.Now.AddDays(20), plan.Cycles[1].Deadline);

        // Zyklus 2 weit überzogen und verlängert: Zyklus 3 bleibt bei 10 Tagen.
        _clock.Now = _clock.Now.AddDays(90);
        Assert.True((await _service.GetAsync(UserId, plan.Id)).DeadlinePassed);
        await _service.ExtendCycleAsync(UserId, plan.Id, 28);
        await SolveAsync(plan.Id, ids[0]);
        plan = await SolveAsync(plan.Id, ids[1]);
        Assert.Equal(10, plan.NextTargetDays);
    }

    [Fact]
    public async Task FinishEarly_KeepsOnlyAttempted_CollectionUntouched()
    {
        var (a, ids) = await SeedAsync("A", UserId, "1", "1", "1", "1");
        var plan = await CreateAsync(null, Whole(a));
        await Assert.ThrowsAsync<DomainValidationException>(() => _service.FinishSetAsync(UserId, plan.Id));
        await SolveAsync(plan.Id, ids[0]);
        await SolveAsync(plan.Id, ids[2]);
        _clock.Now = _clock.Now.AddDays(6);
        plan = await _service.FinishSetAsync(UserId, plan.Id);

        Assert.Equal("break", plan.Status);
        Assert.Equal(2, plan.SetSize);
        Assert.Equal(4, plan.AvailableCount);   // „2 von 4“
        Assert.Equal(3, plan.NextTargetDays);
        Assert.Equal(new[] { ids[0], ids[2] }, await SetIdsAsync(plan.Id));
        Assert.Equal(4, await _db.WoodpeckerCollectionItems.CountAsync());

        _clock.Now = _clock.Now.AddDays(1);
        await _service.StartNextCycleAsync(UserId, plan.Id);
        await Assert.ThrowsAsync<NotFoundException>(() => SolveAsync(plan.Id, ids[1]));
        await SolveAsync(plan.Id, ids[0]);
        Assert.Equal("completed", (await SolveAsync(plan.Id, ids[2])).Status);   // an einem Tag geschafft
    }

    [Fact]
    public async Task LateAttemptOfAnEarlierCycle_DoesNotCountInTheNext()
    {
        var (a, ids) = await SeedAsync("A", UserId, "1", "1");
        var plan = await CreateAsync(null, Whole(a));
        await SolveAsync(plan.Id, ids[0], cycle: 1);
        await _service.FinishSetAsync(UserId, plan.Id);
        await Assert.ThrowsAsync<ConflictException>(() => SolveAsync(plan.Id, ids[1], cycle: 1));
        _clock.Now = _clock.Now.AddDays(1);
        await _service.StartNextCycleAsync(UserId, plan.Id);
        await Assert.ThrowsAsync<ConflictException>(() => SolveAsync(plan.Id, ids[0], cycle: 1));
        Assert.Equal(0, (await _service.GetAsync(UserId, plan.Id)).Cycles[1].Attempted);
    }

    [Fact]
    public async Task AttemptOverlappingTheEarlyFinish_StaysInTheSet()
    {
        var (a, ids) = await SeedAsync("A", UserId, "1", "1", "1");
        var plan = await CreateAsync(null, Whole(a));
        await SolveAsync(plan.Id, ids[0]);
        await _service.FinishSetAsync(UserId, plan.Id);
        _db.WoodpeckerAttempts.Add(new WoodpeckerAttempt { PlanId = plan.Id, Cycle = 1, BookId = a, BookPuzzleId = ids[1], AttemptedAt = _clock.Now });
        await _db.SaveChangesAsync();
        _clock.Now = _clock.Now.AddDays(1);
        Assert.Equal(2, (await _service.StartNextCycleAsync(UserId, plan.Id)).SetSize);
    }

    [Fact]
    public async Task BackdatedStart_TakesCourseAttempts_OnlyOfTheSet()
    {
        var (a, ids) = await SeedAsync("A", UserId, "1", "1", "2");
        var start = _clock.Now.AddDays(-10);
        void Course(int id, double days, bool solved) => _db.CourseAttempts.Add(new CourseAttempt
        { UserId = UserId, BookId = a, BookPuzzleId = id, Solved = solved, TimeSeconds = 9, AttemptedAt = start.AddDays(days) });
        Course(ids[0], -1, true);    // vor dem Beginn
        Course(ids[0], 2, false);
        Course(ids[0], 3, true);     // zweiter Versuch zählt nicht
        Course(ids[2], 2, true);     // Kapitel 2 ist nicht im Satz
        await _db.SaveChangesAsync();

        var plan = await CreateAsync(start, Part(a, "1"));
        Assert.Equal(2, plan.SetSize);
        Assert.Equal((1, 0), (plan.Cycles[0].Attempted, plan.Cycles[0].Solved));

        // Letzte Aufgabe im Kurs gelöst: Zyklus 1 endete DAMALS (4 Tage), nicht erst beim Öffnen.
        Course(ids[1], 4, true);
        await _db.SaveChangesAsync();
        plan = await _service.GetAsync(UserId, plan.Id);
        Assert.Equal(start.AddDays(4), plan.Cycles[0].FinishedAt);
        Assert.Equal("ready", plan.Status);
        Assert.Equal(2, plan.NextTargetDays);
    }

    [Fact]
    public async Task DeletedLastOpenPuzzle_EndsTheCycle()
    {
        var (a, ids) = await SeedAsync("A", UserId, "1", "1");
        var plan = await CreateAsync(null, Whole(a));
        await SolveAsync(plan.Id, ids[0]);
        var solvedAt = _clock.Now;
        await BookPuzzleDependents.RemoveForLinesAsync(_db, _db.BookPuzzles.Where(p => p.Id == ids[1]).Select(p => p.Id));
        _db.BookPuzzles.Remove((await _db.BookPuzzles.FindAsync(ids[1]))!);
        await _db.SaveChangesAsync();
        _clock.Now = _clock.Now.AddDays(3);
        plan = await _service.GetAsync(UserId, plan.Id);
        Assert.Equal("ready", plan.Status);
        Assert.Equal(solvedAt, plan.Cycles[0].FinishedAt);
        Assert.Equal(1, await _db.WoodpeckerCollectionItems.CountAsync());
    }

    [Fact]
    public async Task CourseWithoutAccess_Rests_CycleCanStillBeFinished()
    {
        var (own, ownIds) = await SeedAsync("A", UserId, "1");
        var (shared, _) = await SeedAsync("B", OtherUserId, "1", "1");
        _db.CourseShares.Add(new CourseShare { BookId = shared, OwnerId = OtherUserId, RecipientId = UserId });
        await _db.SaveChangesAsync();
        var plan = await CreateAsync(null, Whole(own), Whole(shared));
        _db.CourseShares.RemoveRange(_db.CourseShares);
        await _db.SaveChangesAsync();
        await SolveAsync(plan.Id, ownIds[0]);

        var next = await _service.GetNextAsync(UserId, plan.Id);
        Assert.Null(next.Puzzle);
        Assert.True(next.Resting);
        Assert.Equal("solving", next.Plan.Status);   // endet nicht von selbst: der Zugang kann wiederkommen
        Assert.Equal(1, (await _service.FinishSetAsync(UserId, plan.Id)).SetSize);
    }

    [Fact]
    public async Task ArchivedTime_DoesNotLengthenLaterCycles()
    {
        var (a, ids) = await SeedAsync("A", UserId, "1");
        var plan = await CreateAsync(null, Whole(a));
        _clock.Now = _clock.Now.AddDays(4);
        await _service.ArchiveAsync(UserId, plan.Id);
        _clock.Now = _clock.Now.AddDays(100);
        Assert.Equal(2, (await _service.GetAsync(UserId, plan.Id)).NextTargetDays);
        await _service.UnarchiveAsync(UserId, plan.Id);
        _clock.Now = _clock.Now.AddDays(2);
        Assert.Equal(3, (await SolveAsync(plan.Id, ids[0])).NextTargetDays);
    }

    [Fact]
    public async Task CollectingTraining_Unchanged()
    {
        var (a, ids) = await SeedAsync("A", UserId, "1", "1");
        var plan = await _service.CreateAsync(UserId, false, new CreateWoodpeckerPlanDto { BookIds = { a } });
        Assert.Equal(("collect", 0, 28, 14), (plan.Mode, plan.SetSize, plan.Cycles[0].TargetDays!.Value, plan.NextTargetDays!.Value));
        plan = await SolveAsync(plan.Id, ids[0]);
        Assert.Equal((1, 2), (plan.SetSize, plan.AvailableCount));
        Assert.False(await _db.WoodpeckerCollections.AnyAsync());
    }
}
