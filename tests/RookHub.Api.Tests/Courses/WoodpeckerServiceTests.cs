using System.Security.Claims;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Controllers.Courses;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Courses;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Courses;

namespace RookHub.Api.Tests.Courses;

public class WoodpeckerServiceTests : IDisposable
{
    private sealed class Clock : TimeProvider
    {
        public DateTime Now = new(2026, 10, 14, 12, 0, 0, DateTimeKind.Utc);
        public override DateTimeOffset GetUtcNow() => new(Now);
    }

    private const int UserId = 1;
    private const int OtherUserId = 2;
    private readonly AppDbContext _db;
    private readonly Clock _clock = new();
    private readonly WoodpeckerService _service;

    public WoodpeckerServiceTests()
    {
        var options = new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options;
        _db = new AppDbContext(options);
        _db.AppUsers.Add(new AppUser { Id = UserId, Username = "u", Email = "u@t.com", PasswordHash = "h" });
        _db.AppUsers.Add(new AppUser { Id = OtherUserId, Username = "o", Email = "o@t.com", PasswordHash = "h" });
        _db.SaveChanges();
        _service = new WoodpeckerService(_db, _clock);
    }

    public void Dispose() => _db.Dispose();

    /// <summary>Kurs des Nutzers mit <paramref name="count"/> Aufgaben (Runde = Lesereihenfolge); optional Erklärlinien.</summary>
    private async Task<(int BookId, List<int> PuzzleIds)> SeedBookAsync(string name, int count, int infoLines = 0,
        bool calculation = false, int? owner = UserId)
    {
        var book = new Book
        {
            FileName = name + ".pgn", DisplayName = name, OwnerUserId = owner, IsCalculation = calculation,
            CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow, Source = new BookSource(),
        };
        _db.Books.Add(book);
        await _db.SaveChangesAsync();
        var ids = new List<int>();
        for (var i = 0; i < count + infoLines; i++)
        {
            var p = new BookPuzzle
            {
                LineId = $"{name}-{i}", BookFileName = book.FileName, BookId = book.Id,
                Round = (i + 1).ToString(), Fen = "8/8/8/8/8/8/8/K6k w - - 0 1", Moves = "a1a2",
                IsInfoOnly = i >= count,
            };
            _db.BookPuzzles.Add(p);
            await _db.SaveChangesAsync();
            if (i < count) ids.Add(p.Id);
        }
        return (book.Id, ids);
    }

    private Task<WoodpeckerPlanDto> CreateAsync(params int[] bookIds) =>
        _service.CreateAsync(UserId, false, new CreateWoodpeckerPlanDto { BookIds = bookIds.ToList() });

    private Task<WoodpeckerPlanDto> SolveAsync(int planId, int puzzleId, bool solved = true) =>
        _service.RecordAttemptAsync(UserId, planId, new RecordWoodpeckerAttemptDto { BookPuzzleId = puzzleId, Solved = solved, TimeSeconds = 30 });

    [Fact]
    public void TargetDays_HalvesRoundedUp_AsInTheBook()
    {
        var days = Enumerable.Range(1, WoodpeckerRules.MaxCycles).Select(WoodpeckerRules.TargetDays).ToArray();
        Assert.Equal(new[] { 28, 14, 7, 4, 2, 1, 1 }, days);
    }

    [Fact]
    public async Task Create_FixedRules_FirstCycleFourWeeks()
    {
        var (bookId, _) = await SeedBookAsync("WP", 3, infoLines: 2);
        var plan = await CreateAsync(bookId);

        Assert.Equal("WP", plan.Name);
        Assert.Equal(1, plan.CurrentCycle);
        Assert.Equal("solving", plan.Status);
        Assert.Equal(3, plan.AvailableCount);   // Erklärlinien zählen nicht
        var cycle = Assert.Single(plan.Cycles);
        Assert.Equal(28, cycle.TargetDays);
        Assert.Equal(_clock.Now.AddDays(28), cycle.Deadline);
    }

    [Fact]
    public async Task Create_FutureStart_Rejected()
    {
        var (bookId, _) = await SeedBookAsync("WP", 3);
        await Assert.ThrowsAsync<DomainValidationException>(() => _service.CreateAsync(UserId, false,
            new CreateWoodpeckerPlanDto { BookIds = { bookId }, StartedAt = _clock.Now.AddHours(1) }));
    }

    [Fact]
    public async Task Create_InaccessibleOrCalculationCourse_Rejected()
    {
        var (foreign, _) = await SeedBookAsync("Fremd", 2, owner: OtherUserId);
        var (calc, _) = await SeedBookAsync("Kalk", 2, calculation: true);
        await Assert.ThrowsAsync<NotFoundException>(() => CreateAsync(foreign));
        await Assert.ThrowsAsync<DomainValidationException>(() => CreateAsync(calc));
    }

    [Fact]
    public async Task Create_Backdated_TakesCourseAttemptsSinceStart()
    {
        var (bookId, ids) = await SeedBookAsync("WP", 5);
        var start = _clock.Now.AddHours(-6);
        _db.CourseAttempts.AddRange(
            new CourseAttempt { UserId = UserId, BookId = bookId, BookPuzzleId = ids[0], Solved = true, TimeSeconds = 20, AttemptedAt = start.AddHours(-1) },   // vor dem Start
            new CourseAttempt { UserId = UserId, BookId = bookId, BookPuzzleId = ids[2], Solved = false, TimeSeconds = 40, AttemptedAt = start.AddHours(1) },
            new CourseAttempt { UserId = UserId, BookId = bookId, BookPuzzleId = ids[2], Solved = true, TimeSeconds = 10, AttemptedAt = start.AddHours(2) },  // zweiter Versuch zählt nicht
            new CourseAttempt { UserId = UserId, BookId = bookId, BookPuzzleId = ids[1], Solved = true, TimeSeconds = 15, AttemptedAt = start.AddHours(3) },
            new CourseAttempt { UserId = OtherUserId, BookId = bookId, BookPuzzleId = ids[3], Solved = true, TimeSeconds = 15, AttemptedAt = start.AddHours(3) });
        await _db.SaveChangesAsync();

        var plan = await _service.CreateAsync(UserId, false, new CreateWoodpeckerPlanDto { BookIds = { bookId }, StartedAt = start });

        Assert.Equal(2, plan.SetSize);
        var cycle = Assert.Single(plan.Cycles);
        Assert.Equal(2, cycle.Attempted);
        Assert.Equal(1, cycle.Solved);          // ids[2] zuerst verfehlt, ids[1] gelöst
        Assert.Equal(55, cycle.TimeSeconds);
        Assert.Equal(start, cycle.StartedAt);
        // Reihenfolge im Satz = zeitliche Reihenfolge
        var order = await _db.WoodpeckerSetItems.OrderBy(i => i.Position).Select(i => i.BookPuzzleId).ToListAsync();
        Assert.Equal(new[] { ids[2], ids[1] }, order);
    }

