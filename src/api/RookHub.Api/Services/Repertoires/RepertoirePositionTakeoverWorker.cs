using System.Diagnostics;

namespace RookHub.Api.Services.Repertoires;

/// <summary>Gescheiterte Übernahmen je (Nutzer, Repertoire): sie ruhen erst <see cref="RetryAfter"/>, nach jedem weiteren Fehler doppelt so
/// lang, höchstens <see cref="MaxRetryAfter"/>. Ein vorübergehender Fehler heilt so von selbst, ein dauerhaft kaputtes Repertoire
/// meldet sich höchstens einmal am Tag.</summary>
internal sealed class RepertoirePositionTakeoverRetries
{
    public static readonly TimeSpan RetryAfter = TimeSpan.FromMinutes(30);
    public static readonly TimeSpan MaxRetryAfter = TimeSpan.FromDays(1);

    private readonly Dictionary<(int UserId, int RepertoireId), (TimeSpan Wait, DateTime Until)> _postponed = [];

    /// <summary>Stellt zurück und liefert die Wartezeit.</summary>
    public TimeSpan Postpone((int UserId, int RepertoireId) key, DateTime now)
    {
        var wait = _postponed.TryGetValue(key, out var last) ? last.Wait * 2 : RetryAfter;
        if (wait > MaxRetryAfter) wait = MaxRetryAfter;
        _postponed[key] = (wait, now + wait);
        return wait;
    }

    public bool IsPostponed((int UserId, int RepertoireId) key, DateTime now) => _postponed.TryGetValue(key, out var p) && now < p.Until;

    public void Done((int UserId, int RepertoireId) key) => _postponed.Remove(key);
}

/// <summary>Überträgt den Lernstand neu trainierter Repertoires auf ihre Stellungen (<see cref="RepertoirePositionTakeover"/>), ein
/// Repertoire nach dem anderen. Nach dem ersten Start ist das der Nachfüll-Lauf über den ganzen Bestand.</summary>
public sealed class RepertoirePositionTakeoverWorker(IServiceScopeFactory scopeFactory, ILogger<RepertoirePositionTakeoverWorker> logger)
    : PeriodicWorker(scopeFactory, logger)
{
    /// <summary>Arbeitszeit je Takt; ein einzelnes großes Repertoire darf sie überziehen.</summary>
    private static readonly TimeSpan StepBudget = TimeSpan.FromMinutes(1);

    /// <summary>So viele Fehler verträgt ein Takt; danach ist eher die Datenbank gestört als ein einzelnes Repertoire.</summary>
    private const int MaxFailuresPerStep = 5;

    private readonly RepertoirePositionTakeoverRetries _retries = new();

    protected override WorkerSchedule Schedule { get; } = WorkerSchedule.Every(TimeSpan.FromMinutes(15));
    protected override WorkerStart Start => WorkerStart.After(TimeSpan.FromMinutes(5));
    protected override void LogFailure(Exception ex) => logger.LogError(ex, "Lernstand je Stellung: Lauf fehlgeschlagen");

    protected override Task StepAsync(IServiceProvider services, CancellationToken ct) =>
        RunOnceAsync(services.GetRequiredService<RepertoirePositionTakeover>(), _retries, logger, StepBudget, DateTime.UtcNow, ct);

    /// <summary>Ein Takt; liefert die Zahl der übernommenen Repertoires. Scheitert eines, wird es zurückgestellt, die übrigen laufen weiter.</summary>
    internal static async Task<int> RunOnceAsync(RepertoirePositionTakeover takeover, RepertoirePositionTakeoverRetries retries, ILogger logger,
        TimeSpan budget, DateTime now, CancellationToken ct)
    {
        var clock = Stopwatch.StartNew();
        var pending = (await takeover.PendingAsync(now, ct)).Where(p => !retries.IsPostponed(p, now)).ToList();
        int done = 0, positions = 0, failed = 0;
        foreach (var key in pending)
        {
            if (clock.Elapsed >= budget || failed >= MaxFailuresPerStep) break;
            try { positions += await takeover.RunAsync(key.UserId, key.RepertoireId, now, ct); }
            catch (Exception ex) when (!ct.IsCancellationRequested)
            {
                failed++;
                var wait = retries.Postpone(key, now);
                logger.LogError(ex, "Lernstand je Stellung: Repertoire {RepertoireId} fehlgeschlagen — nächster Versuch in {Minutes} min",
                    key.RepertoireId, wait.TotalMinutes);
                continue;
            }
            retries.Done(key);
            done++;
        }
        if (done > 0)
            logger.LogInformation("Lernstand je Stellung: {Count} Repertoires übernommen ({Positions} Stellungen, {ElapsedMs} ms), {Remaining} offen",
                done, positions, clock.ElapsedMilliseconds, pending.Count - done);
        return done;
    }
}
