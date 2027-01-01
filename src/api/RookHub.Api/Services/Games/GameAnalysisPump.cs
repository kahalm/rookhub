using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs;
using RookHub.Api.Models;
using RookHub.Api.Services.EngineBroker;
using RookHub.Api.Services.Engines;
using RookHub.Api.Services.Library;
using RookHub.Api.DTOs.Games;
using RookHub.Api.DTOs.Engines;

namespace RookHub.Api.Services.Games;

/// <summary>
/// Die Pumpe der Partie-Analysen (Teil von <see cref="GameAnalysisService"/>, Zerlegung Z5): fertige Aufträge einsammeln
/// (<see cref="GameAnalysisIngest"/>), nachlegen, wenn die Partie dran ist (<see cref="GameAnalysisTurns"/>), Vertiefung
/// und Neustart. Den Takt gibt <see cref="GameAnalysisPumpService"/> vor.
/// </summary>
internal sealed class GameAnalysisPump
{
    /// <summary>Wortlaut übersetzt die Oberfläche (<c>job-error.util.ts</c>, Wache <c>JobErrorTextTests</c>).</summary>
    internal const string NoEngineError = "Keine Hintergrund-Engine konfiguriert";

    private readonly AppDbContext _db;
    private readonly AnalysisJobService _jobs;
    private readonly ILogger _logger;
    private readonly IGameReviewTextScheduler? _reviewTexts;
    private readonly GameAnalysisIngest _ingest;
    private readonly GameAnalysisTurns _turns;
    private readonly GameAnalysisWatchers? _watchers;

    internal GameAnalysisPump(AppDbContext db, AnalysisJobService jobs, ILogger logger,
        IGameReviewTextScheduler? reviewTexts, QuietHours? quiet, GameAnalysisWatchers? watchers = null)
    {
        _watchers = watchers;
        _db = db;
        _jobs = jobs;
        _logger = logger;
        _reviewTexts = reviewTexts;
        _ingest = new GameAnalysisIngest(db, jobs, logger);
        _turns = new GameAnalysisTurns(db, quiet);
    }

    /// <summary>Alle unfertigen Partien einen Schritt weiterbringen (Ergebnisse einsammeln, nachfüttern).</summary>
    internal async Task<int> PumpAllAsync(CancellationToken ct = default)
    {
        var rows = await _db.GameAnalyses
            .Where(g => g.Status == GameAnalysisStatus.Pending || g.Status == GameAnalysisStatus.Running
                || (g.Status == GameAnalysisStatus.Done && g.RefineDepth != null && g.RefinedAt == null))
            .OrderBy(g => g.CreatedAt)
            .Select(g => new { g.Id, g.UserId })
            .ToListAsync(ct);
        var moved = 0;
        // Summen je Konto einmal je Takt (R4-020); jede Änderung an einer Partie verwirft den Stand ihres Kontos.
        _turns.BeginTick();
        try
        {
            foreach (var row in rows)
            {
                ct.ThrowIfCancellationRequested();
                // Je Partie abschirmen: eine einzige stolpernde Analyse darf nicht den ganzen Durchlauf
                // abbrechen — sonst kaeme keine der dahinterliegenden Partien je an die Reihe.
                try
                {
                    if (await PumpOneAsync(row.Id, ct)) { moved++; _turns.Invalidate(row.UserId); }
                }
                catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
                catch (Exception ex)
                {
                    _turns.Invalidate(row.UserId);
                    _logger.LogWarning(ex, "GameAnalysis {Id}: Durchlauf uebersprungen", row.Id);
                }
                // Je Partie den Tracker leeren (G1-002): alle Durchläufe eines Takts teilen EINEN DbContext, und jede Analyse kommt
                // samt aller Stellungen (Kandidaten-JSON) getrackt — sonst lief jedes SaveChanges DetectChanges über alles bisher
                // Geladene, und der Speicher wuchs mit dem Rückstau. Gespeichert hat PumpOneAsync schon; halbe Änderungen einer
                // gescheiterten Partie gehen so auch nicht in die nächste Speicherung mit.
                finally { _db.ChangeTracker.Clear(); }
            }
        }
        finally
        {
            _turns.EndTick();
        }
        return moved;
    }