    [Fact]
    public async Task Next_FirstCycle_GoesThroughCoursesInOrder()
    {
        var (a, aIds) = await SeedBookAsync("A", 2);
        var (b, bIds) = await SeedBookAsync("B", 1);
        var plan = await CreateAsync(b, a);   // B zuerst

        var seen = new List<int>();
        for (var i = 0; i < 3; i++)
        {
            var next = await _service.GetNextAsync(UserId, plan.Id);
            Assert.NotNull(next.Puzzle);
            seen.Add(next.Puzzle!.Id);
            await SolveAsync(plan.Id, next.Puzzle.Id);
        }
        Assert.Equal(new[] { bIds[0], aIds[0], aIds[1] }, seen);

        // Alle Aufgaben im Satz → Zyklus 1 ist damit zu Ende, Pause beginnt.
        var after = await _service.GetNextAsync(UserId, plan.Id);
        Assert.Null(after.Puzzle);
        Assert.Equal("break", after.Plan.Status);
        Assert.Equal(3, after.Plan.SetSize);
    }

    [Fact]
    public async Task RecordAttempt_OnlyFirstAttemptPerCycleCounts()
    {
        var (bookId, ids) = await SeedBookAsync("WP", 3);
        var plan = await CreateAsync(bookId);
        await SolveAsync(plan.Id, ids[0], solved: false);
        var dto = await SolveAsync(plan.Id, ids[0], solved: true);
        Assert.Equal(1, dto.SetSize);
        Assert.Equal(0, dto.Cycles[0].Solved);
    }

    [Fact]
    public async Task RecordAttempt_StoresHintsUsed_Clamped()
    {
        var (bookId, ids) = await SeedBookAsync("WP", 4);
        var plan = await CreateAsync(bookId);
        await _service.RecordAttemptAsync(UserId, plan.Id, new RecordWoodpeckerAttemptDto { BookPuzzleId = ids[0], Solved = true, TimeSeconds = 10, HintsUsed = 2 });
        await _service.RecordAttemptAsync(UserId, plan.Id, new RecordWoodpeckerAttemptDto { BookPuzzleId = ids[1], Solved = true, TimeSeconds = 10, HintsUsed = 9 });
        await _service.RecordAttemptAsync(UserId, plan.Id, new RecordWoodpeckerAttemptDto { BookPuzzleId = ids[2], Solved = false, TimeSeconds = 10, HintsUsed = -4 });
        await _service.RecordAttemptAsync(UserId, plan.Id, new RecordWoodpeckerAttemptDto { BookPuzzleId = ids[3], Solved = true, TimeSeconds = 10 });   // ohne Feld = 0

        var hints = await _db.WoodpeckerAttempts.OrderBy(a => a.BookPuzzleId).Select(a => a.HintsUsed).ToListAsync();
        Assert.Equal(new[] { 2, 3, 0, 0 }, hints);
    }

    [Fact]
    public async Task RecordAttempt_SecondAttemptWithHint_ChangesNothing()
    {
        var (bookId, ids) = await SeedBookAsync("WP", 2);
        var plan = await CreateAsync(bookId);
        await SolveAsync(plan.Id, ids[0]);
        var dto = await _service.RecordAttemptAsync(UserId, plan.Id, new RecordWoodpeckerAttemptDto { BookPuzzleId = ids[0], Solved = true, TimeSeconds = 5, HintsUsed = 3 });
        Assert.Equal(0, dto.Cycles[0].Hinted);
        Assert.Equal(0, (await _db.WoodpeckerAttempts.SingleAsync()).HintsUsed);
    }

    [Fact]
    public async Task CycleStats_CountHintedAndSolvedWithHint_SolvedWithHintStaysSolved()
    {
        var (bookId, ids) = await SeedBookAsync("WP", 5);
        var plan = await CreateAsync(bookId);
        Task<WoodpeckerPlanDto> Rec(int i, bool solved, int hints) => _service.RecordAttemptAsync(UserId, plan.Id,
            new RecordWoodpeckerAttemptDto { BookPuzzleId = ids[i], Solved = solved, TimeSeconds = 20, HintsUsed = hints });
        await Rec(0, true, 0);
        await Rec(1, true, 1);
        await Rec(2, false, 2);
        var dto = await Rec(3, true, 3);

        var c = dto.Cycles[0];
        Assert.Equal(4, c.Attempted);
        Assert.Equal(3, c.Solved);            // gelöst mit Tipp zählt als gelöst
        Assert.Equal(3, c.Hinted);            // inkl. des gescheiterten Versuchs mit Tipp
        Assert.Equal(2, c.SolvedWithHint);    // sauber gelöst = 3 − 2 = 1
        Assert.Equal(80, c.TimeSeconds);
    }

    [Fact]
    public async Task Import_TakesCourseAttemptHintsUsed()
    {
        var (bookId, ids) = await SeedBookAsync("WP", 3);
        var start = _clock.Now.AddHours(-6);
        _db.CourseAttempts.AddRange(
            new CourseAttempt { UserId = UserId, BookId = bookId, BookPuzzleId = ids[0], Solved = true, TimeSeconds = 20, HintsUsed = 2, AttemptedAt = start.AddHours(1) },
            new CourseAttempt { UserId = UserId, BookId = bookId, BookPuzzleId = ids[1], Solved = true, TimeSeconds = 20, HintsUsed = 0, AttemptedAt = start.AddHours(2) },
            new CourseAttempt { UserId = UserId, BookId = bookId, BookPuzzleId = ids[2], Solved = false, TimeSeconds = 20, HintsUsed = 7, AttemptedAt = start.AddHours(3) });
        await _db.SaveChangesAsync();

        var plan = await _service.CreateAsync(UserId, false, new CreateWoodpeckerPlanDto { BookIds = { bookId }, StartedAt = start });

        var hints = await _db.WoodpeckerAttempts.OrderBy(a => a.BookPuzzleId).Select(a => a.HintsUsed).ToListAsync();
        Assert.Equal(new[] { 2, 0, 3 }, hints);   // geklemmt wie beim Melden
        Assert.Equal(2, plan.Cycles[0].Hinted);
        Assert.Equal(1, plan.Cycles[0].SolvedWithHint);
    }

