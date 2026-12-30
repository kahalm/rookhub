using System.Text.Json;
using System.Text.Json.Nodes;
using Chess;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs;
using RookHub.Api.Models;
using RookHub.Api.Services.EngineBroker;
using RookHub.Api.Services.Repertoires;
using RookHub.Api.DTOs.Engines;

namespace RookHub.Api.Services.Engines;

/// <summary>Griff des Workers für den Service: einen Auftrag, der gerade rechnet, sofort stoppen
/// (Löschen, Linien ↑ = Neustart). Ohne registrierte Implementierung (Tests) passiert nichts.</summary>
public interface IAnalysisJobControl
{
    void Interrupt(int jobId);

    /// <summary>Rechnet auf dieser Engine gerade ein HINTERGRUND-Auftrag, wird er unterbrochen (Paused, kein
    /// Fehlversuch) — ein normaler Auftrag wurde fuer sie eingereiht und hat Vorrang. Normale Auftraege bleiben
    /// unberuehrt.</summary>
    void PreemptBackground(string engineId);
}

/// <summary>
/// Verwaltung der Hintergrund-Analyseaufträge (siehe <see cref="AnalysisJob"/>): anlegen, listen,
/// anpassen, löschen — und die Auswahl des nächsten Auftrags für den Worker („sticky": der zuletzt
/// gelaufene Auftrag zuerst, weil seine Hashtabelle in der Hintergrund-Engine noch warm ist).
/// </summary>
public class AnalysisJobService
{
    public const int MaxDepth = EngineProtocol.MaxDepth;
    /// <summary>Obergrenze der Linien: das Lichess-External-Engine-Protokoll erlaubt <c>work.multiPv</c> nur
    /// 1..5 (der Broker weist mehr beim Deserialisieren ab) — derselbe Deckel wie im Live-Pfad
    /// (<c>EngineStreamProxy.WorkFor</c>). Ein höherer Wert würde jeden Lauf in die Wiederholung schicken.</summary>
    public const int MaxMultiPv = EngineProtocol.MaxMultiPv;
    /// <summary>Offene Aufträge je User (Queued/Paused/Running) — gegen Endlos-Listen.
    /// <para>150 seit 0.475.9: der Deckel muss ueber
    /// <see cref="Models.GameAnalysisDefaults.MaxOpenJobsPerGame"/> liegen, sonst bindet ER und die
    /// Blockgroesse der Partie waere wirkungslos. Eingefuehrt mit dem Block von 96 (0.475.9); seit der Block
    /// in 0.475.10 wieder kleiner wurde, bleibt der Abstand fuer von Hand eingereihte Stellungen entsprechend groesser.</para>
    /// <para><b>Gilt nicht fuer Admins</b> (Wunsch 2026-11-10: „für admins solls kein limit geben"): entscheidend ist
    /// <see cref="AppUser.IsAdmin"/> des Auftrags-BESITZERS (<c>userId</c>), nicht wer gerade fragt — so gilt die Ausnahme
    /// auch fuer Auftraege, die Hintergrunddienste (Partie-Pumpe, Zugvergleiche der Vereinspartien, Meisterpartien) auf
    /// dessen Konto einreihen. Anlass: auf Prod stand das Admin-Konto mit Vertiefungen bei 141 offenen, die Antwort-Tests
    /// eines Zugvergleichs wurden abgewiesen und fehlten der angeforderten Zusammenfassung.</para></summary>
    public const int MaxOpenJobsPerUser = 150;

    private readonly AppDbContext _db;
    private readonly IAnalysisJobControl? _control;
    private readonly ILogger<AnalysisJobService>? _logger;
    private readonly EngineRegistry? _registry;
    private readonly IReadOnlySet<string> _explicitOnly;

    public AnalysisJobService(AppDbContext db, IAnalysisJobControl? control = null, EngineRegistry? registry = null,
        IConfiguration? config = null, QuietHours? quiet = null, ILogger<AnalysisJobService>? logger = null)
    {
        _db = db;
        _logger = logger;
        _control = control;
        _registry = registry;
        _explicitOnly = ExplicitOnlyEngines.From(config);
        _quiet = quiet;
    }

    /// <summary>Sperrzeiten von RookHub — gelten fuer Hintergrund-Auftraege auf Engines, deren Client keinen eigenen
    /// Zeitplan meldet (<see cref="EngineAvailability"/>).</summary>
    private readonly QuietHours? _quiet;

    /// <summary>Knotenziel eines Auftrags: Bereich, damit weder ein Tippfehler (3 Knoten) noch ein Dauerläufer ankommt.</summary>
    public const long MinTargetNodes = 1_000;
    public const long MaxTargetNodes = 50_000_000;

    /// <summary>Höchstzahl eingeblendeter versteckter Aufträge (<c>includeHidden</c>, 1.108.0): während einer Bundesliga-Runde
    /// stehen auf dem Haus-Konto Hunderte offene Vorausanalysen — die Liste lädt ihre Roh-Zeilen im 5–10-s-Takt.</summary>
    public const int MaxHiddenListed = 200;

    public async Task<List<AnalysisJobDto>> ListAsync(int userId, bool includeHidden = false, CancellationToken ct = default)
    {
        // Die Auftraege des Stapels (Meister- und Vereinspartien, GameAnalysisOrigins.IsBatch) gehoeren niemandem zum
        // Anschauen — sie laufen auf dem Konto des Haus-Engine-Besitzers und stuenden dort sonst zu Dutzenden in der Liste.
        // Ebenso die Teilrechnungen eines Zugvergleichs (0.602.0): sie gehören zum Vergleich, nicht in die Liste.
        // Nur die Stapel-Analysen DIESES Kontos: ihre Auftraege legt die Pumpe mit analysis.UserId an, eine fremde
        // Stapel-Analyse kann also keinen Auftrag dieser Liste tragen. Ohne die Einschraenkung pruefte jeder Aufruf —
        // die Seite fragt alle 5–10 s — per Semijoin ueber ALLE Stapel-Stellungen, auch fuer Nutzer ohne eine einzige;
        // mit ihr traegt der Index (UserId, CreatedAt) auf GameAnalyses, den Semijoin selbst (AnalysisJobId, GameAnalysisId)
        // auf GameAnalysisPositions (A4-016).
        // Vorausanalysen laufender Ligapartien (1.034.0, AnalysisJob.Prep) ebenso: Hintergrundarbeit auf dem Haus-Konto.
        var jobs = await VisibleJobs(userId).OrderByDescending(j => j.CreatedAt).ToListAsync(ct);
        var list = jobs.Select(ToDto).ToList();
        if (!includeHidden) return list;

        // „Versteckte Aufträge einblenden" (1.108.0, Wunsch 05.12.2026): ein Vergleichs-Auftrag hing auf einer langsamen
        // Engine, umhängen ging nur über die Browser-Konsole. Eingeblendet wird genau das Gegenstück der Bedingung oben,
        // aber nur, was nicht fertig ist — fertige versteckte Aufträge holen ihre Pumpen ohnehin gleich ab (Vergleich,
        // Partie-Analyse) oder sind als Stellungs-Cache gedacht (Vorausanalysen, auf Prod Hunderte).
        var hidden = await _db.AnalysisJobs.Where(j => j.UserId == userId && j.Status != AnalysisJobStatus.Done
                && (j.Prep
                    || _db.GameAnalyses.Any(g => g.UserId == userId
                        && (g.Origin == GameAnalysisOrigin.Library || g.Origin == GameAnalysisOrigin.Club || g.Origin == GameAnalysisOrigin.League)
                        && g.Positions.Any(p => p.AnalysisJobId == j.Id))
                    || _db.MoveComparisonLines.Any(l => l.AnalysisJobId == j.Id)
                    || _db.TacticCandidates.Any(t => t.AnalysisJobId == j.Id || t.SecondJobId == j.Id)))
            .OrderByDescending(j => j.CreatedAt).Take(MaxHiddenListed).ToListAsync(ct);
        if (hidden.Count == 0) return list;
        var refs = await HiddenRefsAsync(userId, hidden, ct);
        return list.Concat(hidden.Select(j => ToDto(j, refs.GetValueOrDefault(j.Id) ?? new AnalysisJobHiddenDto("prep"))))
            .OrderByDescending(j => j.CreatedAt).ToList();
    }

