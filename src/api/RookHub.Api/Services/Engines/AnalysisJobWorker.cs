using System.Collections.Concurrent;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.EngineBroker;

namespace RookHub.Api.Services.Engines;

/// <summary>
/// Arbeitet Hintergrund-Analyseaufträge (<see cref="AnalysisJob"/>) über den Broker ihrer Engine ab (eigener
/// Broker für <c>rhe_</c>, Lichess für <c>eei_</c> — <see cref="IEngineBroker"/>) — höchstens
/// einer je ENGINE (ein Stockfish-Prozess kann nur eine Suche; Aufträge auf verschiedenen Engines laufen
/// deshalb parallel). Vorrang der Live-Analyse: meldet der <see cref="EngineActivityTracker"/> einen
/// Live-Stream AUF EINER ENGINE, wird genau der Auftrag auf dieser Engine abgebrochen (Status Paused — der
/// Provider stoppt Stockfish, die Hashtabelle bleibt warm), Aufträge auf anderen Engines laufen ungestört
/// weiter; nach <c>AnalysisJobs:IdleGraceSeconds</c> Ruhe (Standard 20 s) geht es dort weiter. Ergebnis-Zeilen werden nur
/// übernommen, wenn sie mindestens die gespeicherte Tiefe haben (<see cref="AnalysisJobStream.ShouldPersist"/>).
/// Kein 10-Minuten-Deckel wie beim Live-Proxy: ein Auftrag darf Stunden rechnen.
///
/// <para><b>Admin-Schalter „Hintergrundjobs pausieren"</b> (<see cref="BackgroundPause"/>): solange er steht, startet
/// der Worker keine neuen Läufe, und LAUFENDE werden wie beim Live-Vorrang abgebrochen — Status Paused, KEIN
/// Fehlversuch, Ergebnis und erreichte Tiefe bleiben, nach dem Fortsetzen geht es dort weiter. Bewusst nicht „zu Ende
/// rechnen lassen": ein Auftrag darf Stunden dauern, die Pause soll aber sofort Rechenzeit freigeben.</para>
/// </summary>
public class AnalysisJobWorker : BackgroundService, IAnalysisJobControl, IBackgroundJobInfo
{
    /// <summary>Wortlaut übersetzt die Oberfläche (<c>job-error.util.ts</c>, Wache <c>JobErrorTextTests</c>).</summary>
    internal const string UnexpectedError = "Unerwarteter Fehler im Lauf";

    private sealed record Running(int JobId, string EngineId, CancellationTokenSource Cts, bool Background = false)
    {
        /// <summary>Der laufende Auftrag — das Beenden wartet darauf (<see cref="AwaitRunsAsync"/>).</summary>
        public Task Work { get; set; } = Task.CompletedTask;
    }

    /// <summary>So lange wartet das Beenden auf die abgebrochenen Läufe: sie schreiben noch ihren Stand (Paused, Durchsatz).
    /// Wer länger braucht, wird beim nächsten Start aufgeräumt (<see cref="AnalysisJobService.ResetInterruptedAsync"/>).</summary>
    internal TimeSpan ShutdownWait { get; set; } = DefaultShutdownWait;

    /// <summary>Knapp, weil vorher zwei Warteschlangen je bis zu 3 s abarbeiten (<see cref="ShutdownDrain"/>) und Docker nach
    /// 10 s hart abschießt: zusammen 8 s, der Rest bleibt den übrigen Diensten und dem Log-Flush (docs/ops-haertung.md).</summary>
    internal static readonly TimeSpan DefaultShutdownWait = TimeSpan.FromSeconds(2);

    /// <summary>Was ein Lauf für die Durchsatz-Zählung hinterlässt (<see cref="EngineThroughputRecorder"/>): gesetzt von
    /// dem Schritt, der den Lauf beendet; gezählt wird erst, wenn der Auftrag als laufend markiert war.</summary>
    private sealed class RunLedger
    {
        public bool Started;
        public EngineRunOutcome? Outcome;
        public long Nodes;
        /// <summary>Gemeldetes Tempo der letzten Zeile (Knoten/s) — für die Suchzeit in der Durchsatz-Zählung.</summary>
        public int Nps;
        public int DoneJobSeconds;
    }

    private readonly IServiceScopeFactory _scopeFactory;
    private readonly EngineActivityTracker _tracker;
    private readonly AnalysisJobLive _live;
    private readonly IEngineBroker _broker;
    private readonly ILogger<AnalysisJobWorker> _logger;
    private readonly AnalysisJobWorkerSettings _settings;
    private readonly ConcurrentDictionary<string, Running> _running = new();   // key = EngineId
    /// <summary>Weckt die Schleife, sobald ein Lauf endet — die Engine soll nicht bis zum nächsten Tick warten.</summary>
    private readonly WakeSignal _wake = new();

