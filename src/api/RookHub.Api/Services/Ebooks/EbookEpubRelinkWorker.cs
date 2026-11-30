namespace RookHub.Api.Services.Ebooks;

/// <summary>
/// Arbeitet die <see cref="EbookEpubRelinkQueue"/> ab (1.073.0): je Takt EIN Buch in einem frischen Scope
/// (<see cref="EbookEpubRelinker"/>), Fortschritt im Log. Pausierbar wie die anderen E-Book-Dienste.
/// </summary>
public class EbookEpubRelinkWorker : PeriodicWorker
{
    private readonly EbookEpubRelinkQueue _queue;

    public EbookEpubRelinkWorker(IServiceScopeFactory scopeFactory, EbookEpubRelinkQueue queue, ILogger<EbookEpubRelinkWorker> logger)
        : base(scopeFactory, logger) => _queue = queue;

    protected override WorkerSchedule Schedule => WorkerSchedule.Every(TimeSpan.FromSeconds(3));
    protected override WorkerStart Start => WorkerStart.After(TimeSpan.FromSeconds(30));
    protected override void LogFailure(Exception ex) => Logger.LogError(ex, "E-Book-EPUB-Nachverknüpfung: Durchlauf fehlgeschlagen");

    protected override async Task StepAsync(IServiceProvider services, CancellationToken ct)
    {
        if (!_queue.TryTake(out var ebookId, out var dryRun, out var jobId)) return;
        var result = await services.GetRequiredService<EbookEpubRelinker>().RelinkAsync(ebookId, dryRun, ct);
        if (jobId is Guid id)
        {
            _queue.Report(id, result);
            var s = _queue.Snapshot();
            Logger.LogInformation("E-Book-EPUB-Nachverknüpfung{Dry}: {Done}/{Total} — Buch {EbookId} {Status}, {Before}→{After} von {Diagrams} ({Seconds} s)",
                dryRun ? " (trocken)" : "", s.Done, s.Total, ebookId, result.Status, result.LinkedBefore, result.LinkedAfter, result.Diagrams, result.Seconds);
        }
        else
        {
            Logger.LogInformation("E-Book-EPUB-Nachverknüpfung (automatisch): Buch {EbookId} {Status}, {Before}→{After} von {Diagrams} ({Seconds} s)",
                ebookId, result.Status, result.LinkedBefore, result.LinkedAfter, result.Diagrams, result.Seconds);
        }
    }
}
