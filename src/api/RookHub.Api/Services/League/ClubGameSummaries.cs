using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;

namespace RookHub.Api.Services.League;

/// <summary>Was die Partieseite über die Zusammenfassung wissen muss. <c>Status</c> = <c>none</c> | <c>requested</c> |
/// <c>running</c> | <c>done</c> | <c>failed</c>; <c>Markdown</c> ist auch während einer neuen Anforderung die letzte fertige
/// Fassung. <c>Stale</c> = die Partie wurde nach dem Schreiben korrigiert.</summary>
/// <para>Sprachen (1.150.0, <see cref="SummaryLanguages"/>): <c>Lang</c> = Sprache des gezeigten Texts bzw. Stands, <c>Languages</c> = alle
/// Sprachen mit fertigem Text, <c>Translation</c> = die Fassung in der Sprache des Lesers, solange sie unterwegs (oder gescheitert) ist.</para></summary>
public sealed record ClubGameSummaryDto(string Status, string? Markdown, DateTime? DoneAt, DateTime? RequestedAt, bool Stale,
    string? Model, string? Error, ClubGameSummaryReadiness? Readiness = null, int? RunningSeconds = null,
    string? Lang = null, IReadOnlyList<string>? Languages = null, SummaryTranslationDto? Translation = null)
{
    /// <summary>Der rote Faden (Wunsch 2026-11-25: „ganz oben toll"), aus <see cref="Markdown"/> gezogen (<see cref="SummaryRedThread"/>) —
    /// bei Teilen-Links aus dem schon gefilterten Text. Die Seite stellt ihn nach oben und lässt ihn an der alten Stelle weg.</summary>
    public string? RedThread => SummaryRedThread.Extract(Markdown);
}

/// <summary>Was die Hintergrund-Rechnung schon hat (0.914.0, Wunsch 2026-11-08: „wenn die Backgrounddinger noch nicht fertig
/// sind, darauf hinweisen — die Summary kommt erst, wenn die durch sind"). <c>Ready</c> = Claude darf schreiben: Analyse fertig,
/// Vertiefung fertig (falls vorgesehen) und jeder Fehler-Vergleich gerechnet (falls eingeschaltet).
/// <c>RefinedPositions/TotalPositions</c> zählen nur bei vorgesehener Vertiefung; <c>ComparisonsTotal</c> ist 0, solange die
/// Vergleiche noch nicht angelegt sind (<c>ComparisonsPlanned</c> = false).</summary>
public sealed record ClubGameSummaryReadiness(bool Ready, bool HasAnalysis, bool AnalysisDone, bool Refining,
    int RefinedPositions, int TotalPositions, bool ComparisonsPlanned, int ComparisonsDone, int ComparisonsTotal,
    int AnalyzedPositions = 0);

/// <summary>Ein offener Auftrag für den Watcher: Partie und Verein (für <c>?club=</c> an den Lese-Wegen der Partie). <c>Lang</c> =
/// Zielsprache (1.150.0); <c>SourceLang</c> = Sprache eines fertigen, aktuellen Texts derselben Partie, den der Watcher übersetzen darf
/// (<c>GET …/{id}/text?lang=</c>) — <c>null</c> = neu schreiben (auch beim Neu-Anfordern einer Fassung, die schon Text hat).</summary>
public sealed record ClubGameSummaryJob(int ClubGameId, int ClubId, DateTime RequestedAt, int? RequestedByUserId, string Lang = "de",
    string? SourceLang = null);

/// <summary>
/// Partie-Zusammenfassungen durch Claude (0.913.0, <see cref="ClubGameSummary"/>). Anfordern darf ein Admin (jede Sprache, auch
/// neu); wer die Partie sieht, darf seit 1.150.0 eine Fassung in einer weiteren Sprache anfordern, sobald es einen fertigen Text gibt
/// (<see cref="DefaultDailyTranslationsPerUser"/> je Konto und UTC-Tag). Abgeholt und geschrieben wird außerhalb des Servers
/// (Formular-Watcher mit Claude, ohne API-Schlüssel), über die Admin-Warteschlange <c>api/admin/club-game-summaries</c>.
/// </summary>
public sealed class ClubGameSummaries(AppDbContext db, TimeProvider? clock = null, Microsoft.Extensions.Configuration.IConfiguration? config = null)
{
    private bool ComparisonsEnabled => config?.GetValue<bool?>("ClubMistakeComparisons:Enabled") ?? true;

