using System.Diagnostics;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// Welche Repertoires haben gerade einen gültigen Stellungsindex? Vor jeder Suche im Index gefragt
/// (<see cref="RepertoirePositionLookupService"/>): fehlt er oder ist er veraltet, baut die Anfrage ein kleines Repertoire
/// gleich selbst, die übrigen übernimmt der Hintergrunddienst bevorzugt.
/// </summary>
public sealed class RepertoireIndexReadiness(AppDbContext db, RepertoirePositionIndexer indexer)
{
    /// <summary>Repertoires bis zu dieser Dateigröße (Summe <c>FileSize</c>) baut die Suche selbst nach, wenn ihr Index
    /// fehlt oder veraltet ist — gerade hochgeladen oder bearbeitet, soll es sofort gefunden werden.</summary>
    public const long InlineMaxBytes = 512 * 1024;

    /// <summary>Zeitbudget der Anfrage für das Nachbauen kleiner Repertoires; danach bleiben sie „ausstehend".</summary>
    public TimeSpan InlineBudget { get; set; } = TimeSpan.FromSeconds(1.5);

    /// <summary>Höchstdauer für EIN Repertoire in der Anfrage. Üblich sind bei <see cref="InlineMaxBytes"/> unter 2 s; was länger
    /// braucht (sehr lange Zugfolgen), übernimmt der Hintergrunddienst.</summary>
    public TimeSpan InlineBuildLimit { get; set; } = TimeSpan.FromSeconds(10);

    /// <param name="UpdatedAt"><c>Repertoire.UpdatedAt</c>, wie die Anfrage es gelesen hat.</param>
    /// <param name="Bytes">Summe der Dateigrößen.</param>
    public sealed record Source(int Id, DateTime UpdatedAt, long Bytes);

    /// <summary>Die Ids mit gültigem Index; alle übrigen aus <paramref name="reps"/> stehen noch aus.</summary>
    public async Task<HashSet<int>> FreshAsync(IReadOnlyCollection<Source> reps, CancellationToken ct)
    {
        var fresh = new HashSet<int>();
        if (reps.Count == 0) return fresh;

        var repIds = reps.Select(r => r.Id).ToList();
        var states = await db.RepertoireIndexStates.AsNoTracking()
            .Where(s => repIds.Contains(s.RepertoireId))
            .ToDictionaryAsync(s => s.RepertoireId, ct);
        var pending = new List<Source>();
        foreach (var r in reps)
        {
            if (RepertoirePositionIndexer.IsFresh(states.GetValueOrDefault(r.Id), r.UpdatedAt)) fresh.Add(r.Id);
            else pending.Add(r);
        }
        if (pending.Count == 0) return fresh;

        // Kleine Repertoires ohne gültigen Index gleich hier nachbauen (gerade hochgeladen/bearbeitet).
        var clock = Stopwatch.StartNew();
        foreach (var r in pending.Where(p => p.Bytes <= InlineMaxBytes).OrderBy(p => p.Bytes).ToList())
        {
            if (clock.Elapsed >= InlineBudget) break;
            var built = await indexer.IndexAsync(r.Id, ct, InlineBuildLimit);
            if (built.Outcome != RepertoirePositionIndexer.IndexOutcome.Indexed) continue;
            // Nur gültig, wenn sich das Repertoire nicht zwischen Lesen und Bauen geändert hat.
            var state = await db.RepertoireIndexStates.AsNoTracking().FirstOrDefaultAsync(s => s.RepertoireId == r.Id, ct);
            if (!RepertoirePositionIndexer.IsFresh(state, r.UpdatedAt)) continue;
            fresh.Add(r.Id);
            pending.Remove(r);
            indexer.Queue.Done(r.Id);
        }
        if (pending.Count > 0) indexer.Queue.Prefer(pending.Select(p => p.Id));
        return fresh;
    }
}