    [Fact]
    public async Task RecordAttempt_PuzzleOfOtherCourse_NotFound()
    {
        var (bookId, _) = await SeedBookAsync("WP", 3);
        var (_, otherIds) = await SeedBookAsync("Andere", 1);
        var plan = await CreateAsync(bookId);
        await Assert.ThrowsAsync<NotFoundException>(() => SolveAsync(plan.Id, otherIds[0]));
    }

    [Fact]
    public async Task FirstCycle_DeadlineAsks_FinishEndsAtDeadline_ThenBreakOfOneDay_ThenRandomFromSetOnly()
    {
        var (bookId, ids) = await SeedBookAsync("WP", 10);
        var plan = await CreateAsync(bookId);
        await SolveAsync(plan.Id, ids[0]);
        await SolveAsync(plan.Id, ids[1]);
        await SolveAsync(plan.Id, ids[2]);

        _clock.Now = _clock.Now.AddDays(28).AddHours(1);
        var dto = await _service.GetAsync(UserId, plan.Id);
        // Seit 1.007.0 endet Zyklus 1 nicht mehr still an der Frist — die App fragt.
        Assert.Equal("solving", dto.Status);
        Assert.True(dto.DeadlinePassed);
        Assert.Null(dto.Cycles[0].FinishedAt);
        dto = await _service.FinishCycleAsync(UserId, plan.Id);
        Assert.False(dto.DeadlinePassed);
        Assert.Equal("break", dto.Status);                         // Ende = Frist (1 h vorbei), Pause läuft noch
        Assert.Equal(dto.Cycles[0].Deadline, dto.Cycles[0].FinishedAt);
        await Assert.ThrowsAsync<ConflictException>(() => _service.StartNextCycleAsync(UserId, plan.Id));

        _clock.Now = _clock.Now.AddDays(1);
        Assert.Equal("ready", (await _service.GetAsync(UserId, plan.Id)).Status);
        dto = await _service.StartNextCycleAsync(UserId, plan.Id);
        Assert.Equal(2, dto.CurrentCycle);
        Assert.Equal(14, dto.Cycles[1].TargetDays);

        var seen = new HashSet<int>();
        for (var i = 0; i < 3; i++)
        {
            var next = await _service.GetNextAsync(UserId, plan.Id);
            Assert.NotNull(next.Puzzle);
            Assert.Contains(next.Puzzle!.Id, ids.Take(3));        // nur der Satz, nie Aufgabe 4–10
            Assert.True(seen.Add(next.Puzzle.Id));                // keine Wiederholung im Zyklus
            await SolveAsync(plan.Id, next.Puzzle.Id);
        }
        dto = await _service.GetAsync(UserId, plan.Id);
        Assert.NotNull(dto.Cycles[1].FinishedAt);
        // Zyklus 2 innerhalb eines Tages geschafft → Methode abgeschlossen.
        Assert.Equal("completed", dto.Status);
        Assert.NotNull(dto.CompletedAt);
    }

    [Fact]
    public async Task SecondCycle_TakingLongerThanADay_ContinuesWithThirdCycle()
    {
        var (bookId, ids) = await SeedBookAsync("WP", 2);
        var plan = await CreateAsync(bookId);
        await SolveAsync(plan.Id, ids[0]);
        await _service.FinishSetAsync(UserId, plan.Id);
        _clock.Now = _clock.Now.AddDays(2);
        await _service.StartNextCycleAsync(UserId, plan.Id);
        _clock.Now = _clock.Now.AddDays(3);
        var dto = await SolveAsync(plan.Id, ids[0]);
        Assert.Null(dto.CompletedAt);
        Assert.Equal("break", dto.Status);
        _clock.Now = _clock.Now.AddDays(1);
        dto = await _service.StartNextCycleAsync(UserId, plan.Id);
        Assert.Equal(3, dto.CurrentCycle);
        Assert.Equal(7, dto.Cycles[2].TargetDays);
    }

    // ===== Vertauschte Farben (Issue 36) =====

    private async Task<WoodpeckerPlanDto> NextCycleAsync(int planId, int puzzleId, bool? swap)
    {
        _clock.Now = _clock.Now.AddDays(2);
        var dto = await _service.StartNextCycleAsync(UserId, planId, swapColors: swap);
        _clock.Now = _clock.Now.AddDays(2);   // länger als ein Tag, sonst wäre die Methode fertig
        await SolveAsync(planId, puzzleId);
        return dto;
    }

    [Fact]
    public async Task Swap_OffByDefault_ChosenPerCycle_AndKept()
    {
        var (bookId, ids) = await SeedBookAsync("WP", 1);
        var plan = await CreateAsync(bookId);
        Assert.False(plan.SwapEverySecond);
        Assert.False(plan.NextSwapColors);
        Assert.False(plan.Cycles[0].ColorsSwapped);
        await SolveAsync(plan.Id, ids[0]);

        Assert.False((await NextCycleAsync(plan.Id, ids[0], null)).Cycles[1].ColorsSwapped);
        Assert.True((await NextCycleAsync(plan.Id, ids[0], true)).Cycles[2].ColorsSwapped);   // auch in einem ungeraden Zyklus
        Assert.False((await NextCycleAsync(plan.Id, ids[0], false)).Cycles[3].ColorsSwapped);
        Assert.Equal(new[] { false, false, true, false },
            (await _service.GetAsync(UserId, plan.Id)).Cycles.Select(c => c.ColorsSwapped));
    }

    [Fact]
    public async Task Swap_EverySecond_IsPresetForEvenCycles_AndNeverTouchesRunningOne()
    {
        var (bookId, ids) = await SeedBookAsync("WP", 1);
        var plan = await CreateAsync(bookId);
        var dto = await _service.UpdateSwapAsync(UserId, plan.Id, true);
        Assert.True(dto.SwapEverySecond);
        Assert.True(dto.NextSwapColors);
        Assert.False(dto.Cycles[0].ColorsSwapped);   // Zyklus 1 bleibt normal
        await SolveAsync(plan.Id, ids[0]);

        dto = await NextCycleAsync(plan.Id, ids[0], null);
        Assert.True(dto.Cycles[1].ColorsSwapped);
        Assert.False(dto.NextSwapColors);            // Zyklus 3
        dto = await _service.UpdateSwapAsync(UserId, plan.Id, false);
        Assert.True(dto.Cycles[1].ColorsSwapped);    // schon begonnen: unverändert
        await _service.UpdateSwapAsync(UserId, plan.Id, true);

        Assert.False((await NextCycleAsync(plan.Id, ids[0], null)).Cycles[2].ColorsSwapped);
        Assert.False((await NextCycleAsync(plan.Id, ids[0], false)).Cycles[3].ColorsSwapped);   // Schalter schlägt Vorbelegung
        await Assert.ThrowsAsync<NotFoundException>(() => _service.UpdateSwapAsync(OtherUserId, plan.Id, true));
    }