    /// <summary>Die Aufträge, die die Liste ohne <c>includeHidden</c> zeigt (Begründung in <see cref="ListAsync"/>).</summary>
    private IQueryable<AnalysisJob> VisibleJobs(int userId) =>
        _db.AnalysisJobs.Where(j => j.UserId == userId && !j.Prep
            && !_db.GameAnalyses.Any(g => g.UserId == userId
                && (g.Origin == GameAnalysisOrigin.Library || g.Origin == GameAnalysisOrigin.Club || g.Origin == GameAnalysisOrigin.League)
                && g.Positions.Any(p => p.AnalysisJobId == j.Id))
            && !_db.MoveComparisonLines.Any(l => l.AnalysisJobId == j.Id)
            && !_db.TacticCandidates.Any(t => t.AnalysisJobId == j.Id || t.SecondJobId == j.Id));   // Taktik-Ernte (0.657.0, Zweitprüfung 2. Phase)

    /// <summary>
    /// Nur die offenen Aufträge EINER Partie-Analyse (1.138.0, <c>?analysis=</c>, Wunsch 2026-12-11): die Partieseite zeigt
    /// „Fehleranalyse läuft“ und verlinkt genau hierher — Zugvergleiche der Fehler und Stellungen der Analyse selbst, auch die
    /// sonst versteckten (gekennzeichnet wie bei <c>includeHidden</c>). Eigene Aufträge des Kontos; gefiltert wird am Server,
    /// weil die eingeblendeten versteckten auf dem Haus-Konto am Deckel <see cref="MaxHiddenListed"/> abreißen.
    /// </summary>
    public async Task<List<AnalysisJobDto>> ListForAnalysisAsync(int userId, int analysisId, CancellationToken ct = default)
    {
        var jobs = await _db.AnalysisJobs.Where(j => j.UserId == userId && j.Status != AnalysisJobStatus.Done
                && (_db.MoveComparisonLines.Any(l => l.AnalysisJobId == j.Id && l.Comparison!.GameAnalysisId == analysisId)
                    || _db.GameAnalysisPositions.Any(p => p.AnalysisJobId == j.Id && p.GameAnalysisId == analysisId)))
            .OrderByDescending(j => j.CreatedAt).Take(MaxHiddenListed).ToListAsync(ct);
        if (jobs.Count == 0) return [];
        var ids = jobs.Select(j => j.Id).ToList();
        // Ein normaler Auftrag (Stellung einer selbst angestoßenen Analyse) bleibt unmarkiert — nur Versteckte tragen die Art.
        var visible = (await VisibleJobs(userId).Where(j => ids.Contains(j.Id)).Select(j => j.Id).ToListAsync(ct)).ToHashSet();
        var refs = await HiddenRefsAsync(userId, jobs.Where(j => !visible.Contains(j.Id)).ToList(), ct);
        return jobs.Select(j => visible.Contains(j.Id) ? ToDto(j) : ToDto(j, refs.GetValueOrDefault(j.Id) ?? new AnalysisJobHiddenDto("prep")))
            .ToList();
    }

    /// <summary>Woher ein versteckter Auftrag kommt (Art + Bezug): Zugvergleich, Stellung einer Stapel-Analyse (erster
    /// Durchgang oder Vertiefung), Taktik-Ernte, Vorausanalyse. Ein Auftrag mit mehreren Bezügen bekommt den ersten.</summary>
    private async Task<Dictionary<int, AnalysisJobHiddenDto>> HiddenRefsAsync(int userId, List<AnalysisJob> hidden,
        CancellationToken ct)
    {
        var ids = hidden.Select(j => j.Id).ToList();
        var result = new Dictionary<int, AnalysisJobHiddenDto>();

        var lines = await _db.MoveComparisonLines.AsNoTracking()
            .Where(l => l.AnalysisJobId != null && ids.Contains(l.AnalysisJobId.Value))
            .Select(l => new { JobId = l.AnalysisJobId!.Value, l.MoveComparisonId, l.Kind, l.CandidateUci, l.ReplyUci,
                l.Comparison!.GameAnalysisId, l.Comparison.Ply })
            .ToListAsync(ct);
        foreach (var l in lines)
            result.TryAdd(l.JobId, new AnalysisJobHiddenDto("comparison", ComparisonId: l.MoveComparisonId,
                GameAnalysisId: l.GameAnalysisId, Ply: l.Ply, LineKind: l.Kind.ToString().ToLowerInvariant(),
                Move: l.Kind == MoveComparisonLineKind.Candidate ? l.CandidateUci : l.ReplyUci));

        var positions = await _db.GameAnalysisPositions.AsNoTracking()
            .Where(p => p.AnalysisJobId != null && ids.Contains(p.AnalysisJobId.Value) && p.GameAnalysis!.UserId == userId)
            .Select(p => new { JobId = p.AnalysisJobId!.Value, p.GameAnalysisId, p.Ply, FirstPassDone = p.CandidatesJson != null,
                p.GameAnalysis!.Origin })
            .ToListAsync(ct);
        foreach (var p in positions)
            result.TryAdd(p.JobId, new AnalysisJobHiddenDto(p.FirstPassDone ? "refine" : "analysis",
                GameAnalysisId: p.GameAnalysisId, Ply: p.Ply, Origin: OriginName(p.Origin)));

        var tactics = await _db.TacticCandidates.AsNoTracking()
            .Where(t => (t.AnalysisJobId != null && ids.Contains(t.AnalysisJobId.Value))
                || (t.SecondJobId != null && ids.Contains(t.SecondJobId.Value)))
            .Select(t => new { t.AnalysisJobId, t.SecondJobId, t.GameAnalysisId, t.Ply, t.Origin })
            .ToListAsync(ct);
        foreach (var t in tactics)
        foreach (var jobId in new[] { t.AnalysisJobId, t.SecondJobId })
            if (jobId is int id && ids.Contains(id))
                result.TryAdd(id, new AnalysisJobHiddenDto("tactic", GameAnalysisId: t.GameAnalysisId, Ply: t.Ply,
                    Origin: OriginName(t.Origin)));
        return result;
    }