    /// <summary>So viele Fassungen in weiteren Sprachen darf ein Nicht-Admin je UTC-Tag anfordern (<c>ClubGameSummaries:DailyTranslationsPerUser</c>).</summary>
    public const int DefaultDailyTranslationsPerUser = 3;
    private int DailyTranslationsPerUser => Math.Max(0, config?.GetValue<int?>("ClubGameSummaries:DailyTranslationsPerUser") ?? DefaultDailyTranslationsPerUser);

    private static bool Open(ClubGameSummaryStatus s) => s is ClubGameSummaryStatus.Requested or ClubGameSummaryStatus.Running;

    /// <summary>
    /// Ist die Hintergrund-Rechnung der Partie durch? Hauptanalyse (Origin Club, ohne EngineId, die jüngste) fertig, ihre
    /// Vertiefung fertig und — wenn die Fehler-Vergleiche eingeschaltet sind — alle angelegt und gerechnet (fertig oder
    /// gescheitert). Eine gescheiterte Analyse zählt als fertig: dann schreibt Claude ohne (oder meldet fail).
    /// </summary>
    public async Task<ClubGameSummaryReadiness> ReadinessAsync(int clubGameId, CancellationToken ct = default)
    {
        var id = await db.GameAnalyses.AsNoTracking()
            .Where(x => x.LeagueClubGameId == clubGameId && x.Origin == GameAnalysisOrigin.Club && x.EngineId == null)
            .OrderByDescending(x => x.Id).Select(x => (int?)x.Id).FirstOrDefaultAsync(ct);
        return id is int analysisId ? await ReadinessOfAnalysisAsync(analysisId, ct) : NoAnalysis;
    }

    /// <summary>Stand, solange es noch keine Analyse gibt.</summary>
    public static readonly ClubGameSummaryReadiness NoAnalysis = new(false, false, false, false, 0, 0, false, 0, 0);

    /// <summary>Der Stand einer bestimmten Analyse (0.923.0: auch für eigene Partien, <see cref="Games.OwnGameSummaries"/>).</summary>
    public async Task<ClubGameSummaryReadiness> ReadinessOfAnalysisAsync(int analysisId, CancellationToken ct = default)
    {
        var a = await db.GameAnalyses.AsNoTracking().Where(x => x.Id == analysisId)
            .Select(x => new { x.Id, x.Status, x.RefineDepth, x.RefinedAt, x.MistakeComparisonsAt })
            .FirstOrDefaultAsync(ct);
        if (a is null) return NoAnalysis;
        var failed = a.Status == GameAnalysisStatus.Failed;
        var done = a.Status == GameAnalysisStatus.Done || failed;
        var refining = !failed && a.RefineDepth != null && a.RefinedAt == null;
        int refined = 0, total = 0, analyzed = 0;
        if (!failed && (!done || a.RefineDepth != null))
        {
            // Ohne die Endstellung (kein Zug, wird nicht vertieft) — sonst stand dort 69/70, während die Analyse 69/69 meldet.
            // 0.919.3 (Wunsch 09.11.: „zeig mir den Fortschritt, x/x tief/schnell“): auch der schnelle Durchgang zählt mit.
            var positions = db.GameAnalysisPositions.AsNoTracking().Where(p => p.GameAnalysisId == a.Id && p.GameMoveUci != "");
            total = await positions.CountAsync(ct);
            analyzed = done ? total : await positions.CountAsync(p => p.AnalyzedAt != null, ct);
            if (a.RefineDepth != null) refined = await positions.CountAsync(p => p.Refined, ct);
        }
        var planned = a.MistakeComparisonsAt != null;
        int cDone = 0, cTotal = 0;
        if (planned)
        {
            var cs = await db.MoveComparisons.AsNoTracking().Where(c => c.GameAnalysisId == a.Id && c.Ply != null)
                .Select(c => c.Status).ToListAsync(ct);
            cTotal = cs.Count;
            cDone = cs.Count(st => st == MoveComparisonStatus.Done || st == MoveComparisonStatus.Failed);
        }
        var comparisonsReady = failed || !ComparisonsEnabled || (planned && cDone == cTotal);
        return new(done && !refining && comparisonsReady, true, done, refining, refined, total, planned, cDone, cTotal, analyzed);
    }

