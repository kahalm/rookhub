using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.EngineBroker;

namespace RookHub.Api.Services.Engines;

/// <summary>
/// Freie Engines übernehmen wartende Aufträge (0.920.0, Wunsch 2026-11-09). Ein Auftrag bekommt seine Engine beim
/// Anlegen fest zugeteilt (<see cref="AnalysisJobService.CreateAsync"/>); kamen danach Engines dazu oder wurden welche
/// frei, saßen sie leer, während auf drei anderen 20 Aufträge je Engine warteten (09.11.: vier neue Server-Engines,
/// 67 Aufträge auf „Gross Hintergrund 1–3").
///
/// <list type="bullet">
/// <item><b>Wer gibt ab</b>: ein wartender Auftrag (Queued/Paused, fällig), dessen Engine ihn jetzt nicht rechnen kann —
/// sie rechnet gerade etwas anderes, ist aus oder hat für diese Art Arbeit gerade Sperrzeit.</item>
/// <item><b>Wer nimmt</b>: eine Engine aus derselben Hintergrund-Liste des Besitzers, die frei ist, nichts Eigenes
/// wartend hat und diese Art Arbeit jetzt nehmen darf (<see cref="EngineAvailability.UsableAsync"/>).</item>
/// <item><b>Was zuerst</b>: dieselbe Rangfolge wie <see cref="AnalysisJobService.PickNextForEngineAsync"/>
/// (<see cref="AnalysisJob.Priority"/>, Hintergrund, Stapel, Alter).</item>
/// <item><b>Was nie</b>: von Hand gewählte Aufträge (<see cref="AnalysisJob.EngineChosen"/>) auf einer Engine, die nicht in der
/// Liste steht, und Nur-auf-Anforderung-Engines (Lc0) — weder als Geber noch als Nehmer.</item>
/// </list>
///
/// <para><b>Engine aus der Liste gefallen</b> (Admin-Schalter, Profil, gelöscht, aufgeräumt, Token weg): ihre AUTOMATISCH
/// zugeteilten, wartenden Aufträge gehen auf die übrigen Engines, je auf die kürzeste Schlange — sofort und nicht erst, wenn eine
/// frei wird. Hier statt beim Entfernen, weil es so für jeden Weg aus der Liste gilt, auch für einen Auftrag, der beim Entfernen
/// noch lief und erst später pausiert. Ohne übrige Engine bleiben sie liegen.</para>
///
/// <para>Umgehängt wird nur, was in der Datenbank noch wartet UND noch auf der alten Engine steht; der Worker übernimmt ebenso
/// bedingt (<see cref="AnalysisJobClaim"/>). Von zwei gleichzeitigen Zugriffen gewinnt also genau einer.</para>
/// </summary>
public static class AnalysisJobRebalancer
{
    /// <summary>Hängt Aufträge auf freie Engines um und speichert. → Zahl umgehängt.</summary>
    public static async Task<int> RebalanceAsync(AppDbContext db, DateTime now, Func<string, bool> isBusy,
        IReadOnlySet<string> explicitOnly, QuietHours? quiet, ILogger? logger = null, CancellationToken ct = default)
    {
        // Nur die Spalten, die die Verteilung braucht, ungetrackt (R1-012): je Worker-Takt kamen sonst ALLE wartenden
        // Aufträge samt Fen/ResultJson als Entitäten. Umgehängt wird danach gezielt per Id.
        var waiting = await db.AnalysisJobs.AsNoTracking()
            .Where(j => (j.Status == AnalysisJobStatus.Queued || j.Status == AnalysisJobStatus.Paused)
                && (j.NextAttemptAt == null || j.NextAttemptAt <= now))
            .OrderBy(j => j.Priority).ThenBy(j => j.Background).ThenBy(j => j.Batch).ThenBy(j => j.CreatedAt)
            .Select(j => new Waiting(j.Id, j.UserId, j.EngineOwnerUserId, j.EngineId, j.Batch, j.EngineChosen))
            .ToListAsync(ct);
        if (waiting.Count == 0) return 0;

        var nowUtc = new DateTimeOffset(DateTime.SpecifyKind(now, DateTimeKind.Utc));
        var moved = 0;
        foreach (var group in waiting.GroupBy(j => j.EngineOwnerUserId ?? j.UserId))
        {
            var cred = await db.LichessEngineCredentials.AsNoTracking().FirstOrDefaultAsync(c => c.UserId == group.Key, ct);
            if (cred is null) continue;
            var list = ExplicitOnlyEngines.Automatic(cred.BackgroundEngines, explicitOnly);
            if (list.Count == 0) continue;
            var inList = list.ToHashSet(StringComparer.Ordinal);
            var jobs = group.ToList();
            var orphans = jobs.Where(j => !j.EngineChosen && !inList.Contains(j.EngineId) && !explicitOnly.Contains(j.EngineId)).ToList();
            if (list.Count < 2 && orphans.Count == 0) continue;
            var forAll = (await EngineAvailability.UsableAsync(db, group.Key, list, batch: false, quiet, nowUtc, ct)).ToHashSet(StringComparer.Ordinal);
            var forBatch = (await EngineAvailability.UsableAsync(db, group.Key, list, batch: true, quiet, nowUtc, ct)).ToHashSet(StringComparer.Ordinal);
            bool CanRun(string engine, Waiting j) => j.Batch ? forBatch.Contains(engine) : forAll.Contains(engine);

            if (orphans.Count > 0) moved += await RehomeAsync(db, jobs, orphans, list, isBusy, CanRun, now, logger, ct);
            var withWork = jobs.Select(j => j.EngineId).ToHashSet(StringComparer.Ordinal);
            foreach (var engine in list.Where(e => forAll.Contains(e) && !isBusy(e) && !withWork.Contains(e)))
            {
                var job = jobs.FirstOrDefault(j => j.EngineId != engine && inList.Contains(j.EngineId)
                    && (isBusy(j.EngineId) || !CanRun(j.EngineId, j)) && CanRun(engine, j));
                if (job is null) continue;
                jobs.Remove(job);
                if (await AnalysisJobClaim.MoveAsync(db, [job.Id], job.EngineId, engine, now, ct) == 0) continue;
                logger?.LogInformation("AnalysisJob {Id}: von {From} auf freie Engine {To} umverteilt", job.Id, job.EngineId, engine);
                withWork.Add(engine);
                moved++;
            }
        }
        return moved;
    }