    /// <summary>Eine Partie: fertige Aufträge übernehmen, danach bis zum Block-Limit nachfüttern.</summary>
    internal async Task<bool> PumpOneAsync(int analysisId, CancellationToken ct = default)
    {
        var analysis = await _db.GameAnalyses
            .Include(g => g.Positions)
            .FirstOrDefaultAsync(g => g.Id == analysisId, ct);
        if (analysis is null || analysis.Status == GameAnalysisStatus.Failed) return false;
        if (analysis.Status == GameAnalysisStatus.Done)
            return analysis.RefineDepth != null && analysis.RefinedAt == null && await RefineStepAsync(analysis, ct);

        var changed = await _ingest.IngestFinishedAsync(analysis, ct);
        // Nachgefuettert wird nur die Partie, die gerade DRAN ist — siehe GameAnalysisTurns.IsOwnersTurnAsync.
        if (await _turns.IsOwnersTurnAsync(analysis, ct))
            changed |= await EnqueueNextAsync(analysis, ct);

        var analyzed = analysis.Positions.Count(p => p.CandidatesJson != null);
        var finished = false;
        if (analyzed >= analysis.Positions.Count && analysis.Positions.Count > 0)
        {
            finished = true;
            analysis.Status = GameAnalysisStatus.Done;
            analysis.FinishedAt = DateTime.UtcNow;
            // Einmal gerechnet, an der Analyse abgelegt: die Partienliste zeigt die Genauigkeit beider
            // Seiten, ohne die Stellungen je Partie zu laden.
            var accuracy = GameAccuracy.FromPositions(analysis.Positions, analysis.PlyCount);
            analysis.AccuracyWhite = accuracy.White;
            analysis.AccuracyBlack = accuracy.Black;
            GameMoveClasses.Store(analysis);
            changed = true;
        }
        else if (analysis.Status == GameAnalysisStatus.Pending && analysis.Positions.Any(p => p.AnalysisJobId != null))
        {
            analysis.Status = GameAnalysisStatus.Running;
            changed = true;
        }

        if (changed)
        {
            analysis.UpdatedAt = DateTime.UtcNow;
            await _db.SaveChangesAsync(ct);
        }
        // Erst NACH dem Speichern: der Hintergrund-Lauf liest die Analyse aus einem eigenen Scope.
        if (finished) _reviewTexts?.Schedule(analysis.Id, refined: false);
        // Ohne Vertiefung ist das schon das endgültige Ende — sonst meldet RefineStepAsync.
        if (finished) await NotifyWatchersAsync(analysis, ct);
        return changed;
    }

    /// <summary>
    /// Ein Schritt der Vertiefung (<see cref="GameAnalysis.RefineDepth"/>): fertige Auftraege uebernehmen, nachlegen,
    /// wenn die Partie dran ist, und am Ende die Genauigkeit neu rechnen (sie haengt an den genaueren Zahlen).
    /// </summary>
    private async Task<bool> RefineStepAsync(GameAnalysis analysis, CancellationToken ct)
    {
        var changed = await _ingest.IngestFinishedAsync(analysis, ct);
        if (await _turns.IsOwnersRefineTurnAsync(analysis, ct))
            changed |= await EnqueueRefineAsync(analysis, ct);

        var refined = false;
        if (analysis.Positions.Count > 0 && analysis.Positions.All(p => p.Refined))
        {
            refined = true;
            analysis.RefinedAt = DateTime.UtcNow;
            var accuracy = GameAccuracy.FromPositions(analysis.Positions, analysis.PlyCount);
            analysis.AccuracyWhite = accuracy.White;
            analysis.AccuracyBlack = accuracy.Black;
            GameMoveClasses.Store(analysis);
            changed = true;
        }
        if (changed)
        {
            analysis.UpdatedAt = DateTime.UtcNow;
            await _db.SaveChangesAsync(ct);
        }
        // Vergleiche früher starten (1.148.0): Fehler, deren Stellungen schon vertieft sind, bekommen ihren Vergleich jetzt.
        if (!refined && changed) await EnqueueEarlyComparisonsAsync(analysis, ct);
        // Die genauere Rechnung kann Bestzug und Klasse verschieben — die Erklärungen werden neu geschrieben.
        if (refined) _reviewTexts?.Schedule(analysis.Id, refined: true);
        if (refined) await NotifyWatchersAsync(analysis, ct);
        return changed;
    }

