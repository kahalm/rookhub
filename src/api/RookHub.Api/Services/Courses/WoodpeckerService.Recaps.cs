using Microsoft.EntityFrameworkCore;
using RookHub.Api.DTOs.Courses;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Puzzles;

namespace RookHub.Api.Services.Courses;

/// <summary>Recaps: fertige Trainings (auch archivierte) beliebig oft wiederholen — neben dem aktiven Training, ohne Frist und
/// ohne Wirkung auf Zyklen oder Satz.</summary>
public partial class WoodpeckerService
{
    /// <summary>Neue Runde beginnen; läuft schon eine, bleibt es bei ihr.</summary>
    public async Task<WoodpeckerPlanDto> StartRecapAsync(int userId, int planId, CancellationToken ct = default, int utcOffsetMinutes = 0)
    {
        var plan = await LoadAsync(userId, planId, ct);
        if (plan.CompletedAt == null) throw new ConflictException("Finish this Woodpecker training first.");
        var last = await _db.WoodpeckerRecaps.Where(r => r.PlanId == planId).OrderByDescending(r => r.Number).FirstOrDefaultAsync(ct);
        if (last is not { FinishedAt: null })
        {
            var number = (last?.Number ?? 0) + 1;
            if (number > WoodpeckerRules.MaxRecaps) throw new ConflictException($"At most {WoodpeckerRules.MaxRecaps} recaps per training.");
            if (await SetSizeAsync(planId, ct) == 0) throw new ConflictException("This training has no puzzles left.");
            _db.WoodpeckerRecaps.Add(new WoodpeckerRecap { PlanId = planId, Number = number, StartedAt = Now });
            if (!await _db.SaveIgnoringUniqueRaceAsync(ct: ct)) plan = await LoadAsync(userId, planId, ct);   // Doppel-Klick
        }
        return await BuildDtoAsync(plan, utcOffsetMinutes, ct);
    }

    /// <summary>Nächste Aufgabe der Runde: ganzer Satz, gemischt wie ab Zyklus 2, nur aus zugänglichen Kursen (R3-003).</summary>
    public async Task<WoodpeckerNextDto> GetRecapNextAsync(int userId, int planId, int recapId, CancellationToken ct = default,
        bool isAdmin = false, int utcOffsetMinutes = 0)
    {
        var (plan, recap) = await LoadRecapAsync(userId, planId, recapId, ct);
        await FinishRecapIfCompleteAsync(recap, Now, ct);   // die letzte offene Aufgabe kann gelöscht worden sein
        BookPuzzle? line = null;
        if (recap.FinishedAt == null)
        {
            var open = (await PlayableBookIdsAsync(plan, userId, isAdmin, ct)).ToList();
            var ids = await _db.WoodpeckerSetItems
                .Where(i => i.PlanId == planId && open.Contains(i.BookId) && !i.BookPuzzle!.IsInfoOnly)
                .Where(i => !_db.WoodpeckerRecapAttempts.Any(a => a.RecapId == recapId && a.BookPuzzleId == i.BookPuzzleId))
                .Select(i => i.BookPuzzleId).ToListAsync(ct);
            if (ids.Count > 0)
            {
                var id = ids.OrderBy(x => WoodpeckerRules.ShuffleKey(planId, 1000 + recap.Number, x)).ThenBy(x => x).First();
                line = await BookPuzzleService.PuzzleWithBook(_db, id).FirstAsync(ct);
            }
        }
        var puzzle = line == null ? null : await PlanPuzzleAsync(plan, line, isAdmin, ct);
        if (line?.Book?.IsCalculation == true) BookPuzzleService.WithholdSolution(puzzle!);
        return new WoodpeckerNextDto
        {
            Puzzle = puzzle,
            SolvePoint = line == null ? null : await SolvePointAsync(userId, line, ct),
            Plan = await BuildDtoAsync(plan, utcOffsetMinutes, ct),
            Resting = recap.FinishedAt == null && line == null,
        };
    }

    /// <summary>Versuch melden; je Runde zählt der erste. Auch eine schon beendete Runde nimmt ihn an: ein Offline-Versuch gehört
    /// in seine Runde, nicht in die nächste.</summary>
    public async Task<WoodpeckerPlanDto> RecordRecapAttemptAsync(int userId, int planId, int recapId, RecordWoodpeckerAttemptDto dto,
        CancellationToken ct = default, bool isAdmin = false, int utcOffsetMinutes = 0)
    {
        var (plan, recap) = await LoadRecapAsync(userId, planId, recapId, ct);
        var item = await _db.WoodpeckerSetItems.AsNoTracking()
            .Where(i => i.PlanId == planId && i.BookPuzzleId == dto.BookPuzzleId && !i.BookPuzzle!.IsInfoOnly)
            .Select(i => new { i.BookId, i.BookPuzzleId }).FirstOrDefaultAsync(ct);
        if (item == null || !await WoodpeckerLineAccess.CanPlayAsync(_db, plan, item.BookPuzzleId, item.BookId, isAdmin, ct))
            throw new NotFoundException("Puzzle not found.");
        if (!await _db.WoodpeckerRecapAttempts.AnyAsync(a => a.RecapId == recapId && a.BookPuzzleId == item.BookPuzzleId, ct))
        {
            var now = Now;
            var core = AttemptRecording.From(dto.Solved, dto.TimeSeconds, dto.HintsUsed, null, now);
            _db.WoodpeckerRecapAttempts.Add(new WoodpeckerRecapAttempt
            {
                RecapId = recapId, BookId = item.BookId, BookPuzzleId = item.BookPuzzleId,
                Solved = core.Solved, TimeSeconds = core.TimeSeconds, HintsUsed = core.HintsUsed, AttemptedAt = now,
            });
            if (await _db.SaveIgnoringUniqueRaceAsync(ct: ct)) await FinishRecapIfCompleteAsync(recap, now, ct);
            else plan = await LoadAsync(userId, planId, ct);
        }
        return await BuildDtoAsync(plan, utcOffsetMinutes, ct);
    }

