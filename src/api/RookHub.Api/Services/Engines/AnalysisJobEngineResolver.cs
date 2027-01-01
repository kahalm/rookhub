using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.EngineBroker;

namespace RookHub.Api.Services.Engines;

/// <summary>
/// Vor dem Lauf eines Hintergrund-Analyseauftrags (zweite Zerlegungsrunde W7b aus <see cref="AnalysisJobWorker"/>):
/// wessen Engine, ob sie (noch) rechnen darf, und welche Arbeit an den Broker geht. Scheitert ein Schritt, stellt er
/// den Auftrag selbst ein (<see cref="AnalysisJobClaim.SettleWaitingAsync"/>, nur solange er noch auf dieser Engine wartet) und liefert <c>null</c>.
/// </summary>
internal static class AnalysisJobEngineResolver
{
    // Wortlaut übersetzt die Oberfläche (job-error.util.ts, Wache JobErrorTextTests).
    internal const string NoTokenError = "Kein Lichess-Token hinterlegt";
    internal const string EngineGoneError = "Engine nicht (mehr) registriert";

    /// <summary>Token und Engine-Registrierung kommen vom ENGINE-BESITZER: bei einer eingeworfenen
    /// Punktepartie ohne eigene Engine ist das nicht der Auftraggeber, sondern das Haus-Konto.
    /// Eine Engine „RookHub direkt" (rhe_) braucht keinen Token, eine Lichess-Engine (eei_) schon.</summary>
    internal static int OwnerOf(AnalysisJob job) => job.EngineOwnerUserId ?? job.UserId;

    /// <summary>Vor dem Lauf: Live-Vorrang, Freigabe der Haus-Engine, Engine des Besitzers auflösen.
    /// <c>null</c> = es geht nicht weiter, der Auftrag ist schon eingestellt.</summary>
    internal static async Task<EngineRef?> ResolveAsync(EngineActivityTracker tracker, IServiceScope scope, AppDbContext db,
        AnalysisJob job, string engineId, CancellationToken ct)
    {
        // Zwischen der Live-Prüfung im Tick und dem Eintrag in _running liegen DB-Roundtrips. Startet in
        // diesem Fenster ein Live-Stream auf DIESER Engine, lief sein LiveStarted ins Leere (kein Eintrag
        // zum Abbrechen) — ohne diese zweite Prüfung rechnete der Hintergrund daneben weiter.
        if (tracker.IsEngineBusy(engineId))
        {
            await AnalysisJobClaim.SettleWaitingAsync(db, job, engineId, AnalysisJobStatus.Paused, null);
            return null;
        }

        var engineOwnerId = OwnerOf(job);
        // Fremde Rechenzeit nur, solange die Freigabe gilt (A4-004): schon eingereihte Auftraege fremder Nutzer
        // liefen sonst nach dem Zuruecknehmen der Haus-Engine (oder dem Verlust der Admin-Rolle) weiter.
        if (job.EngineOwnerUserId is int houseOwner
            && !await EngineOwnerResolver.IsHouseEngineSharedAsync(db, houseOwner, ct))
        {
            await AnalysisJobClaim.SettleWaitingAsync(db, job, engineId, AnalysisJobStatus.Failed, EngineOwnerResolver.HouseEngineWithdrawnError);
            return null;
        }
        var registry = scope.ServiceProvider.GetRequiredService<EngineRegistry>();
        EngineLookup lookup;
        try { lookup = await registry.ResolveAsync(engineOwnerId, engineId, ct); }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            // Live hat begonnen / gelöscht / Shutdown — MUSS vor dem Filter darunter stehen, sonst wäre
            // der eigene Abbruch als „Lichess nicht erreichbar" mit 60 s Backoff im Auftrag gelandet.
            await AnalysisJobClaim.SettleWaitingAsync(db, job, engineId, AnalysisJobStatus.Paused, null);
            return null;
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException)
        {
            var unreachable = BrokerFailurePolicy.LichessUnreachable;
            await AnalysisJobClaim.SettleWaitingAsync(db, job, engineId, AnalysisJobStatus.Paused, unreachable.Error, unreachable.Backoff);
            return null;
        }
        if (lookup.Failure == EngineLookupFailure.NoToken)
        {
            await AnalysisJobClaim.SettleWaitingAsync(db, job, engineId, AnalysisJobStatus.Failed, NoTokenError);
            return null;
        }
        if (lookup.Engine is not { } engine)
        {
            await AnalysisJobClaim.SettleWaitingAsync(db, job, engineId, AnalysisJobStatus.Failed, EngineGoneError);
            return null;
        }
        return engine;
    }

    /// <summary>
    /// Bis zu dieser Zieltiefe rechnet ein Tiefenauftrag in einer EIGENEN Sitzung, also auf leerem Hash (0.974.0): der
    /// Provider schickt <c>ucinewgame</c> nur, wenn sich <c>sessionId</c> ändert, und alle Hintergrund-Aufträge eines
    /// Kontos teilen sich sonst eine Sitzung (die Hashtabelle soll warm bleiben). Eine flache Suche fragt aber „was sieht
    /// man auf den ersten Blick?“ (<see cref="MoveComparisonBestMoveTries"/>) — auf dem Hash der tiefen Rechnung derselben
    /// Partie sähe sie deren Ergebnis. Gemessen (Stockfish, Vereinspartie 251 nach 20...e4, Tiefe 1, 5 Linien): leer
    /// 21.Txe4 Rang 2, 0,40 hinter dem Ersten; nach einer Tiefe-20-Suche derselben Stellung Rang 4, 0,57. Der nächste
    /// gewöhnliche Auftrag wechselt die Sitzung zurück und beginnt damit ebenfalls auf leerem Hash.
    /// </summary>
    internal const int FreshSessionMaxDepth = 4;

    /// <summary>Sitzung des Auftrags beim Provider: je Konto eine — außer für flache Tiefenaufträge (<see cref="FreshSessionMaxDepth"/>).</summary>
    internal static string SessionOf(AnalysisJob job) => job.TargetNodes is null && job.TargetDepth <= FreshSessionMaxDepth
        ? $"rh-bg-{job.UserId}-fresh-{job.Id}" : $"rh-bg-{job.UserId}";

    /// <summary>Die Arbeit für den Broker: genau EIN Limit (Tiefe oder Knoten), Linien auf das Protokoll begrenzt.</summary>
    internal static EngineWork WorkOf(AnalysisJob job, EngineRef engine) => new(
        SessionId: SessionOf(job), Threads: Math.Max(1, engine.MaxThreads),
        Hash: Math.Clamp(engine.MaxHash, 16, 32768),
        // Das Protokoll erlaubt 1..5; ein größerer Wert würde vom Broker abgewiesen und der Auftrag
        // liefe endlos in die Wiederholung. Zweiter Riegel neben AnalysisJobService.MaxMultiPv.
        MultiPv: Math.Clamp(job.MultiPv, 1, EngineProtocol.MaxMultiPv),
        // Knotenauftrag: `nodes` statt `depth` — GENAU EINES der drei Limits geht an die Engine
        // (EngineWork.ToJson/WorkSanitizer). Eine Tiefe obendrauf liefe bei Lc0 ins Leere.
        InitialFen: job.Fen, Moves: [],
        Depth: job.TargetNodes is null ? job.TargetDepth : null, Nodes: job.TargetNodes);
}