    private static string? OriginName(GameAnalysisOrigin origin) => origin switch
    {
        GameAnalysisOrigin.Library => "master",
        GameAnalysisOrigin.Club => "club",
        GameAnalysisOrigin.League => "league",
        _ => null,
    };

    /// <summary>EIN eigener Auftrag — für die Ansicht „Brett + aktueller Stand" (gemerkte Stellungen), die nur
    /// diesen einen nachfragt statt jedes Mal die ganze Liste samt Roh-Zeilen zu laden. Fremde/unbekannte → null.</summary>
    public async Task<AnalysisJobDto?> GetAsync(int userId, int id, CancellationToken ct = default)
    {
        var job = await _db.AnalysisJobs.AsNoTracking().FirstOrDefaultAsync(j => j.Id == id && j.UserId == userId, ct);
        return job is null ? null : ToDto(job);
    }

    /// <summary>Anlegen. Wirft <see cref="ArgumentException"/> bei ungültiger Eingabe und
    /// <see cref="InvalidOperationException"/>, wenn keine Hintergrund-Engine bestimmt ist.</summary>
    /// <param name="remember">Stellung zusätzlich unter „Gemerkte Stellungen" ablegen. Vorgabe <c>true</c>
    /// (der Nutzer hat sie von Hand eingereiht, dort will er sie wiederfinden). Maschinell erzeugte
    /// Aufträge — die Partie-Analyse legt je Halbzug einen an — setzen <c>false</c>: eine 80-Halbzug-Partie
    /// spülte sonst 80 Zeilen in die Merkliste und lüde bei JEDEM Auftrag die ganze Liste erneut.</param>
    /// <summary>
    /// Auf WELCHER Hintergrund-Engine landet ein neuer Auftrag? Auf der mit den wenigsten offenen
    /// Auftraegen.
    ///
    /// <para>Der Worker rechnet je ENGINE genau einen Auftrag — die Verteilung hier entscheidet
    /// also, wie viele Auftraege ueberhaupt NEBENEINANDER laufen. Reihum waere schon besser als
    /// alles auf eine, trifft aber daneben, sobald eine Engine an einer zaehen Stellung haengt
    /// (auf Dev erlebt: ein Auftrag rechnete eine halbe Stunde, alle anderen warteten). Die
    /// kuerzeste Schlange gewinnt deshalb, bei Gleichstand die zuerst hinterlegte.</para>
    /// </summary>
    private async Task<string> PickBackgroundEngineAsync(int ownerId, CancellationToken ct, bool background = false, bool prep = false)
    {
        var cred = await _db.LichessEngineCredentials.FirstOrDefaultAsync(c => c.UserId == ownerId, ct);
        // Engines, die nur auf ausdrückliche Anforderung rechnen (AnalysisJobs:ExplicitOnlyEngineIds), fallen hier heraus.
        var engines = ExplicitOnlyEngines.Automatic(cred?.BackgroundEngines ?? [], _explicitOnly);
        if (engines.Count == 0)
            throw new NoBackgroundEngineException();

        // Nur Engines, die gerade Arbeit nehmen (0.679.0): eine, die ihr Client nach Zeitplan abgeschaltet hat, bekaeme
        // den Auftrag sonst erst nach einem 503 los. Steht gerade KEINE zur Verfuegung, bleibt es bei der ganzen Liste —
        // der Auftrag wartet dann auf seiner Engine, bis sie wieder laeuft, statt mit „keine Engine" abzulehnen.
        var usable = await EngineAvailability.UsableAsync(_db, ownerId, engines, background, _quiet,
            _quiet?.Now ?? DateTimeOffset.UtcNow, ct);
        if (usable.Count > 0) engines = usable;
        if (engines.Count == 1) return engines[0];

        // Gezaehlt wird nach ENGINE-BESITZER, nicht nach Auftraggeber: auf der Haus-Engine stehen
        // die Auftraege mehrerer Nutzer in EINER Schlange, und wer die kuerzeste sucht, muss sie
        // ganz sehen. Nach dem Auftraggeber zu zaehlen hiesse, jeden Neuling auf die Engine zu
        // schicken, vor der schon dreissig fremde Auftraege stehen.
        // Vorausanalysen (1.034.0) stehen ganz hinten und halten keinen anderen Auftrag auf — sie zählen nur unter sich.
        var openPerEngine = await _db.AnalysisJobs
            .Where(j => (j.EngineOwnerUserId ?? j.UserId) == ownerId && (prep || !j.Prep)
                && j.Status != AnalysisJobStatus.Done && j.Status != AnalysisJobStatus.Failed)
            .GroupBy(j => j.EngineId)
            .Select(g => new { EngineId = g.Key, Count = g.Count() })
            .ToDictionaryAsync(x => x.EngineId, x => x.Count, ct);

        return engines
            .Select((id, order) => (id, order, open: openPerEngine.GetValueOrDefault(id)))
            .OrderBy(e => e.open).ThenBy(e => e.order)
            .First().id;
    }

