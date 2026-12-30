using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.Games;

namespace RookHub.Api.Services.Engines;

/// <summary>
/// Zugvergleiche zu den Fehlern einer Vereinspartie (0.908.0, Wunsch 2026-11-08: „bei Ligapartien lässt du ja Fehler
/// nachspielen — kannst du für diese Fehler auch immer gleich den Fehlzug mit dem besten Zug vergleichen? Denke da an
/// Compare Moves, die beiden Tiefe 35 oder so vergleichen." und „Ligapartien dürfen an der Stelle alle mit 35 rechnen"; seit
/// 0.909.0 „vertiefe Ligapartien auf 30 und vergleiche auch 30" — die Analyse vertieft auf 30, die Vergleiche rechnen 30).
///
/// <list type="bullet">
/// <item><b>Was</b>: je Fehler (<see cref="GameMistakeSelection"/>, der Spiegel von „Fehler nachspielen") ein normaler
/// Zugvergleich (<see cref="MoveComparisonService"/>) „bester Zug gegen Partiezug" mit <see cref="DefaultDepth"/>, Begründung
/// auf Deutsch (<see cref="Language"/> — LeagueHub ist eine deutschsprachige Oberfläche, die Vereine sind Tiroler).</item>
/// <item><b>Seit 1.148.0 früher</b>: schon während der Vertiefung je Fehler, dessen Stellungen fertig vertieft sind
/// (<see cref="EnqueueEarlyAsync"/>); das endgültige Ende gleicht die Liste ab (<see cref="EnqueueAsync"/>).</item>
/// <item><b>Wann</b>: sobald die HAUPTanalyse der Vereinspartie endgültig fertig ist (<see cref="GameAnalysisWatchers.IsFinal"/>,
/// Origin Club ohne <see cref="GameAnalysis.EngineId"/> — die Lc0-Zweitanalyse nie). Seit 0.909.0 heißt das: NACH der
/// Vertiefung auf 30 (<see cref="GameAnalysisDefaults.ClubRefineDepth"/>), die Fehler und besten Züge kommen also aus den
/// Zahlen der Tiefe 30, auch für den Nachtrag (eine noch zu vertiefende Analyse ist nicht fertig). Die Pumpe der Partie-Analysen ruft
/// <see cref="EnqueueAsync"/>. Was davor schon fertig war, holt der Nachtrag (<see cref="TickAsync"/>) nach — immer nur eine
/// Partie, wenn nichts mehr wartet, die zuletzt fertig gewordene zuerst.</item>
/// <item><b>Wie gerechnet</b>: angelegt wird nur die Zeile (<see cref="MoveComparisonStatus.Waiting"/>); die Pumpe startet
/// höchstens <see cref="DefaultMaxActive"/> gleichzeitig (angeforderte Zusammenfassung: vorne und ohne Deckel), jüngste Analyse zuerst;
/// was sich nicht starten lässt, wird übersprungen, mit Abstand erneut versucht und endet mit Grund (<see cref="MoveComparisonAttempts"/>), und die Aufträge laufen als
/// Stapel-Hintergrundarbeit wie die Analyse der Vereinspartien (verdrängt nichts, Sperrzeiten gelten). Besitzer ist der
/// Besitzer der Analyse (Haus-Engine-Konto); die Deckel der Nutzer (<see cref="MoveComparisonService.MaxOpenPerUser"/>,
/// <see cref="MoveComparisonService.MaxKeptPerUser"/>) und seine Liste sehen diese Zeilen nicht.</item>
/// <item><b>Weg damit</b>: mit der Analyse (Löschen der Partie, Cascade) und beim Korrigieren der Züge
/// (<see cref="DeleteForAnalysisAsync"/> aus dem Umbau — danach legt das neue Ende sie neu an).</item>
/// </list>
/// Konfiguration: <c>ClubMistakeComparisons:Enabled</c> (Vorgabe an), <c>:Depth</c> (30, seit 0.909.0; vorher 35), <c>:MaxActive</c> (1).
/// </summary>
public sealed class ClubMistakeComparisons
{
    public const int DefaultDepth = GameAnalysisDefaults.ClubRefineDepth;
    public const int DefaultMaxActive = 1;
    public const string Language = "de";
    /// <summary>Höchstens so viele Startversuche je Takt; der Rest kommt im nächsten.</summary>
    private const int MaxStartsPerTick = 200;
    /// <summary>Höchstens so viele vergebliche Nachträge je Takt.</summary>
    private const int MaxBackfillsPerTick = 20;

