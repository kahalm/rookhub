using System.Collections.Concurrent;
using System.Diagnostics;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// Gemeinsamer Zustand des Stellungsindex im Prozess (Singleton): Repertoires, auf die gerade jemand in der Suche
/// wartet — der Hintergrunddienst nimmt sie zuerst —, und Repertoires, deren Index gerade geschrieben wird (Dienst und
/// Suche dürfen nie gleichzeitig dasselbe Repertoire schreiben).
/// </summary>
public sealed class RepertoirePositionIndexQueue
{
    private readonly ConcurrentDictionary<int, byte> _preferred = new();
    private readonly ConcurrentDictionary<int, byte> _building = new();

    public bool TryBeginBuild(int repertoireId) => _building.TryAdd(repertoireId, 0);

    public void EndBuild(int repertoireId) => _building.TryRemove(repertoireId, out _);

    public void Prefer(IEnumerable<int> repertoireIds)
    {
        foreach (var id in repertoireIds) _preferred.TryAdd(id, 0);
    }

    public IReadOnlyCollection<int> Snapshot() => _preferred.Keys.ToList();

    public void Done(int repertoireId)
    {
        _preferred.TryRemove(repertoireId, out _);
        _postponed.TryRemove(repertoireId, out _);
    }

    /// <summary>So lange ruht ein Repertoire, dessen Index sich nicht bauen ließ.</summary>
    public static readonly TimeSpan RetryAfter = TimeSpan.FromMinutes(15);

    private readonly ConcurrentDictionary<int, DateTime> _postponed = new();

    /// <summary>Nach einem Fehler: erst nach <see cref="RetryAfter"/> wieder versuchen (und nicht mehr bevorzugt).</summary>
    public void Postpone(int repertoireId)
    {
        _preferred.TryRemove(repertoireId, out _);
        _postponed[repertoireId] = DateTime.UtcNow + RetryAfter;
    }

    public bool IsPostponed(int repertoireId) => _postponed.TryGetValue(repertoireId, out var until) && DateTime.UtcNow < until;

    private readonly ConcurrentDictionary<int, DateTime> _marksPostponed = new();

    /// <summary>Nur die Zeichen ließen sich nicht schreiben: ihr Nachtrag ruht <see cref="RetryAfter"/>, ein Neuaufbau des Repertoires nicht.</summary>
    public void PostponeMarks(int repertoireId) => _marksPostponed[repertoireId] = DateTime.UtcNow + RetryAfter;

    public bool AreMarksPostponed(int repertoireId) => _marksPostponed.TryGetValue(repertoireId, out var until) && DateTime.UtcNow < until;
}

/// <summary>
/// Hält den Stellungsindex der Repertoires aktuell (1.106.0): baut fehlende und veraltete Indizes neu und räumt die
/// Reste gelöschter Repertoires ab. Beim ersten Start nach dem Deploy ist das der Nachfüll-Lauf über den ganzen
/// Bestand — im Hintergrund, ein Repertoire nach dem anderen, je Takt höchstens <see cref="StepBudget"/> lang; der
/// API-Start wartet nicht darauf. Wartende Suchen (<see cref="RepertoirePositionIndexQueue"/>) kommen zuerst dran.
/// </summary>
public sealed class RepertoirePositionIndexWorker : PeriodicWorker
{
    /// <summary>Arbeitszeit je Takt; ein einzelnes großes Repertoire darf sie überziehen (wird nicht abgebrochen).</summary>
    public static readonly TimeSpan StepBudget = TimeSpan.FromSeconds(20);

    private readonly ILogger<RepertoirePositionIndexWorker> _logger;
    private readonly RepertoirePositionIndexQueue _queue;

    public RepertoirePositionIndexWorker(IServiceScopeFactory scopeFactory, RepertoirePositionIndexQueue queue,
        ILogger<RepertoirePositionIndexWorker> logger) : base(scopeFactory, logger)
    {
        _logger = logger;
        _queue = queue;
    }

