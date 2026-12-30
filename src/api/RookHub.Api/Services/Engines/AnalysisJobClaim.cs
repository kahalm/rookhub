using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Engines;

/// <summary>
/// Wartende Aufträge übernehmen, vor dem Start einstellen (beides Worker) bzw. umhängen (Umverteilung), jeweils nur, wenn sie noch
/// warten und noch auf der erwarteten Engine stehen. Jedes davon ist EIN bedingtes UPDATE: sonst könnte ein Auftrag zwischen Auswählen und Starten
/// umgehängt und dann auf zwei Engines zugleich gerechnet werden.
/// </summary>
internal static class AnalysisJobClaim
{
    /// <summary>Den geladenen Auftrag auf „läuft" setzen. <c>false</c> = er wartet nicht mehr auf dieser Engine (umgehängt, geändert,
    /// gelöscht) — der Lauf endet dann, ohne etwas zu schreiben.</summary>
    internal static async Task<bool> TryStartAsync(AppDbContext db, AnalysisJob job, string engineId, CancellationToken ct = default)
    {
        var now = DateTime.UtcNow;
        if (db.Database.IsRelational())
        {
            var claimed = await db.AnalysisJobs
                .Where(j => j.Id == job.Id && j.EngineId == engineId
                    && (j.Status == AnalysisJobStatus.Queued || j.Status == AnalysisJobStatus.Paused))
                .ExecuteUpdateAsync(s => s.SetProperty(j => j.Status, AnalysisJobStatus.Running).SetProperty(j => j.LastRunAt, now)
                    .SetProperty(j => j.LastError, (string?)null).SetProperty(j => j.UpdatedAt, now), ct);
            if (claimed == 0) return false;
            await db.Entry(job).ReloadAsync(ct);      // das UPDATE ging am Änderungsverfolger vorbei
            return job.Status == AnalysisJobStatus.Running;
        }
        // InMemory (Tests) kennt kein ExecuteUpdate.
        if (!await StillWaitingAsync(db, job.Id, engineId, ct)) return false;

        job.Status = AnalysisJobStatus.Running;
        job.LastRunAt = now;
        job.LastError = null;
        job.UpdatedAt = now;
        await db.SaveChangesAsync(ct);
        return true;
    }

    /// <summary>Den Lauf VOR dem Start einstellen (Live hat Vorrang, Lichess antwortet nicht, Engine weg): nur, wenn der Auftrag noch auf
    /// dieser Engine wartet. Das Auflösen kann am Netz hängen; wurde der Auftrag währenddessen umgehängt, rechnet er vielleicht schon
    /// auf der neuen Engine, und dieser Lauf darf ihn weder pausieren noch scheitern lassen.</summary>
    internal static async Task SettleWaitingAsync(AppDbContext db, AnalysisJob job, string engineId, AnalysisJobStatus status, string? error,
        TimeSpan? backoff = null)
    {
        var now = DateTime.UtcNow;
        var next = now + backoff;
        if (db.Database.IsRelational())
        {
            await db.AnalysisJobs
                .Where(j => j.Id == job.Id && j.EngineId == engineId
                    && (j.Status == AnalysisJobStatus.Queued || j.Status == AnalysisJobStatus.Paused))
                .ExecuteUpdateAsync(s => s.SetProperty(j => j.Status, status).SetProperty(j => j.LastError, error)
                    .SetProperty(j => j.NextAttemptAt, next).SetProperty(j => j.UpdatedAt, now), CancellationToken.None);
            return;
        }
        if (!await StillWaitingAsync(db, job.Id, engineId, CancellationToken.None)) return;
        job.Status = status;
        job.LastError = error;
        job.NextAttemptAt = next;
        job.UpdatedAt = now;
        await db.SaveChangesAsync(CancellationToken.None);
    }

    /// <summary>Frisch gelesen, nicht vom geladenen Auftrag: der kann seit dem Laden umgehängt sein.</summary>
    private static Task<bool> StillWaitingAsync(AppDbContext db, int jobId, string engineId, CancellationToken ct) =>
        db.AnalysisJobs.AsNoTracking().AnyAsync(j => j.Id == jobId && j.EngineId == engineId
            && (j.Status == AnalysisJobStatus.Queued || j.Status == AnalysisJobStatus.Paused), ct);

    /// <summary>Wartende Aufträge von <paramref name="from"/> nach <paramref name="to"/> umhängen; Tiefe und Ergebnis bleiben, die neue
    /// Engine setzt dort an. Danach gilt die Engine als von RookHub zugeteilt. → Zahl der wirklich umgehängten.</summary>
    internal static async Task<int> MoveAsync(AppDbContext db, IReadOnlyList<int> ids, string from, string to, DateTime now, CancellationToken ct)
    {
        var waiting = db.AnalysisJobs.Where(j => ids.Contains(j.Id) && j.EngineId == from
            && (j.Status == AnalysisJobStatus.Queued || j.Status == AnalysisJobStatus.Paused));
        if (db.Database.IsRelational())
            return await waiting.ExecuteUpdateAsync(s => s.SetProperty(j => j.EngineId, to).SetProperty(j => j.EngineChosen, false)
                .SetProperty(j => j.UpdatedAt, now), ct);

        var jobs = await waiting.ToListAsync(ct);
        foreach (var job in jobs)
        {
            job.EngineId = to;
            job.EngineChosen = false;
            job.UpdatedAt = now;
        }
        await db.SaveChangesAsync(ct);
        return jobs.Count;
    }
}