    /// <summary>Admin-Schalter „Hintergrundjobs pausieren" (ohne Registrierung, z. B. in Tests: läuft immer).</summary>
    private readonly BackgroundPause? _pauseSwitch;
    private readonly PauseGate _pause;
    /// <summary>Durchsatz je Engine für die Admin-Seite „Engines" (ohne Registrierung, z. B. in Tests: nicht gezählt).</summary>
    private readonly EngineThroughputRecorder? _throughput;
    /// <summary>Sitzungs-Epoche je Engine: dieselbe Instanz wie im <see cref="EngineBrokerRouter"/> (ohne Registrierung,
    /// z. B. in Tests, eine eigene — dann zählt sie nur hier).</summary>
    private readonly EngineSessionEpochs _epochs;
    /// <summary>Absprache mit den Live-Brettern (1.027.0): sie rechnen auf freien Hintergrund-Engines, mit Vorrang vor NEUEN
    /// Aufträgen (ohne Registrierung, z. B. in Tests: keine).</summary>
    private readonly LiveEngineLane? _lane;

    public AnalysisJobWorker(IServiceScopeFactory scopeFactory, EngineActivityTracker tracker,
        IEngineBroker broker, ILogger<AnalysisJobWorker> logger, IConfiguration config, AnalysisJobLive live,
        BackgroundPause? pause = null, EngineThroughputRecorder? throughput = null, EngineSessionEpochs? epochs = null,
        LiveEngineLane? lane = null)
    {
        _lane = lane;
        _lane?.AttachWorker(e => _running.ContainsKey(e));
        _throughput = throughput;
        _epochs = epochs ?? new EngineSessionEpochs();
        _scopeFactory = scopeFactory;
        _tracker = tracker;
        _live = live;
        _broker = broker;
        _logger = logger;
        _settings = AnalysisJobWorkerSettings.From(config);
        _tracker.LiveStarted += PauseEngine;
        _pauseSwitch = pause;
        _pause = new PauseGate(nameof(AnalysisJobWorker), logger).Use(pause);
        if (pause is not null) pause.Changed += OnPauseChanged;
    }

    /// <inheritdoc/>
    public bool PausableByAdmin => true;

    /// <inheritdoc/>
    public DateTime? LastTickUtc => _pause.LastTickUtc;

    /// <summary>Schalter umgelegt: bei Pause SOFORT alle laufenden Aufträge anhalten (nicht erst beim nächsten Tick),
    /// in jedem Fall die Schleife wecken.</summary>
    private void OnPauseChanged(bool paused)
    {
        if (paused) InterruptAll();
        _wake.Wake();
    }

    /// <summary>Alle laufenden Aufträge abbrechen — sie enden auf Paused, ohne Fehlversuch.</summary>
    private void InterruptAll()
    {
        foreach (var r in _running.Values) TryCancel(r.Cts);
    }

    /// <summary>Laufenden Auftrag AUF DIESER ENGINE unterbrechen (Live hat dort Vorrang). Aufträge auf
    /// anderen Engines bleiben unberührt — sie belegen einen eigenen Prozess.</summary>
    public void PauseEngine(string engineId)
    {
        if (_running.TryGetValue(engineId, out var r)) TryCancel(r.Cts);
    }

    public void Interrupt(int jobId)
    {
        foreach (var r in _running.Values)
            if (r.JobId == jobId) TryCancel(r.Cts);
    }

    /// <summary>Hintergrund-Auftrag AUF DIESER ENGINE unterbrechen: ein normaler Auftrag wurde fuer sie eingereiht
    /// (<see cref="AnalysisJobService.CreateAsync"/>, <see cref="AnalysisJobService.CreateManyAsync"/>). Der Lauf endet wie bei Live-Vorrang auf Paused, ohne Fehlversuch,
    /// und das Ende weckt die Schleife — die Engine nimmt sofort den normalen Auftrag (normal vor Hintergrund in
    /// <see cref="AnalysisJobService.PickNextForEngineAsync"/>). Ein normaler Lauf wird NIE unterbrochen.</summary>
    public void PreemptBackground(string engineId)
    {
        if (_running.TryGetValue(engineId, out var r) && r.Background) TryCancel(r.Cts);
    }

