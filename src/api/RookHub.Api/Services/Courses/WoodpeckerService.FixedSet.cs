using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Courses;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Puzzles;

namespace RookHub.Api.Services.Courses;

/// <summary>
/// „Fester Satz“ (Nutzerwunsch 08.12.2026): ganze Kurse und Kapitel vorab wählen; Zyklus 1 läuft ohne Frist, bis alle
/// bearbeitet sind. Gelöschte Aufgaben fallen aus dem Satz (war es die letzte offene, endet der Zyklus mit dem letzten
/// Versuch). Aufgaben aus Kursen ohne Zugang ruhen (R3-003): sie bleiben im Satz, der Zyklus endet nicht von selbst,
/// lässt sich aber beenden — in Zyklus 1 jederzeit, danach nach der Frist.
/// </summary>
public partial class WoodpeckerService
{
    private sealed record SetLine(int Id, int BookId);

    /// <summary>Auswahl → Aufgaben: Kurse in Reihenfolge der Auswahl, je Kurs Lesereihenfolge, jede Aufgabe einmal. Zugang
    /// prüft der Aufrufer.</summary>
    private async Task<List<SetLine>> ResolveSourcesAsync(List<WoodpeckerSourceDto> sources, CancellationToken ct)
    {
        var lines = new List<SetLine>();
        foreach (var book in sources.GroupBy(s => s.BookId))
        {
            var all = await Solvable(new[] { book.Key }).InReadingOrder().Select(bp => new { bp.Id, bp.Chapter }).ToListAsync(ct);
            if (book.Any(s => s.Chapters == null))
            {
                lines.AddRange(all.Select(l => new SetLine(l.Id, book.Key)));
                continue;
            }
            var chapters = book.SelectMany(s => s.Chapters!).Select(c => ChapterOrder.NormalizeChapter(c) ?? "").ToHashSet();
            var chosen = all.Where(l => chapters.Contains(ChapterOrder.NormalizeChapter(l.Chapter) ?? "")).ToList();
            if (chosen.Select(l => ChapterOrder.NormalizeChapter(l.Chapter) ?? "").Distinct().Count() < chapters.Count)
                throw new DomainValidationException("A chosen chapter no longer exists. Please choose again.");
            lines.AddRange(chosen.Select(l => new SetLine(l.Id, book.Key)));
        }
        if (lines.Count == 0) throw new DomainValidationException("Choose at least one puzzle.");
        if (lines.Count > WoodpeckerRules.MaxFixedSetSize)
            throw new DomainValidationException($"A set can have at most {WoodpeckerRules.MaxFixedSetSize} puzzles.");
        return lines;
    }

    /// <summary>Sammlung an das Training hängen und ihre Aufgaben in dessen EIGENEN Satz kopieren.</summary>
    private static void UseCollection(WoodpeckerPlan plan, WoodpeckerCollection collection, List<SetLine> lines)
    {
        plan.Collection = collection;
        plan.FixedSetSize = lines.Count;
        plan.SetItems = lines.Select((l, i) => new WoodpeckerSetItem { BookId = l.BookId, BookPuzzleId = l.Id, Position = i }).ToList();
    }

    /// <summary>Tatsächliche Dauer von Zyklus 1 (läuft er noch: bis jetzt), ohne die Zeit im Archiv.</summary>
    private TimeSpan FirstCycleDuration(WoodpeckerPlan plan)
    {
        var first = plan.Cycles.First(c => c.Number == 1);
        var used = (first.FinishedAt ?? plan.ArchivedAt ?? Now) - first.StartedAt - TimeSpan.FromSeconds(first.PausedSeconds);
        return used > TimeSpan.Zero ? used : TimeSpan.Zero;
    }

    /// <summary>Vor dem Wiederherstellen: die Zeit im Archiv soll Zyklus 1 nicht verlängern.</summary>
    private static void CountArchivedTimeAsPause(WoodpeckerPlan plan, DateTime now)
    {
        var current = Current(plan);
        if (plan.IsFixedSet && current is { Number: 1, FinishedAt: null } && plan.ArchivedAt is { } since && now > since)
            current.PausedSeconds += (int)Math.Min((now - since).TotalSeconds, int.MaxValue / 2);
    }