    /// <summary>
    /// Gehört eine AUSDRÜCKLICH genannte Engine dem Engine-Besitzer? Geprüft VOR dem Speichern (Codereview
    /// 2026-09-29, A4-003): vorher kam jede Kennung durch, und <see cref="IAnalysisJobControl.PreemptBackground"/>
    /// brach den Hintergrund-Auftrag auf JEDER Engine ab, deren Kennung jemand kannte — die der Haus-Engine stehen
    /// in der Auftragsliste jedes Punktepartie-Einwerfers. Der eigene Auftrag scheiterte danach sofort und zählte
    /// als Failed nicht gegen den Deckel, also beliebig oft wiederholbar.
    /// <para><c>true</c> = geprüft: steht in der Hintergrund-Liste des Besitzers (ohne weitere Abfrage), sonst
    /// über <see cref="EngineRegistry.ResolveAsync"/> — dieselbe Auflösung wie im Worker (<c>rhe_</c> aus der
    /// Registrierung, <c>eei_</c> über den Lichess-Token, cache-first). Fremd/unbekannt/ohne Token →
    /// <see cref="ArgumentException"/>. <c>false</c> = gerade nicht prüfbar (Lichess antwortet nicht, keine
    /// Registry verdrahtet): dann wird angelegt, aber NICHTS verdrängt — der Worker löst beim Lauf ohnehin neu
    /// auf und lässt einen fremden Auftrag scheitern; ein kurzer Lichess-Ausfall soll keinen Auftrag abweisen.</para>
    /// </summary>
    private async Task<bool> VerifyOwnersEngineAsync(int ownerId, string engineId, CancellationToken ct)
    {
        var cred = await _db.LichessEngineCredentials.AsNoTracking().FirstOrDefaultAsync(c => c.UserId == ownerId, ct);
        if (cred is not null && cred.BackgroundEngines.Contains(engineId)) return true;
        if (_registry is null) return false;

        EngineLookup lookup;
        try { lookup = await _registry.ResolveAsync(ownerId, engineId, ct); }
        catch (Exception ex) when ((ex is HttpRequestException or TaskCanceledException) && !ct.IsCancellationRequested)
        {
            return false;
        }
        if (lookup.Engine is null) throw new ArgumentException("Engine not registered");
        return true;
    }

    /// <summary>Prüft eine ausdrücklich genannte Engine vorab (A4-003) — für Aufrufer, die erst später Aufträge anlegen
    /// (Partie-Analyse mit Knotenziel). Fremd/unbekannt → <see cref="ArgumentException"/>; Lichess gerade stumm → still durch.</summary>
    public async Task VerifyEngineAsync(int ownerId, string engineId, CancellationToken ct = default)
    {
        if (engineId.Length > 64) throw new ArgumentException("Invalid engine id");
        await VerifyOwnersEngineAsync(ownerId, engineId, ct);
    }

    public async Task<AnalysisJobDto> CreateAsync(int userId, CreateAnalysisJobRequest req, CancellationToken ct = default,
        bool remember = true, int? engineOwnerUserId = null, bool background = false, bool batch = false,
        JobPriority? priority = null, bool prep = false)
    {
        // Vorausanalyse (1.034.0): immer Hintergrundarbeit des Stapels auf der untersten Stufe.
        if (prep) { background = true; batch = true; priority = JobPriority.LivePrep; remember = false; }
        var fen = (req.Fen ?? string.Empty).Trim();
        if (fen.Length is 0 or > 120 || !IsLegalFen(fen))
            throw new ArgumentException("Invalid FEN");
        if (req.TargetDepth is < 1 or > MaxDepth)
            throw new ArgumentException($"Depth must be 1..{MaxDepth}");
        if (req.MultiPv is < 1 or > MaxMultiPv)
            throw new ArgumentException($"Lines must be 1..{MaxMultiPv}");
        if (req.TargetNodes is < MinTargetNodes or > MaxTargetNodes)
            throw new ArgumentException($"Nodes must be {MinTargetNodes}..{MaxTargetNodes}");
        var title = string.IsNullOrWhiteSpace(req.Title) ? null : req.Title.Trim();
        if (title is { Length: > 200 })
            throw new ArgumentException("Title too long");

        // Wessen Engine rechnet: normalerweise die des Auftraggebers, bei einer eingeworfenen
        // Punktepartie ohne eigene Engine die des Haus-Kontos. Der Auftrag BLEIBT dabei beim
        // Auftraggeber — nur Token und Engine-Registrierung kommen von woanders.
        var engineOwner = engineOwnerUserId is int owner && owner != userId ? owner : (int?)null;
        var engineId = string.IsNullOrWhiteSpace(req.EngineId) ? null : req.EngineId.Trim();
        var explicitEngine = engineId is not null;
        if (engineId is null)
        {
            engineId = await PickBackgroundEngineAsync(engineOwner ?? userId, ct, background, prep);
        }
        if (engineId.Length > 64)
            throw new ArgumentException("Invalid engine id");
        // Eine gewählte Engine kommt aus der Hintergrund-Liste des Besitzers; eine genannte wird geprüft (A4-003).
        var ownersEngine = !explicitEngine || await VerifyOwnersEngineAsync(engineOwner ?? userId, engineId, ct);

        // Vorausanalysen zählen nicht gegen den Deckel (sie sperrten sonst die echten Aufträge des Kontos aus) und
        // unterliegen ihm nicht — ihre Menge begrenzt ClubBroadcastPreAnalysis selbst.
        var open = prep ? 0 : await _db.AnalysisJobs.CountAsync(j => j.UserId == userId && !j.Prep
            && j.Status != AnalysisJobStatus.Done && j.Status != AnalysisJobStatus.Failed, ct);
        if (open >= MaxOpenJobsPerUser && !await HasNoOpenLimitAsync(userId, ct))
            throw new InvalidOperationException("Too many open analysis jobs");

        var now = DateTime.UtcNow;
        var job = new AnalysisJob
        {
            UserId = userId, Fen = fen, Title = title, EngineId = engineId, EngineChosen = explicitEngine,
            EngineOwnerUserId = engineOwner,
            TargetDepth = req.TargetDepth, TargetNodes = req.TargetNodes, MultiPv = req.MultiPv,
            Status = AnalysisJobStatus.Queued, CreatedAt = now, UpdatedAt = now,
            Background = background,
            Batch = background && batch,
            Priority = background ? priority ?? JobPriorities.Default(background, batch) : JobPriority.Interactive,
            Prep = prep,
        };
        _db.AnalysisJobs.Add(job);
        // Analysierte Stellungen gehören auch in „Gemerkte Stellungen" (dort zeigt die Übersicht den
        // Auftrag mit Status/Tiefe/Bewertung an) — aber nur EINMAL je Stellung: hat der User sie schon
        // gemerkt (Chessable-Remember oder früherer Auftrag), bleibt der vorhandene Eintrag.
        if (remember) await EnsureRememberedAsync(userId, fen, title, ct);
        await _db.SaveChangesAsync(ct);
        if (!prep) await TrimAsync(userId, ct);
        // Vorrang: ein normaler Auftrag verdraengt einen Hintergrund-Auftrag, der auf SEINER Engine gerade rechnet
        // (Vertiefung, Meisterpartien). Ohne das wartete er, bis der fertig ist — bei Tiefe 30 mit fuenf Linien
        // Minuten. Der verdraengte Auftrag geht auf Paused und laeuft danach weiter.
        // Nur auf einer GEPRÜFTEN Engine des Besitzers — sonst bräche eine fremde Kennung fremde Arbeit ab (A4-003).
        if (!background && ownersEngine && !string.IsNullOrEmpty(job.EngineId)) _control?.PreemptBackground(job.EngineId);
        return ToDto(job);
    }

