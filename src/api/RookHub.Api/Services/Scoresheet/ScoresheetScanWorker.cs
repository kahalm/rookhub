namespace RookHub.Api.Services.Scoresheet;

/// <summary>Weckt den <see cref="ScoresheetScanWorker"/>, sobald ein Foto hochgeladen wurde (sonst schaut er
/// nur alle <see cref="ScoresheetScanWorker.IdlePoll"/> nach).</summary>
public sealed class ScoresheetScanSignal
{
    private readonly SemaphoreSlim _signal = new(0);

    public void Wake()
    {
        // Mehr als ein wartendes Signal braucht es nicht: der Worker arbeitet ohnehin alles ab, was wartet.
        if (_signal.CurrentCount == 0) _signal.Release();
    }

    public Task WaitAsync(TimeSpan timeout, CancellationToken ct) => _signal.WaitAsync(timeout, ct);

    /// <summary>Wartet ein Weckruf (für Tests).</summary>
    internal bool IsWoken => _signal.CurrentCount > 0;
}

/// <summary>
/// Liest hochgeladene Partieformulare nacheinander (<see cref="ScoresheetScanService.ProcessAsync"/>). Der
/// Zustand liegt in der Datenbank: was beim Herunterfahren mitten im Lesen war, kommt beim Start zurück in die
/// Schlange — die Warteschlange im Arbeitsspeicher (<see cref="IBackgroundTaskQueue"/>) verlöre es beim
/// nächtlichen Watchtower-Neustart, und sie teilt sich die Plätze mit dem minutenlangen Chessable-Import.
/// </summary>
public class ScoresheetScanWorker : BackgroundService, IBackgroundJobInfo
{
    // ── Admin-Schalter „Hintergrundjobs pausieren" (BackgroundPause): keine neue Einlesung; eine laufende (hoechstens
    // MaxRuntime) wird fertig.
    private PauseGate? _pauseGate;
    private PauseGate Pause => _pauseGate ??= new PauseGate(nameof(ScoresheetScanWorker), _logger);
    /// <inheritdoc/>
    public bool PausableByAdmin => true;
    /// <inheritdoc/>
    public DateTime? LastTickUtc => _pauseGate?.LastTickUtc;

    /// <summary>So oft schaut der Worker ohne Weckruf nach.</summary>
    public static readonly TimeSpan IdlePoll = TimeSpan.FromSeconds(30);

    /// <summary>
    /// Deckel für EINE Einlesung (Modell-Aufrufe inklusive Rückfall und Nachfragen). Ein Aufruf mit Nachdenken bis
    /// zum Deckel (<see cref="ScoresheetReader.FullCallMaxTokens"/>) dauert bei Opus rund zehn Minuten — die ersten
    /// 15 Minuten reichten gerade für EINEN solchen Aufruf (Prod 25.09.: 14 min, dann abgeschnitten), für den Rückfall
    /// und eine Nachfrage blieb keine Zeit.
    /// </summary>
    public static readonly TimeSpan MaxRuntime = TimeSpan.FromMinutes(40);

    /// <summary>Deckel für das Verarbeiten EINER angenommenen Lesung von außen (Auflösen + Engine-Prüfung, die selbst bei
    /// <see cref="ScoresheetProcessor.EngineHardLimit"/> aufhört) — kein Modell-Aufruf, also weit unter <see cref="MaxRuntime"/>.</summary>
    public static readonly TimeSpan ReadingMaxRuntime = TimeSpan.FromMinutes(10);

    private readonly IServiceScopeFactory _scopes;
    private readonly ScoresheetScanSignal _signal;
    private readonly ILogger<ScoresheetScanWorker> _logger;

    public ScoresheetScanWorker(IServiceScopeFactory scopes, ScoresheetScanSignal signal, ILogger<ScoresheetScanWorker> logger)
    {
        _scopes = scopes;
        _signal = signal;
        _logger = logger;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try
        {
            using var scope = _scopes.CreateScope();
            var requeued = await scope.ServiceProvider.GetRequiredService<ScoresheetScanService>()
                .RequeueInterruptedAsync(stoppingToken);
            if (requeued > 0) _logger.LogInformation("{Count} unterbrochene Formular-Einlesung(en) wieder eingereiht", requeued);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            _logger.LogWarning(ex, "Formular-Einlesungen: Aufräumen beim Start fehlgeschlagen");
        }

        while (!stoppingToken.IsCancellationRequested)
        {
            if (await Pause.SkipAndWaitAsync(_scopes, PauseGate.Recheck, stoppingToken)) continue;
            Pause.MarkTick();
            int? id = null;
            try
            {
                using var scope = _scopes.CreateScope();
                var service = scope.ServiceProvider.GetRequiredService<ScoresheetScanService>();
                // Zuerst angenommene Lesungen von außen (1.051.4): der Aufruf hat sie nur abgelegt, hier werden sie aufgelöst,
                // mit der Engine geprüft und abgeschlossen — gleich, wer sonst liest.
                id = await service.ClaimAcceptedReadingAsync(stoppingToken);
                if (id is int readingId)
                {
                    using var timeout = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken);
                    timeout.CancelAfter(ReadingMaxRuntime);
                    await service.FinishAcceptedReadingAsync(readingId, timeout.Token);
                    continue;
                }
                // Von außen gelesen (Scoresheet:Reader ≠ model, 0.686.0): nichts anfassen — der Watcher holt die Einlesungen.
                id = service.External ? null : await service.ClaimNextAsync(stoppingToken);
                if (id is int scanId)
                {
                    using var timeout = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken);
                    timeout.CancelAfter(MaxRuntime);
                    await service.ProcessAsync(scanId, timeout.Token, stoppingToken);
                }
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break; // die Einlesung steht auf Running und kommt beim nächsten Start zurück
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Formular-Einlesung {ScanId} abgebrochen", id);
                if (id is int failed) await MarkFailedAsync(failed);
            }

            if (id == null)
            {
                try { await _signal.WaitAsync(IdlePoll, stoppingToken); }
                catch (OperationCanceledException) { break; }
            }
        }
    }

    /// <summary>In einem EIGENEN Scope: der Kontext des abgebrochenen Laufs kann in beliebigem Zustand sein.</summary>
    private async Task MarkFailedAsync(int id)
    {
        try
        {
            using var scope = _scopes.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<Data.AppDbContext>();
            var scan = await db.ScoresheetScans.FindAsync(id);
            if (scan == null || scan.Status != Models.ScoresheetScanStatus.Running) return;
            // Eine angenommene Lesung von außen geht dabei nicht verloren: sie bleibt als Lesung an der Zeile.
            if (scan.ExternalReadingJson != null)
            {
                scan.TranscriptionJson = scan.ExternalReadingJson;
                scan.ExternalReadingJson = null;
            }
            scan.Status = Models.ScoresheetScanStatus.Failed;
            scan.Error = ScoresheetScanService.ProcessingFailed;
            scan.FinishedAt = DateTime.UtcNow;
            await db.SaveChangesAsync();
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Formular-Einlesung {ScanId}: Status konnte nicht gesetzt werden", id);
        }
    }
}