    /// <summary>Zyklus 1: Kursversuche an Aufgaben des Satzes übernehmen. Dann in jedem Zyklus prüfen, ob nichts mehr offen
    /// ist (Kursversuch oder gelöschte Aufgabe) — er endete mit dem letzten Versuch, nicht erst mit diesem Abruf.</summary>
    private async Task RefreshFixedSetAsync(WoodpeckerPlan plan, int userId, WoodpeckerCycle current, CancellationToken ct)
    {
        if (current.Number == 1) await ImportIntoFixedSetAsync(plan, userId, current, ct);
        var last = await _db.WoodpeckerAttempts.Where(a => a.PlanId == plan.Id && a.Cycle == current.Number)
            .MaxAsync(a => (DateTime?)a.AttemptedAt, ct);
        if (last is { } end) await FinishIfCompleteAsync(plan, current, end, ct);
    }

    private async Task ImportIntoFixedSetAsync(WoodpeckerPlan plan, int userId, WoodpeckerCycle cycle1, CancellationToken ct)
    {
        var bookIds = plan.Books.Select(b => b.BookId).ToList();
        var from = cycle1.StartedAt;
        var attempts = await _db.CourseAttempts
            .Where(a => a.UserId == userId && bookIds.Contains(a.BookId) && a.AttemptedAt >= from)
            .Where(a => _db.WoodpeckerSetItems.Any(i => i.PlanId == plan.Id && i.BookPuzzleId == a.BookPuzzleId))
            .Where(a => !_db.WoodpeckerAttempts.Any(w => w.PlanId == plan.Id && w.Cycle == 1 && w.BookPuzzleId == a.BookPuzzleId))
            .Select(a => new { a.BookId, a.BookPuzzleId, a.Solved, a.TimeSeconds, a.HintsUsed, a.AttemptedAt })
            .ToListAsync(ct);
        if (attempts.Count == 0) return;
        foreach (var a in attempts.GroupBy(a => a.BookPuzzleId).Select(g => g.MinBy(a => a.AttemptedAt)!))
            _db.WoodpeckerAttempts.Add(new WoodpeckerAttempt
            {
                PlanId = plan.Id, Cycle = 1, BookId = a.BookId, BookPuzzleId = a.BookPuzzleId,
                Solved = a.Solved, TimeSeconds = a.TimeSeconds,
                HintsUsed = Math.Clamp(a.HintsUsed, 0, AttemptRecording.MaxHints), AttemptedAt = a.AttemptedAt,
            });
        await _db.SaveIgnoringUniqueRaceAsync(ct: ct);
    }

    /// <summary>Zyklus 1: nächste unbearbeitete Aufgabe in Reihenfolge des Satzes, nur aus zugänglichen Kursen.</summary>
    private async Task<int?> NextInFixedSetAsync(int planId, HashSet<int> open, CancellationToken ct)
    {
        var openIds = open.ToList();
        return await _db.WoodpeckerSetItems
            .Where(i => i.PlanId == planId && openIds.Contains(i.BookId) && !i.BookPuzzle!.IsInfoOnly)
            .Where(i => !_db.WoodpeckerAttempts.Any(a => a.PlanId == planId && a.Cycle == 1 && a.BookPuzzleId == i.BookPuzzleId))
            .OrderBy(i => i.Position).ThenBy(i => i.Id)
            .Select(i => (int?)i.BookPuzzleId)
            .FirstOrDefaultAsync(ct);
    }

    /// <summary>Satz = genau die in Zyklus 1 bearbeiteten Aufgaben (speichert der Aufrufer). Ohne Versuch → 400.</summary>
    private async Task ReduceSetToAttemptedAsync(WoodpeckerPlan plan, CancellationToken ct)
    {
        var done = await _db.WoodpeckerAttempts.Where(a => a.PlanId == plan.Id && a.Cycle == 1)
            .Select(a => new { a.BookPuzzleId, a.BookId }).ToListAsync(ct);
        if (done.Count == 0) throw new DomainValidationException("Solve at least one puzzle first.");
        var doneIds = done.Select(d => d.BookPuzzleId).ToHashSet();
        var items = await _db.WoodpeckerSetItems.Where(i => i.PlanId == plan.Id).ToListAsync(ct);
        _db.WoodpeckerSetItems.RemoveRange(items.Where(i => !doneIds.Contains(i.BookPuzzleId)));
        var inSet = items.Select(i => i.BookPuzzleId).ToHashSet();
        var position = items.Count == 0 ? 0 : items.Max(i => i.Position) + 1;
        foreach (var d in done.Where(d => !inSet.Contains(d.BookPuzzleId)))
            _db.WoodpeckerSetItems.Add(new WoodpeckerSetItem { PlanId = plan.Id, BookId = d.BookId, BookPuzzleId = d.BookPuzzleId, Position = position++ });
    }
}