    private readonly AppDbContext _db;
    private readonly MoveComparisonService _comparisons;
    private readonly ILogger<ClubMistakeComparisons> _logger;
    private readonly bool _enabled;
    private readonly int _depth;
    private readonly int _maxActive;

    public ClubMistakeComparisons(AppDbContext db, MoveComparisonService comparisons, ILogger<ClubMistakeComparisons> logger,
        IConfiguration? config = null)
    {
        _db = db;
        _comparisons = comparisons;
        _logger = logger;
        _enabled = config?.GetValue<bool?>("ClubMistakeComparisons:Enabled") ?? true;
        _depth = Math.Clamp(config?.GetValue<int?>("ClubMistakeComparisons:Depth") ?? DefaultDepth, MoveComparisonService.MinDepth,
            AnalysisJobService.MaxDepth);
        _maxActive = Math.Clamp(config?.GetValue<int?>("ClubMistakeComparisons:MaxActive") ?? DefaultMaxActive, 1, 8);
    }

    /// <summary>Gilt die Analyse für die Vergleiche (Hauptanalyse einer Vereinspartie, endgültig fertig)?</summary>
    public static bool Applies(GameAnalysis a, bool ownSummaryWanted = false) =>
        a.EngineId == null && (ownSummaryWanted || (a.Origin == GameAnalysisOrigin.Club && a.LeagueClubGameId != null))
        && GameAnalysisWatchers.IsFinal(a.Status, a.RefineDepth, a.RefinedAt);

    /// <summary>Analysen eigener Partien mit offener Zusammenfassung (0.923.0): nur für sie gibt es dort Vergleiche und Fable.</summary>
    public static IQueryable<int> OwnSummaryAnalyses(AppDbContext db) =>
        from s in db.OwnGameSummaries
        where s.Status == ClubGameSummaryStatus.Requested || s.Status == ClubGameSummaryStatus.Running
        join g in db.SavedGames on s.SavedGameId equals g.Id
        where g.GameAnalysisId != null
        select g.GameAnalysisId!.Value;

    /// <summary>
    /// Die endgültige Liste: je Fehler der Analyse einen wartenden Vergleich anlegen (mit geladenen
    /// <see cref="GameAnalysis.Positions"/>). Doppelt aufgerufen legt nichts zweimal an: <see cref="GameAnalysis.MistakeComparisonsAt"/>
    /// und je Halbzug höchstens eine Zeile. Seit 1.148.0 können schon während der Vertiefung Vergleiche angelegt sein
    /// (<see cref="EnqueueEarlyAsync"/>) — was die endgültige Auswahl nicht mehr enthält (oder mit einem anderen besten Zug),
    /// kommt samt Aufträgen weg; nur mit <see cref="GameAnalysis.MistakeComparisonsAt"/> gilt die Liste als geplant, darauf wartet
    /// die Zusammenfassung (<c>ClubGameSummaries.ReadinessOfAnalysisAsync</c>). → Zahl der neuen Vergleiche.
    /// </summary>
    public static async Task<int> EnqueueAsync(AppDbContext db, GameAnalysis analysis, CancellationToken ct = default,
        int depth = DefaultDepth, ILogger? logger = null, AnalysisJobService? jobs = null)
    {
        if (analysis.MistakeComparisonsAt != null
            || !Applies(analysis, await OwnSummaryAnalyses(db).AnyAsync(id => id == analysis.Id, ct))) return 0;
        var selected = Selection(analysis);
        var existing = await db.MoveComparisons.Include(c => c.Lines).Where(c => c.GameAnalysisId == analysis.Id && c.Ply != null)
            .ToListAsync(ct);
        var wanted = selected.ToDictionary(m => m.Ply);
        var known = new HashSet<int>();
        var dropped = 0;
        foreach (var c in existing)
        {
            if (wanted.TryGetValue(c.Ply!.Value, out var m) && SameMistake(c, m) && known.Add(c.Ply.Value)) continue;
            await DeleteAsync(db, jobs, c, ct);   // nicht mehr ausgewählt, anderer bester Zug oder doppelt
            dropped++;
        }
        var (added, fromAnalysis, mixed) = AddComparisons(db, analysis, selected.Where(m => !known.Contains(m.Ply)), depth);
        analysis.MistakeComparisonsAt = DateTime.UtcNow;
        await db.SaveChangesAsync(ct);
        if (added > 0 || dropped > 0)
            logger?.LogInformation("Zugvergleiche Analyse {Id}: {Count} Fehler neu, davon {FromAnalysis} ganz aus der Analyse, {Mixed} teilweise; "
                + "{Kept} schon früh angelegt, {Dropped} verworfen", analysis.Id, added, fromAnalysis, mixed, known.Count, dropped);
        return added;
    }

