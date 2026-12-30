using System.Diagnostics;

namespace RookHub.Api.Services.Repertoires;

/// <summary>Überträgt den Lernstand neu trainierter Repertoires auf ihre Stellungen (<see cref="RepertoirePositionTakeover"/>), ein
/// Repertoire nach dem anderen. Nach dem ersten Start ist das der Nachfüll-Lauf über den ganzen Bestand.</summary>
public sealed class RepertoirePositionTakeoverWorker(IServiceScopeFactory scopeFactory, ILogger<RepertoirePositionTakeoverWorker> logger)
    : PeriodicWorker(scopeFactory, logger)
{
    /// <summary>Arbeitszeit je Takt; ein einzelnes großes Repertoire darf sie überziehen.</summary>
    private static readonly TimeSpan StepBudget = TimeSpan.FromMinutes(1);

    /// <summary>Gescheiterte bleiben bis zum Neustart außen vor, sonst stünde derselbe Fehler alle Viertelstunde im Log.</summary>
    private readonly HashSet<(int, int)> _failed = [];

    protected override WorkerSchedule Schedule { get; } = WorkerSchedule.Every(TimeSpan.FromMinutes(15));
    protected override WorkerStart Start => WorkerStart.After(TimeSpan.FromMinutes(5));
    protected override void LogFailure(Exception ex) => logger.LogError(ex, "Lernstand je Stellung: Lauf fehlgeschlagen");

    protected override Task StepAsync(IServiceProvider services, CancellationToken ct) =>
        RunOnceAsync(services.GetRequiredService<RepertoirePositionTakeover>(), _failed, logger, StepBudget, ct);

    internal static async Task<int> RunOnceAsync(RepertoirePositionTakeover takeover, HashSet<(int, int)> failed, ILogger logger,
        TimeSpan budget, CancellationToken ct)
    {
        var clock = Stopwatch.StartNew();
        var pending = (await takeover.PendingAsync(DateTime.UtcNow, ct)).Where(p => !failed.Contains(p)).ToList();
        int done = 0, positions = 0;
        foreach (var (userId, repertoireId) in pending)
        {
            if (clock.Elapsed >= budget) break;
            try { positions += await takeover.RunAsync(userId, repertoireId, DateTime.UtcNow, ct); done++; }
            catch (Exception ex) when (!ct.IsCancellationRequested)
            {
                failed.Add((userId, repertoireId));
                logger.LogError(ex, "Lernstand je Stellung: Repertoire {RepertoireId} fehlgeschlagen", repertoireId);
                break;   // der Tracker trägt noch die gescheiterten Zeilen, der nächste Takt beginnt mit einem frischen
            }
        }
        if (done > 0)
            logger.LogInformation("Lernstand je Stellung: {Count} Repertoires übernommen ({Positions} Stellungen, {ElapsedMs} ms), {Remaining} offen",
                done, positions, clock.ElapsedMilliseconds, pending.Count - done);
        return done;
    }
}