    /// <summary>So lange darf ein Auftrag „läuft" stehen; danach gilt der Watcher als abgestürzt und die Warteschlange gibt ihn
    /// wieder her.</summary>
    public static readonly TimeSpan StaleRunning = TimeSpan.FromMinutes(90);

    /// <summary>Höchstlänge des abgelieferten Texts (Zeichen) — ein Schutz gegen Ausreißer, keine Stilvorgabe.</summary>
    public const int MaxMarkdown = 200_000;

    private DateTime Now => (clock ?? TimeProvider.System).GetUtcNow().UtcDateTime;

    internal static string StatusOf(ClubGameSummaryStatus s) => s switch
    {
        ClubGameSummaryStatus.Requested => "requested",
        ClubGameSummaryStatus.Running => "running",
        ClubGameSummaryStatus.Done => "done",
        _ => "failed",
    };

    /// <summary>Stand für eine Partie DIESES Vereins in der Sprache <paramref name="lang"/> (1.150.0; fehlt sie, die beste andere
    /// Fassung nach <see cref="SummaryLanguages.Pick{T}"/>, ohne Angabe Deutsch); <c>null</c> = Partie unbekannt oder fremd.</summary>
    public async Task<ClubGameSummaryDto?> GetAsync(LeagueClub club, int clubGameId, string? lang = null, CancellationToken ct = default)
    {
        var hash = await db.LeagueClubGames.AsNoTracking().Where(g => g.Id == clubGameId && g.ClubId == club.Id)
            .Select(g => new { g.MovesHash }).FirstOrDefaultAsync(ct);
        if (hash is null) return null;
        var rows = await db.ClubGameSummaries.AsNoTracking().Where(x => x.ClubGameId == clubGameId).ToListAsync(ct);
        var want = SummaryLanguages.Normalize(lang) ?? SummaryLanguages.Default;
        var (s, tr) = PickOf(rows, want);
        if (s is null) return new ClubGameSummaryDto("none", null, null, null, false, null, null, Languages: []);
        var readiness = Open(s.Status) ? await ReadinessAsync(clubGameId, ct) : null;
        return new ClubGameSummaryDto(StatusOf(s.Status), s.Markdown, s.DoneAt, s.RequestedAt,
            s.Markdown != null && s.MovesHash != null && s.MovesHash != hash.MovesHash, s.Model,
            s.Status == ClubGameSummaryStatus.Failed ? s.Error : null,
            readiness,
            ElapsedSecondsOf(s.Status, s.RequestedAt, s.StartedAt, Now, readiness?.Ready == true),
            s.Lang, SummaryLanguages.WithText(rows, r => r.Lang, r => r.Markdown != null),
            tr is null ? null : TranslationOf(tr.Lang, tr.Status, tr.RequestedAt, tr.StartedAt, tr.Error, Now));
    }

    internal static (ClubGameSummary? Main, ClubGameSummary? Translation) PickOf(IReadOnlyCollection<ClubGameSummary> rows, string want) =>
        SummaryLanguages.Pick(rows, want, r => r.Lang, r => r.Markdown != null, r => Open(r.Status), r => r.DoneAt);

    /// <summary>Stand der Fassung in der Sprache des Lesers, solange sie nicht die gezeigte ist (wartet nicht auf die Hintergrund-
    /// Rechnung: übersetzt wird ein vorhandener Text, darum zählt die Zeit erst ab dem Start beim Watcher).</summary>
    internal static SummaryTranslationDto TranslationOf(string lang, ClubGameSummaryStatus status, DateTime requestedAt, DateTime? startedAt,
        string? error, DateTime now) =>
        new(lang, StatusOf(status), requestedAt, ElapsedSecondsOf(status, requestedAt, startedAt, now, ready: true),
            status == ClubGameSummaryStatus.Failed ? error : null);