    /// <summary>Alle 5 s nachsehen: zwei kleine Abfragen (Id/UpdatedAt aller Repertoires + Index-Stände), ohne PGN.</summary>
    protected override WorkerSchedule Schedule { get; } = WorkerSchedule.Every(TimeSpan.FromSeconds(5));
    /// <summary>Kurz nach dem Start, damit Migration und Aufwärmen zuerst durch sind.</summary>
    protected override WorkerStart Start => WorkerStart.After(TimeSpan.FromSeconds(30));
    /// <summary>Nicht pausierbar: ohne den Dienst bliebe ein geändertes Repertoire in der Suche unsichtbar.</summary>
    protected override bool Pausable => false;
    protected override void LogFailure(Exception ex) => _logger.LogError(ex, "Stellungsindex der Repertoires: Lauf fehlgeschlagen");

    protected override Task StepAsync(IServiceProvider services, CancellationToken ct) =>
        RunOnceAsync(services.GetRequiredService<RepertoirePositionIndexer>(), _queue, _logger, StepBudget, ct);

    /// <summary>So viele Fehler verträgt ein Takt; danach ist eher die Datenbank gestört als ein einzelnes Repertoire.</summary>
    private const int MaxFailuresPerStep = 5;

    /// <summary>Ein Takt; liefert die Zahl neu indizierter Repertoires. Scheitert eines, wird es zurückgestellt
    /// (<see cref="RepertoirePositionIndexQueue.Postpone"/>), die übrigen laufen weiter.</summary>
    internal static async Task<int> RunOnceAsync(RepertoirePositionIndexer indexer, RepertoirePositionIndexQueue queue,
        ILogger logger, TimeSpan budget, CancellationToken ct)
    {
        var clock = Stopwatch.StartNew();
        var (stale, orphans, withoutMarks) = await indexer.PendingWorkAsync(queue.Snapshot(), ct);
        int done = 0, positions = 0, failed = 0;
        void Failed(int id, Exception ex, bool onlyMarks = false)
        {
            failed++;
            if (onlyMarks) queue.PostponeMarks(id);
            else queue.Postpone(id);
            logger.LogError(ex, "Stellungsindex: {What} {RepertoireId} fehlgeschlagen — nächster Versuch in {Minutes} min",
                onlyMarks ? "Zeichen von Repertoire" : "Repertoire", id, RepertoirePositionIndexQueue.RetryAfter.TotalMinutes);
        }
        foreach (var id in orphans.Where(id => !queue.IsPostponed(id)))
        {
            if (clock.Elapsed >= budget || failed >= MaxFailuresPerStep) break;
            try { await indexer.RemoveAsync(id, ct); }
            catch (Exception ex) when (!ct.IsCancellationRequested) { Failed(id, ex); continue; }
            queue.Done(id);
        }

        foreach (var id in stale.Where(id => !queue.IsPostponed(id)))
        {
            if (clock.Elapsed >= budget || failed >= MaxFailuresPerStep) break;
            RepertoirePositionIndexer.IndexResult r;
            try { r = await indexer.IndexAsync(id, ct); }
            catch (Exception ex) when (!ct.IsCancellationRequested) { Failed(id, ex); continue; }
            if (r.Outcome == RepertoirePositionIndexer.IndexOutcome.Busy) continue;
            queue.Done(id);
            done++;
            positions += r.Positions;
            if (r.ElapsedMs > 5_000)
                logger.LogInformation("Stellungsindex: Repertoire {RepertoireId} mit {Lines} Linien / {Positions} Stellungen in {ElapsedMs} ms",
                    id, r.Lines, r.Positions, r.ElapsedMs);
        }
        // Zuletzt: diese Repertoires sind schon durchsuchbar, es fehlen nur die Zeichen an ihren Zügen.
        var marked = 0;
        foreach (var id in withoutMarks.Where(id => !queue.AreMarksPostponed(id)))
        {
            if (clock.Elapsed >= budget || failed >= MaxFailuresPerStep) break;
            try { if (await indexer.IndexMarksAsync(id, ct) == RepertoirePositionIndexer.IndexOutcome.Indexed) marked++; }
            catch (Exception ex) when (!ct.IsCancellationRequested) { Failed(id, ex, onlyMarks: true); }
        }
        if (marked > 0)
            logger.LogInformation("Stellungsindex: Zeichen von {Count} Repertoires nachgetragen, {Remaining} offen", marked, withoutMarks.Count - marked);
        if (done > 0)
            logger.LogInformation("Stellungsindex: {Count} Repertoires neu indiziert ({Positions} Stellungen, {ElapsedMs} ms), {Remaining} offen",
                done, positions, clock.ElapsedMilliseconds, stale.Count - done);
        return done;
    }
}
