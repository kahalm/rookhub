using System.Diagnostics;

namespace RookHub.Api.Services.Repertoires;

/// <summary>Wertet neue Partien der Nutzer, die „Partien zählen als Wiederholung“ eingeschaltet haben (<see cref="RepertoireCountedGamesService"/>),
/// einen nach dem anderen. Scheitert einer, laufen die übrigen weiter.</summary>
public sealed class RepertoireCountedGamesWorker(IServiceScopeFactory scopeFactory, ILogger<RepertoireCountedGamesWorker> logger)
    : PeriodicWorker(scopeFactory, logger)
{
    /// <summary>Arbeitszeit je Takt; wer nicht drankommt, ist beim nächsten Mal der Erste.</summary>
    private static readonly TimeSpan StepBudget = TimeSpan.FromMinutes(5);
    private readonly IServiceScopeFactory _scopes = scopeFactory;

    protected override WorkerSchedule Schedule { get; } = WorkerSchedule.Every(TimeSpan.FromMinutes(30));
    protected override WorkerStart Start => WorkerStart.After(TimeSpan.FromMinutes(7));
    protected override void LogFailure(Exception ex) => logger.LogError(ex, "Partien als Wiederholung: Lauf fehlgeschlagen");

    protected override async Task StepAsync(IServiceProvider services, CancellationToken ct)
    {
        var clock = Stopwatch.StartNew();
        var users = await services.GetRequiredService<RepertoireCountedGamesService>().EnabledUsersAsync(ct);
        int games = 0, done = 0;
        foreach (var userId in users)
        {
            if (clock.Elapsed >= StepBudget) break;
            // Je Nutzer ein eigener Scope: ein gescheiterter hinterlässt dem nächsten keine halben Änderungen.
            using var scope = _scopes.CreateScope();
            try
            {
                games += (await scope.ServiceProvider.GetRequiredService<RepertoireCountedGamesService>().RunAsync(userId, false, DateTime.UtcNow, ct)).Games;
                done++;
            }
            catch (Exception ex) when (!ct.IsCancellationRequested)
            {
                logger.LogError(ex, "Partien als Wiederholung: Nutzer {UserId} fehlgeschlagen", userId);
            }
        }
        if (games > 0)
            logger.LogInformation("Partien als Wiederholung: {Games} Partien für {Count} Nutzer gewertet ({ElapsedMs} ms)", games, done, clock.ElapsedMilliseconds);
    }
}