    /// <summary>Wert für <c>RunningSeconds</c> im Stand (Zähler auf der Seite, 0.926.1; das JSON-Feld behält seinen Namen).
    /// Solange die Hintergrund-Rechnung läuft: die Sekunden seit <paramref name="requestedAt"/> (0.933.1). Ist sie durch, wartet
    /// der Auftrag nur noch auf den Watcher: <c>null</c>, also kein Zähler — die Rechenzeit soll nicht weiterlaufen, und einen
    /// Zeitpunkt „Rechnung fertig“ gibt es nicht. Beim Schreiben (beim LLM): die Sekunden seit <paramref name="startedAt"/>, die
    /// Zeit beginnt also bei 0 (Wunsch 2026-11-09). Vom Server gerechnet, damit Zeitzone und Uhr des Browsers keine Rolle spielen.
    /// <c>null</c>, wenn nichts offen ist.</summary>
    internal static int? ElapsedSecondsOf(ClubGameSummaryStatus status, DateTime requestedAt, DateTime? startedAt, DateTime now, bool ready)
    {
        DateTime? since = status switch
        {
            ClubGameSummaryStatus.Requested when !ready => requestedAt,
            ClubGameSummaryStatus.Running => startedAt,
            _ => null,
        };
        return since is { } t ? Math.Max(0, (int)(now - t).TotalSeconds) : null;
    }

    public enum RequestError { None, NotFound, Forbidden, QuotaExceeded }

    /// <summary>Fassungen in weiteren Sprachen, die <paramref name="userId"/> heute noch anfordern darf (gezählt: Zeilen, die er
    /// heute angefordert hat und die nicht automatisch entstanden).</summary>
    private async Task<int> TranslationsLeftAsync(int userId, CancellationToken ct)
    {
        var start = Now.Date;
        var used = await db.ClubGameSummaries.CountAsync(s => s.RequestedByUserId == userId && s.RequestedAt >= start && s.AutoRequestedAt == null, ct);
        return Math.Max(0, DailyTranslationsPerUser - used);
    }

    /// <summary>
    /// Anfordern bzw. neu anfordern in der Sprache <paramref name="lang"/> (ohne Angabe Deutsch). Admin: jederzeit, auch neu nach
    /// Fehler oder wenn schon fertig; läuft gerade einer, bleibt es dabei. Andere (1.150.0): nur eine Sprache, in der es noch keinen Text
    /// gibt, und nur, wenn es in einer anderen Sprache einen gibt (der Watcher übersetzt ihn) — sonst <see cref="RequestError.Forbidden"/>;
    /// steht die Fassung schon da oder ist unterwegs, kommt nur der Stand zurück (kostet nichts); Tagesdeckel
    /// <see cref="DefaultDailyTranslationsPerUser"/> → <see cref="RequestError.QuotaExceeded"/>.
    /// </summary>
    public async Task<(ClubGameSummaryDto? Dto, RequestError Error)> RequestAsync(LeagueClub club, int clubGameId, int userId,
        string? lang = null, bool isAdmin = true, CancellationToken ct = default)
    {
        if (!await db.LeagueClubGames.AnyAsync(g => g.Id == clubGameId && g.ClubId == club.Id, ct)) return (null, RequestError.NotFound);
        var want = SummaryLanguages.Normalize(lang) ?? SummaryLanguages.Default;
        if (isAdmin) return await RequestCoreAsync(club, clubGameId, userId, want, isAdmin, ct);
        await MemberRequests.WaitAsync(ct);
        try { return await RequestCoreAsync(club, clubGameId, userId, want, isAdmin, ct); }
        finally { MemberRequests.Release(); }
    }

    /// <summary>Zählen und Anlegen einer Anforderung mit Tagesdeckel laufen nacheinander — gleichzeitige Anforderungen sehen
    /// einander (die API läuft als EINE Instanz, wie bei den Einlesungen ohne Konto).</summary>
    private static readonly SemaphoreSlim MemberRequests = new(1, 1);