    /// <summary>Runde beenden: „x von y“ bleibt stehen, der Satz schrumpft nicht. Ohne Versuch wird sie verworfen und ihre Nummer
    /// wieder frei.</summary>
    public async Task<WoodpeckerPlanDto> FinishRecapAsync(int userId, int planId, int recapId, CancellationToken ct = default, int utcOffsetMinutes = 0)
    {
        var (plan, recap) = await LoadRecapAsync(userId, planId, recapId, ct);
        if (recap.FinishedAt == null)
        {
            if (await _db.WoodpeckerRecapAttempts.AnyAsync(a => a.RecapId == recapId, ct)) recap.FinishedAt = Now;
            else _db.WoodpeckerRecaps.Remove(recap);
            await _db.SaveChangesAsync(ct);
        }
        return await BuildDtoAsync(plan, utcOffsetMinutes, ct);
    }

    /// <summary>Runden mit Vergleich zum letzten Zyklus und zur vorigen Runde, je auf denselben Aufgaben; neueste zuerst.</summary>
    public async Task<List<WoodpeckerRecapDto>> GetRecapsAsync(int userId, int planId, CancellationToken ct = default)
    {
        var plan = await LoadAsync(userId, planId, ct);
        var list = await RecapDtosAsync(planId, ct);
        if (list.Count == 0) return list;
        var rows = (await _db.WoodpeckerRecapAttempts.AsNoTracking().Where(a => a.Recap!.PlanId == planId)
                .Select(a => new { a.RecapId, a.BookPuzzleId, a.Solved, a.TimeSeconds }).ToListAsync(ct))
            .GroupBy(a => a.RecapId).ToDictionary(g => g.Key, g => g.ToDictionary(a => a.BookPuzzleId, a => (a.Solved, a.TimeSeconds)));
        var cycle = Current(plan).Number;
        var lastCycle = await _db.WoodpeckerAttempts.AsNoTracking().Where(a => a.PlanId == planId && a.Cycle == cycle)
            .ToDictionaryAsync(a => a.BookPuzzleId, a => (a.Solved, a.TimeSeconds), ct);
        Dictionary<int, (bool, int)>? previous = null;
        foreach (var r in list)
        {
            var now = rows.GetValueOrDefault(r.Id) ?? new();
            r.VersusCycle = Compare(now, lastCycle);
            if (previous != null) r.VersusPrevious = Compare(now, previous);
            previous = now;
        }
        list.Reverse();
        return list;
    }

    /// <summary>Beide Seiten nur auf den gemeinsamen Aufgaben; ohne gemeinsame <c>null</c>.</summary>
    internal static WoodpeckerCompareDto? Compare(Dictionary<int, (bool Solved, int Seconds)> now, Dictionary<int, (bool Solved, int Seconds)> then)
    {
        var dto = new WoodpeckerCompareDto();
        foreach (var (id, a) in now)
        {
            if (!then.TryGetValue(id, out var b)) continue;
            dto.Count++;
            if (a.Solved) dto.Solved++;
            if (b.Solved) dto.ThenSolved++;
            dto.TimeSeconds += a.Seconds;
            dto.ThenTimeSeconds += b.Seconds;
        }
        return dto.Count == 0 ? null : dto;
    }

    private async Task<(WoodpeckerPlan Plan, WoodpeckerRecap Recap)> LoadRecapAsync(int userId, int planId, int recapId, CancellationToken ct)
    {
        var plan = await LoadAsync(userId, planId, ct);
        var recap = await _db.WoodpeckerRecaps.FirstOrDefaultAsync(r => r.Id == recapId && r.PlanId == planId, ct)
            ?? throw new NotFoundException("Recap not found.");
        return (plan, recap);
    }

    private async Task FinishRecapIfCompleteAsync(WoodpeckerRecap recap, DateTime now, CancellationToken ct)
    {
        if (recap.FinishedAt != null || !await _db.WoodpeckerRecapAttempts.AnyAsync(a => a.RecapId == recap.Id, ct)) return;
        if (await _db.WoodpeckerSetItems.AnyAsync(i => i.PlanId == recap.PlanId
            && !_db.WoodpeckerRecapAttempts.Any(a => a.RecapId == recap.Id && a.BookPuzzleId == i.BookPuzzleId), ct)) return;
        recap.FinishedAt = now;
        await _db.SaveChangesAsync(ct);
    }

    /// <summary>Runden in Reihenfolge, nur Summen (läuft bei jedem Plan-Abruf mit).</summary>
    private async Task<List<WoodpeckerRecapDto>> RecapDtosAsync(int planId, CancellationToken ct) =>
        await _db.WoodpeckerRecaps.AsNoTracking().Where(r => r.PlanId == planId).OrderBy(r => r.Number)
            .Select(r => new WoodpeckerRecapDto
            {
                Id = r.Id, Number = r.Number, StartedAt = r.StartedAt, FinishedAt = r.FinishedAt,
                Attempted = r.Attempts.Count, Solved = r.Attempts.Count(a => a.Solved), TimeSeconds = r.Attempts.Sum(a => a.TimeSeconds),
            }).ToListAsync(ct);
}