    [Fact]
    public async Task Swap_SamePuzzleAndSameCounting()
    {
        var (bookId, ids) = await SeedBookAsync("WP", 1);
        var plan = await CreateAsync(bookId);
        var original = (await _service.GetNextAsync(UserId, plan.Id)).Puzzle!;
        await SolveAsync(plan.Id, ids[0]);
        _clock.Now = _clock.Now.AddDays(2);
        await _service.StartNextCycleAsync(UserId, plan.Id, swapColors: true);

        var next = await _service.GetNextAsync(UserId, plan.Id);
        Assert.True(next.Plan.Cycles[1].ColorsSwapped);
        Assert.Equal((original.Id, original.Fen, original.Moves), (next.Puzzle!.Id, next.Puzzle.Fen, next.Puzzle.Moves));   // gespiegelt wird im Löser
        await SolveAsync(plan.Id, ids[0]);
        var same = (await _service.GetStatsAsync(UserId, plan.Id)).Cycles[0].SameAsNow;
        Assert.Equal(1, same!.Count);
    }

    /// <summary>Zyklus 2 mit drei Aufgaben im Satz; nur eine davon bearbeitet. Uhr steht kurz nach Beginn von Zyklus 2.</summary>
    private async Task<(int PlanId, List<int> Ids, DateTime Start2)> SecondCycleWithOneOfThreeAsync()
    {
        var (bookId, ids) = await SeedBookAsync("WP", 3);
        var plan = await CreateAsync(bookId);
        foreach (var id in ids) await SolveAsync(plan.Id, id);   // Zyklus 1: alle drei → endet von selbst
        _clock.Now = _clock.Now.AddDays(2);
        var dto = await _service.StartNextCycleAsync(UserId, plan.Id);
        Assert.Equal(2, dto.CurrentCycle);
        _clock.Now = _clock.Now.AddDays(2);
        await SolveAsync(plan.Id, ids[0]);
        return (plan.Id, ids, dto.Cycles[1].StartedAt);
    }

    [Fact]
    public async Task SecondCycle_DeadlinePassed_Unfinished_IsFlaggedWithSuggestion_AndStillSolvable()
    {
        var (planId, ids, start2) = await SecondCycleWithOneOfThreeAsync();
        var dto = await _service.GetAsync(UserId, planId);
        Assert.False(dto.DeadlinePassed);
        Assert.Null(dto.SuggestedExtensionDays);

        _clock.Now = start2.AddDays(14).AddHours(2);
        dto = await _service.GetAsync(UserId, planId);
        Assert.Equal("solving", dto.Status);
        Assert.True(dto.DeadlinePassed);
        // 1 Aufgabe in 14 Tagen → 2 offene brauchen 28 Tage (Obergrenze).
        Assert.Equal(28, dto.SuggestedExtensionDays);

        // Bis zur Entscheidung läuft der Zyklus weiter (Versuche aus der Offline-Warteschlange gehen nicht verloren).
        dto = await SolveAsync(planId, ids[1]);
        Assert.Equal(2, dto.Cycles[1].Attempted);
        Assert.True(dto.DeadlinePassed);
    }

    [Fact]
    public async Task ExtendCycle_AfterDeadline_CountsFromNow_ClearsQuestion_KeepsTargetDays()
    {
        var (planId, ids, start2) = await SecondCycleWithOneOfThreeAsync();
        _clock.Now = start2.AddDays(16);
        var dto = await _service.ExtendCycleAsync(UserId, planId, 3);
        var c = dto.Cycles[1];
        Assert.Equal(_clock.Now.AddDays(3), c.Deadline);
        Assert.Equal(c.Deadline, c.ExtendedUntil);
        Assert.Equal(14, c.TargetDays);                    // Buchzahl bleibt
        Assert.False(dto.DeadlinePassed);
        Assert.Equal(c.ExtendedUntil, (await _db.WoodpeckerCycles.SingleAsync(x => x.Number == 2)).ExtendedUntil);

        // Vor der neuen Frist: abschließen geht nicht, noch einmal verlängern hängt an die Frist an.
        await Assert.ThrowsAsync<ConflictException>(() => _service.FinishCycleAsync(UserId, planId));
        dto = await _service.ExtendCycleAsync(UserId, planId, 2);
        Assert.Equal(_clock.Now.AddDays(5), dto.Cycles[1].Deadline);

        // Fertig in der Verlängerung → endet wie gewohnt, nächster Zyklus halbiert nach der Buchzahl (7 Tage).
        await SolveAsync(planId, ids[1]);
        dto = await SolveAsync(planId, ids[2]);
        Assert.NotNull(dto.Cycles[1].FinishedAt);
        _clock.Now = _clock.Now.AddDays(1).AddMinutes(1);
        dto = await _service.StartNextCycleAsync(UserId, planId);
        Assert.Equal(7, dto.Cycles[2].TargetDays);
        Assert.Null(dto.Cycles[2].ExtendedUntil);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(29)]
    public async Task ExtendCycle_DaysOutOfRange_Rejected(int days)
    {
        var (planId, _, _) = await SecondCycleWithOneOfThreeAsync();
        await Assert.ThrowsAsync<DomainValidationException>(() => _service.ExtendCycleAsync(UserId, planId, days));
    }

    [Fact]
    public async Task FinishCycle_AfterDeadline_EndsAtDeadline_OpenStayUnattempted_ThenBreak()
    {
        var (planId, _, start2) = await SecondCycleWithOneOfThreeAsync();
        await Assert.ThrowsAsync<ConflictException>(() => _service.FinishCycleAsync(UserId, planId));   // Zeit noch nicht um

        _clock.Now = start2.AddDays(20);                    // sechs Tage nach der Frist entschieden
        var dto = await _service.FinishCycleAsync(UserId, planId);
        var c = dto.Cycles[1];
        Assert.Equal(start2.AddDays(14), c.FinishedAt);    // Dauer = Frist, nicht bis zur Entscheidung
        Assert.Equal(1, c.Attempted);                       // offene Aufgaben bekommen keinen Versuch
        Assert.Null(dto.CompletedAt);
        Assert.False(dto.DeadlinePassed);
        Assert.Equal("ready", dto.Status);                  // Pause (1 Tag ab Frist) ist längst vorbei
        await Assert.ThrowsAsync<ConflictException>(() => _service.FinishCycleAsync(UserId, planId));
        dto = await _service.StartNextCycleAsync(UserId, planId);
        Assert.Equal(3, dto.CurrentCycle);
    }