    /// <summary>
    /// Vergleiche früher starten (1.148.0): schon WÄHREND der Vertiefung je Fehler, dessen Stellungen fertig vertieft sind
    /// (<see cref="Settled"/>: der Halbzug selbst und seine Nachbarn), einen wartenden Vergleich anlegen — statt auf die ganze
    /// Vertiefung zu warten (Messung 12.12.: die Vergleiche machen die Hälfte der Wartezeit einer Zusammenfassung aus). Die
    /// Vertiefung rechnet die Stellungen um Fehler ohnehin zuerst (<c>GameAnalysisTurnRules.SuspectPlies</c>). Die Liste gilt
    /// erst mit <see cref="EnqueueAsync"/> als geplant; sie verwirft, was die endgültige Auswahl nicht mehr enthält.
    /// → Zahl der neuen Vergleiche.
    /// </summary>
    public static async Task<int> EnqueueEarlyAsync(AppDbContext db, GameAnalysis analysis, CancellationToken ct = default,
        int depth = DefaultDepth, ILogger? logger = null)
    {
        if (analysis.MistakeComparisonsAt != null
            || !AppliesEarly(analysis, await OwnSummaryAnalyses(db).AnyAsync(id => id == analysis.Id, ct))) return 0;
        var known = (await db.MoveComparisons.AsNoTracking().Where(c => c.GameAnalysisId == analysis.Id && c.Ply != null)
            .Select(c => c.Ply!.Value).ToListAsync(ct)).ToHashSet();
        var ready = Selection(analysis).Where(m => !known.Contains(m.Ply) && Settled(analysis.Positions, m.Ply)).ToList();
        if (ready.Count == 0) return 0;
        var (added, _, _) = AddComparisons(db, analysis, ready, depth);
        await db.SaveChangesAsync(ct);
        if (added > 0)
            logger?.LogInformation("Zugvergleiche Analyse {Id}: {Count} Fehler schon während der Vertiefung angelegt", analysis.Id, added);
        return added;
    }

    /// <summary>Wie <see cref="Applies"/>, aber für die laufende Vertiefung: erster Durchgang fertig, Vertiefung noch offen.</summary>
    public static bool AppliesEarly(GameAnalysis a, bool ownSummaryWanted = false) =>
        a.EngineId == null && (ownSummaryWanted || (a.Origin == GameAnalysisOrigin.Club && a.LeagueClubGameId != null))
        && a.Status == GameAnalysisStatus.Done && a.RefineDepth != null && a.RefinedAt == null;

    /// <summary>Sind die Stellungen um diesen Halbzug fertig vertieft (er selbst und die Nachbarn, soweit es sie gibt)? Erst dann
    /// stehen Fehlerklasse und bester Zug mit den Zahlen der Vertiefung fest.</summary>
    internal static bool Settled(IEnumerable<GameAnalysisPosition> positions, int ply)
    {
        var near = positions.Where(p => p.Ply >= ply - 1 && p.Ply <= ply + 1).ToList();
        return near.Any(p => p.Ply == ply) && near.Any(p => p.Ply == ply + 1) && near.All(p => p.Refined);
    }

    private static List<GameMistakeSelection.Selected> Selection(GameAnalysis analysis) =>
        GameMistakeSelection.FromPositions(analysis.Positions, analysis.PlyCount, GameMasterBook.Parse(analysis.MasterBookPlies));

    /// <summary>Gilt ein angelegter Vergleich noch für diesen Fehler? Angelegt als [bester Zug, Partiezug].</summary>
    private static bool SameMistake(MoveComparison c, GameMistakeSelection.Selected m)
    {
        var cands = c.Lines.Where(l => l.Kind == MoveComparisonLineKind.Candidate).OrderBy(l => l.Ordinal).Select(l => l.CandidateUci).ToList();
        return cands.Count >= 2 && string.Equals(cands[0], m.BestUci, StringComparison.OrdinalIgnoreCase)
            && string.Equals(cands[1], m.PlayedUci, StringComparison.OrdinalIgnoreCase);
    }