    /// <summary>Mehrere Stellungen mit EINER Tiefe/Linienzahl vormerken. Je Stellung wird höchstens ein Auftrag
    /// angelegt: illegale FENs, Stellungen mit bereits vorhandenem (nicht gescheitertem) Auftrag und alles
    /// über dem Deckel offener Aufträge landen mit Grund in <c>Skipped</c> — der Rest wird angelegt.
    /// Wirft <see cref="ArgumentException"/> bei ungültigen Grenzen, <see cref="InvalidOperationException"/> ohne Hintergrund-Engine.</summary>
    public async Task<AnalysisJobBatchResult> CreateManyAsync(int userId, CreateAnalysisJobsBatchRequest req, CancellationToken ct = default)
    {
        if (req.TargetDepth is < 1 or > MaxDepth) throw new ArgumentException($"Depth must be 1..{MaxDepth}");
        if (req.MultiPv is < 1 or > MaxMultiPv) throw new ArgumentException($"Lines must be 1..{MaxMultiPv}");
        var fens = req.Fens ?? [];   // "fens": null hebelt den Initializer aus → 400 statt NullReference/500
        if (fens.Count is 0 or > 200) throw new ArgumentException("1..200 positions");

        var engineId = string.IsNullOrWhiteSpace(req.EngineId) ? null : req.EngineId.Trim();
        var explicitEngine = engineId is not null;
        if (engineId is null)
        {
            engineId = await PickBackgroundEngineAsync(userId, ct);
        }
        if (engineId.Length > 64) throw new ArgumentException("Invalid engine id");
        // Dieselbe Prüfung wie beim Einzelauftrag (A4-003) — und dieselbe Bedingung fürs Verdrängen unten.
        var ownersEngine = !explicitEngine || await VerifyOwnersEngineAsync(userId, engineId, ct);

        var existing = await _db.AnalysisJobs.Where(j => j.UserId == userId && j.Status != AnalysisJobStatus.Failed)
            .Select(j => j.Fen).ToListAsync(ct);
        var taken = existing.Select(RepertoireAnalyzeService.NormalizeFen).ToHashSet();
        var open = await _db.AnalysisJobs.CountAsync(j => j.UserId == userId
            && j.Status != AnalysisJobStatus.Done && j.Status != AnalysisJobStatus.Failed, ct);
        var unlimited = open + fens.Count > MaxOpenJobsPerUser && await HasNoOpenLimitAsync(userId, ct);

        // Gemerkte Stellungen EINMAL laden (normalisiert) statt je FEN erneut: bei 200 Stellungen und
        // 1.000 gemerkten Zeilen wären das sonst 200 Abfragen über die ganze Liste — und die im selben
        // Batch angelegten fehlten darin ohnehin.
        var remembered = (await _db.RememberedPositions.Where(p => p.UserId == userId).Select(p => p.Fen).ToListAsync(ct))
            .Select(RepertoireAnalyzeService.NormalizeFen).ToHashSet();

        var created = new List<AnalysisJob>(); var skipped = new List<AnalysisJobBatchSkipped>();
        var now = DateTime.UtcNow;
        foreach (var raw in fens)
        {
            var fen = (raw ?? string.Empty).Trim();
            if (fen.Length is 0 or > 120 || !IsLegalFen(fen)) { skipped.Add(new(fen, "invalid")); continue; }
            var norm = RepertoireAnalyzeService.NormalizeFen(fen);
            if (!taken.Add(norm)) { skipped.Add(new(fen, "duplicate")); continue; }   // auch Dubletten INNERHALB des Batches
            if (open >= MaxOpenJobsPerUser && !unlimited) { skipped.Add(new(fen, "limit")); continue; }
            var job = new AnalysisJob
            {
                UserId = userId, Fen = fen, EngineId = engineId, EngineChosen = explicitEngine, TargetDepth = req.TargetDepth, MultiPv = req.MultiPv,
                Status = AnalysisJobStatus.Queued, CreatedAt = now, UpdatedAt = now,
            };
            now = now.AddMilliseconds(1);   // FIFO-Reihenfolge = Auswahlreihenfolge
            _db.AnalysisJobs.Add(job); created.Add(job); open++;
            EnsureRemembered(userId, fen, null, remembered);
        }
        if (created.Count > 0) { await _db.SaveChangesAsync(ct); await TrimAsync(userId, ct); }
        // Vorrang wie beim Einzelauftrag (A4-007): die Mehrfachauswahl legt NORMALE Aufträge an, und die sollen nicht
        // warten, bis ein laufender Hintergrund-Auftrag (Vertiefung, Meisterpartien) auf dieser Engine fertig ist.
        if (created.Count > 0 && ownersEngine) _control?.PreemptBackground(engineId);
        return new AnalysisJobBatchResult(created.Select(ToDto).ToList(), skipped);
    }

    /// <summary>Kein Deckel offener Aufträge (<see cref="MaxOpenJobsPerUser"/>) für dieses Konto: Admins. Gefragt wird nur,
    /// wenn der Deckel sonst greifen würde — der Normalfall kostet keine Abfrage.</summary>
    private Task<bool> HasNoOpenLimitAsync(int userId, CancellationToken ct) =>
        _db.AppUsers.AnyAsync(u => u.Id == userId && u.IsAdmin, ct);

    /// <summary>Gesamtzahl behaltener Aufträge je User: <see cref="MaxOpenJobsPerUser"/> deckelt nur die OFFENEN;
    /// ohne diese Grenze wüchsen Done/Failed unbegrenzt, und jede Liste lüde deren Roh-Zeilen mit.</summary>
    public const int MaxJobsPerUser = 200;

