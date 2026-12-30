using Microsoft.EntityFrameworkCore;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Engines;

/// <summary>Aufträge eines Vergleichs einreihen, bei jedem Abbruch aufräumen und nachreihen, was liegen blieb.</summary>
public partial class MoveComparisonService
{
    /// <summary>Der Auftrag einer Zeile: Linienzahl und Tiefe hängen an ihrer Art.</summary>
    private Task<int> CreateLineJobAsync(MoveComparison c, MoveComparisonLine line, CancellationToken ct) => line.Kind switch
    {
        MoveComparisonLineKind.Candidate => CreateJobAsync(c, line.Fen, CandidateLines, ct),
        MoveComparisonLineKind.BestMoveGlance => CreateJobAsync(c, line.Fen, MoveComparisonBestMoveTries.GlanceLines, ct,
            (_fable?.Tries ?? MoveComparisonBestMoveTries.Settings.Default).ShallowDepth),
        _ => CreateJobAsync(c, line.Fen, 1, ct),
    };

    /// <summary>
    /// Je Zeile ein Auftrag, alles oder nichts: scheitert einer — auch durch Abbruch oder einen Datenbankfehler —, sind alle hier
    /// angelegten Aufträge wieder weg, keine Zeile verweist auf einen, der Kontext ist geleert, und die Ausnahme geht weiter.
    /// Ein Abbruch wirkt zwischen zwei Aufträgen, nie mitten in einem.
    /// </summary>
    private async Task QueueLinesAsync(MoveComparison c, IEnumerable<MoveComparisonLine> lines, CancellationToken ct)
    {
        var created = new List<int>();
        try
        {
            foreach (var line in lines.ToList())
            {
                ct.ThrowIfCancellationRequested();
                line.AnalysisJobId = await CreateLineJobAsync(c, line, CancellationToken.None);
                created.Add(line.AnalysisJobId.Value);
            }
            ct.ThrowIfCancellationRequested();
            await _db.SaveChangesAsync(CancellationToken.None);
        }
        catch
        {
            await DropJobsAsync(c.Id, c.UserId, created);
            throw;
        }
    }

    /// <summary>Je Zeile ein Auftrag; lehnt die Auftragsliste einen ab (Deckel, keine Engine), ist nur diese Zeile
    /// <see cref="MoveComparisonLineState.Failed"/>. Alles andere räumt auf wie <see cref="QueueLinesAsync"/>.</summary>
    private async Task QueueEachAsync(MoveComparison c, IEnumerable<MoveComparisonLine> lines, CancellationToken ct)
    {
        var created = new List<int>();
        try
        {
            foreach (var line in lines.ToList())
            {
                ct.ThrowIfCancellationRequested();
                try
                {
                    line.AnalysisJobId = await CreateLineJobAsync(c, line, CancellationToken.None);
                    created.Add(line.AnalysisJobId.Value);
                }
                catch (Exception ex) when (ex is InvalidOperationException or ArgumentException)
                {
                    _logger.LogWarning("Zugvergleich {Id}: {Kind} {Move} nicht eingereiht: {Message}", c.Id, line.Kind, line.ReplyUci, ex.Message);
                    line.State = MoveComparisonLineState.Failed;
                }
            }
            await _db.SaveChangesAsync(CancellationToken.None);
        }
        catch
        {
            await DropJobsAsync(c.Id, c.UserId, created);
            throw;
        }
    }

    /// <summary>Aufräumen nach einem Abbruch — ohne dessen Token und ohne selbst zu werfen (sonst verdeckte es den Grund). Bleibt
    /// dabei etwas liegen, holt es die Pumpe nach.</summary>
    private async Task DropJobsAsync(int comparisonId, int userId, List<int> jobIds)
    {
        _db.ChangeTracker.Clear();
        if (jobIds.Count == 0) return;
        try
        {
            foreach (var line in await _db.MoveComparisonLines.Where(l => l.MoveComparisonId == comparisonId && l.AnalysisJobId != null)
                .ToListAsync(CancellationToken.None))
                if (jobIds.Contains(line.AnalysisJobId!.Value)) line.AnalysisJobId = null;
            await _db.SaveChangesAsync(CancellationToken.None);
            foreach (var id in jobIds) await _jobs.DeleteAsync(userId, id, CancellationToken.None);
        }
        catch (Exception ex)
        {
            _db.ChangeTracker.Clear();
            _logger.LogWarning(ex, "Zugvergleich {Id}: Aufraeumen der Auftraege fehlgeschlagen", comparisonId);
        }
    }

    /// <summary>Den eben angelegten, nicht gestarteten Vergleich wieder entfernen (<see cref="CreateAsync"/>).</summary>
    private async Task RemoveUnstartedAsync(int id)
    {
        try
        {
            _db.ChangeTracker.Clear();
            if (await _db.MoveComparisons.Include(c => c.Lines).FirstOrDefaultAsync(c => c.Id == id, CancellationToken.None) is not { } c) return;
            _db.MoveComparisonLines.RemoveRange(c.Lines);
            _db.MoveComparisons.Remove(c);
            await _db.SaveChangesAsync(CancellationToken.None);
        }
        catch (Exception ex)
        {
            _db.ChangeTracker.Clear();
            _logger.LogWarning(ex, "Zugvergleich {Id}: Aufraeumen fehlgeschlagen", id);
        }
    }

