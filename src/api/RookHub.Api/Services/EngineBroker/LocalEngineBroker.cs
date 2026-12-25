using System.Text.Json.Nodes;
using RookHub.Api.DTOs;
using Serilog.Context;
using RookHub.Api.DTOs.EngineBroker;

namespace RookHub.Api.Services.EngineBroker;

/// <summary>
/// Der eigene Broker, Seite des ANFRAGENDEN (in-Prozess, lila-engine <c>main.rs::analyse</c>): Auftrag
/// prüfen, in die Schlange des Selectors stellen, höchstens <see cref="LocalBrokerOptions.ProviderTimeout"/>
/// auf den Beginn des Uploads warten, dann die Zeilen als Strom liefern.
///
/// <para>Die Antwort-Codes sind dieselben wie bei lila-engine, weil Worker und Controller daran hängen:
/// <c>503</c> = kein Provider nimmt an (Timeout) oder Schlange voll — der Worker wechselt daraufhin die
/// Engine reihum, das Analysebrett fällt nach 12 s auf WASM zurück; <c>400</c> = ungültiger Auftrag.</para>
/// </summary>
public sealed class LocalEngineBroker(EngineHub hub, LocalBrokerOptions options, ILogger<LocalEngineBroker> logger,
    EngineSelectorDirectory? directory = null)
{
    internal const string LogTags = "engine,broker";

    /// <summary>Der Provider fragt nicht mehr nach Arbeit (Rechner aus, Netz weg) — sofort gemeldet, ohne Warten.</summary>
    public const string ReasonUnreachable = "engine not reachable";
    /// <summary>Der Provider hat den Auftrag abgeholt, aber die Suche begann nicht rechtzeitig (Kaltstart: Lc0 lädt sein
    /// Netz neu, nachdem es wegen KEEP_ALIVE beendet wurde).</summary>
    public const string ReasonNotStarted = "provider picked up work but the engine did not start in time";
    /// <summary>Der Provider ist da, hat den Auftrag aber nicht abgeholt (beschäftigt).</summary>
    public const string ReasonNotPickedUp = "provider did not pick up work";

    public async Task<EngineAnalysisSession> AnalyseAsync(EngineRef engine, EngineWork work, CancellationToken ct)
    {
        var target = engine.Local ?? throw new ArgumentException("Not a local engine", nameof(engine));
        using var _ = LogContext.PushProperty("LogTags", LogTags);

        // Engine-Token widerrufen: diese Registrierung bekommt keine Arbeit, bis sich der Provider neu anmeldet.
        if (directory?.IsRevoked(target.Selector) ?? ProviderSecrets.IsRevoked(target.Selector))
            return Revoked(engine);

        SanitizedWork sanitized;
        try
        {
            sanitized = WorkSanitizer.Sanitize(work, engine.MaxThreads, engine.MaxHash);
        }
        catch (InvalidWorkException ex)
        {
            logger.LogInformation("EngineBroker: Auftrag abgewiesen engine={EngineId}: {Reason}", engine.Id, ex.Message);
            return EngineAnalysisSession.RejectedInvalidWork(ex.Message);
        }

        // Meldet sich der Provider schon länger nicht, hat Warten keinen Sinn. Nach einem API-Neustart ist er noch
        // unbekannt (SilentFor = null) → wie bisher warten.
        if (directory?.SilentFor(target.Selector) is { } silent && silent > options.OnlineWindow
            && !hub.HasProviderContact(target.Selector))
        {
            hub.Stats.Note(engine.Id, c => { c.Jobs++; c.ProviderTimeouts++; });
            logger.LogInformation("EngineBroker: Engine nicht erreichbar engine={EngineId} — letzter Abruf vor {Seconds:F0} s",
                engine.Id, silent.TotalSeconds);
            return EngineAnalysisSession.Rejected(503, ReasonUnreachable);
        }

        var job = new PendingJob(target.Selector, engine.Id, EngineJson(target.Engine), sanitized.Work, sanitized.RootFen);
        hub.Stats.Note(engine.Id, c => c.Jobs++);
        if (!hub.Submit(job))
        {
            hub.Stats.Note(engine.Id, c => c.QueueFull++);
            logger.LogWarning("EngineBroker: Schlange voll engine={EngineId} ({Max} Auftraege)", engine.Id, options.MaxQueuedPerEngine);
            return EngineAnalysisSession.Rejected(503, "too many pending requests for this provider");
        }

        // Widerruf zwischen der Prüfung oben und dem Einreihen: dann hat ihn der Widerruf womöglich nicht mehr gesehen.
        if (directory?.IsRevoked(target.Selector) == true) job.DropProvider();

        try
        {
            await job.Accepted.Task.WaitAsync(options.ProviderTimeout, ct);
        }
        catch (TimeoutException)
        {
            var pickedUp = job.AcquiredAt is not null;
            job.CancelRequester();
            hub.Stats.Note(engine.Id, c => c.ProviderTimeouts++);
            // Information, nicht Warning: bei einem ausgeschalteten Rechner ist das der Normalfall, und der
            // Worker wechselt ohnehin die Engine — sonst loeste jede Pause einen warn_spike aus.
            if (pickedUp)
                logger.LogInformation("EngineBroker: ProviderTimeout engine={EngineId} — abgeholt, aber keine Suche binnen {Timeout} (Engine startet?)",
                    engine.Id, options.ProviderTimeout);
            else
                logger.LogInformation("EngineBroker: ProviderTimeout engine={EngineId} — kein Provider binnen {Timeout}",
                    engine.Id, options.ProviderTimeout);
            return EngineAnalysisSession.Rejected(503, pickedUp ? ReasonNotStarted : ReasonNotPickedUp);
        }
        catch (OperationCanceledException) when (job.ProviderDropped.IsCancellationRequested && !ct.IsCancellationRequested)
        {
            job.CancelRequester();
            return Revoked(engine);
        }
        catch (OperationCanceledException)
        {
            job.CancelRequester();
            throw;
        }

        return new EngineAnalysisSession(200, new JobNdjsonStream(job), dispose: () =>
        {
            job.CancelRequester();
            return ValueTask.CompletedTask;
        });
    }

    private EngineAnalysisSession Revoked(EngineRef engine)
    {
        logger.LogInformation("EngineBroker: Engine-Token widerrufen engine={EngineId} — keine Arbeit bis zur Neuanmeldung", engine.Id);
        return EngineAnalysisSession.Rejected(503, ReasonUnreachable);
    }

    /// <summary>Das <c>engine</c>-Objekt der Abhol-Antwort in der Form von lila-engine <c>Engine</c>.</summary>
    public static JsonObject EngineJson(ExternalEngineRegistrationDto e) => new()
    {
        ["id"] = e.Id,
        ["name"] = e.Name,
        ["clientSecret"] = e.ClientSecret,
        ["userId"] = e.UserId,
        ["maxThreads"] = e.MaxThreads,
        ["maxHash"] = e.MaxHash,
        ["variants"] = new JsonArray([.. e.Variants.Select(v => (JsonNode?)JsonValue.Create(v))]),
        ["providerData"] = e.ProviderData,
    };
}