    /// <summary>Aufträge einer Engine, die nicht mehr in der Liste steht, auf die übrigen verteilen: in Rangfolge, je auf die kürzeste
    /// Schlange, bevorzugt auf Engines, die diese Arbeit gerade nehmen (sonst auf irgendeine der Liste — dort warten sie, und das
    /// Umverteilen holt sie ab). <paramref name="jobs"/> trägt danach die neue Engine.</summary>
    private static async Task<int> RehomeAsync(AppDbContext db, List<Waiting> jobs, List<Waiting> orphans, IReadOnlyList<string> list,
        Func<string, bool> isBusy, Func<string, Waiting, bool> canRun, DateTime now, ILogger? logger, CancellationToken ct)
    {
        var length = list.ToDictionary(e => e, e => jobs.Count(j => j.EngineId == e) + (isBusy(e) ? 1 : 0), StringComparer.Ordinal);
        var targets = new Dictionary<int, string>();
        foreach (var job in orphans)
        {
            var usable = list.Where(e => canRun(e, job)).ToList();
            var target = (usable.Count > 0 ? usable : list).MinBy(e => length[e])!;
            length[target]++;
            targets[job.Id] = target;
        }
        var moved = 0;
        foreach (var part in orphans.GroupBy(j => (From: j.EngineId, To: targets[j.Id])))
        {
            var count = await AnalysisJobClaim.MoveAsync(db, part.Select(j => j.Id).ToList(), part.Key.From, part.Key.To, now, ct);
            moved += count;
            if (count > 0)
                logger?.LogInformation("AnalysisJobs: {Count} Aufträge von {From} (nicht mehr in der Hintergrund-Liste) auf {To} umgehängt",
                    count, part.Key.From, part.Key.To);
        }
        for (var i = 0; i < jobs.Count; i++)
            if (targets.TryGetValue(jobs[i].Id, out var to)) jobs[i] = jobs[i] with { EngineId = to };
        return moved;
    }

    private sealed record Waiting(int Id, int UserId, int? EngineOwnerUserId, string EngineId, bool Batch, bool EngineChosen);
}