    /// <summary>
    /// Offene Zeilen ohne Auftrag nachreihen, sobald sich <see cref="MoveComparisonAttempts.Pause"/> lang nichts getan hat (davor
    /// legt sie vielleicht gerade eine Anfrage an). Scheitert das, zählt der Aufrufer den Anlauf (<see cref="NoteFailureAsync"/>).
    /// → ob Zeilen eingereiht wurden.
    /// </summary>
    private async Task<bool> RequeueAsync(MoveComparison c, CancellationToken ct)
    {
        if (c.UpdatedAt > DateTime.UtcNow - MoveComparisonAttempts.Pause) return false;
        var lines = LinesWithoutJob(c);
        if (lines.Count == 0) return false;
        await QueueLinesAsync(c, lines, ct);
        MoveComparisonAttempts.Clear(c);
        _logger.LogInformation("Zugvergleich {Id}: {Count} liegen gebliebene Zeilen eingereiht", c.Id, lines.Count);
        return true;
    }

    /// <summary>Zeilen des laufenden Schritts, die auf einen Auftrag warten, aber keinen haben.</summary>
    private static List<MoveComparisonLine> LinesWithoutJob(MoveComparison c) =>
        c.Status is MoveComparisonStatus.Candidates or MoveComparisonStatus.Replies
            ? c.Lines.Where(l => l.State == MoveComparisonLineState.Pending && l.AnalysisJobId == null
                && (l.Kind == MoveComparisonLineKind.Candidate) == (c.Status == MoveComparisonStatus.Candidates)).ToList()
            : [];

    /// <summary>Pausen, die nicht an der Zeile stehen (geteilt mit <see cref="ClubMistakeComparisons"/>).</summary>
    internal MoveComparisonRetries Retries => _running.Retries;

    /// <summary>Den Vermerk früherer Fehlschläge löschen: es ging wieder gut.</summary>
    private async Task ClearNoteAsync(MoveComparison c, CancellationToken ct)
    {
        if (MoveComparisonAttempts.Count(c) == 0) return;
        MoveComparisonAttempts.Clear(c);
        await _db.SaveChangesAsync(ct);
    }

    /// <summary>
    /// Ein gescheiterter Takt: Kontext leeren (sonst nähme der nächste Vergleich den Fehler mit), Anlauf und Grund am Vergleich
    /// vermerken. Beim letzten erlaubten Anlauf geht es ohne das Fehlende weiter, wo das geht — Antworten ohne Auftrag gelten als
    /// gescheitert, eine Begründung entfällt —, sonst endet der Vergleich als <see cref="MoveComparisonStatus.Failed"/>.
    /// </summary>
    private async Task NoteFailureAsync(int id, Exception failure)
    {
        _db.ChangeTracker.Clear();
        try
        {
            var c = await _db.MoveComparisons.Include(x => x.Lines).FirstOrDefaultAsync(x => x.Id == id, CancellationToken.None);
            if (c is null || c.Status is MoveComparisonStatus.Done or MoveComparisonStatus.Failed or MoveComparisonStatus.Waiting) return;
            var now = DateTime.UtcNow;
            var reason = MoveComparisonAttempts.ReasonOf(failure);
            var jobs = new List<int>();
            if (MoveComparisonAttempts.Note(c, reason, now) >= MoveComparisonAttempts.MaxPump)
            {
                _logger.LogWarning("Zugvergleich {Id}: nach {Max} Versuchen aufgegeben ({Status}): {Reason}", id,
                    MoveComparisonAttempts.MaxPump, c.Status, reason);
                if (c.Status == MoveComparisonStatus.Replies && LinesWithoutJob(c) is { Count: > 0 } open)
                {
                    foreach (var line in open) line.State = MoveComparisonLineState.Failed;
                    c.Error = null;
                }
                else if (c.Status == MoveComparisonStatus.Explaining)
                {
                    MoveComparisonAttempts.Fail(c, reason, now);
                    c.Status = MoveComparisonStatus.Done;   // die gerechneten Linien stehen, nur der Text fehlt
                }
                else
                {
                    jobs = c.Lines.Where(l => l.AnalysisJobId != null).Select(l => l.AnalysisJobId!.Value).ToList();
                    foreach (var line in c.Lines.Where(l => l.State == MoveComparisonLineState.Pending)) line.State = MoveComparisonLineState.Failed;
                    MoveComparisonAttempts.Fail(c, reason, now);
                }
            }
            await _db.SaveChangesAsync(CancellationToken.None);
            Retries.Done(MoveComparisonRetries.Step.Pump, id);
            if (jobs.Count > 0) await DropJobsAsync(id, c.UserId, jobs);
        }
        catch (Exception ex)
        {
            _db.ChangeTracker.Clear();
            Retries.Failed(MoveComparisonRetries.Step.Pump, id);   // die Pause steht dann nur hier
            _logger.LogWarning(ex, "Zugvergleich {Id}: Fehlschlag nicht vermerkt", id);
        }
    }

    /// <summary>Wie <see cref="NoteFailureAsync"/>, aus der Begründung heraus (eigener Kontext, sie läuft neben der Pumpe).</summary>
    private async Task NoteExplainFailureAsync(int id, Exception failure)
    {
        try
        {
            using var scope = _scopes.CreateScope();
            await scope.ServiceProvider.GetRequiredService<MoveComparisonService>().NoteFailureAsync(id, failure);
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Zugvergleich {Id}: Fehlschlag nicht vermerkt", id);
        }
    }
}
