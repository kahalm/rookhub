using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Ebooks;

/// <summary>
/// Holt in kleinen Portionen die Titelbilder nach (<see cref="EbookCoverRenderer"/>), die Upload und Bibliotheks-Import
/// nur VORMERKEN (<see cref="EbookCoverState.Pending"/>) — ein 800-Bücher-Import antwortet so in Sekunden, die Bilder
/// trudeln in den Minuten danach ein. Ohne <c>Ebooks:Root</c> gibt es keinen Ort für Bilder → Dienst aus.
/// </summary>
public class EbookCoverWorker : PeriodicWorker
{
    private readonly EbookStorage _storage;

    public EbookCoverWorker(IServiceScopeFactory scopeFactory, EbookStorage storage, ILogger<EbookCoverWorker> logger)
        : base(scopeFactory, logger)
    {
        _storage = storage;
    }

    protected override WorkerSchedule Schedule => WorkerSchedule.Every(TimeSpan.FromSeconds(20));
    protected override WorkerStart Start => WorkerStart.After(TimeSpan.FromSeconds(45));
    protected override bool Enabled => _storage.Root != null;
    protected override void LogDisabled() => Logger.LogInformation("E-Book-Titelbilder: kein Ebooks:Root konfiguriert — Dienst aus");
    protected override void LogFailure(Exception ex) => Logger.LogError(ex, "E-Book-Titelbilder: Durchlauf fehlgeschlagen");

    /// <summary>Vor dem ersten Durchlauf die Reste eines abgebrochenen Prozesses wegräumen (auch ohne <c>Ebooks:Root</c>).</summary>
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        await Task.Run(() => EbookTempFiles.CleanUp(_storage.Root, ProcessStart, Logger), CancellationToken.None);
        await base.ExecuteAsync(stoppingToken);
    }

    private static DateTime ProcessStart
    {
        get { using var self = System.Diagnostics.Process.GetCurrentProcess(); return self.StartTime.ToUniversalTime(); }
    }

    protected override async Task StepAsync(IServiceProvider services, CancellationToken ct)
    {
        var db = services.GetRequiredService<AppDbContext>();
        var renderer = services.GetRequiredService<EbookCoverRenderer>();
        var options = services.GetRequiredService<Microsoft.Extensions.Options.IOptions<EbookOptions>>().Value;
        var batch = await db.Ebooks.Include(b => b.Files)
            .Where(b => b.CoverState == EbookCoverState.Pending)
            .OrderBy(b => b.Id)
            .Take(Math.Max(1, options.CoverBatchSize))
            .ToListAsync(ct);
        foreach (var ebook in batch)
        {
            ct.ThrowIfCancellationRequested();
            // Ein Buch, das den Dienst schon mehrmals mitten im Titelbild beendet hat, nicht wieder anfassen.
            var attempts = new EbookDiagramAttempts(_storage.Root, EbookDiagramAttempts.Cover);
            EbookCoverRenderer.CoverResult result;
            try
            {
                result = attempts.TryBegin(ebook.Id) ? await renderer.RenderAsync(ebook, ct)
                    : EbookCoverRenderer.CoverResult.Failed($"interrupted {EbookDiagramAttempts.MaxAttempts} times");
            }
            finally { attempts.End(ebook.Id); }
            ebook.CoverState = result.Success ? EbookCoverState.Done : EbookCoverState.Failed;
            if (result.PageCount is > 0) ebook.PageCount = result.PageCount;
            // Erst jetzt ist die Seitenzahl bekannt: übergroße Scan-PDFs bekommen eine Lesefassung (0.775.4).
            if (ebook.ConversionState == EbookConversionState.NotNeeded && EbookFormats.NeedsReadingPdf(ebook.Files, ebook.PageCount))
                ebook.ConversionState = EbookConversionState.Pending;
            if (!result.Success)
                Logger.LogInformation("E-Book {EbookId}: kein Titelbild ({Error})", ebook.Id, result.Error);
            await db.SaveChangesAsync(ct);
            await EbookProcessing.NotifyIfReadyAsync(services, ebook, ct);
        }
    }
}