    /// <summary>Zugvergleiche der schon vertieften Fehler einreihen (<see cref="ClubMistakeComparisons.EnqueueEarlyAsync"/>). Ein Fehler
    /// dabei hält die Pumpe nicht an — spätestens das endgültige Ende legt sie an.</summary>
    private async Task EnqueueEarlyComparisonsAsync(GameAnalysis analysis, CancellationToken ct)
    {
        try { await ClubMistakeComparisons.EnqueueEarlyAsync(_db, analysis, ct, logger: _logger); }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch (Exception ex) { _logger.LogWarning(ex, "GameAnalysis {Id}: frühe Zugvergleiche nicht eingereiht", analysis.Id); }
    }

    /// <summary>Glocke „Analyse fertig" an alle, die darauf warten (<see cref="GameAnalysisWatchers"/>) — nur beim
    /// ENDGÜLTIGEN Ende (prüft der Dienst selbst). Ein Fehler dabei hält die Pumpe nicht an: die Analyse ist gespeichert.</summary>
    private async Task NotifyWatchersAsync(GameAnalysis analysis, CancellationToken ct)
    {
        // Dieselbe Stelle: die Zugvergleiche zu den Fehlern einer Vereinspartie einreihen (0.908.0, prüft selbst, ob es eine
        // endgültig fertige Hauptanalyse ist). Ein Fehler dabei hält die Pumpe nicht an — der Nachtrag holt es nach.
        try { await ClubMistakeComparisons.EnqueueAsync(_db, analysis, ct, logger: _logger, jobs: _jobs); }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch (Exception ex) { _logger.LogWarning(ex, "GameAnalysis {Id}: Zugvergleiche der Fehler nicht eingereiht", analysis.Id); }

        if (_watchers is null) return;
        try { await _watchers.NotifyFinishedAsync(analysis, ct); }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch (Exception ex) { _logger.LogWarning(ex, "GameAnalysis {Id}: Glocke „Analyse fertig“ nicht verschickt", analysis.Id); }
    }

    /// <summary>Vertiefungs-Auftraege nachlegen — hoechstens <see cref="GameAnalysisTurnRules.RefineJobCap"/> offen, als
    /// Hintergrundarbeit (<see cref="AnalysisJob.Background"/>): erst die Stellungen um Fehler und Patzer
    /// (<see cref="GameAnalysisTurnRules.SuspectPlies"/>), dann der Rest, jeweils in Zugreihenfolge.</summary>
    private async Task<bool> EnqueueRefineAsync(GameAnalysis analysis, CancellationToken ct)
    {
        // Der Stapel (Vereinspartien, seit 0.909.0 mit Vertiefung) haelt sich auch hier an Zeitplan bzw. Sperrzeiten —
        // wie beim ersten Durchgang (EnqueueNextAsync): ohne nutzbare Engine kommt nichts Neues dazu.
        if (GameAnalysisOrigins.RunsAsBatch(analysis) && (await _turns.UsableEnginesAsync(analysis, ct)).Count == 0) return false;
        var open = analysis.Positions.Count(p => !p.Refined && p.AnalysisJobId != null);
        var room = GameAnalysisTurnRules.RefineJobCap(await _turns.EngineSlotsAsync(analysis, ct)) - open;
        if (room <= 0) return false;
        if (await _turns.HouseEngineWithdrawnAsync(analysis, ct))
        {
            // Die Vertiefung ist Zugabe: ohne Freigabe bleibt das Ergebnis des ersten Durchgangs stehen — wie bei einer
            // Stellung, die die Engine nicht annimmt (unten). Noch offene Auftraege laesst der Worker scheitern.
            var rest = analysis.Positions.Where(p => !p.Refined && p.AnalysisJobId == null).ToList();
            foreach (var pos in rest) pos.Refined = true;
            return rest.Count > 0;
        }
        var suspect = GameAnalysisTurnRules.SuspectPlies(analysis.Positions, analysis.PlyCount);
        var next = analysis.Positions
            .Where(p => !p.Refined && p.AnalysisJobId == null)
            .OrderBy(p => suspect.Contains(p.Ply) ? 0 : 1)
            .ThenBy(p => p.Ply)
            .Take(room)
            .ToList();

        var changed = false;
        foreach (var pos in next)
        {
            ct.ThrowIfCancellationRequested();
            if (await GameAnalysisPositionCache.FindAsync(_db, analysis, pos.Fen, analysis.RefineDepth!.Value,
                    analysis.RefineMultiPv ?? analysis.MultiPv, ct) is { } cached)
            {
                GameAnalysisPositionCache.Apply(pos, cached);
                pos.Refined = true;
                changed = true;
                continue;
            }
            // Noch offene Vorausanalyse derselben Stellung (1.034.0): übernehmen statt doppelt rechnen.
            if (await GameAnalysisPositionCache.FindOpenPrepAsync(_db, analysis, pos.Fen, analysis.RefineDepth!.Value,
                    analysis.RefineMultiPv ?? analysis.MultiPv, ct) is { } prep)
            {
                Adopt(prep, analysis, background: true);
                pos.AnalysisJobId = prep.Id;
                changed = true;
                continue;
            }
            try
            {
                var job = await _jobs.CreateAsync(analysis.UserId, new CreateAnalysisJobRequest
                {
                    Fen = pos.Fen,
                    Title = GameAnalysisText.JobTitle(analysis, pos),
                    TargetDepth = analysis.RefineDepth!.Value,
                    MultiPv = analysis.RefineMultiPv ?? analysis.MultiPv,
                    EngineId = analysis.EngineId,
                }, ct, remember: false, engineOwnerUserId: analysis.EngineOwnerUserId, background: true,
                    batch: GameAnalysisOrigins.RunsAsBatch(analysis), priority: PriorityOf(analysis));
                pos.AnalysisJobId = job.Id;
                changed = true;
            }
            catch (InvalidOperationException)
            {
                // Deckel erreicht oder gerade keine Engine: die Vertiefung ist Hintergrundarbeit — naechster Lauf.
                break;
            }
            catch (ArgumentException ex)
            {
                pos.Refined = true;   // diese Stellung nimmt die Engine nicht an — das erste Ergebnis bleibt
                changed = true;
                _logger.LogWarning(ex, "GameAnalysis {Id}: Stellung {Ply} nicht vertiefbar", analysis.Id, pos.Ply);
            }
        }
        return changed;
    }