    [Fact]
    public async Task FinishCycle_AttemptAfterDeadline_EndsAtLastAttempt()
    {
        var (planId, ids, start2) = await SecondCycleWithOneOfThreeAsync();
        _clock.Now = start2.AddDays(15);
        await SolveAsync(planId, ids[1]);
        var solvedAt = _clock.Now;
        _clock.Now = start2.AddDays(17);
        var dto = await _service.FinishCycleAsync(UserId, planId);
        Assert.Equal(solvedAt, dto.Cycles[1].FinishedAt);
        Assert.Equal("ready", dto.Status);
    }

    [Fact]
    public async Task FinishCycle_SeventhCycle_CompletesMethod()
    {
        var (bookId, ids) = await SeedBookAsync("WP", 2);
        var plan = await CreateAsync(bookId);
        await SolveAsync(plan.Id, ids[0]);
        await _service.FinishSetAsync(UserId, plan.Id);
        for (var n = 2; n <= 7; n++)
        {
            _clock.Now = _clock.Now.AddDays(2);
            await _service.StartNextCycleAsync(UserId, plan.Id);
            if (n < 7)
            {
                _clock.Now = _clock.Now.AddDays(2);
                await SolveAsync(plan.Id, ids[0]);           // > 1 Tag → Methode läuft weiter
            }
        }
        _clock.Now = _clock.Now.AddDays(2);                 // Zyklus 7 (1 Tag) abgelaufen, Aufgabe offen
        var dto = await _service.GetAsync(UserId, plan.Id);
        Assert.True(dto.DeadlinePassed);
        dto = await _service.FinishCycleAsync(UserId, plan.Id);
        Assert.Equal("completed", dto.Status);
        Assert.NotNull(dto.CompletedAt);
    }

    [Fact]
    public async Task FirstCycle_DeadlinePassed_WithoutSet_NotFlagged_ExtendPossible()
    {
        var (bookId, _) = await SeedBookAsync("WP", 3);
        var plan = await CreateAsync(bookId);
        _clock.Now = _clock.Now.AddDays(30);
        var dto = await _service.GetAsync(UserId, plan.Id);
        Assert.False(dto.DeadlinePassed);                   // nichts zum Abschließen
        dto = await _service.ExtendCycleAsync(UserId, plan.Id, 7);
        Assert.Equal(_clock.Now.AddDays(7), dto.Cycles[0].Deadline);
    }

    [Fact]
    public async Task FirstCycle_Extended_ImportsCourseAttemptsUntilNewDeadline()
    {
        var (bookId, ids) = await SeedBookAsync("WP", 5);
        var plan = await CreateAsync(bookId);
        await SolveAsync(plan.Id, ids[0]);
        var start = _clock.Now;
        _clock.Now = start.AddDays(29);
        var dto = await _service.GetAsync(UserId, plan.Id);
        Assert.True(dto.DeadlinePassed);
        Assert.Equal(28, dto.SuggestedExtensionDays);       // 4 offen bei 1 Aufgabe in 29 Tagen
        await _service.ExtendCycleAsync(UserId, plan.Id, 5);
        _db.CourseAttempts.Add(new CourseAttempt
        {
            UserId = UserId, BookId = bookId, BookPuzzleId = ids[1], Solved = true, TimeSeconds = 10,
            AttemptedAt = start.AddDays(30),
        });
        await _db.SaveChangesAsync();
        dto = await _service.GetAsync(UserId, plan.Id);
        Assert.Equal(2, dto.SetSize);
    }

    [Fact]
    public async Task ExtendAndFinishCycle_ArchivedOrForeign_Rejected()
    {
        var (planId, _, start2) = await SecondCycleWithOneOfThreeAsync();
        await Assert.ThrowsAsync<NotFoundException>(() => _service.ExtendCycleAsync(OtherUserId, planId, 3));
        await Assert.ThrowsAsync<NotFoundException>(() => _service.FinishCycleAsync(OtherUserId, planId));
        _clock.Now = start2.AddDays(15);
        await _service.ArchiveAsync(UserId, planId);
        await Assert.ThrowsAsync<ConflictException>(() => _service.ExtendCycleAsync(UserId, planId, 3));
        await Assert.ThrowsAsync<ConflictException>(() => _service.FinishCycleAsync(UserId, planId));
        Assert.False((await _service.GetAsync(UserId, planId)).DeadlinePassed);   // archiviert fragt nicht
    }

    [Theory]
    [InlineData(2, 10, 20, 10.0, 5)]     // 2/Tag, 10 offen → 5 Tage
    [InlineData(2, 1, 20, 10.0, 1)]
    [InlineData(2, 100, 1, 14.0, 28)]    // Obergrenze
    [InlineData(3, 5, 0, 7.0, 7)]        // ohne Tempo: Zieldauer
    [InlineData(2, 5, 5, 0.2, 1)]        // weniger als ein Tag gilt als ein Tag
    [InlineData(2, 0, 5, 3.0, 1)]
    public void SuggestExtensionDays_FromPace(int number, int open, int attempted, double elapsed, int expected) =>
        Assert.Equal(expected, WoodpeckerRules.SuggestExtensionDays(WoodpeckerRules.TargetDays(number), open, attempted, elapsed));

    [Fact]
    public async Task FinishSet_WithoutAnyPuzzle_Rejected()
    {
        var (bookId, _) = await SeedBookAsync("WP", 2);
        var plan = await CreateAsync(bookId);
        await Assert.ThrowsAsync<DomainValidationException>(() => _service.FinishSetAsync(UserId, plan.Id));
    }

    [Fact]
    public async Task UpdateStart_Backdates_ButNotAfterFirstAttempt()
    {
        var (bookId, ids) = await SeedBookAsync("WP", 3);
        var plan = await CreateAsync(bookId);
        _clock.Now = _clock.Now.AddHours(2);
        await SolveAsync(plan.Id, ids[0]);

        var earlier = _clock.Now.AddDays(-3);
        var dto = await _service.UpdateStartAsync(UserId, plan.Id, earlier);
        Assert.Equal(earlier, dto.Cycles[0].StartedAt);
        _clock.Now = _clock.Now.AddMinutes(10);   // erster Versuch liegt jetzt 10 min zurück
        await Assert.ThrowsAsync<DomainValidationException>(() => _service.UpdateStartAsync(UserId, plan.Id, _clock.Now.AddMinutes(-1)));
    }

    // ===== Ein Training je Nutzer + Archiv (0.958.0, Nutzerentscheidung 10.11.) =====

    [Fact]
    public async Task Create_SecondWithoutArchiveCurrent_Conflict()
    {
        var (bookId, _) = await SeedBookAsync("WP", 2);
        var (book2, _) = await SeedBookAsync("WP2", 2);
        await CreateAsync(bookId);
        var ex = await Assert.ThrowsAsync<ConflictException>(() => CreateAsync(book2));
        Assert.Equal(ApiErrorCodes.WoodpeckerActiveExists, ex.Code);
        Assert.Equal(1, await _db.WoodpeckerPlans.CountAsync());
    }

