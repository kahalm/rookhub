namespace RookHub.Api.Services.Social.YearReviews;

/// <summary>Arbeitet die angeforderten Abrufe des Jahresrückblicks nacheinander ab (<see cref="YearReviewExternal"/>).</summary>
public sealed class YearReviewExternalWorker(IServiceScopeFactory scopes, ILogger<YearReviewExternalWorker> logger) : PeriodicWorker(scopes, logger)
{
    private const int PerStep = 5;

    protected override WorkerSchedule Schedule => WorkerSchedule.Every(TimeSpan.FromSeconds(15));
    protected override WorkerStart Start => WorkerStart.After(TimeSpan.FromSeconds(45));

    protected override void LogFailure(Exception ex) => Logger.LogError(ex, "Jahresrückblick: Abruf von außen fehlgeschlagen");

    protected override Task StepAsync(IServiceProvider services, CancellationToken ct) =>
        services.GetRequiredService<YearReviewExternal>().ProcessPendingAsync(DateTime.UtcNow, PerStep, ct);
}