    /// <summary>Einen Vergleich samt offener Aufträge löschen (laufende hält <see cref="AnalysisJobService.DeleteAsync"/> an).</summary>
    private static async Task DeleteAsync(AppDbContext db, AnalysisJobService? jobs, MoveComparison c, CancellationToken ct)
    {
        foreach (var jobId in c.Lines.Where(l => l.AnalysisJobId != null).Select(l => l.AnalysisJobId!.Value).ToList())
        {
            if (jobs is not null) await jobs.DeleteAsync(c.UserId, jobId, ct);
            else if (await db.AnalysisJobs.FindAsync([jobId], ct) is { } job) db.AnalysisJobs.Remove(job);
        }
        db.MoveComparisonLines.RemoveRange(c.Lines);
        db.MoveComparisons.Remove(c);
    }

    private static (int Added, int FromAnalysis, int Mixed) AddComparisons(AppDbContext db, GameAnalysis analysis,
        IEnumerable<GameMistakeSelection.Selected> mistakes, int depth)
    {
        var now = DateTime.UtcNow;
        int added = 0, fromAnalysis = 0, mixed = 0;
        foreach (var m in mistakes)
        {
            var c = new MoveComparison
            {
                UserId = analysis.UserId, EngineOwnerUserId = analysis.EngineOwnerUserId, GameAnalysisId = analysis.Id, Ply = m.Ply,
                Fen = m.FenBefore, Depth = depth, Language = Language, Status = MoveComparisonStatus.Waiting,
                Title = Clip(GameAnalysisText.BuildTitle(analysis.White, analysis.Black, null) + $" · {MoveLabel(m)}"),
                CreatedAt = now, UpdatedAt = now,
            };
            var ordinal = 0;
            foreach (var uci in new[] { m.BestUci, m.PlayedUci })
            {
                if (MoveComparisonBoard.PlayUci(m.FenBefore, uci) is not { } after) continue;
                var line = new MoveComparisonLine { Kind = MoveComparisonLineKind.Candidate, CandidateUci = uci, Ordinal = ordinal++, Fen = after };
                if (MoveComparisonEval.Terminal(after) is not null) line.State = MoveComparisonLineState.Done;
                c.Lines.Add(line);
            }
            if (c.Lines.Count < MoveComparisonService.MinCandidates) continue;
            // Was die vertiefte Analyse schon gerechnet hat, nicht noch einmal (2026-11-09, MoveComparisonFromAnalysis).
            MoveComparisonFromAnalysis.Apply(c, analysis.Positions, depth);
            db.MoveComparisons.Add(c);
            added++;
            if (c.Source == MoveComparisonSource.Analysis) fromAnalysis++;
            else if (c.Source == MoveComparisonSource.Mixed) mixed++;
        }
        return (added, fromAnalysis, mixed);
    }

    /// <summary>„17…Nf8 / e5" — der Halbzug in Worten für den Titel.</summary>
    private static string MoveLabel(GameMistakeSelection.Selected m)
    {
        var number = m.Ply / 2 + 1;
        var played = MoveComparisonBoard.SanOf(m.FenBefore, m.PlayedUci) ?? m.PlayedUci;
        var best = MoveComparisonBoard.SanOf(m.FenBefore, m.BestUci) ?? m.BestUci;
        return $"{number}{(m.Ply % 2 == 0 ? "." : "...")}{played} / {best}";
    }

    private static string Clip(string s) => s.Length <= 200 ? s : s[..200];

    /// <summary>Ein Takt der Pumpe: Nachtrag (eine Partie, wenn nichts mehr wartet), dann wartende Vergleiche starten. Scheitert ein
    /// Schritt, laufen die übrigen trotzdem.</summary>
    public async Task TickAsync(CancellationToken ct = default)
    {
        if (!_enabled) return;
        await StepAsync("Nachtrag", BackfillStepAsync, ct);
        await StepAsync("Abgleich mit der Analyse", ApplyAnalysisToUncheckedAsync, ct);
        await StepAsync("Start", StartWaitingAsync, ct);
    }

    private async Task StepAsync<T>(string name, Func<CancellationToken, Task<T>> step, CancellationToken ct)
    {
        try { await step(ct); }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch (Exception ex)
        {
            _db.ChangeTracker.Clear();
            _logger.LogWarning(ex, "Zugvergleiche der Vereinspartien: Schritt {Step} uebersprungen", name);
        }
    }