    /// <summary>Einen offenen Vorausanalyse-Auftrag (<see cref="AnalysisJob.Prep"/>) in diese Analyse übernehmen: er bekommt
    /// Stufe und Art, die ein frisch angelegter Auftrag dieser Analyse hätte (1.034.0). Gespeichert wird mit der Analyse.</summary>
    private static void Adopt(AnalysisJob job, GameAnalysis analysis, bool background)
    {
        var batch = GameAnalysisOrigins.RunsAsBatch(analysis);
        job.Background = background;
        job.Batch = background && batch;
        job.Priority = background ? PriorityOf(analysis) ?? JobPriorities.Default(background, batch) : JobPriority.Interactive;
        job.UpdatedAt = DateTime.UtcNow;
    }

    /// <summary>Stufe der Aufträge einer Analyse (<see cref="JobPriority"/>): Stapel nach Herkunft; vorgezogene Stapel-Analyse
    /// (<see cref="GameAnalysis.Expedited"/>) → <see cref="JobPriority.Waiting"/>; eigene Partien → Vorgabe.</summary>
    internal static JobPriority? PriorityOf(GameAnalysis analysis) => GameAnalysisOrigins.RunsAsBatch(analysis)
        ? JobPriorities.ForBatch(analysis.Origin, analysis.CreatedAt, DateTime.UtcNow)
        : IsExpeditedBatch(analysis) ? JobPriority.Waiting : null;

    /// <summary>Vorgezogene Stapel-Analyse (Vereinspartie, auf die jemand wartet): rechnet ohne Sperrzeiten, aber als
    /// Hintergrundarbeit auf Stufe „Waiting“ — nie als interaktiver Auftrag (Befund 29.11.2026: ein Massen-Upload mit 166
    /// verknüpften Kopien schob ~400 Aufträge auf Stufe 0, gleichauf mit „Analysieren“ auf Knopfdruck).</summary>
    internal static bool IsExpeditedBatch(GameAnalysis analysis) => analysis.Expedited && GameAnalysisOrigins.IsBatch(analysis.Origin);