    [Fact]
    public async Task Create_CompletedButNotArchived_StillBlocks()
    {
        var (bookId, _) = await SeedBookAsync("WP", 2);
        var first = await CreateAsync(bookId);
        var row = await _db.WoodpeckerPlans.SingleAsync(p => p.Id == first.Id);
        row.CompletedAt = _clock.Now;
        await _db.SaveChangesAsync();
        await Assert.ThrowsAsync<ConflictException>(() => CreateAsync(bookId));
    }

    [Fact]
    public async Task Create_WithArchiveCurrent_ArchivesOldAndCreatesNew()
    {
        var (bookId, _) = await SeedBookAsync("WP", 2);
        var (book2, _) = await SeedBookAsync("WP2", 2);
        var old = await CreateAsync(bookId);
        _clock.Now = _clock.Now.AddHours(1);
        var fresh = await _service.CreateAsync(UserId, false,
            new CreateWoodpeckerPlanDto { BookIds = new() { book2 }, ArchiveCurrent = true });

        Assert.Null(fresh.ArchivedAt);
        Assert.Equal("solving", fresh.Status);
        var list = await _service.ListAsync(UserId);
        Assert.Equal(2, list.Count);
        var archived = list.Single(p => p.Id == old.Id);
        Assert.Equal(_clock.Now, archived.ArchivedAt);
        Assert.Equal("archived", archived.Status);
        Assert.Null(list.Single(p => p.Id == fresh.Id).ArchivedAt);   // Liste liefert archivedAt je Plan
    }

    [Fact]
    public async Task Create_WithArchiveCurrent_ArchivesAllLegacyActives()
    {
        var (bookId, _) = await SeedBookAsync("WP", 2);
        // Altbestand: zwei aktive aus der Zeit vor der Regel.
        for (var i = 0; i < 2; i++)
            _db.WoodpeckerPlans.Add(new WoodpeckerPlan
            {
                UserId = UserId, Name = "alt" + i, CreatedAt = _clock.Now.AddDays(-5),
                Books = { new WoodpeckerPlanBook { BookId = bookId, Position = 0 } },
                Cycles = { new WoodpeckerCycle { Number = 1, StartedAt = _clock.Now.AddDays(-5) } },
            });
        await _db.SaveChangesAsync();
        await Assert.ThrowsAsync<ConflictException>(() => CreateAsync(bookId));

        await _service.CreateAsync(UserId, false, new CreateWoodpeckerPlanDto { BookIds = new() { bookId }, ArchiveCurrent = true });
        Assert.Equal(1, await _db.WoodpeckerPlans.CountAsync(p => p.UserId == UserId && p.ArchivedAt == null));
        Assert.Equal(2, await _db.WoodpeckerPlans.CountAsync(p => p.UserId == UserId && p.ArchivedAt != null));
    }

    [Fact]
    public async Task Create_OtherUsersActivePlan_DoesNotBlock()
    {
        var (bookId, _) = await SeedBookAsync("WP", 2);
        await _service.CreateAsync(OtherUserId, true, new CreateWoodpeckerPlanDto { BookIds = new() { bookId } });
        var mine = await CreateAsync(bookId);
        Assert.Null(mine.ArchivedAt);
    }

    [Fact]
    public async Task Archive_MidCycle_ThenNewPlanAllowed_AndUnarchiveBlockedWhileActive()
    {
        var (bookId, ids) = await SeedBookAsync("WP", 3);
        var plan = await CreateAsync(bookId);
        await SolveAsync(plan.Id, ids[0]);

        var archived = await _service.ArchiveAsync(UserId, plan.Id);
        Assert.Equal("archived", archived.Status);
        Assert.Equal(_clock.Now, archived.ArchivedAt);
        Assert.Equal(1, archived.SetSize);                                     // bleibt lesbar
        Assert.Equal(_clock.Now, (await _service.ArchiveAsync(UserId, plan.Id)).ArchivedAt);   // zweimal = unverändert

        var fresh = await CreateAsync(bookId);                                 // ohne archiveCurrent möglich
        var ex = await Assert.ThrowsAsync<ConflictException>(() => _service.UnarchiveAsync(UserId, plan.Id));
        Assert.Equal(ApiErrorCodes.WoodpeckerActiveExists, ex.Code);

        await _service.ArchiveAsync(UserId, fresh.Id);
        var restored = await _service.UnarchiveAsync(UserId, plan.Id);
        Assert.Null(restored.ArchivedAt);
        Assert.Equal("solving", restored.Status);
        await SolveAsync(plan.Id, ids[1]);                                     // wieder beschreibbar
    }

    [Fact]
    public async Task ArchivedPlan_IsReadOnly_AllWritesAndNextConflict()
    {
        var (bookId, ids) = await SeedBookAsync("WP", 3);
        var plan = await CreateAsync(bookId);
        await SolveAsync(plan.Id, ids[0]);
        await _service.ArchiveAsync(UserId, plan.Id);

        async Task AssertArchived(Func<Task> call) =>
            Assert.Equal(ApiErrorCodes.WoodpeckerArchived, (await Assert.ThrowsAsync<ConflictException>(call)).Code);
        await AssertArchived(() => _service.GetNextAsync(UserId, plan.Id));
        await AssertArchived(() => SolveAsync(plan.Id, ids[1]));
        await AssertArchived(() => _service.StartNextCycleAsync(UserId, plan.Id));
        await AssertArchived(() => _service.FinishSetAsync(UserId, plan.Id));
        await AssertArchived(() => _service.UpdateStartAsync(UserId, plan.Id, _clock.Now.AddDays(-1)));
        await AssertArchived(() => _service.UpdateSwapAsync(UserId, plan.Id, true));

        Assert.Equal("archived", (await _service.GetAsync(UserId, plan.Id)).Status);   // lesen geht
        await _service.DeleteAsync(UserId, plan.Id);                                   // löschen auch
        Assert.Empty(await _service.ListAsync(UserId));
    }