    private async Task<(ClubGameSummaryDto? Dto, RequestError Error)> RequestCoreAsync(LeagueClub club, int clubGameId, int userId,
        string want, bool isAdmin, CancellationToken ct)
    {
        var rows = await db.ClubGameSummaries.Where(x => x.ClubGameId == clubGameId).ToListAsync(ct);
        var s = rows.FirstOrDefault(r => r.Lang == want);
        if (!isAdmin)
        {
            if (s is not null && (s.Markdown != null || Open(s.Status))) return (await GetAsync(club, clubGameId, want, ct), RequestError.None);
            if (!rows.Any(r => r.Lang != want && r.Markdown != null)) return (null, RequestError.Forbidden);
            if (await TranslationsLeftAsync(userId, ct) == 0) return (null, RequestError.QuotaExceeded);
        }
        if (s is null)
        {
            s = new ClubGameSummary { ClubGameId = clubGameId, Lang = want };
            db.ClubGameSummaries.Add(s);
        }
        if (s.Status != ClubGameSummaryStatus.Running || s.StartedAt < Now - StaleRunning)
        {
            s.Status = ClubGameSummaryStatus.Requested;
            s.RequestedAt = Now;
            s.RequestedByUserId = userId;
            s.StartedAt = null;
            if (s.Error != MovesChangedError) s.Error = null;       // die Marke fällt erst mit dem nächsten Start
        }
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateException) when (s.Id == 0)
        {
            // Zwei gleichzeitige Anforderungen derselben Sprache: die andere hat die Zeile schon angelegt (eindeutig je Partie+Sprache).
            db.Entry(s).State = EntityState.Detached;
        }
        return (await GetAsync(club, clubGameId, want, ct), RequestError.None);
    }

    /// <summary>Offene Aufträge, älteste zuerst: angefordert, oder „läuft" länger als <see cref="StaleRunning"/> — nur die,
    /// deren Hintergrund-Rechnung durch ist (<see cref="ReadinessAsync"/>); die anderen warten still weiter.</summary>
    /// Eine Übersetzung (<see cref="ClubGameSummaryJob.SourceLang"/>) wartet nicht auf die Rechnung: es gibt schon einen fertigen Text.
    public async Task<List<ClubGameSummaryJob>> QueueAsync(CancellationToken ct = default)
    {
        var ready = new List<ClubGameSummaryJob>();
        foreach (var job in await OpenAsync(ct))
            if (job.SourceLang != null || (await ReadinessAsync(job.ClubGameId, ct)).Ready) ready.Add(job);
        return ready;
    }

    private async Task<List<ClubGameSummaryJob>> OpenAsync(CancellationToken ct)
    {
        var cutoff = Now - StaleRunning;
        var open = await (from s in db.ClubGameSummaries.AsNoTracking()
                          join g in db.LeagueClubGames.IgnoreQueryFilters().AsNoTracking() on s.ClubGameId equals g.Id
                          where s.Status == ClubGameSummaryStatus.Requested
                              || (s.Status == ClubGameSummaryStatus.Running && s.StartedAt < cutoff)
                          orderby s.RequestedAt
                          select new { s.ClubGameId, g.ClubId, s.RequestedAt, s.RequestedByUserId, s.Lang, OwnText = s.Markdown != null, g.MovesHash })
            .ToListAsync(ct);
        if (open.Count == 0) return [];
        var ids = open.Select(o => o.ClubGameId).Distinct().ToList();
        var texts = await db.ClubGameSummaries.AsNoTracking().Where(s => ids.Contains(s.ClubGameId) && s.Markdown != null)
            .Select(s => new { s.ClubGameId, s.Lang, s.MovesHash, s.DoneAt }).ToListAsync(ct);
        return open.Select(o => new ClubGameSummaryJob(o.ClubGameId, o.ClubId, o.RequestedAt, o.RequestedByUserId, o.Lang,
                o.OwnText ? null : SourceOf(texts.Where(t => t.ClubGameId == o.ClubGameId && t.Lang != o.Lang && t.MovesHash == o.MovesHash)
                    .Select(t => (t.Lang, t.DoneAt)))))
            .ToList();
    }

    /// <summary>Die Sprache, aus der übersetzt wird: Deutsch, sonst die jüngste Fassung; <c>null</c> = keine.</summary>
    internal static string? SourceOf(IEnumerable<(string Lang, DateTime? DoneAt)> candidates) =>
        candidates.OrderBy(c => c.Lang == SummaryLanguages.Default ? 0 : 1).ThenByDescending(c => c.DoneAt).Select(c => c.Lang).FirstOrDefault();

    /// <summary>Der fertige Text der Partie in <paramref name="lang"/> für den Watcher (Quelle einer Übersetzung); <c>null</c> = keiner.</summary>
    public async Task<string?> TextAsync(int clubGameId, string lang, CancellationToken ct = default) =>
        await db.ClubGameSummaries.AsNoTracking().Where(s => s.ClubGameId == clubGameId && s.Lang == lang && s.Markdown != null)
            .Select(s => s.Markdown).FirstOrDefaultAsync(ct);

    public enum Outcome { Ok, NotFound, Conflict, Invalid }

    /// <summary>Marke in <see cref="ClubGameSummary.Error"/> eines angeforderten Auftrags: die Züge der Partie wurden geändert, während
    /// er lief. Bis zum nächsten <see cref="StartAsync"/> nimmt der Auftrag weder Text noch Fehlschlag an — beides käme vom Lauf über
    /// die alte Zugfolge (<see cref="FromOldMovesAsync"/>).</summary>
    public const string MovesChangedError = "movesChanged";

    /// <summary>Die Züge der Partie haben sich geändert (<see cref="ClubGameWriter"/>): laufende Aufträge stehen wieder an und werden
    /// über die neuen Züge geschrieben. Speichert nicht selbst.</summary>
    internal static async Task MovesChangedAsync(AppDbContext db, int clubGameId, CancellationToken ct)
    {
        foreach (var s in await db.ClubGameSummaries.Where(x => x.ClubGameId == clubGameId && x.Status == ClubGameSummaryStatus.Running).ToListAsync(ct))
        {
            s.Status = ClubGameSummaryStatus.Requested;
            s.StartedAt = null;
            s.Error = MovesChangedError;
        }
    }

    /// <summary>Zug-Stand der Partie (<see cref="LeagueClubGame.MovesHash"/>); <c>null</c> = Partie unbekannt.</summary>
    public Task<string?> MovesHashAsync(int clubGameId, CancellationToken ct = default) =>
        db.LeagueClubGames.IgnoreQueryFilters().AsNoTracking().Where(g => g.Id == clubGameId).Select(g => (string?)g.MovesHash).FirstOrDefaultAsync(ct);

    /// <summary>Kommt eine Meldung des Watchers von einem Lauf über eine frühere Zugfolge? Schickt er den Zug-Stand aus <c>start</c> mit
    /// (<paramref name="runHash"/>), entscheidet der. Ohne ihn: ein laufender Auftrag darf abliefern, sonst nicht, solange die Partie
    /// auf einen Neustart wartet (<see cref="MovesChangedError"/>) — auch eine mitgelieferte zweite Sprache stammt aus dem alten Lauf.</summary>
    private async Task<bool> FromOldMovesAsync(int clubGameId, ClubGameSummary? row, string? runHash, string? movesHash, CancellationToken ct)
    {
        if (!string.IsNullOrWhiteSpace(runHash)) return runHash.Trim() != movesHash;
        return row?.Status != ClubGameSummaryStatus.Running && await db.ClubGameSummaries.AnyAsync(x => x.ClubGameId == clubGameId
            && x.Status == ClubGameSummaryStatus.Requested && x.Error == MovesChangedError, ct);
    }

    /// <summary>Der Watcher übernimmt den Auftrag (Sprache <paramref name="lang"/>, ohne Angabe Deutsch — Watcher vor 1.150.0).
    /// <see cref="Outcome.Conflict"/>, wenn er nicht (mehr) offen ist.</summary>
    public async Task<Outcome> StartAsync(int clubGameId, string lang = SummaryLanguages.Default, CancellationToken ct = default)
    {
        var s = await db.ClubGameSummaries.FirstOrDefaultAsync(x => x.ClubGameId == clubGameId && x.Lang == lang, ct);
        if (s is null) return Outcome.NotFound;
        var open = s.Status == ClubGameSummaryStatus.Requested
            || (s.Status == ClubGameSummaryStatus.Running && s.StartedAt < Now - StaleRunning);
        if (!open) return Outcome.Conflict;
        var job = (await OpenAsync(ct)).FirstOrDefault(j => j.ClubGameId == clubGameId && j.Lang == lang);
        if (job?.SourceLang is null && !(await ReadinessAsync(clubGameId, ct)).Ready) return Outcome.Conflict;
        s.Status = ClubGameSummaryStatus.Running;
        s.StartedAt = Now;
        s.Error = null;
        await db.SaveChangesAsync(ct);
        return Outcome.Ok;
    }

    /// <summary>Den fertigen Text abliefern. Geht auch ohne vorheriges <see cref="StartAsync"/> (Handlauf), aber nur für eine
    /// Partie, für die es schon eine Zeile gibt (angefordert oder früher geschrieben) — eine neue legt der Watcher nicht mehr an
    /// (R4-005: eine frei gewählte Id aus einem gesteuerten Prompt schrieb sonst in eine beliebige Vereinspartie). Ausnahme (1.150.0):
    /// läuft für die Partie gerade ein Auftrag in einer anderen Sprache, darf eine fehlende Sprache dazukommen — der Watcher schreibt
    /// eine Neufassung erst deutsch (mit allen Prüfungen) und übersetzt dann; der deutsche Text wird so mitgeliefert.
    /// <see cref="Outcome.Conflict"/>, wenn die Züge während des Schreibens geändert wurden: sicher mit <paramref name="runHash"/>
    /// (Zug-Stand, den <c>start</c> geliefert hat), ohne ihn nur bis zum Neustart (<see cref="FromOldMovesAsync"/>).</summary>
    public async Task<Outcome> CompleteAsync(int clubGameId, string? markdown, string? model, string lang = SummaryLanguages.Default,
        CancellationToken ct = default, string? runHash = null)
    {
        if (string.IsNullOrWhiteSpace(markdown) || markdown.Length > MaxMarkdown) return Outcome.Invalid;
        if (await MovesHashAsync(clubGameId, ct) is not { } movesHash) return Outcome.NotFound;
        var s = await db.ClubGameSummaries.FirstOrDefaultAsync(x => x.ClubGameId == clubGameId && x.Lang == lang, ct);
        if (await FromOldMovesAsync(clubGameId, s, runHash, movesHash, ct)) return Outcome.Conflict;
        if (s is null && await db.ClubGameSummaries.AnyAsync(x => x.ClubGameId == clubGameId && x.Status == ClubGameSummaryStatus.Running, ct))
        {
            s = new ClubGameSummary { ClubGameId = clubGameId, Lang = lang, RequestedAt = Now };
            db.ClubGameSummaries.Add(s);
        }
        if (s is null) return Outcome.NotFound;
        s.Status = ClubGameSummaryStatus.Done;
        s.Markdown = markdown.Trim();
        s.MovesHash = movesHash;
        s.Model = string.IsNullOrWhiteSpace(model) ? null : model.Trim()[..Math.Min(model.Trim().Length, 60)];
        s.DoneAt = Now;
        s.Error = null;
        await db.SaveChangesAsync(ct);
        return Outcome.Ok;
    }

    /// <summary>Der Watcher meldet einen Fehlschlag; eine vorhandene ältere Fassung bleibt lesbar. <see cref="Outcome.Conflict"/> wie bei
    /// <see cref="CompleteAsync"/>: der Auftrag steht dann schon wieder an.</summary>
    public async Task<Outcome> FailAsync(int clubGameId, string? error, string lang = SummaryLanguages.Default, CancellationToken ct = default,
        string? runHash = null)
    {
        var s = await db.ClubGameSummaries.FirstOrDefaultAsync(x => x.ClubGameId == clubGameId && x.Lang == lang, ct);
        if (s is null) return Outcome.NotFound;
        if (await FromOldMovesAsync(clubGameId, s, runHash, await MovesHashAsync(clubGameId, ct), ct)) return Outcome.Conflict;
        s.Status = ClubGameSummaryStatus.Failed;
        var e = (error ?? "").Trim();
        s.Error = e.Length == 0 ? "failed" : e[..Math.Min(e.Length, 1000)];
        await db.SaveChangesAsync(ct);
        return Outcome.Ok;
    }
}