    /// <summary>Abbrechen, ohne an einem gerade beendeten Lauf zu scheitern: zwischen dem Griff ins Dictionary
    /// und dem Cancel kann <see cref="RunJobAsync"/> seinen Eintrag entfernt UND die CTS disposed haben —
    /// <c>Cancel()</c> würde dann werfen. Der Wurf liefe bei <see cref="PauseEngine"/> im LiveStarted-Handler
    /// bis in den Request-Thread des Live-Streams und ließe dessen Zähler dauerhaft stehen (die Engine bliebe
    /// für immer „belegt"), bei <see cref="Interrupt"/> würde Ändern/Löschen zu 500.</summary>
    internal static void TryCancel(CancellationTokenSource cts)
    {
        try { cts.Cancel(); }
        catch (ObjectDisposedException) { /* Lauf ist im selben Moment zu Ende gegangen — nichts zu tun */ }
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try
        {
            using var scope = _scopeFactory.CreateScope();
            var n = await scope.ServiceProvider.GetRequiredService<AnalysisJobService>().ResetInterruptedAsync(stoppingToken);
            if (n > 0) _logger.LogInformation("AnalysisJobWorker: {Count} unterbrochene Aufträge auf Paused gesetzt", n);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            _logger.LogError(ex, "AnalysisJobWorker: Start-Aufräumen fehlgeschlagen");
        }

        // Fester Takt ODER Weckruf: ein beendeter Lauf weckt die Schleife (siehe WakeSignal), damit die
        // frei gewordene Engine sofort den nächsten Auftrag bekommt statt bis zu einen Tick zu warten.
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                // Pause: keine neuen Läufe, und was noch läuft (Schalter in der Datenbank/Konfiguration umgelegt, ohne
                // dass Changed hier ankam — oder ein Lauf, der im selben Moment startete), wird angehalten.
                if (await _pause.ShouldSkipAsync(null, stoppingToken)) InterruptAll();
                else
                {
                    await TickAsync(stoppingToken);
                    _pause.MarkTick();
                }
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { break; }
            catch (Exception ex) { _logger.LogError(ex, "AnalysisJobWorker: Tick fehlgeschlagen"); }
            try { await _wake.WaitAsync(_settings.Tick, stoppingToken); }
            catch (OperationCanceledException) { break; }
        }
        InterruptAll();
        await AwaitRunsAsync();
    }

    /// <summary>Beim Beenden auf die abgebrochenen Läufe warten, höchstens <see cref="ShutdownWait"/>. Ohne das baute der Host
    /// Dienste und Datenbankverbindungen ab, während ein Lauf noch „pausiert“ schrieb — der Auftrag stand dann bis zum
    /// nächsten Start auf „läuft“.</summary>
    private async Task AwaitRunsAsync()
    {
        var runs = _running.Values.Select(r => r.Work).Where(t => !t.IsCompleted).ToArray();
        if (runs.Length == 0) return;
        var all = Task.WhenAll(runs);
        if (await Task.WhenAny(all, Task.Delay(ShutdownWait, CancellationToken.None)) != all)
        {
            _logger.LogWarning("AnalysisJobWorker: {Count} Läufe endeten beim Beenden nicht binnen {Wait}",
                runs.Count(t => !t.IsCompleted), ShutdownWait);
            return;
        }
        // Ein Lauf darf hier als abgebrochen oder gescheitert enden — das Beenden hält das nicht auf.
        if (all.Exception is { } ex) _logger.LogWarning(ex, "AnalysisJobWorker: Lauf beim Beenden gescheitert");
    }

    private async Task TickAsync(CancellationToken ct)
    {
        var now = DateTime.UtcNow;
        List<string> engines;
        using (var scope = _scopeFactory.CreateScope())
        {
            // Freie Engines nehmen wartenden Aufträgen anderer Engines derselben Liste ab (0.920.0).
            try
            {
                // Eine ausgesetzte Engine (Wiederholungstäter, EngineSessionEpochs) gilt als belegt: sie gibt ihre
                // wartenden Aufträge an freie ab und nimmt selbst keine.
                await AnalysisJobRebalancer.RebalanceAsync(scope.ServiceProvider.GetRequiredService<AppDbContext>(), now,
                    e => _running.ContainsKey(e) || _tracker.IsEngineBusy(e) || _epochs.IsBenched(e, now), _settings.ExplicitOnly,
                    scope.ServiceProvider.GetService<QuietHours>(), _logger, ct);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                _logger.LogWarning(ex, "AnalysisJobWorker: Umverteilen fehlgeschlagen");
            }
            engines = await scope.ServiceProvider.GetRequiredService<AnalysisJobService>().EnginesWithRunnableJobsAsync(now, ct);
        }

        foreach (var engineId in engines)
        {
            if (_running.ContainsKey(engineId)) continue;                                   // Engine rechnet schon einen Auftrag
            if (_epochs.IsBenched(engineId, now)) continue;                                 // lieferte wiederholt fremde Ausgabe
            if (_tracker.IsEngineBusy(engineId) || _tracker.EngineIdleFor(engineId) < _settings.IdleGrace) continue;   // Live hat Vorrang
            if (_lane?.IsClaimed(engineId) == true) continue;                               // Live-Bretter warten auf diese Engine

            using var scope = _scopeFactory.CreateScope();
            var svc = scope.ServiceProvider.GetRequiredService<AnalysisJobService>();
            var job = await svc.PickNextForEngineAsync(engineId, now, ct);
            if (job is null) continue;

            var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            var run = new Running(job.Id, engineId, cts, job.Background);
            if (!_running.TryAdd(engineId, run)) { cts.Dispose(); continue; }
            run.Work = Task.Run(() => RunJobAsync(run, job.Id, ct), CancellationToken.None);
        }
    }

    /// <summary>Ein Lauf: Engine auflösen, als laufend markieren, Broker anfragen, Stream lesen, Auftrag einordnen —
    /// jeder Schritt stellt den Auftrag selbst ein, wenn es nicht weitergeht. Die Statusregeln stehen in
    /// <see cref="AnalysisJobRunEnd"/> und <see cref="BrokerFailurePolicy"/>.</summary>
    private async Task RunJobAsync(Running run, int jobId, CancellationToken shutdown)
    {
        var ct = run.Cts.Token;
        var ledger = new RunLedger();
        var startedAt = DateTime.UtcNow;
        try
        {
            using var scope = _scopeFactory.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var job = await db.AnalysisJobs.FirstOrDefaultAsync(j => j.Id == jobId, CancellationToken.None);
            if (job is null || job.EngineId != run.EngineId) return;   // zwischen Auswahl und Start umgehängt
            if (await AnalysisJobEngineResolver.ResolveAsync(_tracker, scope, db, job, run.EngineId, ct) is not { } engine) return;
            if (!await AnalysisJobClaim.TryStartAsync(db, job, run.EngineId, CancellationToken.None)) return;
            ledger.Started = true;

            // Frist NUR für die Antwort-KOPFZEILEN: der HttpClient des Brokers ist bewusst timeout-los
            // (eine Suche darf Stunden dauern), und der `firstLine`-Wächter (JobStreamRun) beginnt erst NACH den
            // Headern. Antwortet der Broker mit Verbindungsaufbau, aber ohne Header — er wartet auf einen
            // Provider, der nie kommt —, stand `RunJobAsync` hier unbegrenzt: der Auftrag blieb in der
            // Datenbank auf „läuft" mit Tiefe 0, die Engine blieb belegt, und alle weiteren Aufträge
            // dieser Engine warteten mit. Auflösbar war das nur durch einen Live-Stream oder Neustart.
            // Die Quelle lebt bis zum Ende des Laufs (wie vor der Zerlegung).
            using var headerCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            headerCts.CancelAfter(_settings.FirstLineTimeout);
            if (await OpenUpstreamAsync(db, job, engine, headerCts.Token, ct, ledger) is not { } upstream) return;

            await using (upstream)
            {
                if (!upstream.IsSuccess) await OnBrokerRejectedAsync(db, job, engine, upstream, ledger);
                else await StreamAndClassifyAsync(db, job, run, engine, upstream, ct, ledger);
            }
        }
        catch (DbUpdateConcurrencyException)
        {
            // Auftrag wurde parallel gelöscht — nichts zu retten.
            ledger.Outcome ??= EngineRunOutcome.Interrupted;
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            ledger.Outcome ??= EngineRunOutcome.Error;
            await RecoverAfterErrorAsync(jobId, run.EngineId, ex);
        }
        finally
        {
            if (ledger.Started)
                _throughput?.Record(run.EngineId, ledger.Outcome ?? (ct.IsCancellationRequested ? EngineRunOutcome.Interrupted : EngineRunOutcome.Error),
                    (DateTime.UtcNow - startedAt).TotalSeconds, ledger.Nodes, ledger.DoneJobSeconds, DateTime.UtcNow,
                    ledger.Nps > 0 && ledger.Nodes > 0 ? (double)ledger.Nodes / ledger.Nps : null);
            if (ledger.Started) _live.Stop(jobId);   // sonst träfe es den Lauf auf der Engine, auf die er umgehängt wurde
            _running.TryRemove(new KeyValuePair<string, Running>(run.EngineId, run));
            run.Cts.Dispose();
            _lane?.NotifyJobEnded();   // Live-Bretter zuerst fragen (sie beanspruchen die Engine, wenn etwas wartet)
            _wake.Wake();   // die Engine ist frei — nächsten Auftrag sofort holen, nicht erst beim nächsten Tick
        }
    }

    /// <summary>Den Broker anfragen, bis die Kopfzeilen da sind. <c>null</c> = kein Stream, der Auftrag ist eingestellt.</summary>
    private async Task<EngineAnalysisSession?> OpenUpstreamAsync(AppDbContext db, AnalysisJob job, EngineRef engine,
        CancellationToken headerCt, CancellationToken ct, RunLedger ledger)
    {
        var work = AnalysisJobEngineResolver.WorkOf(job, engine);
        try { return await _broker.AnalyseAsync(engine, work, headerCt); }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            ledger.Outcome = EngineRunOutcome.Interrupted;
            await AnalysisJobTransitions.PauseAsync(db, job, null);
            return null;
        }
        catch (OperationCanceledException)
        {
            ledger.Outcome = EngineRunOutcome.Timeout;
            // Nur die Kopfzeilen-Frist ist abgelaufen (der Job-Token ist nicht abgebrochen).
            _logger.LogWarning("AnalysisJob {JobId}: Broker antwortete nicht binnen {Timeout} (keine Kopfzeilen) — pausiert",
                job.Id, _settings.FirstLineTimeout);
            await AnalysisJobTransitions.ApplyAsync(db, job, BrokerFailurePolicy.NoHeaders);
            return null;
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException)
        {
            ledger.Outcome = EngineRunOutcome.Error;
            await AnalysisJobTransitions.ApplyAsync(db, job, BrokerFailurePolicy.Unreachable);
            return null;
        }
    }

    /// <summary>Der Broker sagte ab (Statuscode): einordnen nach <see cref="BrokerFailurePolicy.OnStatus"/>, bei 503/504
    /// vorher auf die nächste Engine umhängen. 503/504 heisst beim Broker: fuer DIESE Engine ist gerade kein Provider
    /// verbunden — eine Aussage ueber die ENGINE und nicht ueber den Auftrag, also umhaengen statt zwei Minuten dieselbe
    /// Tuer anzuklopfen (2026-09-12 auf Prod: 309 solcher Antworten in 25 Minuten).</summary>
    private async Task OnBrokerRejectedAsync(AppDbContext db, AnalysisJob job, EngineRef engine, EngineAnalysisSession upstream,
        RunLedger ledger)
    {
        var code = upstream.StatusCode;
        var decision = BrokerFailurePolicy.OnStatus(code, engine.Source == EngineSource.Local,
            job.FruitlessAttempts, upstream.Error, upstream.InvalidWork);
        ledger.Outcome = code is 503 or 504 ? EngineRunOutcome.Unavailable
            : decision.Outcome.Kind == RunEndKind.Failed ? EngineRunOutcome.Failed
            : EngineRunOutcome.Error;
        var alt = job.EngineId;
        if (decision.TryOtherEngine
            && await BackgroundEngineRotation.SwitchAsync(db, job, AnalysisJobEngineResolver.OwnerOf(job), _settings.ExplicitOnly, CancellationToken.None))
        {
            await AnalysisJobTransitions.ApplyAsync(db, job, BrokerFailurePolicy.SwitchedEngine(code, _settings.EngineSwitchBackoff));
            _logger.LogInformation(
                "AnalysisJob {JobId}: Broker antwortete {Code} fuer {Old} — weiter auf {New}",
                job.Id, code, alt, job.EngineId);
            return;
        }
        await AnalysisJobTransitions.ApplyAsync(db, job, decision.Outcome);
    }

    /// <summary>Den Stream lesen (<see cref="JobStreamRun"/>) und den Auftrag danach einordnen
    /// (<see cref="AnalysisJobRunEnd.ClassifyRunEnd"/>; Regeln und Begründungen dort).</summary>
    private async Task StreamAndClassifyAsync(AppDbContext db, AnalysisJob job, Running run, EngineRef engine,
        EngineAnalysisSession upstream, CancellationToken ct, RunLedger ledger)
    {
        var softCap = await SoftCapOfAsync(db, job);
        var stream = new JobStreamRun(db, job, run.EngineId, _live, _logger, _settings.SnapshotStep, _settings.PersistInterval,
            _settings.FirstLineTimeout, _settings.StallTimeout, softCap);
        var end = await stream.ConsumeAsync(upstream.Ndjson, ct);
        if (end == StreamEnd.Foreign)
        {
            await OnForeignAsync(db, job, run, engine, stream, ct, ledger);
            return;
        }
        if (end == StreamEnd.Silent)
        {
            ledger.Nodes = stream.CurrentNodes;
            ledger.Nps = stream.CurrentNps;
            await OnSilenceAsync(db, job, stream, softCap);
            ledger.Outcome = job.Status switch
            {
                AnalysisJobStatus.Failed => EngineRunOutcome.Failed,
                AnalysisJobStatus.Done => EngineRunOutcome.Done,
                _ => EngineRunOutcome.Timeout,
            };
            return;
        }
        await stream.FinishAsync();
        ledger.Nodes = stream.CurrentNodes;
        ledger.Nps = stream.CurrentNps;

        var facts = stream.Facts(ct.IsCancellationRequested, _tracker.IsEngineBusy(run.EngineId), _settings.FruitlessMinRuntime);
        if (AnalysisJobRunEnd.EndedOwnSearch(facts))
            _logger.LogInformation(
                "AnalysisJob {JobId}: Engine beendet die Suche selbst vor dem Ziel ({Nodes} von {Target} Knoten, z. B. Lc0 "
                + "Smart Pruning) — Ergebnis gilt", job.Id, stream.CurrentNodes, job.TargetNodes);
        var outcome = AnalysisJobRunEnd.ClassifyRunEnd(facts);
        await AnalysisJobTransitions.ApplyAsync(db, job, outcome);
        if (stream.GotData)
        {
            _epochs.ReportClean(run.EngineId);   // jede Zeile passte zur Stellung: die Folge ist unterbrochen
            _epochs.ForgetJob(job.Id);           // … und dieser Auftrag ist offenbar in Ordnung
        }
        else if (outcome.Kind != RunEndKind.Paused) _epochs.ForgetJob(job.Id);
        ledger.Outcome = OutcomeOf(outcome);
        if (outcome.Kind == RunEndKind.Done) ledger.DoneJobSeconds = job.SecondsSpent;
        if (outcome.Kind == RunEndKind.Done && stream.SoftCapped && job.ReachedDepth < job.TargetDepth)
            _logger.LogInformation(
                "AnalysisJob {JobId}: Zeitdeckel — nach {RunSeconds:F0} s bei Tiefe {Depth}/{Target} selbst beendet (Mindesttiefe "
                + "{MinDepth}, rechnete an Tiefe {CurrentDepth}, {Nodes} Knoten), gilt als fertig",
                job.Id, facts.RunTime.TotalSeconds, job.ReachedDepth, job.TargetDepth, stream.SoftCapMinDepth, stream.CurrentDepth,
                stream.CurrentNodes);
        else if (outcome.Kind == RunEndKind.Done)
            _logger.LogInformation("AnalysisJob {JobId}: fertig bei Tiefe {Depth} ({Nodes} Knoten)", job.Id, job.ReachedDepth, stream.CurrentNodes);
    }

    /// <summary>Zeitdeckel dieses Laufs (<see cref="SoftTimeCap"/>) — nur für Tiefenaufträge im Hintergrund, die eine
    /// Partie-Analyse angefordert hat (<see cref="SoftTimeCap.AppliesTo"/>); <c>null</c> = die Zieltiefe gilt.</summary>
    private async Task<SoftTimeCap?> SoftCapOfAsync(AppDbContext db, AnalysisJob job)
    {
        // Zugvergleich (1.148.0): erkennbar am festen Titel seiner Aufträge (MoveComparisonService.JobTitle) — ohne Abfrage.
        if (SoftTimeCap.AppliesToComparison(job.TargetNodes, job.Title == MoveComparisonService.JobTitle, _settings.SoftTimeCap))
            return new SoftTimeCap(_settings.SoftTimeCap,
                SoftTimeCap.ComparisonMinDepthFor(job.TargetDepth, _settings.SoftCapComparisonMinDepth));
        if (!SoftTimeCap.AppliesTo(job.Background, job.TargetNodes, requestedByGameAnalysis: true, _settings.SoftTimeCap)) return null;
        var jobId = job.Id;
        if (!await db.GameAnalysisPositions.AnyAsync(p => p.AnalysisJobId == jobId, CancellationToken.None)) return null;
        return new SoftTimeCap(_settings.SoftTimeCap,
            SoftTimeCap.MinDepthFor(job.TargetDepth, _settings.SoftCapMinDepth, _settings.SoftCapDepthGap));
    }

    /// <summary>
    /// Fremde Ausgabe (Provider-Versatz, 17.11.2026): der Lauf wird verworfen (<see cref="JobStreamRun.DiscardAsync"/>),
    /// der Auftrag pausiert kurz ohne Fehlversuch (<see cref="AnalysisJobRunEnd.ForeignRun"/>), und die Sitzungs-Epoche
    /// der Engine rückt weiter — der nächste Auftrag auf ihr kommt mit neuer <c>sessionId</c>, der Provider schickt
    /// <c>ucinewgame</c> + <c>isready</c> und verwirft dabei die liegengebliebene Ausgabe. Warnung je Ereignis; ab
    /// <see cref="EngineSessionEpochs.RepeatOffenderStrikes"/> in Folge ein Fehler (höchstens stündlich je Engine) und die
    /// Engine wird für <see cref="EngineSessionEpochs.BenchDuration"/> aus dem Hintergrund genommen.
    /// </summary>
    private async Task OnForeignAsync(AppDbContext db, AnalysisJob job, Running run, EngineRef engine, JobStreamRun stream,
        CancellationToken ct, RunLedger ledger)
    {
        await stream.DiscardAsync();
        var verdict = _epochs.ReportForeignRun(job.Id, run.EngineId, DateTime.UtcNow);
        var facts = stream.Facts(ct.IsCancellationRequested, _tracker.IsEngineBusy(run.EngineId), _settings.FruitlessMinRuntime)
            with { ForeignRunsOfJob = verdict.JobRuns, ForeignEnginesOfJob = verdict.JobEngines };
        var outcome = AnalysisJobRunEnd.ClassifyRunEnd(facts);
        await AnalysisJobTransitions.ApplyAsync(db, job, outcome);
        ledger.Outcome = outcome.Kind == RunEndKind.Failed ? EngineRunOutcome.Failed : EngineRunOutcome.Retried;
        ledger.Nodes = 0;   // Knoten einer fremden Suche sind kein Durchsatz für diesen Auftrag
        if (outcome.Kind == RunEndKind.Failed)
        {
            _epochs.ForgetJob(job.Id);
            _logger.LogWarning(
                "AnalysisJob {JobId}: Engine-Ausgabe passte in {Runs} Läufen auf {Engines} Engines nicht zur Stellung {Fen} "
                + "({Reason}) — Auftrag gescheitert (Stellung oder Prüfung fehlerhaft, nicht die Engine)",
                job.Id, verdict.JobRuns, verdict.JobEngines, job.Fen, stream.ForeignReason);
            return;
        }
        if (verdict.Strike is not { } strike)
        {
            // Der Auftrag war schon auf einer anderen Engine fremd: kein Treffer gegen diese Engine.
            _logger.LogWarning(
                "AnalysisJob {JobId}: auch auf Engine {EngineName} ({EngineId}) fremde Ausgabe ({Reason}), {Runs}. Lauf auf "
                + "{Engines} Engines — zählt nicht gegen die Engine (Verdacht: Stellung/Prüfung), Sitzung {Epoch}",
                job.Id, engine.Name, run.EngineId, stream.ForeignReason, verdict.JobRuns, verdict.JobEngines,
                _epochs.EpochOf(run.EngineId));
            return;
        }
        _logger.LogWarning(
            "AnalysisJob {JobId}: Engine {EngineName} ({EngineId}) lieferte Ausgabe einer ANDEREN Stellung ({Reason}) — "
            + "Lauf verworfen, nächste Sitzung {Epoch} (Provider wird neu synchronisiert), {InARow}. Mal in Folge",
            job.Id, engine.Name, run.EngineId, stream.ForeignReason, _epochs.EpochOf(run.EngineId), strike.InARow);
        if (strike.LogError)
            _logger.LogError(
                "Engine {EngineName} ({EngineId}) liefert {InARow}-mal in Folge Ausgabe einer anderen Stellung, die neue Sitzung "
                + "hilft nicht — Provider-Prozess neu starten. Bis {BenchedUntil:HH:mm} UTC keine Hintergrund-Aufträge auf ihr.",
                engine.Name, run.EngineId, strike.InARow, strike.BenchedUntil);
    }

    /// <summary>Zählung eines regulär eingeordneten Laufendes: Pause ohne Fehlertext = von uns unterbrochen
    /// (Live-Vorrang, Admin-Pause, Ändern), mit Fehlertext = vorzeitig zu Ende, wird fortgesetzt.</summary>
    internal static EngineRunOutcome OutcomeOf(RunOutcome outcome) => outcome.Kind switch
    {
        RunEndKind.Done => EngineRunOutcome.Done,
        RunEndKind.Failed => EngineRunOutcome.Failed,
        _ => outcome.Error is null ? EngineRunOutcome.Interrupted : EngineRunOutcome.Retried,
    };

    /// <summary>Der Stillstands-Wächter hat ausgelöst (<see cref="AnalysisJobRunEnd.ClassifyStall"/>).</summary>
    private async Task OnSilenceAsync(AppDbContext db, AnalysisJob job, JobStreamRun stream, SoftTimeCap? softCap = null)
    {
        if (stream.GotData)
        {
            // Was der Lauf erreicht hat, zuerst sichern (1.148.0): danach entscheidet die erreichte Tiefe, nicht „von vorn".
            await stream.FinishAsync();
            var outcome = AnalysisJobRunEnd.ClassifyStall(true, job.FruitlessAttempts, stream.CurrentDepth, job.ReachedDepth,
                stream.DepthAtStart, softCap?.MinDepth);
            if (outcome.Kind == RunEndKind.Done || outcome.Fruitless == FruitlessChange.Reset)
            {
                _logger.LogWarning(
                    "AnalysisJob {JobId}: Stillstand bei Tiefe {Depth}/{Target} (gespeichert {Reached}, beim Start {AtStart}) — "
                    + "{What}, Engine bleibt {EngineId}",
                    job.Id, stream.CurrentDepth, job.TargetDepth, job.ReachedDepth, stream.DepthAtStart,
                    outcome.Kind == RunEndKind.Done ? "Mindesttiefe steht, gilt als fertig" : "Fortschritt im Lauf, wird fortgesetzt",
                    job.EngineId);
                await AnalysisJobTransitions.ApplyAsync(db, job, outcome);
                return;
            }
        }
        if (!stream.GotData)
        {
            await AnalysisJobTransitions.ApplyAsync(db, job, AnalysisJobRunEnd.ClassifyStall(stream.GotData, job.FruitlessAttempts, stream.CurrentDepth));
            _logger.LogWarning("AnalysisJob {JobId}: keine Datenzeile binnen {Timeout} — pausiert",
                job.Id, _settings.FirstLineTimeout);
            return;
        }
        // Die Engine HAT gerechnet und ist dann stehen geblieben. Das ist eine Aussage über die
        // ENGINE, nicht über die Stellung — die kürzeste Schlange wählte ausgerechnet sie erneut
        // (sie hat ja nichts zu tun), deshalb wird hier auf die nächste hinterlegte umgehängt.
        var stalled = job.EngineId;
        var moved = await BackgroundEngineRotation.SwitchAsync(db, job, AnalysisJobEngineResolver.OwnerOf(job), _settings.ExplicitOnly, CancellationToken.None);
        // Der Fehlversuchs-Zähler (ClassifyStall) ist nötig, damit ein durchweg unbrauchbarer Auftrag nicht
        // ewig im Kreis läuft; er wird bei jedem Lauf MIT Tiefenfortschritt wieder auf 0 gesetzt, eine bloß
        // langsame tiefe Suche kann also nicht daran scheitern.
        _logger.LogWarning(
            "AnalysisJob {JobId}: Stillstand — seit {Timeout} keine neue Datenzeile, nur Wiederholungen "
            + "({DataLines} Datenzeilen, {Heartbeats} Lebenszeichen, Tiefe {Depth}/{Target}); "
            + "Engine {Stalled} → {Next}",
            job.Id, _settings.StallTimeout, stream.Tally.DataLines, stream.Tally.Heartbeats, stream.CurrentDepth, job.TargetDepth,
            stalled, moved ? job.EngineId : "(keine andere hinterlegt)");
        await AnalysisJobTransitions.ApplyAsync(db, job, AnalysisJobRunEnd.ClassifyStall(stream.GotData, job.FruitlessAttempts, stream.CurrentDepth));
    }

    /// <summary>Unerwarteter Fehler im Lauf: der Auftrag steht jetzt auf „Running", ohne dass etwas läuft — und Running
    /// wird nirgends wieder aufgegriffen (nur ResetInterruptedAsync beim Start). Also hier zurückstellen, mit eigenem
    /// Scope: der DbContext des Laufs kann genau der sein, der eben geworfen hat.</summary>
    private async Task RecoverAfterErrorAsync(int jobId, string engineId, Exception ex)
    {
        _logger.LogError(ex, "AnalysisJob {JobId}: Lauf fehlgeschlagen", jobId);
        try
        {
            using var scope = _scopeFactory.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var job = await db.AnalysisJobs.FirstOrDefaultAsync(j => j.Id == jobId, CancellationToken.None);
            if (job is { Status: AnalysisJobStatus.Running } && job.EngineId == engineId)   // nicht, wenn er umgehängt woanders rechnet
                await AnalysisJobTransitions.PauseAsync(db, job, UnexpectedError, TimeSpan.FromMinutes(1));
        }
        catch (Exception cleanupEx)
        {
            _logger.LogError(cleanupEx, "AnalysisJob {JobId}: Zurückstellen nach Fehler misslungen", jobId);
        }
    }

    /// <summary>Eine Datenzeile in den Zwischenstand-Schreiber geben: bester Zug (MultiPV 1) mit Bewertung aus Sicht der Seite am Zug.</summary>
    internal static void ObserveStep(NodeStepRecorder recorder, string line, string fen)
    {
        if (AnalysisJobStream.NodesOf(line) is not { } nodes) return;
        if (BrokerCandidates.Parse(line, fen) is not { Count: > 0 } cands) return;
        recorder.Observe(nodes, cands[0].Uci, cands[0].Cp, cands[0].Mate);
    }

    public override void Dispose()
    {
        _tracker.LiveStarted -= PauseEngine;
        if (_pauseSwitch is not null) _pauseSwitch.Changed -= OnPauseChanged;
        base.Dispose();
    }
}