    [Fact]
    public async Task Refresh_LeavesArchivedPlanAlone_NoDeadlineNoImport()
    {
        var (bookId, ids) = await SeedBookAsync("WP", 3);
        var plan = await CreateAsync(bookId);
        await SolveAsync(plan.Id, ids[0]);
        await _service.ArchiveAsync(UserId, plan.Id);

        // Kurs-Versuch nach der Archivierung, dann Frist von Zyklus 1 weit vorbei.
        _db.CourseAttempts.Add(new CourseAttempt
        {
            UserId = UserId, BookId = bookId, BookPuzzleId = ids[1], Solved = true, TimeSeconds = 10,
            AttemptedAt = _clock.Now.AddHours(1),
        });
        await _db.SaveChangesAsync();
        _clock.Now = _clock.Now.AddDays(40);

        var dto = await _service.GetAsync(UserId, plan.Id);
        Assert.Null(dto.Cycles[0].FinishedAt);          // Frist zieht nicht nach
        Assert.Equal(1, dto.SetSize);                    // kein Import
        Assert.Equal("archived", (await _service.ListAsync(UserId)).Single().Status);
        Assert.Equal(1, await _db.WoodpeckerSetItems.CountAsync());
    }

    [Fact]
    public async Task ArchiveAndUnarchive_OtherUsersPlan_NotFound()
    {
        var (bookId, _) = await SeedBookAsync("WP", 2);
        var plan = await CreateAsync(bookId);
        await Assert.ThrowsAsync<NotFoundException>(() => _service.ArchiveAsync(OtherUserId, plan.Id));
        await _service.ArchiveAsync(UserId, plan.Id);
        await Assert.ThrowsAsync<NotFoundException>(() => _service.UnarchiveAsync(OtherUserId, plan.Id));
    }

    [Fact]
    public async Task OtherUsersPlan_NotFound()
    {
        var (bookId, _) = await SeedBookAsync("WP", 2);
        var plan = await CreateAsync(bookId);
        await Assert.ThrowsAsync<NotFoundException>(() => _service.GetAsync(OtherUserId, plan.Id));
        await Assert.ThrowsAsync<NotFoundException>(() => _service.DeleteAsync(OtherUserId, plan.Id));
    }

    [Fact]
    public async Task Delete_RemovesPlanWithSetAndAttempts()
    {
        var (bookId, ids) = await SeedBookAsync("WP", 2);
        var plan = await CreateAsync(bookId);
        await SolveAsync(plan.Id, ids[0]);
        await _service.DeleteAsync(UserId, plan.Id);
        Assert.Empty(await _service.ListAsync(UserId));
        Assert.Equal(0, await _db.WoodpeckerSetItems.CountAsync());
        Assert.Equal(0, await _db.WoodpeckerAttempts.CountAsync());
    }

    private Task<WoodpeckerPlanDto> SolveTimedAsync(int planId, int puzzleId, bool solved, int seconds) =>
        _service.RecordAttemptAsync(UserId, planId, new RecordWoodpeckerAttemptDto { BookPuzzleId = puzzleId, Solved = solved, TimeSeconds = seconds });

    [Fact]
    public async Task Stats_SecondCycle_ComparesSamePuzzles_WithLabels()
    {
        var (bookId, ids) = await SeedBookAsync("WP", 4);   // Aufgabe 4 bleibt außerhalb des Satzes
        foreach (var bp in _db.BookPuzzles.Where(b => ids.Contains(b.Id))) bp.Title = "Exercise " + bp.Round;
        await _db.SaveChangesAsync();
        var plan = await CreateAsync(bookId);
        await SolveTimedAsync(plan.Id, ids[0], true, 100);
        await SolveTimedAsync(plan.Id, ids[1], false, 200);
        await SolveTimedAsync(plan.Id, ids[2], true, 300);
        await _service.FinishSetAsync(UserId, plan.Id);
        _clock.Now = _clock.Now.AddDays(1).AddMinutes(1);
        await _service.StartNextCycleAsync(UserId, plan.Id);
        await SolveTimedAsync(plan.Id, ids[0], true, 50);
        await SolveTimedAsync(plan.Id, ids[1], true, 100);

        var stats = await _service.GetStatsAsync(UserId, plan.Id);
        Assert.Equal(2, stats.CurrentCycle);
        Assert.Equal(3, stats.SetSize);
        var same = stats.Cycles[0].SameAsNow!;
        Assert.Equal(2, same.Count);           // Aufgabe 3 ist in Zyklus 2 noch offen
        Assert.Equal(150, same.SecondsNow);
        Assert.Equal(300, same.SecondsThen);
        Assert.Equal(0.5, same.TimeRatio!.Value, 6);
        Assert.Equal(1, stats.Changes!.Improved);
        Assert.Null(stats.Forecast);           // 2 gemeinsame < 10
        Assert.Equal("Exercise 2", stats.Slowest[0].Label);
        Assert.Equal(200, stats.Slowest[0].SecondsPrev);
    }

    [Fact]
    public async Task Stats_OtherUsersPlan_NotFound()
    {
        var (bookId, _) = await SeedBookAsync("WP", 2);
        var plan = await CreateAsync(bookId);
        await Assert.ThrowsAsync<NotFoundException>(() => _service.GetStatsAsync(OtherUserId, plan.Id));
    }

    // ===== „Heute bearbeitet“ (TodayAttempted, 0.993.0) =====

    /// <summary>Uhr: 14.10.2026 12:00 UTC. Drei Versuche um 13.10. 21:59, 13.10. 22:00 und 14.10. 12:00 UTC. Der lokale
    /// Tag beginnt je nach Zeitzone woanders: UTC 14.10. 00:00 → 1; UTC+2 13.10. 22:00 → 2 (23:59 gestern zählt nicht,
    /// 00:00 heute schon); UTC−13 13.10. 13:00 → 3; UTC−10 14.10. 10:00 → 1.</summary>
    [Fact]
    public async Task TodayAttempted_CountsFromViewersLocalMidnight()
    {
        var (bookId, ids) = await SeedBookAsync("WP", 5);
        _clock.Now = new DateTime(2026, 10, 13, 21, 0, 0, DateTimeKind.Utc);
        var plan = await CreateAsync(bookId);
        _clock.Now = new DateTime(2026, 10, 13, 21, 59, 0, DateTimeKind.Utc);
        await SolveAsync(plan.Id, ids[0]);
        _clock.Now = new DateTime(2026, 10, 13, 22, 0, 0, DateTimeKind.Utc);
        await SolveAsync(plan.Id, ids[1], solved: false);
        _clock.Now = new DateTime(2026, 10, 14, 12, 0, 0, DateTimeKind.Utc);
        await SolveAsync(plan.Id, ids[2]);

        Assert.Equal(1, (await _service.GetAsync(UserId, plan.Id)).TodayAttempted);
        Assert.Equal(2, (await _service.GetAsync(UserId, plan.Id, utcOffsetMinutes: 120)).TodayAttempted);
        Assert.Equal(3, (await _service.GetAsync(UserId, plan.Id, utcOffsetMinutes: -780)).TodayAttempted);
        Assert.Equal(1, (await _service.GetAsync(UserId, plan.Id, utcOffsetMinutes: -600)).TodayAttempted);
        // Unsinnige Angabe wird wie bei /stats auf ±14 h geklemmt: UTC+14 → Tag beginnt 14.10. 10:00 UTC → 1 (ungeklemmt
        // wären es 3), UTC−14 → Tag beginnt 13.10. 14:00 UTC → 3 (ungeklemmt 1).
        Assert.Equal(1, (await _service.GetAsync(UserId, plan.Id, utcOffsetMinutes: 99_999)).TodayAttempted);
        Assert.Equal(3, (await _service.GetAsync(UserId, plan.Id, utcOffsetMinutes: -99_999)).TodayAttempted);
        // Liste und „nächste Aufgabe“ liefern dieselbe Zahl.
        Assert.Equal(2, (await _service.ListAsync(UserId, utcOffsetMinutes: 120)).Single().TodayAttempted);
        Assert.Equal(2, (await _service.GetNextAsync(UserId, plan.Id, utcOffsetMinutes: 120)).Plan.TodayAttempted);
    }