    /// <summary>Bis zum Block-Limit neue Aufträge einreihen (in Zugreihenfolge). Meister- und Vereinspartien des Stapels
    /// (<see cref="GameAnalysisOrigins.IsBatch"/>) nur ausserhalb der Sperrzeiten und nur als Hintergrundarbeit.</summary>
    private async Task<bool> EnqueueNextAsync(GameAnalysis analysis, CancellationToken ct)
    {
        var batch = GameAnalysisOrigins.RunsAsBatch(analysis);
        // In der Sperrzeit steht der Stapel still: schon eingereihte Stellungen laufen noch zu Ende (hoechstens
        // ein Block), neue kommen erst, wenn das Fenster wieder offen ist.
        // Seit 0.679.0 nicht mehr pauschal an den Sperrzeiten: eine Engine, deren Client einen Zeitplan meldet,
        // rechnet nach diesem, nur Engines ohne Meldung halten sich an die Sperrzeiten von RookHub.
        if (batch && (await _turns.UsableEnginesAsync(analysis, ct)).Count == 0) return false;
        var open = analysis.Positions.Count(p => p.CandidatesJson == null && p.AnalysisJobId != null);
        var room = GameAnalysisDefaults.MaxOpenJobsPerGame - open;
        if (room <= 0) return false;

        var next = analysis.Positions
            .Where(p => p.CandidatesJson == null && p.AnalysisJobId == null)
            .OrderBy(p => p.Ply)
            .Take(room)
            .ToList();
        if (next.Count == 0) return false;
        if (await _turns.HouseEngineWithdrawnAsync(analysis, ct))
        {
            analysis.Status = GameAnalysisStatus.Failed;
            analysis.LastError = EngineOwnerResolver.HouseEngineWithdrawnError;
            return true;
        }

        var changed = false;
        foreach (var pos in next)
        {
            ct.ThrowIfCancellationRequested();
            if (await GameAnalysisPositionCache.FindAsync(_db, analysis, pos.Fen, analysis.TargetDepth, analysis.MultiPv, ct) is { } cached)
            {
                GameAnalysisPositionCache.Apply(pos, cached);
                // Reicht der Treffer schon für die Vertiefung (Vorausanalyse mit Tiefe 30, 1.034.0), ist sie für diese Stellung
                // erledigt — sonst sähe die Vertiefung später nach, und wäre die Quelle bis dahin aufgeräumt, rechnete sie neu.
                if (GameAnalysisTurnRules.MeetsRefinement(analysis, cached.Depth, analysis.MultiPv)) pos.Refined = true;
                changed = true;
                continue;
            }
            // Noch offene Vorausanalyse derselben Stellung (1.034.0): die Analyse übernimmt den Auftrag samt ihrer Stufe —
            // er ist mindestens so tief wie verlangt, sein Ergebnis kommt über das normale Einsammeln.
            if (await GameAnalysisPositionCache.FindOpenPrepAsync(_db, analysis, pos.Fen, analysis.TargetDepth, analysis.MultiPv, ct) is { } prep)
            {
                Adopt(prep, analysis, background: batch || IsExpeditedBatch(analysis));
                pos.AnalysisJobId = prep.Id;
                changed = true;
                continue;
            }
            try
            {
                var job = await _jobs.CreateAsync(analysis.UserId, new CreateAnalysisJobRequest
                {
                    Fen = pos.Fen,
                    Title = GameAnalysisText.JobTitle(analysis, pos),
                    TargetDepth = analysis.TargetDepth,
                    TargetNodes = analysis.TargetNodes,   // lc0-Analyse: Knoten statt Tiefe, auch nach Neustart
                    MultiPv = analysis.MultiPv,
                    EngineId = analysis.EngineId,
                    // Nicht in „Gemerkte Stellungen" spiegeln: eine Partie erzeugt je Halbzug einen
                    // Auftrag — 80 Zeilen je Partie wuerden die Merkliste des Nutzers zuschuetten.
                }, ct, remember: false, engineOwnerUserId: analysis.EngineOwnerUserId,
                    background: batch || IsExpeditedBatch(analysis), batch: batch, priority: PriorityOf(analysis));
                pos.AnalysisJobId = job.Id;
                changed = true;
            }
            catch (NoBackgroundEngineException)
            {
                analysis.Status = GameAnalysisStatus.Failed;
                analysis.LastError = NoEngineError;
                return true;
            }
            catch (InvalidOperationException)
            {
                break;   // Deckel erreicht → beim nächsten Pump-Lauf weiter
            }
            catch (ArgumentException ex)
            {
                // Diese eine Stellung ist der Engine nicht zumutbar (z. B. unbrauchbare FEN).
                pos.CandidatesJson = "[]";
                pos.AnalyzedAt = DateTime.UtcNow;
                changed = true;
                _logger.LogWarning(ex, "GameAnalysis {Id}: Stellung {Ply} nicht einreihbar", analysis.Id, pos.Ply);
            }
        }
        return changed;
    }