    /// <summary>
    /// Altbestand (angelegt vor 2026-11-09, <see cref="MoveComparison.Source"/> <c>null</c>): wartende Vergleiche und solche, die
    /// noch ihre Kandidaten rechnen, sehen einmal in der Analyse nach (<see cref="MoveComparisonFromAnalysis"/>) — danach trägt
    /// jeder eine Herkunft und wird nie wieder geprüft. Am Deckel vorbei: das kostet keine Engine. Scheitert einer, kommen die
    /// übrigen trotzdem dran; er selbst wird mit Abstand erneut geprüft und nach <see cref="MoveComparisonRetries.Max"/> Versuchen
    /// ohne die Analyse gerechnet (<see cref="NoteCheckFailureAsync"/>). → Zahl geprüft.
    /// </summary>
    internal async Task<int> ApplyAnalysisToUncheckedAsync(CancellationToken ct)
    {
        var paused = _comparisons.Retries.Paused(MoveComparisonRetries.Step.Check);
        var rows = await _db.MoveComparisons.AsNoTracking()
            .Where(c => c.GameAnalysisId != null && c.Ply != null && c.Source == null && !paused.Contains(c.Id)
                && (c.Status == MoveComparisonStatus.Waiting || c.Status == MoveComparisonStatus.Candidates))
            .OrderBy(c => c.GameAnalysisId).ThenBy(c => c.Ply).Take(100)
            .Select(c => new { c.Id, AnalysisId = c.GameAnalysisId!.Value }).ToListAsync(ct);
        var done = 0;
        foreach (var group in rows.GroupBy(c => c.AnalysisId))
        {
            List<GameAnalysisPosition>? positions = null;
            foreach (var row in group)
            {
                try
                {
                    positions ??= await _db.GameAnalysisPositions.AsNoTracking().Where(p => p.GameAnalysisId == group.Key).ToListAsync(ct);
                    if (await _db.MoveComparisons.Include(c => c.Lines).FirstOrDefaultAsync(c => c.Id == row.Id, ct) is not { } c) continue;
                    await _comparisons.ApplyAnalysisAsync(c, positions, _depth, ct);
                    _comparisons.Retries.Done(MoveComparisonRetries.Step.Check, row.Id);
                    done++;
                }
                catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
                catch (Exception ex) { await NoteCheckFailureAsync(row.Id, ex); }
            }
        }
        return done;
    }

    /// <summary>Der Abgleich eines Vergleichs scheiterte: Pause, nach dem letzten Versuch gilt er als geprüft und rechnet auf der
    /// Engine wie ohne Analyse.</summary>
    private async Task NoteCheckFailureAsync(int id, Exception failure)
    {
        _db.ChangeTracker.Clear();
        var attempts = _comparisons.Retries.Failed(MoveComparisonRetries.Step.Check, id);
        _logger.LogWarning(failure, "Zugvergleich {Id} (Vereinspartie): Abgleich mit der Analyse fehlgeschlagen, Versuch {Attempt}", id, attempts);
        if (attempts < MoveComparisonRetries.Max) return;
        try
        {
            if (await _db.MoveComparisons.FirstOrDefaultAsync(c => c.Id == id, CancellationToken.None) is { Source: null } c)
            {
                c.Source = MoveComparisonSource.Engine;
                await _db.SaveChangesAsync(CancellationToken.None);
            }
            _comparisons.Retries.Done(MoveComparisonRetries.Step.Check, id);
            _logger.LogWarning("Zugvergleich {Id} (Vereinspartie): nach {Max} Versuchen ohne die Zahlen der Analyse weiter: {Reason}", id,
                MoveComparisonRetries.Max, MoveComparisonAttempts.ReasonOf(failure));
        }
        catch (Exception ex)
        {
            _db.ChangeTracker.Clear();
            _logger.LogWarning(ex, "Zugvergleich {Id} (Vereinspartie): Abgleich nicht abgeschlossen", id);
        }
    }