    [Fact]
    public async Task TodayAttempted_RecordAttempt_ReturnsNewCount_SecondTryOnSamePuzzleDoesNotCount()
    {
        var (bookId, ids) = await SeedBookAsync("WP", 3);
        var plan = await CreateAsync(bookId);
        Assert.Equal(0, plan.TodayAttempted);
        Assert.Equal(1, (await SolveAsync(plan.Id, ids[0], solved: false)).TodayAttempted);
        Assert.Equal(1, (await SolveAsync(plan.Id, ids[0])).TodayAttempted);   // je Zyklus zählt der erste Versuch
        Assert.Equal(2, (await SolveAsync(plan.Id, ids[1])).TodayAttempted);
    }

    /// <summary>Nur der LAUFENDE Zyklus: Zyklus 1 (2 Aufgaben) endet, einen Tag später beginnt Zyklus 2 mit 1 Versuch.
    /// Eine Zeitzone, deren Tag beide umfasst, gibt es nicht (Pause ≥ 24 h) — die alten Versuche werden deshalb für den
    /// Test auf heute gelegt: gezählt wird trotzdem nur Zyklus 2.</summary>
    [Fact]
    public async Task TodayAttempted_OnlyCurrentCycle()
    {
        var (bookId, ids) = await SeedBookAsync("WP", 2);
        var plan = await CreateAsync(bookId);
        await SolveAsync(plan.Id, ids[0]);
        await SolveAsync(plan.Id, ids[1]);   // Satz voll → Zyklus 1 endet
        _clock.Now = _clock.Now.AddDays(1).AddMinutes(1);
        var second = await _service.StartNextCycleAsync(UserId, plan.Id);
        Assert.Equal(2, second.CurrentCycle);
        Assert.Equal(0, second.TodayAttempted);
        foreach (var old in await _db.WoodpeckerAttempts.Where(a => a.PlanId == plan.Id && a.Cycle == 1).ToListAsync())
            old.AttemptedAt = _clock.Now;
        await _db.SaveChangesAsync();

        Assert.Equal(1, (await SolveAsync(plan.Id, ids[0])).TodayAttempted);
        Assert.Equal(1, (await _service.GetAsync(UserId, plan.Id)).TodayAttempted);
    }

    [Fact]
    public async Task PlanEndpoints_PassUtcOffsetToTodayAttempted()
    {
        var (bookId, ids) = await SeedBookAsync("WP", 3);
        _clock.Now = new DateTime(2026, 10, 13, 22, 30, 0, DateTimeKind.Utc);   // 14.10. 00:30 in UTC+2
        var plan = await CreateAsync(bookId);
        await SolveAsync(plan.Id, ids[0]);
        _clock.Now = new DateTime(2026, 10, 14, 12, 0, 0, DateTimeKind.Utc);
        var controller = new WoodpeckerController(_service)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, UserId.ToString())], "Test")),
                },
            },
        };
        static T Body<T>(IActionResult r) => Assert.IsType<T>(Assert.IsType<OkObjectResult>(r).Value);

        Assert.Equal(0, Body<WoodpeckerPlanDto>(await controller.Get(plan.Id)).TodayAttempted);            // UTC-Tag
        Assert.Equal(1, Body<WoodpeckerPlanDto>(await controller.Get(plan.Id, 120)).TodayAttempted);       // UTC+2
        Assert.Equal(1, Body<List<WoodpeckerPlanDto>>(await controller.List(120)).Single().TodayAttempted);
        Assert.Equal(1, Body<WoodpeckerNextDto>(await controller.Next(plan.Id, null, 120)).Plan.TodayAttempted);
        var after = Body<WoodpeckerPlanDto>(await controller.RecordAttempt(plan.Id,
            new RecordWoodpeckerAttemptDto { BookPuzzleId = ids[1], Solved = true, TimeSeconds = 20 }, 120));
        Assert.Equal(2, after.TodayAttempted);
    }

    [Fact]
    public async Task StatsEndpoint_OwnPlanOk_ForeignPlanNotFound()
    {
        var (bookId, ids) = await SeedBookAsync("WP", 2);
        var plan = await CreateAsync(bookId);
        await SolveAsync(plan.Id, ids[0]);
        WoodpeckerController As(int user) => new(_service)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, user.ToString())], "Test")),
                },
            },
        };
        var ok = Assert.IsType<OkObjectResult>(await As(UserId).Stats(plan.Id, 60, CancellationToken.None));
        var dto = Assert.IsType<WoodpeckerStatsDto>(ok.Value);
        Assert.Equal(1, dto.Cycles[0].Attempted);
        await Assert.ThrowsAsync<NotFoundException>(() => As(OtherUserId).Stats(plan.Id, 0, CancellationToken.None));
    }

    /// <summary>Im Archiv steht die Uhr: die verbrauchten Tage des laufenden Zyklus wachsen nicht weiter.</summary>
    [Fact]
    public async Task Stats_OfAnArchivedPlan_StopCountingDaysAtTheArchiving()
    {
        var (bookId, _) = await SeedBookAsync("Archiv", 3);
        var plan = await CreateAsync(bookId);
        _clock.Now = _clock.Now.AddDays(4);
        await _service.ArchiveAsync(UserId, plan.Id);
        var used = (await _service.GetStatsAsync(UserId, plan.Id)).Cycles.Select(c => c.DaysUsed).ToList();
        _clock.Now = _clock.Now.AddDays(30);

        Assert.Equal(used, (await _service.GetStatsAsync(UserId, plan.Id)).Cycles.Select(c => c.DaysUsed));
    }
}