    /// <summary>
    /// Die Partie noch einmal anstossen: alles, was nicht gerechnet ist, kommt frisch in die
    /// Warteschlange.
    ///
    /// <para><b>Warum das ein eigener Knopf sein muss.</b> Ein Auftrag klebt an DER Engine, die
    /// beim Anlegen die kuerzeste Schlange hatte — und er wechselt nie wieder. Ist die Engine
    /// danach aus (ein Rechner, den jemand abends ausmacht), versucht der Auftrag es ewig dort und
    /// nirgends sonst; der Broker antwortet mit 503, der Auftrag pausiert eine Minute, und das
    /// wiederholt sich bis in alle Ewigkeit. Am 2026-09-11 hingen so fuenf Partien an ihren letzten
    /// Halbzuegen fest, waehrend fuenf freie Engines danebenstanden. Der Auftrag wird deshalb
    /// GELOESCHT und neu angelegt — erst dadurch waehlt <c>PickBackgroundEngineAsync</c> erneut.</para>
    ///
    /// <para>Aufgegebene Stellungen kommen ebenfalls zurueck (<c>CandidatesJson = "[]"</c> nach
    /// <see cref="GameAnalysisDefaults.MaxPositionAttempts"/> Anlaeufen). Sie zaehlen als
    /// „gerechnet" und sind der Grund, warum eine Partie fertig aussehen kann und in der
    /// Punktepartie trotzdem Loecher hat. Genau die soll ein Reset schliessen.</para>
    ///
    /// <para>Eine pinnte Engine (<see cref="GameAnalysis.EngineId"/>) bleibt, wo sie ist: wer eine
    /// bestimmte Maschine gewaehlt hat, meint sie auch.</para>
    /// </summary>
    /// <returns><c>false</c>, wenn es die Partie nicht (mehr) gibt.</returns>
    internal async Task<bool> RestartAsync(int userId, int id, CancellationToken ct = default)
    {
        var analysis = await _db.GameAnalyses
            .Include(g => g.Positions)
            .FirstOrDefaultAsync(g => g.Id == id && g.UserId == userId, ct);
        if (analysis is null) return false;

        // Steckengebliebene Auftraege weg — sonst behielte die Stellung ihren alten Auftrag auf der
        // alten Engine, und der Reset aenderte genau gar nichts.
        var stuck = analysis.Positions
            .Where(p => p.CandidatesJson == null && p.AnalysisJobId != null)
            .Select(p => p.AnalysisJobId!.Value)
            .ToList();
        foreach (var jobId in stuck)
        {
            try { await _jobs.DeleteAsync(userId, jobId, ct); }
            catch (Exception ex) { _logger.LogDebug(ex, "GameAnalysis {Id}: Auftrag {JobId} liess sich nicht loeschen", id, jobId); }
        }

        var reopened = 0;
        foreach (var pos in analysis.Positions)
        {
            if (pos.CandidatesJson == "[]")
            {
                pos.CandidatesJson = null;
                pos.AnalyzedAt = null;
                pos.EvalText = null;
                pos.Depth = 0;
            }
            if (pos.CandidatesJson != null) continue;

            pos.AnalysisJobId = null;
            pos.FailedAttempts = 0;
            // Auch die Vertiefung beginnt für sie von vorn (wie in GameAnalysisRepair).
            pos.Refined = false;
            pos.NodeStepsJson = null;
            reopened++;
        }
        if (reopened > 0 && analysis.RefineDepth != null) analysis.RefinedAt = null;

        analysis.Status = GameAnalysisStatus.Pending;
        analysis.LastError = null;
        analysis.FinishedAt = null;
        analysis.UpdatedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync(ct);

        _logger.LogInformation("GameAnalysis {Id}: neu angestossen ({Count} Stellungen, {Jobs} Auftraege verworfen)",
            id, reopened, stuck.Count);

        // Sofort nachfuettern, damit der Knopf etwas tut, das man sieht.
        await PumpOneAsync(analysis.Id, ct);
        return true;
    }
}