    /// <summary>
    /// Nachtrag für Analysen, die schon vor 0.908.0 (oder während der Dienst aus war) fertig waren: EINE Partie je Takt, und
    /// nur, wenn kein Vergleich mehr auf seinen Start wartet — so stehen neue Partien nie hinter dem Altbestand. Die zuletzt fertig
    /// gewordene zuerst. Ein Vergleich, der sich nicht starten lässt (Vermerk in <see cref="MoveComparison.Error"/>), hält nur
    /// den Nachtrag seines eigenen Besitzers an: dort kämen neue ebenso wenig voran. Eine Analyse, deren Nachtrag scheitert,
    /// pausiert, die nächste kommt dran (<see cref="NoteBackfillFailureAsync"/>). → ob eine Partie angelegt wurde.
    /// </summary>
    internal async Task<bool> BackfillStepAsync(CancellationToken ct)
    {
        var paused = _comparisons.Retries.Paused(MoveComparisonRetries.Step.Backfill);
        for (var tried = 0; tried < MaxBackfillsPerTick; tried++)
        {
            if (await NextBackfillAsync(paused, ct) is not int id) return false;
            try
            {
                var analysis = await _db.GameAnalyses.Include(a => a.Positions).FirstAsync(a => a.Id == id, ct);
                var added = await EnqueueAsync(_db, analysis, ct, _depth, _logger);
                _comparisons.Retries.Done(MoveComparisonRetries.Step.Backfill, id);
                _logger.LogInformation("Zugvergleiche der Partie {ClubGameId} (Analyse {Id}) nachgetragen: {Count} Fehler",
                    analysis.LeagueClubGameId, id, added);
                return true;
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
            catch (Exception ex)
            {
                paused.Add(id);
                await NoteBackfillFailureAsync(id, ex);
            }
        }
        return false;
    }

    /// <summary>Der Nachtrag einer Analyse scheiterte: Pause, nach <see cref="MoveComparisonRetries.Max"/> Versuchen gilt ihre Liste
    /// als geplant — eine wartende Zusammenfassung geht dann ohne die fehlenden Vergleiche weiter.</summary>
    private async Task NoteBackfillFailureAsync(int id, Exception failure)
    {
        _db.ChangeTracker.Clear();
        var attempts = _comparisons.Retries.Failed(MoveComparisonRetries.Step.Backfill, id);
        _logger.LogWarning(failure, "Zugvergleiche Analyse {Id}: Nachtrag fehlgeschlagen, Versuch {Attempt}", id, attempts);
        if (attempts < MoveComparisonRetries.Max) return;
        try
        {
            if (await _db.GameAnalyses.FirstOrDefaultAsync(a => a.Id == id, CancellationToken.None) is { MistakeComparisonsAt: null } a)
            {
                a.MistakeComparisonsAt = DateTime.UtcNow;
                await _db.SaveChangesAsync(CancellationToken.None);
            }
            _comparisons.Retries.Done(MoveComparisonRetries.Step.Backfill, id);
            _logger.LogWarning("Zugvergleiche Analyse {Id}: Nachtrag nach {Max} Versuchen aufgegeben: {Reason}", id,
                MoveComparisonRetries.Max, MoveComparisonAttempts.ReasonOf(failure));
        }
        catch (Exception ex)
        {
            _db.ChangeTracker.Clear();
            _logger.LogWarning(ex, "Zugvergleiche Analyse {Id}: Nachtrag nicht abgeschlossen", id);
        }
    }

    /// <summary>Die nächste Analyse für den Nachtrag (<see cref="BackfillStepAsync"/>), <c>null</c> = nichts zu tun.</summary>
    private async Task<int?> NextBackfillAsync(List<int> paused, CancellationToken ct)
    {
        // Eigene Partie mit angeforderter Zusammenfassung: jemand wartet, also vor dem Altbestand und ohne dessen Bremse.
        var ownIds = OwnSummaryAnalyses(_db);
        var ownId = await _db.GameAnalyses.AsNoTracking()
            .Where(a => ownIds.Contains(a.Id) && !paused.Contains(a.Id) && a.EngineId == null && a.MistakeComparisonsAt == null && a.Status == GameAnalysisStatus.Done
                && (a.RefineDepth == null || a.RefinedAt != null))
            .OrderBy(a => a.Id).Select(a => (int?)a.Id).FirstOrDefaultAsync(ct);
        if (ownId is not null) return ownId;
        if (await _db.MoveComparisons.AnyAsync(c => c.GameAnalysisId != null && c.Status == MoveComparisonStatus.Waiting
            && c.Error == null, ct)) return null;
        return await _db.GameAnalyses.AsNoTracking()
            .Where(a => !paused.Contains(a.Id) && a.Origin == GameAnalysisOrigin.Club && a.EngineId == null && a.LeagueClubGameId != null
                && a.MistakeComparisonsAt == null && a.Status == GameAnalysisStatus.Done
                && (a.RefineDepth == null || a.RefinedAt != null)
                && !_db.MoveComparisons.Any(c => c.GameAnalysisId != null && c.Status == MoveComparisonStatus.Waiting
                    && c.UserId == a.UserId && (c.EngineOwnerUserId ?? c.UserId) == (a.EngineOwnerUserId ?? a.UserId)))
            .OrderByDescending(a => a.FinishedAt).ThenByDescending(a => a.Id)
            .Select(a => (int?)a.Id).FirstOrDefaultAsync(ct);
    }

    /// <summary>
    /// Wartet auf die Vergleiche dieser Analyse eine Zusammenfassung (angefordert oder in Arbeit)? Dann gehen sie vor
    /// (Wunsch 2026-11-09): sie starten am <c>MaxActive</c>-Deckel vorbei und ihre Aufträge laufen als normale
    /// Hintergrundarbeit statt als Stapel — sonst stünde die Zusammenfassung hinter dem ganzen Nachtrag.
    /// </summary>
    public static async Task<bool> SummaryWantedAsync(AppDbContext db, int analysisId, CancellationToken ct = default) =>
        await db.GameAnalyses.AnyAsync(a => a.Id == analysisId && db.ClubGameSummaries.Any(s => s.ClubGameId == a.LeagueClubGameId
            && (s.Status == ClubGameSummaryStatus.Requested || s.Status == ClubGameSummaryStatus.Running)), ct)
        || await OwnSummaryAnalyses(db).AnyAsync(id => id == analysisId, ct);

    /// <summary>Wartende Vergleiche starten: zuerst die der Partien mit angeforderter Zusammenfassung (ohne Deckel, siehe
    /// <see cref="SummaryWantedAsync"/>), dann die übrigen, solange weniger als <c>MaxActive</c> rechnen — die jüngste Analyse
    /// zuerst, darin nach Halbzug. Was sich nicht starten lässt, ist für diesen Takt übersprungen (keine Engine bzw. voller
    /// Auftragsdeckel: alles desselben Besitzers) und bekommt einen Vermerk (<see cref="NoteStartFailureAsync"/>); der nächste
    /// kommt dran. → Zahl gestartet.</summary>
    internal async Task<int> StartWaitingAsync(CancellationToken ct)
    {
        var active = await _db.MoveComparisons.CountAsync(c => c.GameAnalysisId != null
            && (c.Status == MoveComparisonStatus.Candidates || c.Status == MoveComparisonStatus.Replies), ct);
        var started = 0;
        var startedNormal = 0;
        var ownIds = OwnSummaryAnalyses(_db);
        var retryBefore = DateTime.UtcNow - MoveComparisonAttempts.StartPause;
        var skipped = _comparisons.Retries.Paused(MoveComparisonRetries.Step.Start);
        var idleOwners = new List<int>();   // Engine-Besitzer, für die gerade nichts rechnet
        var fullUsers = new List<int>();    // Konten mit vollem Auftragsdeckel
        for (var tried = 0; tried < MaxStartsPerTick; tried++)
        {
            var next = await _db.MoveComparisons.Include(c => c.Lines)
                .Where(c => c.GameAnalysisId != null && c.Status == MoveComparisonStatus.Waiting
                    && (c.Error == null || c.UpdatedAt <= retryBefore) && !skipped.Contains(c.Id)
                    && !idleOwners.Contains(c.EngineOwnerUserId ?? c.UserId) && !fullUsers.Contains(c.UserId))
                .OrderByDescending(c => _db.ClubGameSummaries.Any(s => s.ClubGameId == c.GameAnalysis!.LeagueClubGameId
                    && (s.Status == ClubGameSummaryStatus.Requested || s.Status == ClubGameSummaryStatus.Running))
                    || ownIds.Contains(c.GameAnalysisId!.Value))
                .ThenByDescending(c => c.GameAnalysis!.FinishedAt).ThenByDescending(c => c.GameAnalysisId).ThenBy(c => c.Ply)
                .FirstOrDefaultAsync(ct);
            if (next is null) break;
            var id = next.Id;
            var wanted = await SummaryWantedAsync(_db, next.GameAnalysisId!.Value, ct);
            if (!wanted && active + startedNormal >= _maxActive) break;
            skipped.Add(id);   // je Takt höchstens ein Anlauf
            var engineOwner = next.EngineOwnerUserId ?? next.UserId;
            var userId = next.UserId;
            try
            {
                if (next.EngineOwnerUserId is int owner && !await EngineOwnerResolver.IsHouseEngineSharedAsync(_db, owner, ct))
                {
                    idleOwners.Add(engineOwner);
                    await NoteStartFailureAsync(id, "The house engine is not shared at the moment", nobodyCanCompute: true);
                    continue;
                }
                // Eine geänderte Tiefe gilt auch für schon angelegte, nicht gestartete — außer die Zahlen kommen (teils) schon aus der
                // Analyse: dann bleibt deren Tiefe (≥ der verlangten), mit der auch die offenen Antwort-Tests rechnen.
                if (next.Depth != _depth && next.Source is null or MoveComparisonSource.Engine) next.Depth = _depth;
                await _comparisons.StartWaitingAsync(next, ct);
                _comparisons.Retries.Done(MoveComparisonRetries.Step.Start, id);
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
            catch (Exception ex)
            {
                var full = ex is InvalidOperationException && ex.Message.StartsWith("Too many", StringComparison.Ordinal);
                if (full) fullUsers.Add(userId);
                else if (ex is NoBackgroundEngineException) idleOwners.Add(engineOwner);
                if (ex is not (InvalidOperationException or ArgumentException))
                    _logger.LogWarning(ex, "Zugvergleich {Id} (Vereinspartie): Start fehlgeschlagen", id);
                await NoteStartFailureAsync(id, MoveComparisonAttempts.ReasonOf(ex), full || ex is NoBackgroundEngineException);
                continue;
            }
            started++;
            if (!wanted) startedNormal++;
        }
        return started;
    }

    /// <summary>
    /// Ein Vergleich ließ sich nicht starten: Anlauf und Grund stehen dauerhaft an der Zeile, der nächste Anlauf kommt frühestens
    /// nach <see cref="MoveComparisonAttempts.StartPause"/>. Beim letzten erlaubten Anlauf (<see cref="MoveComparisonAttempts.MaxStart"/>
    /// bzw. <see cref="MoveComparisonAttempts.MaxStartNoEngine"/>, wenn nur gerade niemand rechnen kann) ist er
    /// <see cref="MoveComparisonStatus.Failed"/> — wer auf ihn wartet (Zusammenfassung, Nachtrag), geht ohne ihn weiter.
    /// </summary>
    private async Task NoteStartFailureAsync(int id, string reason, bool nobodyCanCompute)
    {
        _db.ChangeTracker.Clear();
        try
        {
            var c = await _db.MoveComparisons.Include(x => x.Lines).FirstOrDefaultAsync(x => x.Id == id, CancellationToken.None);
            if (c is null || c.Status != MoveComparisonStatus.Waiting) return;   // gestartet: ab da zählt die Pumpe
            var now = DateTime.UtcNow;
            if (MoveComparisonAttempts.Count(c) == 0)
                _logger.LogInformation("Zugvergleich {Id} (Vereinspartie) wartet weiter: {Reason}", id, reason);
            var count = MoveComparisonAttempts.Note(c, reason, now, nobodyCanCompute ? 1 : MoveComparisonAttempts.StartFailureWeight);
            if (count >= MoveComparisonAttempts.MaxStartNoEngine)
            {
                MoveComparisonAttempts.Fail(c, reason, now);
                _logger.LogWarning("Zugvergleich {Id} (Vereinspartie) nach mehreren Startversuchen aufgegeben: {Reason}", id, reason);
            }
            await _db.SaveChangesAsync(CancellationToken.None);
            _comparisons.Retries.Done(MoveComparisonRetries.Step.Start, id);
        }
        catch (Exception ex)
        {
            _db.ChangeTracker.Clear();
            _comparisons.Retries.Failed(MoveComparisonRetries.Step.Start, id);   // die Pause steht dann nur dort
            _logger.LogWarning(ex, "Zugvergleich {Id} (Vereinspartie): Fehlschlag nicht vermerkt", id);
        }
    }

    /// <summary>Die Vergleiche einer Analyse samt offener Aufträge löschen und den Nachtrag zurücksetzen (korrigierte Züge,
    /// gelöschte Analyse — InMemory und Aufträge kaskadieren nicht). Das Löschen der Aufträge speichert schon, die Zeilen selbst
    /// speichert der Aufrufer. → Zahl.</summary>
    public static async Task<int> DeleteForAnalysisAsync(AppDbContext db, AnalysisJobService jobs, GameAnalysis analysis, CancellationToken ct = default)
    {
        var rows = await db.MoveComparisons.Include(c => c.Lines).Where(c => c.GameAnalysisId == analysis.Id).ToListAsync(ct);
        foreach (var c in rows)
            foreach (var jobId in c.Lines.Where(l => l.AnalysisJobId != null).Select(l => l.AnalysisJobId!.Value).ToList())
                await jobs.DeleteAsync(c.UserId, jobId, ct);   // hält einen laufenden Auftrag an
        db.MoveComparisonLines.RemoveRange(rows.SelectMany(c => c.Lines));
        db.MoveComparisons.RemoveRange(rows);
        analysis.MistakeComparisonsAt = null;
        return rows.Count;
    }
}