    /// <summary>Älteste abgeschlossene/gescheiterte Aufträge entfernen, sobald der User über <see cref="MaxJobsPerUser"/>
    /// liegt. Offene Aufträge bleiben immer stehen. Läuft NACH dem Speichern der neuen Aufträge und wirft nicht: räumt ein
    /// zweiter Dienst (Partie-Pumpe, Meisterpartien) gleichzeitig dasselbe Konto auf, scheiterte sonst das Anlegen an
    /// Zeilen, die schon weg sind (<c>DbUpdateConcurrencyException</c>, Prod 16.–22.12.2026, viermal).</summary>
    /// <remarks>Die offenen zählen höchstens bis <see cref="MaxOpenJobsPerUser"/> mit — für Nutzer mit Deckel ändert das nichts,
    /// ein Admin ohne Deckel (300 offene) behält so trotzdem mindestens 50 fertige. Sonst räumte jedes Anlegen ALLE fertigen
    /// weg, auch die, deren Ergebnis die Pumpen (Partie-Analyse, Zugvergleich) noch nicht abgeholt haben.</remarks>
    private async Task TrimAsync(int userId, CancellationToken ct)
    {
        try { await TrimCoreAsync(userId, ct); }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            _logger?.LogWarning(ex, "Analyseaufträge: Aufräumen für Nutzer {UserId} gescheitert, der nächste Auftrag holt es nach", userId);
        }
    }

    private async Task TrimCoreAsync(int userId, CancellationToken ct)
    {
        // Vorausanalysen (1.034.0) bleiben außen vor: ihr fertiges Ergebnis IST der Zweck (Quelle des Stellungs-Caches), bis
        // ClubBroadcastPreAnalysis sie nach der Haltefrist aufräumt.
        var open = await _db.AnalysisJobs.CountAsync(j => j.UserId == userId && !j.Prep
            && j.Status != AnalysisJobStatus.Done && j.Status != AnalysisJobStatus.Failed, ct);
        var finished = await _db.AnalysisJobs.CountAsync(j => j.UserId == userId && !j.Prep
            && (j.Status == AnalysisJobStatus.Done || j.Status == AnalysisJobStatus.Failed), ct);
        var over = Math.Min(open, MaxOpenJobsPerUser) + finished - MaxJobsPerUser;
        if (over <= 0) return;
        var ids = await _db.AnalysisJobs
            .Where(j => j.UserId == userId && !j.Prep && (j.Status == AnalysisJobStatus.Done || j.Status == AnalysisJobStatus.Failed))
            .OrderBy(j => j.FinishedAt ?? j.UpdatedAt)
            .Take(over)
            .Select(j => j.Id)
            .ToListAsync(ct);
        if (ids.Count == 0) return;
        // Nur, was noch fertig ist: ein inzwischen vertiefter Auftrag steht wieder in der Reihe.
        var old = _db.AnalysisJobs.Where(j => ids.Contains(j.Id)
            && (j.Status == AnalysisJobStatus.Done || j.Status == AnalysisJobStatus.Failed));
        if (_db.Database.IsRelational())
        {
            await old.ExecuteDeleteAsync(ct);
            // ExecuteDelete geht am ChangeTracker vorbei: schon geladene Zeilen lösen, sonst schriebe ein späteres Speichern sie an.
            foreach (var e in _db.ChangeTracker.Entries<AnalysisJob>().Where(e => ids.Contains(e.Entity.Id)).ToList())
                e.State = EntityState.Detached;
            return;
        }
        var rows = await old.ToListAsync(ct);
        _db.AnalysisJobs.RemoveRange(rows);
        try { await _db.SaveChangesAsync(ct); }
        catch
        {
            foreach (var row in rows) _db.Entry(row).State = EntityState.Detached;
            throw;
        }
    }

    /// <summary>Kennzeichnet gemerkte Stellungen, die aus einem Analyseauftrag stammen (interner Link statt Kurs-URL).</summary>
    public const string RememberedSourceUrl = "/analysis/jobs";

    private async Task EnsureRememberedAsync(int userId, string fen, string? title, CancellationToken ct)
    {
        var remembered = (await _db.RememberedPositions.Where(p => p.UserId == userId).Select(p => p.Fen).ToListAsync(ct))
            .Select(RepertoireAnalyzeService.NormalizeFen).ToHashSet();
        EnsureRemembered(userId, fen, title, remembered);
    }

    /// <summary>Stellung vormerken, falls sie (normalisiert) noch nicht in <paramref name="remembered"/> steht.
    /// Das Set wird MITGEFÜHRT, damit ein Batch nicht für jede Stellung erneut die ganze Liste des Nutzers
    /// lädt — und damit Dubletten INNERHALB des Batches ebenfalls greifen.</summary>
    private void EnsureRemembered(int userId, string fen, string? title, HashSet<string> remembered)
    {
        if (!remembered.Add(RepertoireAnalyzeService.NormalizeFen(fen))) return;
        _db.RememberedPositions.Add(new RememberedPosition
        {
            UserId = userId, Fen = fen, CourseName = title, SourceUrl = RememberedSourceUrl, CreatedAt = DateTime.UtcNow,
        });
    }

    /// <summary>Bewertung der Hauptvariante aus der gespeicherten Broker-Zeile („+0.35", „#-3"); null ohne Ergebnis.
    /// Gleiche Formatierung wie das Frontend (mapBrokerLine) — Weiß-Sicht, cp/100 mit 2 Nachkommastellen.</summary>
    public static string? EvalTextOf(string? resultJson)
    {
        if (string.IsNullOrEmpty(resultJson)) return null;
        try
        {
            using var doc = JsonDocument.Parse(resultJson);
            if (!doc.RootElement.TryGetProperty("pvs", out var pvs) || pvs.ValueKind != JsonValueKind.Array || pvs.GetArrayLength() == 0)
                return null;
            var pv = pvs[0];
            if (pv.TryGetProperty("mate", out var mate) && mate.ValueKind == JsonValueKind.Number)
                return "#" + mate.GetInt32();
            if (pv.TryGetProperty("cp", out var cp) && cp.ValueKind == JsonValueKind.Number)
            {
                var v = cp.GetInt32() / 100.0;
                return (v > 0 ? "+" : "") + v.ToString("0.00", System.Globalization.CultureInfo.InvariantCulture);
            }
            return null;
        }
        catch (JsonException) { return null; }
    }

    /// <summary>
    /// Anpassen — die vier Regeln: Tiefe ↑ über das Erreichte setzt einen fertigen Auftrag zurück in die
    /// Queue; Tiefe ↓ auf/unter das Erreichte macht ihn fertig; Linien ↓ kürzt das gespeicherte Ergebnis
    /// ohne Neustart; Linien ↑ startet die Suche neu (der Worker übernimmt Zeilen erst ab der erreichten
    /// Tiefe — das alte Ergebnis bleibt bis dahin sichtbar). null = nicht vorhanden/nicht eigener.
    /// <para>Rechnet der Auftrag auf FREMDER Rechenzeit (<see cref="AnalysisJob.EngineOwnerUserId"/> gesetzt:
    /// Punktepartie, „Partie analysieren", Vertiefung auf der Haus-Engine), darf nur ein Admin Tiefe, Linien und
    /// Engine ändern — derselbe Riegel wie <c>GameAnalysisController.Create</c>. Sonst wäre dieser Endpunkt der
    /// Umweg: Tiefe 60 auf jeden wartenden Auftrag einer Partie. Titel, Neustart und Löschen bleiben erlaubt.</para>
    /// </summary>
    public async Task<AnalysisJobDto?> UpdateAsync(int userId, int id, UpdateAnalysisJobRequest req, bool isAdmin = false,
        CancellationToken ct = default)
    {
        var job = await _db.AnalysisJobs.FirstOrDefaultAsync(j => j.Id == id && j.UserId == userId, ct);
        if (job is null) return null;
        if (req.TargetDepth is int d && (d < 1 || d > MaxDepth)) throw new ArgumentException($"Depth must be 1..{MaxDepth}");
        if (req.MultiPv is int m && (m < 1 || m > MaxMultiPv)) throw new ArgumentException($"Lines must be 1..{MaxMultiPv}");
        if (req.Title is { Length: > 200 }) throw new ArgumentException("Title too long");
        if (req.EngineId is { Length: > 64 }) throw new ArgumentException("Invalid engine id");
        // Unveränderte Werte sind keine Änderung: die Auftragsseite schickt Tiefe/Linien/Engine immer mit.
        if (job.EngineOwnerUserId is not null && !isAdmin
            && ((req.TargetDepth is int td && td != job.TargetDepth)
                || (req.MultiPv is int mp && mp != job.MultiPv)
                || (!string.IsNullOrWhiteSpace(req.EngineId) && req.EngineId.Trim() != job.EngineId)))
            throw new ArgumentException("Depth, lines and engine of a house-engine job can only be changed by an admin");

        var restart = false;
        if (!string.IsNullOrWhiteSpace(req.EngineId) && req.EngineId.Trim() != job.EngineId)
        {
            // Nur eine Engine des Engine-Besitzers (A4-003) — eine fremde Kennung scheiterte sonst erst im Worker.
            await VerifyOwnersEngineAsync(job.EngineOwnerUserId ?? userId, req.EngineId.Trim(), ct);
            // Andere Engine = anderer Prozess mit eigener (kalter) Hashtabelle: der laufende Stream gehört
            // der alten Engine und muss weg. Ergebnis/ReachedDepth bleiben — die neue setzt dort an.
            job.EngineId = req.EngineId.Trim();
            job.EngineChosen = true;
            restart = true;
        }
        if (req.Title is not null) job.Title = string.IsNullOrWhiteSpace(req.Title) ? null : req.Title.Trim();

        if (req.MultiPv is int multiPv && multiPv != job.MultiPv)
        {
            if (multiPv < job.MultiPv)
            {
                // Weniger Linien: die gespeicherten Top-k bleiben exakte Bewertungen — nur kürzen.
                job.ResultJson = TruncatePvs(job.ResultJson, multiPv);
                job.EvalText = EvalTextOf(job.ResultJson);
            }
            else
            {
                // Mehr Linien: die zusätzlichen hatte die Engine nie exakt bewertet → Suche neu, ab Tiefe 0;
                // ReachedDepth/ResultJson bleiben als Anzeige, bis die neue Suche sie überholt.
                restart = true;
            }
            job.MultiPv = multiPv;
        }
        if (req.TargetDepth is int target) job.TargetDepth = target;

        if (restart)
        {
            // Ein Neustart, dessen Zieltiefe UNTER dem Erreichten liegt, könnte die alte Anzeige nie überholen
            // (der Worker übernimmt nur Zeilen ab ReachedDepth) — die Engine-Zeit wäre verschenkt.
            job.TargetDepth = Math.Max(job.TargetDepth, job.ReachedDepth);
            _control?.Interrupt(job.Id);
            job.Status = AnalysisJobStatus.Queued;
            job.FruitlessAttempts = 0;
            job.FinishedAt = null;
        }
        else if (job.TargetNodes is null && job.ReachedDepth >= job.TargetDepth)
        {
            if (job.Status is AnalysisJobStatus.Queued or AnalysisJobStatus.Paused or AnalysisJobStatus.Running)
            {
                if (job.Status == AnalysisJobStatus.Running) _control?.Interrupt(job.Id);
                job.Status = AnalysisJobStatus.Done;
                job.FinishedAt ??= DateTime.UtcNow;
            }
        }
        else if (job.TargetNodes is null && job.Status is AnalysisJobStatus.Done or AnalysisJobStatus.Failed)
        {
            // Zieltiefe erhöht → weiterrechnen. Auch aus Failed heraus (Engine war weg, Token neu hinterlegt,
            // Stellung deterministisch beendet): dieselbe Regel für beide Endzustände, sonst wäre „Tiefe ↑"
            // je nach Vorgeschichte mal wirksam und mal nicht. Der Fehlversuchs-Zähler beginnt von vorn.
            job.Status = AnalysisJobStatus.Queued;
            job.FruitlessAttempts = 0;
            job.LastError = null;
            job.FinishedAt = null;
        }
        job.UpdatedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync(ct);
        return ToDto(job);
    }

    /// <summary>Auftrag neu anstoßen: zurück in die Queue, Fehlversuchs-Zähler und Backoff gelöscht, ein
    /// laufender Lauf abgebrochen. Das ERGEBNIS bleibt erhalten — der Lauf setzt ab der erreichten Tiefe fort
    /// (wer wirklich bei null beginnen will, löscht den Auftrag und legt ihn neu an). Bereits fertige Aufträge
    /// (Ziel erreicht) bleiben fertig: sie hätten nichts zu rechnen.</summary>
    public async Task<AnalysisJobDto?> RestartAsync(int userId, int id, CancellationToken ct = default)
    {
        var job = await _db.AnalysisJobs.FirstOrDefaultAsync(j => j.Id == id && j.UserId == userId, ct);
        if (job is null) return null;
        // Knotenauftrag: fertig ist, was Status Done trägt (die Tiefe sagt dort nichts).
        if (job.TargetNodes is null ? job.ReachedDepth < job.TargetDepth : job.Status != AnalysisJobStatus.Done)
        {
            _control?.Interrupt(job.Id);
            job.Status = AnalysisJobStatus.Queued;
            job.FruitlessAttempts = 0;
            job.LastError = null;
            job.NextAttemptAt = null;
            job.FinishedAt = null;
            job.UpdatedAt = DateTime.UtcNow;
            await _db.SaveChangesAsync(ct);
        }
        return ToDto(job);
    }

    /// <summary>Einen laufenden Auftrag anhalten; entfernen muss ihn der Aufrufer selbst (die Vertiefung nach ihrer
    /// Zeitgrenze, 0.647.0). Ohne Worker (Tests, Werkzeuge) passiert nichts.</summary>
    public void Interrupt(int jobId) => _control?.Interrupt(jobId);

    public async Task<bool> DeleteAsync(int userId, int id, CancellationToken ct = default)
    {
        var job = await _db.AnalysisJobs.FirstOrDefaultAsync(j => j.Id == id && j.UserId == userId, ct);
        if (job is null) return false;
        _control?.Interrupt(job.Id);
        _db.AnalysisJobs.Remove(job);
        await _db.SaveChangesAsync(ct);
        return true;
    }

    /// <summary>Nächster laufbereiter Auftrag eines Users: bevorzugt der ZULETZT gelaufene (warme
    /// Hashtabelle — typisch „weiter bis Tiefe 50" direkt nach Abschluss), sonst der älteste. Aufträge
    /// mit Backoff (<see cref="AnalysisJob.NextAttemptAt"/> in der Zukunft) werden übersprungen.</summary>
    /// <summary>Nächster laufbereiter Auftrag AUF DIESER ENGINE: bevorzugt der zuletzt dort gelaufene (warme
    /// Hashtabelle — typisch „weiter bis Tiefe 50" direkt nach Abschluss), sonst der älteste. Die Engine ist die
    /// knappe Ressource (ein Stockfish-Prozess = eine Suche), nicht der Nutzer: Aufträge auf VERSCHIEDENEN
    /// Engines laufen deshalb parallel.</summary>
    public async Task<AnalysisJob?> PickNextForEngineAsync(string engineId, DateTime now, CancellationToken ct = default)
    {
        var runnable = _db.AnalysisJobs
            .Where(j => j.EngineId == engineId
                && (j.Status == AnalysisJobStatus.Queued || j.Status == AnalysisJobStatus.Paused)
                && (j.NextAttemptAt == null || j.NextAttemptAt <= now));
        // Strenge Rangfolge (0.918.0, JobPriority): interaktiv, wartet jemand, neue Vereinspartien, alte
        // Vereinspartien, Liga, Meisterpartien. Darunter wie bisher: Hintergrund nach normal (0.523.0), Stapel nach
        // eigener Vertiefung (0.817.1), dann der älteste.
        // Kein Reihum über Nutzer innerhalb einer Stufe (R4-002, Produktentscheidung offen): FIFO nach CreatedAt. Gebremst
        // wird nur über die Zuführung — je Nutzer eine Partie zur Zeit (GameAnalysisTurns), je Partie höchstens
        // MaxOpenJobsPerGame offen, MaxOpenJobsPerUser je Konto (Admins ohne); ein Tagesdeckel für fremde Rechenzeit fehlt.
        // Nur die Spitze holen, nur ihre Sortierschlüssel (R1-012/R4-008): früher kamen ALLE laufbereiten Aufträge der
        // Engine samt Fen/ResultJson je Worker-Takt als Entitäten, um einen zu nehmen. Index (EngineId, Status, Priority, …).
        var head = await runnable
            .OrderBy(j => j.Priority).ThenBy(j => j.Background).ThenBy(j => j.Batch).ThenBy(j => j.CreatedAt)
            .Select(j => new { j.Id, j.Priority, j.Background, j.Batch })
            .FirstOrDefaultAsync(ct);
        if (head is null) return null;

        var lastRunId = await _db.AnalysisJobs
            .Where(j => j.EngineId == engineId && j.LastRunAt != null)
            .OrderByDescending(j => j.LastRunAt)
            .Select(j => (int?)j.Id)
            .FirstOrDefaultAsync(ct);
        // Die warme Hashtabelle zaehlt nur innerhalb derselben Stufe: ein Hintergrundauftrag darf sich nicht ueber
        // die Treppe „zuletzt gelaufen" vor einen normalen draengen.
        var pick = head.Id;
        if (lastRunId is { } last && last != head.Id && await runnable.AnyAsync(j => j.Id == last
                && j.Priority == head.Priority && j.Background == head.Background && j.Batch == head.Batch, ct))
            pick = last;
        return await _db.AnalysisJobs.FirstOrDefaultAsync(j => j.Id == pick, ct);
    }

    /// <summary>Alle Engines mit laufbereiten Aufträgen (für den Worker-Tick).</summary>
    public Task<List<string>> EnginesWithRunnableJobsAsync(DateTime now, CancellationToken ct = default)
        => _db.AnalysisJobs
            .Where(j => (j.Status == AnalysisJobStatus.Queued || j.Status == AnalysisJobStatus.Paused)
                && (j.NextAttemptAt == null || j.NextAttemptAt <= now))
            .Select(j => j.EngineId).Distinct().ToListAsync(ct);

    /// <summary>Beim API-Start: was noch „läuft", läuft nicht mehr — auf Paused, damit es wieder aufgenommen wird.</summary>
    public async Task<int> ResetInterruptedAsync(CancellationToken ct = default)
    {
        var running = await _db.AnalysisJobs.Where(j => j.Status == AnalysisJobStatus.Running).ToListAsync(ct);
        foreach (var j in running) { j.Status = AnalysisJobStatus.Paused; j.UpdatedAt = DateTime.UtcNow; }
        if (running.Count > 0) await _db.SaveChangesAsync(ct);
        return running.Count;
    }

    /// <summary>Gespeicherte Ergebnis-Zeile auf die ersten <paramref name="multiPv"/> Linien kürzen.
    /// Unlesbares JSON bleibt unverändert (der Worker ersetzt es mit der nächsten Zeile).</summary>
    public static string? TruncatePvs(string? resultJson, int multiPv)
    {
        if (string.IsNullOrEmpty(resultJson)) return resultJson;
        try
        {
            var node = JsonNode.Parse(resultJson);
            if (node is JsonObject obj && obj["pvs"] is JsonArray pvs && pvs.Count > multiPv)
            {
                while (pvs.Count > multiPv) pvs.RemoveAt(pvs.Count - 1);
                return obj.ToJsonString();
            }
            return resultJson;
        }
        catch (JsonException) { return resultJson; }
    }

    /// <summary>Legale Stellung? Die Engine bräuchte sonst gar nicht anzutreten (Gera.Chess wirft).</summary>
    public static bool IsLegalFen(string fen)
    {
        try { ChessBoard.LoadFromFen(fen); return true; }
        catch { return false; }
    }

    public static AnalysisJobDto ToDto(AnalysisJob j) => ToDto(j, null);

    public static AnalysisJobDto ToDto(AnalysisJob j, AnalysisJobHiddenDto? hidden) => new(
        j.Id, j.Fen, j.Title, j.EngineId, j.TargetDepth, j.MultiPv, j.Status.ToString().ToLowerInvariant(),
        j.ReachedDepth, j.ResultJson, j.SecondsSpent, j.LastError, j.CreatedAt, j.UpdatedAt, j.LastRunAt, j.FinishedAt,
        j.EvalText, j.CurrentDepth, j.CurrentNps, HouseEngine: j.EngineOwnerUserId is not null, TargetNodes: j.TargetNodes,
        Hidden: hidden);
}
