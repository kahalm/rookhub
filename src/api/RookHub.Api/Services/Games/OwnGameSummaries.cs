using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Engines;
using RookHub.Api.DTOs.Games;
using RookHub.Api.Models;
using RookHub.Api.Services.Accounts;
using RookHub.Api.Services.Engines;
using RookHub.Api.Services.League;

namespace RookHub.Api.Services.Games;

/// <summary>Stand der Zusammenfassung einer eigenen Partie. <c>Source</c> = <c>own</c> oder <c>club</c> (die Partie ist mit einer
/// Vereinspartie verbunden und nur dort gibt es einen Text bzw. eine Anforderung). <c>QuotaLeft</c> = <c>null</c> für Admins.
/// <c>ClubGameId</c> (0.954.0) = die Vereinspartie, wenn der Stand von dort kommt UND der Nutzer sie sehen darf (Link
/// <c>/club-games/{id}/summary</c>); sonst <c>null</c>.</summary>
/// <para>Sprachen (1.150.0) wie <see cref="ClubGameSummaryDto"/>: <c>Lang</c>, <c>Languages</c> (der gezeigten Quelle) und <c>Translation</c>.</para>
public sealed record OwnGameSummaryDto(string Status, string? Markdown, DateTime? DoneAt, DateTime? RequestedAt, bool Stale,
    string? Model, string? Error, ClubGameSummaryReadiness? Readiness, string Source, int? QuotaLeft, int QuotaLimit, int? RunningSeconds = null,
    int? ClubGameId = null, string? Lang = null, IReadOnlyList<string>? Languages = null, SummaryTranslationDto? Translation = null)
{
    /// <summary>Der rote Faden (Wunsch 2026-11-25), aus <see cref="Markdown"/> gezogen (<see cref="SummaryRedThread"/>); die Seite stellt ihn nach oben.</summary>
    public string? RedThread => SummaryRedThread.Extract(Markdown);
}

/// <summary>Zusammenfassung über den Teilen-Link <c>/g/{token}</c>: nur der fertige Text, nichts zur Anforderung, zum Besitzer oder zum Kontingent.
/// <c>Lang</c> (1.150.0) = Sprache des Texts.</summary>
public sealed record SharedOwnGameSummaryDto(string Status, string? Markdown, DateTime? DoneAt, bool Stale, string? Model, string? Lang = null)
{
    /// <summary>Der rote Faden des (über den Link gezeigten) Texts, <see cref="SummaryRedThread"/>.</summary>
    public string? RedThread => SummaryRedThread.Extract(Markdown);
}

/// <summary>Offener Auftrag für den Watcher; <c>Lang</c>/<c>SourceLang</c> wie <see cref="ClubGameSummaryJob"/> (1.150.0).</summary>
public sealed record OwnGameSummaryJob(int SavedGameId, int UserId, DateTime RequestedAt, string Lang = "de", string? SourceLang = null);

/// <summary>Die Partie in der Form, die der Watcher von einer Vereinspartie kennt (<c>lib/digest.py</c>).</summary>
public sealed record OwnGameSummaryGame(int Id, string? White, string? Black, string? Result, int? WhiteElo, int? BlackElo,
    int? Year, string? Event, string? OwnSide, string Uci);

/// <summary>
/// Zusammenfassungen eigener Partien (0.923.0). Der Besitzer fordert an (<see cref="DefaultDailyPerUser"/> je Konto und UTC-Tag,
/// <c>OwnGameSummaries:DailyPerUser</c>; Admins frei), die Partie wird dabei analysiert, soweit noch nicht geschehen; Vertiefung
/// und Fehler-Vergleiche (<see cref="ClubMistakeComparisons"/>) laufen, solange die Anforderung offen ist. Geschrieben wird
/// wie bei Vereinspartien außerhalb des Servers (Watcher, <c>api/admin/own-game-summaries</c>).
/// </summary>
public sealed class OwnGameSummaries(AppDbContext db, SavedGameService games, ClubGameSummaries clubSummaries,
    MoveComparisonService comparisons, TimeProvider? clock = null, IConfiguration? config = null, PermissionResolver? permissions = null)
{
    public const int DefaultDailyPerUser = 2;
    private int DailyPerUser => Math.Max(0, config?.GetValue<int?>("OwnGameSummaries:DailyPerUser") ?? DefaultDailyPerUser);
    private DateTime Now => (clock ?? TimeProvider.System).GetUtcNow().UtcDateTime;

    public enum RequestError { None, NotFound, QuotaExceeded, AnalysisUnavailable, UnsupportedStart }
    public enum Outcome { Ok, NotFound, Conflict, Invalid }

    private static bool Open(ClubGameSummaryStatus s) => s is ClubGameSummaryStatus.Requested or ClubGameSummaryStatus.Running;

    private static string StatusOf(ClubGameSummaryStatus s) => s switch
    {
        ClubGameSummaryStatus.Requested => "requested",
        ClubGameSummaryStatus.Running => "running",
        ClubGameSummaryStatus.Done => "done",
        _ => "failed",
    };

    internal static string MovesHashOf(string pgn) =>
        LeagueClubService.HashOf(PgnParser.ExtractMainlineSans(PgnParser.SplitGames(pgn).FirstOrDefault().MoveText ?? string.Empty));

    private async Task<int?> QuotaLeftAsync(int userId, bool isAdmin, CancellationToken ct)
    {
        if (isAdmin) return null;
        var start = Now.Date;
        return Math.Max(0, DailyPerUser - await db.OwnGameSummaryRequests.CountAsync(r => r.UserId == userId && r.At >= start, ct));
    }

    /// <summary>Stand für den Besitzer in der Sprache <paramref name="lang"/> (1.150.0; ohne Angabe Deutsch, fehlt die Fassung, die beste
    /// andere nach <see cref="SummaryLanguages.Pick{T}"/>); <c>null</c> = Partie unbekannt oder fremd.</summary>
    public async Task<OwnGameSummaryDto?> GetAsync(int userId, int savedGameId, bool isAdmin, CancellationToken ct = default, string? lang = null)
    {
        var g = await db.SavedGames.AsNoTracking().Where(x => x.Id == savedGameId && x.UserId == userId)
            .Select(x => new { x.Pgn, x.GameAnalysisId, x.LeagueClubGameId }).FirstOrDefaultAsync(ct);
        if (g is null) return null;
        var want = SummaryLanguages.Normalize(lang) ?? SummaryLanguages.Default;
        var left = await QuotaLeftAsync(userId, isAdmin, ct);
        var rows = await db.OwnGameSummaries.AsNoTracking().Where(x => x.SavedGameId == savedGameId).ToListAsync(ct);
        var (s, tr) = PickOf(rows, want);
        var clubRows = g.LeagueClubGameId is int linked
            ? await db.ClubGameSummaries.AsNoTracking().Where(x => x.ClubGameId == linked).ToListAsync(ct) : [];
        var (club, clubTr) = ClubGameSummaries.PickOf(clubRows, want);
        // Vorrang (0.954.0, wie die Liste, ListStatesAsync; 1.150.0 je Sprache): ein eigener Text in der gewünschten Sprache, sonst einer
        // der verbundenen Vereinspartie in dieser Sprache; sonst eine eigene mit Text oder offener Anforderung; sonst die der
        // Vereinspartie, wenn es dort einen Text oder eine offene Anforderung gibt; sonst der eigene Stand (auch „failed“).
        var ownFirst = s is not null && (s.Markdown != null || Open(s.Status))
            && !(s.Lang != want && club?.Lang == want && club.Markdown != null);
        if (!ownFirst && g.LeagueClubGameId is int clubId && club is not null && (club.Markdown != null || Open(club.Status)))
        {
            var clubStale = club.Markdown != null && club.MovesHash != null && club.MovesHash != MovesHashOf(g.Pgn);
            var clubLangs = SummaryLanguages.WithText(clubRows, r => r.Lang, r => r.Markdown != null);
            var clubOf = await db.LeagueClubGames.AsNoTracking().Where(c => c.Id == clubId).Select(c => (int?)c.ClubId).FirstOrDefaultAsync(ct);
            if (clubOf is int cid && (await VisibleClubsAsync(userId, isAdmin, ct)).Contains(cid))
            {
                // Darf der Nutzer die Vereinspartie sehen (Rechte wie GET /api/league/club/games/{id}/summary): ihr ganzer Stand,
                // auch angefordert/beim Schreiben, mit Link dorthin.
                var clubReadiness = Open(club.Status) ? await clubSummaries.ReadinessAsync(clubId, ct) : null;
                return new OwnGameSummaryDto(Open(club.Status) ? StatusOf(club.Status) : "done", club.Markdown, club.DoneAt, club.RequestedAt,
                    clubStale, club.Model, null, clubReadiness, "club", left, DailyPerUser,
                    ClubGameSummaries.ElapsedSecondsOf(club.Status, club.RequestedAt, club.StartedAt, Now, clubReadiness?.Ready == true), clubId,
                    club.Lang, clubLangs,
                    clubTr is null ? null : ClubGameSummaries.TranslationOf(clubTr.Lang, clubTr.Status, clubTr.RequestedAt, clubTr.StartedAt, clubTr.Error, Now));
            }
            // Sonst nur ein fertiger Text, ohne Link zur Vereinspartie. Bewusst OHNE erneute Prüfung der Vereinszugehörigkeit
            // (R4-015, Entscheidung E7 „so lassen"): die Verbindung entsteht nur für Mitglieder (SavedGameAnalysisLink) und gilt
            // danach als bleibend wie die übernommene Analyse — auch nach einem Austritt.
            if (club.Markdown != null)
                return new OwnGameSummaryDto("done", club.Markdown, club.DoneAt, club.RequestedAt, clubStale,
                    club.Model, null, null, "club", left, DailyPerUser, Lang: club.Lang, Languages: clubLangs,
                    // Eine eigene Fassung in der Sprache des Lesers, die noch unterwegs ist (er hat sie über seine Partie angefordert)
                    Translation: rows.FirstOrDefault(r => r.Lang == want && r.Markdown == null) is { } o
                        ? ClubGameSummaries.TranslationOf(o.Lang, o.Status, o.RequestedAt, o.StartedAt, o.Error, Now) : null);
        }
        var langs = SummaryLanguages.WithText(rows, r => r.Lang, r => r.Markdown != null);
        if (s is null || (s.Markdown is null && !Open(s.Status) && s.Status != ClubGameSummaryStatus.Failed))
            return new OwnGameSummaryDto("none", null, null, null, false, null, null, null, "own", left, DailyPerUser, Languages: langs);
        var readiness = Open(s.Status)
            ? g.GameAnalysisId is int a ? await clubSummaries.ReadinessOfAnalysisAsync(a, ct) : ClubGameSummaries.NoAnalysis
            : null;
        return new OwnGameSummaryDto(StatusOf(s.Status), s.Markdown, s.DoneAt, s.RequestedAt,
            s.Markdown != null && s.MovesHash != null && s.MovesHash != MovesHashOf(g.Pgn), s.Model,
            s.Status == ClubGameSummaryStatus.Failed ? s.Error : null, readiness, "own", left, DailyPerUser,
            ClubGameSummaries.ElapsedSecondsOf(s.Status, s.RequestedAt, s.StartedAt, Now, readiness?.Ready == true),
            null, s.Lang, langs,
            tr is null ? null : ClubGameSummaries.TranslationOf(tr.Lang, tr.Status, tr.RequestedAt, tr.StartedAt, tr.Error, Now));
    }

    private static (OwnGameSummary? Main, OwnGameSummary? Translation) PickOf(IReadOnlyCollection<OwnGameSummary> rows, string want) =>
        SummaryLanguages.Pick(rows, want, r => r.Lang, r => r.Markdown != null, r => Open(r.Status), r => r.DoneAt);

    /// <summary>Die Vereine, deren Vereinspartien der Nutzer sehen darf — dieselben Rechte wie
    /// <c>GET /api/league/club/games/{id}/summary</c>: Admin alle; sonst <see cref="Permissions.LeagueView"/> UND Mitglied
    /// (<see cref="LeagueClubResolver.ClubIdsOfAsync"/>). Ohne <see cref="PermissionResolver"/> (Tests ohne Rechte) keine.</summary>
    private async Task<HashSet<int>> VisibleClubsAsync(int userId, bool isAdmin, CancellationToken ct)
    {
        if (!isAdmin && (permissions is null || !(await permissions.GetAsync(userId, ct)).Has(Permissions.LeagueView))) return [];
        return isAdmin ? (await db.LeagueClubs.AsNoTracking().Select(c => c.Id).ToListAsync(ct)).ToHashSet()
            : await LeagueClubResolver.ClubIdsOfAsync(db, userId, ct);
    }

    /// <summary>
    /// Stand der Zusammenfassung je Partie für die Liste <c>GET /api/games</c> (0.954.0, Wunsch 10.11.2026: „zeig an, wenn es eine
    /// fertige gibt oder eine angefragt wurde“). Drei Abfragen für die ganze Seite, keine je Partie. Vorrang wie <see cref="GetAsync"/>:
    /// eine eigene mit Text oder offener Anforderung, sonst die der verbundenen Vereinspartie — die aber nur, wenn der Nutzer die
    /// Vereinspartie sehen darf (<see cref="VisibleClubsAsync"/>); dann führt der Link zu ihr. Eine fehlgeschlagene Anforderung ohne
    /// Text zeigt nichts (Neuversuch auf der Partieseite). „Veraltet“ (Partie seit dem Text geändert) kommt hier bewusst nicht vor:
    /// dafür bräuchte jede Zeile ihr PGN, und die Zusammenfassungsseite sagt es selbst.
    /// </summary>
    public async Task<Dictionary<int, SavedGameSummaryStateDto>> ListStatesAsync(int userId, bool isAdmin,
        IReadOnlyCollection<(int Id, int? ClubGameId)> games, CancellationToken ct = default)
    {
        var result = new Dictionary<int, SavedGameSummaryStateDto>();
        if (games.Count == 0) return result;
        var ids = games.Select(g => g.Id).ToList();
        var own = await db.OwnGameSummaries.AsNoTracking().Where(x => ids.Contains(x.SavedGameId) && x.UserId == userId)
            .Select(x => new { x.SavedGameId, x.Status, HasText = x.Markdown != null }).ToListAsync(ct);
        // Mehrere Sprachen je Partie (1.150.0): eine fertige Fassung schlägt eine offene in einer anderen Sprache (Übersetzung
        // unterwegs); innerhalb einer Zeile bleibt es wie bisher (offene Neuanforderung schlägt den alten Text).
        foreach (var o in own.Where(o => o.HasText || Open(o.Status)).OrderBy(o => Open(o.Status) ? 0 : 1))
            result[o.SavedGameId] = new(Open(o.Status) ? StatusOf(o.Status) : "done", $"/games/{o.SavedGameId}/summary");

        var clubIds = games.Where(g => g.ClubGameId != null && !result.ContainsKey(g.Id)).Select(g => g.ClubGameId!.Value).Distinct().ToList();
        if (clubIds.Count == 0) return result;
        var clubs = await (from c in db.ClubGameSummaries.AsNoTracking()
                           join cg in db.LeagueClubGames.AsNoTracking() on c.ClubGameId equals cg.Id
                           where clubIds.Contains(c.ClubGameId)
                           select new { c.ClubGameId, cg.ClubId, c.Status, HasText = c.Markdown != null }).ToListAsync(ct);
        if (clubs.Count == 0) return result;
        var visible = await VisibleClubsAsync(userId, isAdmin, ct);
        var byClubGame = clubs.Where(c => visible.Contains(c.ClubId) && (c.HasText || Open(c.Status)))
            .GroupBy(c => c.ClubGameId).ToDictionary(x => x.Key, x => x.OrderBy(c => Open(c.Status) ? 1 : 0).First());
        foreach (var g in games)
            if (!result.ContainsKey(g.Id) && g.ClubGameId is int cg && byClubGame.TryGetValue(cg, out var c))
                result[g.Id] = new(Open(c.Status) ? StatusOf(c.Status) : "done", $"/club-games/{cg}/summary");
        return result;
    }

    /// <summary>Fertiger Text der über <paramref name="token"/> geteilten Partie (Wunsch 2026-11-09); ohne Text <c>none</c>, auch bei
    /// offener oder fehlgeschlagener Anforderung. <c>null</c> = unbekannter Link. Bewusst KEIN Rückfall auf die verbundene Vereinspartie:
    /// deren Text sehen sonst nur Vereinsmitglieder und Teilen-Links DIESER Begegnung. <paramref name="lang"/> (1.150.0) = Sprache des
    /// Betrachters; fehlt sie, die vorhandene Fassung (Deutsch zuerst).</summary>
    public async Task<SharedOwnGameSummaryDto?> GetSharedAsync(string token, CancellationToken ct = default, string? lang = null)
    {
        if (string.IsNullOrWhiteSpace(token)) return null;
        var g = await db.SavedGames.AsNoTracking().Where(x => x.ShareToken == token)
            .Select(x => new { x.Id, x.Pgn }).FirstOrDefaultAsync(ct);
        if (g is null) return null;
        var s = await TextRowAsync(db, g.Id, lang, ct);
        return s?.Markdown is null
            ? new SharedOwnGameSummaryDto("none", null, null, false, null)
            : new SharedOwnGameSummaryDto("done", s.Markdown, s.DoneAt, s.MovesHash != null && s.MovesHash != MovesHashOf(g.Pgn), s.Model, s.Lang);
    }

    /// <summary>Die Fassung mit Text für einen Leser in <paramref name="lang"/>: seine Sprache, sonst Deutsch, sonst die jüngste; <c>null</c> = keine.</summary>
    internal static async Task<OwnGameSummary?> TextRowAsync(AppDbContext db, int savedGameId, string? lang, CancellationToken ct)
    {
        var rows = await db.OwnGameSummaries.AsNoTracking().Where(x => x.SavedGameId == savedGameId && x.Markdown != null).ToListAsync(ct);
        return PickOf(rows, SummaryLanguages.Normalize(lang) ?? SummaryLanguages.Default).Main;
    }

    /// <summary>Anfordern in der Sprache <paramref name="lang"/> (1.150.0: die Sprache der Zusammenfassung des Anfragenden — Einstellung
    /// oder Oberfläche; ohne Angabe Deutsch). Gibt es schon einen Text in einer anderen Sprache, übersetzt der Watcher ihn. Eine noch offene
    /// Anforderung kostet nichts; das Kontingent wird vor der Analyse gebucht (R4-004) und zurückgegeben, wenn sie nicht startet.</summary>
    public async Task<(OwnGameSummaryDto? Dto, RequestError Error)> RequestAsync(int userId, int savedGameId, bool isAdmin, string? lang, CancellationToken ct = default)
    {
        var game = await db.SavedGames.AsNoTracking().Where(x => x.Id == savedGameId && x.UserId == userId)
            .Select(x => new { x.Pgn }).FirstOrDefaultAsync(ct);
        if (game is null) return (null, RequestError.NotFound);
        var want = SummaryLanguages.Normalize(lang) ?? SummaryLanguages.Default;
        var s = await db.OwnGameSummaries.FirstOrDefaultAsync(x => x.SavedGameId == savedGameId && x.Lang == want, ct);
        if (s is not null && Underway(s))
            return (await GetAsync(userId, savedGameId, isAdmin, ct, want), RequestError.None);
        // Der Watcher kennt nur Partien ab der Grundstellung (lib/digest.py, Diagramme nach Halbzug).
        if (GamePlies.Parse(game.Pgn, GameAnalysisDefaults.MaxPlies) is not { } parsed || !SavedGamePgn.IsStandardStart(parsed.Header.StartFen))
            return (null, RequestError.UnsupportedStart);
        if (await QuotaLeftAsync(userId, isAdmin, ct) is 0) return (null, RequestError.QuotaExceeded);
        // Buchen VOR der (langen) Analyse (R4-004): parallele Anforderungen sahen sonst alle denselben Zählerstand.
        if (await BookAsync(userId, savedGameId, isAdmin, ct) is not { } booking) return (null, RequestError.QuotaExceeded);

        GameAnalyzeResultDto? analysis = null;
        try { analysis = await games.AnalyzeAsync(userId, savedGameId, ct, lang); }
        finally { if (analysis?.Analysis is null) await UnbookAsync(booking); }   // ohne Analyse-Start kostet es nichts
        if (analysis?.Analysis is null) return (null, RequestError.AnalysisUnavailable);

        // Kam eine gleichzeitige Anforderung zuerst durch (die Analyse braucht ihre Zeit), gilt deren Stand; diese hier kostet nichts.
        if (s is not null)
        {
            await db.Entry(s).ReloadAsync(ct);
            if (db.Entry(s).State == EntityState.Detached) s = null;   // inzwischen gelöscht
        }
        s ??= await db.OwnGameSummaries.FirstOrDefaultAsync(x => x.SavedGameId == savedGameId && x.Lang == want, ct);
        if (s is not null && Underway(s))
        {
            await UnbookAsync(booking);
            return (await GetAsync(userId, savedGameId, isAdmin, ct, want), RequestError.None);
        }
        var added = s is null;
        if (s is null)
        {
            s = new OwnGameSummary { SavedGameId = savedGameId, UserId = userId, Lang = want };
            db.OwnGameSummaries.Add(s);
        }
        s.Status = ClubGameSummaryStatus.Requested;
        s.RequestedAt = Now;
        s.StartedAt = null;
        s.Error = null;
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateException ex) when (added && Accounts.AuthService.IsUniqueViolation(ex))
        {
            db.Entry(s).State = EntityState.Detached;   // die andere Anforderung hat die Zeile eben angelegt
            await UnbookAsync(booking);
        }
        return (await GetAsync(userId, savedGameId, isAdmin, ct, want), RequestError.None);
    }

    /// <summary>Angefordert oder gerade in Arbeit (nicht hängengeblieben) — eine weitere Anforderung ändert nichts.</summary>
    private bool Underway(OwnGameSummary s) =>
        Open(s.Status) && (s.Status == ClubGameSummaryStatus.Requested || s.StartedAt >= Now - ClubGameSummaries.StaleRunning);

    /// <summary>
    /// Eine Anforderung ins Tageskontingent buchen (R4-004): erst die Zeile schreiben, dann nachzählen, wie viele Buchungen des
    /// Kontos heute bis einschließlich dieser liegen (nach Id, also in Schreibreihenfolge). Liegt sie über dem Deckel, wird sie
    /// wieder entfernt und <c>null</c> geliefert — von zwei gleichzeitigen Anforderungen mit einem freien Platz kommt so genau die
    /// früher geschriebene durch. Admins: immer gebucht (nur gezählt).
    /// </summary>
    internal async Task<OwnGameSummaryRequest?> BookAsync(int userId, int savedGameId, bool isAdmin, CancellationToken ct)
    {
        var booking = new OwnGameSummaryRequest { UserId = userId, SavedGameId = savedGameId, At = Now };
        db.OwnGameSummaryRequests.Add(booking);
        await db.SaveChangesAsync(ct);
        if (isAdmin) return booking;
        var start = Now.Date;
        var rank = await db.OwnGameSummaryRequests.CountAsync(r => r.UserId == userId && r.At >= start && r.Id <= booking.Id, ct);
        if (rank <= DailyPerUser) return booking;
        await UnbookAsync(booking);
        return null;
    }

    private async Task UnbookAsync(OwnGameSummaryRequest booking)
    {
        db.OwnGameSummaryRequests.Remove(booking);
        await db.SaveChangesAsync(CancellationToken.None);
    }

    /// <summary>Fehlerkennung einer Anforderung, die wegen geänderter Züge abgebrochen wurde.</summary>
    public const string MovesChangedError = "movesChanged";

    /// <summary>
    /// Die Züge der Partie haben sich geändert (<see cref="SavedGameCorrection.MovesChangedAsync"/>, auch beim Heilen per Re-Save;
    /// R4-013): eine offene Anforderung gehört zur alten Zugfolge. Ohne Analyse käme sie nie mehr beim Watcher an und blieb für immer
    /// „angefordert“; eine laufende schriebe einen Text der alten Züge, der als frisch gälte. Darum: abgebrochen
    /// (<c>failed</c>, <see cref="MovesChangedError"/>), die Buchung von heute geht zurück ins Kontingent — der Besitzer fordert
    /// für die neue Fassung neu an. Ein früher fertiger Text bleibt (er gilt dann als veraltet). Speichert nicht selbst.
    /// </summary>
    internal static async Task MovesChangedAsync(AppDbContext db, int savedGameId, CancellationToken ct)
    {
        // Jede offene Sprache (1.150.0); je abgebrochener Anforderung geht eine Buchung von heute zurück.
        var open = await db.OwnGameSummaries.Where(x => x.SavedGameId == savedGameId
            && (x.Status == ClubGameSummaryStatus.Requested || x.Status == ClubGameSummaryStatus.Running)).ToListAsync(ct);
        if (open.Count == 0) return;
        var today = DateTime.UtcNow.Date;
        var bookings = await db.OwnGameSummaryRequests.Where(r => r.SavedGameId == savedGameId && r.UserId == open[0].UserId && r.At >= today)
            .OrderByDescending(r => r.Id).Take(open.Count(s => s.RequestedAt >= today)).ToListAsync(ct);
        foreach (var s in open)
        {
            s.Status = ClubGameSummaryStatus.Failed;
            s.Error = MovesChangedError;
        }
        db.OwnGameSummaryRequests.RemoveRange(bookings);
    }

    /// <summary>Die Analyse-Id der eigenen Partie: <c>(true, Id)</c>, ohne Analyse <c>(true, null)</c>, fremd/unbekannt <c>(false, null)</c>.</summary>
    private async Task<(bool Known, int? AnalysisId)> AnalysisOfAsync(int? userId, int savedGameId, CancellationToken ct)
    {
        var q = db.SavedGames.AsNoTracking().Where(x => x.Id == savedGameId);
        if (userId is int u) q = q.Where(x => x.UserId == u);
        var g = await q.Select(x => new { x.GameAnalysisId }).FirstOrDefaultAsync(ct);
        return g is null ? (false, null) : (true, g.GameAnalysisId);
    }

    /// <summary>Fehler-Vergleiche der Partie; <paramref name="userId"/> = <c>null</c> liest ohne Besitzer-Prüfung (Admin).</summary>
    public async Task<List<ClubMistakeComparisonDto>?> ComparisonsAsync(int? userId, int savedGameId, CancellationToken ct = default)
    {
        var (known, id) = await AnalysisOfAsync(userId, savedGameId, ct);
        if (!known) return null;
        return id is int a ? await comparisons.ListForAnalysisAsync(a, ct) : new();
    }

    public async Task<MoveComparisonDto?> ComparisonAsync(int userId, int savedGameId, int comparisonId, CancellationToken ct = default)
    {
        var (known, id) = await AnalysisOfAsync(userId, savedGameId, ct);
        return known && id is int a ? await comparisons.GetForAnalysisAsync(a, comparisonId, ct) : null;
    }

    // ── Watcher ────────────────────────────────────────────────────────────────────────────────────

    /// <summary>Offene Aufträge, deren Hintergrund-Rechnung durch ist, älteste zuerst.</summary>
    /// Eine Übersetzung (<see cref="OwnGameSummaryJob.SourceLang"/>, 1.150.0) wartet nicht auf die Rechnung.
    public async Task<List<OwnGameSummaryJob>> QueueAsync(CancellationToken ct = default)
    {
        var ready = new List<OwnGameSummaryJob>();
        foreach (var (job, analysisId) in await OpenAsync(ct))
            if (job.SourceLang != null || (analysisId is int a && (await clubSummaries.ReadinessOfAnalysisAsync(a, ct)).Ready))
                ready.Add(job);
        return ready;
    }

    private async Task<List<(OwnGameSummaryJob Job, int? AnalysisId)>> OpenAsync(CancellationToken ct, int? onlyGame = null)
    {
        var cutoff = Now - ClubGameSummaries.StaleRunning;
        var open = await (from s in db.OwnGameSummaries.AsNoTracking()
                          join g in db.SavedGames.AsNoTracking() on s.SavedGameId equals g.Id
                          where (s.Status == ClubGameSummaryStatus.Requested || (s.Status == ClubGameSummaryStatus.Running && s.StartedAt < cutoff))
                              && (onlyGame == null || s.SavedGameId == onlyGame)
                          orderby s.RequestedAt
                          select new { s.SavedGameId, s.UserId, s.RequestedAt, s.Lang, OwnText = s.Markdown != null, g.GameAnalysisId, g.Pgn }).ToListAsync(ct);
        if (open.Count == 0) return [];
        var ids = open.Select(o => o.SavedGameId).Distinct().ToList();
        var texts = await db.OwnGameSummaries.AsNoTracking().Where(s => ids.Contains(s.SavedGameId) && s.Markdown != null)
            .Select(s => new { s.SavedGameId, s.Lang, s.MovesHash, s.DoneAt }).ToListAsync(ct);
        var hashes = open.GroupBy(o => o.SavedGameId).ToDictionary(x => x.Key, x => MovesHashOf(x.First().Pgn));
        return open.Select(o => (new OwnGameSummaryJob(o.SavedGameId, o.UserId, o.RequestedAt, o.Lang,
                o.OwnText ? null : ClubGameSummaries.SourceOf(texts.Where(t => t.SavedGameId == o.SavedGameId && t.Lang != o.Lang
                    && t.MovesHash == hashes[o.SavedGameId]).Select(t => (t.Lang, t.DoneAt)))), o.GameAnalysisId))
            .ToList();
    }

    /// <summary>Der fertige Text in <paramref name="lang"/> für den Watcher (Quelle einer Übersetzung); <c>null</c> = keiner.</summary>
    public async Task<string?> TextAsync(int savedGameId, string lang, CancellationToken ct = default) =>
        await db.OwnGameSummaries.AsNoTracking().Where(s => s.SavedGameId == savedGameId && s.Lang == lang && s.Markdown != null)
            .Select(s => s.Markdown).FirstOrDefaultAsync(ct);

    public async Task<Outcome> StartAsync(int savedGameId, string lang = SummaryLanguages.Default, CancellationToken ct = default)
    {
        var s = await db.OwnGameSummaries.FirstOrDefaultAsync(x => x.SavedGameId == savedGameId && x.Lang == lang, ct);
        if (s is null) return Outcome.NotFound;
        var open = s.Status == ClubGameSummaryStatus.Requested
            || (s.Status == ClubGameSummaryStatus.Running && s.StartedAt < Now - ClubGameSummaries.StaleRunning);
        if (!open) return Outcome.Conflict;
        var job = (await OpenAsync(ct, savedGameId)).FirstOrDefault(j => j.Job.Lang == lang);
        var analysis = (await AnalysisOfAsync(null, savedGameId, ct)).AnalysisId;
        if (job.Job?.SourceLang is null && (analysis is not int a || !(await clubSummaries.ReadinessOfAnalysisAsync(a, ct)).Ready)) return Outcome.Conflict;
        s.Status = ClubGameSummaryStatus.Running;
        s.StartedAt = Now;
        await db.SaveChangesAsync(ct);
        return Outcome.Ok;
    }

    /// <summary>Text abliefern (<paramref name="lang"/>, ohne Angabe Deutsch). Ausnahme zu R4-005 wie bei Vereinspartien (1.150.0): läuft
    /// für die Partie ein Auftrag in einer anderen Sprache, darf eine noch FEHLENDE Sprache dazukommen (der deutsche Entwurf einer Neufassung).</summary>
    public async Task<Outcome> CompleteAsync(int savedGameId, string? markdown, string? model, string lang = SummaryLanguages.Default,
        CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(markdown) || markdown.Length > ClubGameSummaries.MaxMarkdown) return Outcome.Invalid;
        var game = await db.SavedGames.AsNoTracking().Where(x => x.Id == savedGameId).Select(x => new { x.Pgn, x.UserId }).FirstOrDefaultAsync(ct);
        var pgn = game?.Pgn;
        var s = await db.OwnGameSummaries.FirstOrDefaultAsync(x => x.SavedGameId == savedGameId && x.Lang == lang, ct);
        if (game is not null && s is null
            && await db.OwnGameSummaries.AnyAsync(x => x.SavedGameId == savedGameId && x.Status == ClubGameSummaryStatus.Running, ct))
        {
            s = new OwnGameSummary { SavedGameId = savedGameId, UserId = game.UserId, Lang = lang, RequestedAt = Now, Status = ClubGameSummaryStatus.Running };
            db.OwnGameSummaries.Add(s);
        }
        if (pgn is null || s is null) return Outcome.NotFound;
        // Nur der gerade übernommene Auftrag (R4-005): ein Text für eine Partie, deren Auftrag nicht läuft (fremde Id aus einem
        // gesteuerten Prompt, schon fertig, wegen geänderter Züge abgebrochen), wird nicht übernommen.
        if (s.Status != ClubGameSummaryStatus.Running) return Outcome.Conflict;
        s.Status = ClubGameSummaryStatus.Done;
        s.Markdown = markdown.Trim();
        s.MovesHash = MovesHashOf(pgn);
        s.Model = string.IsNullOrWhiteSpace(model) ? null : model.Trim()[..Math.Min(model.Trim().Length, 60)];
        s.DoneAt = Now;
        s.Error = null;
        await db.SaveChangesAsync(ct);
        return Outcome.Ok;
    }

    public async Task<Outcome> FailAsync(int savedGameId, string? error, string lang = SummaryLanguages.Default, CancellationToken ct = default)
    {
        var s = await db.OwnGameSummaries.FirstOrDefaultAsync(x => x.SavedGameId == savedGameId && x.Lang == lang, ct);
        if (s is null) return Outcome.NotFound;
        if (s.Status != ClubGameSummaryStatus.Running) return Outcome.Conflict;   // wie CompleteAsync (R4-005)
        s.Status = ClubGameSummaryStatus.Failed;
        var e = (error ?? "").Trim();
        s.Error = e.Length == 0 ? "failed" : e[..Math.Min(e.Length, 1000)];
        await db.SaveChangesAsync(ct);
        return Outcome.Ok;
    }

    /// <summary>Die Partie für den Watcher; <c>null</c> = unbekannt oder nicht lesbar.</summary>
    public async Task<OwnGameSummaryGame?> WatcherGameAsync(int savedGameId, CancellationToken ct = default)
    {
        var g = await db.SavedGames.AsNoTracking().FirstOrDefaultAsync(x => x.Id == savedGameId, ct);
        if (g is null || GamePlies.Parse(g.Pgn, GameAnalysisDefaults.MaxPlies) is not { } parsed) return null;
        var profile = await db.UserProfiles.AsNoTracking().FirstOrDefaultAsync(p => p.UserId == g.UserId, ct);
        return new OwnGameSummaryGame(g.Id, WatcherText(g.White), WatcherText(g.Black), g.Result, g.WhiteElo, g.BlackElo, g.PlayedAt?.Year,
            WatcherText(parsed.Header.Event), SavedGameService.DetermineOwnerSide(g, profile), string.Join(' ', parsed.Plies.Select(p => p.Uci)));
    }

    /// <summary>Höchstlänge der freien Kopfzeilen (Namen, Event) im Prompt-Material des Watchers.</summary>
    internal const int MaxWatcherText = 100;

    /// <summary>Freitext aus dem PGN-Kopf für den Watcher (R4-005): ohne Steuerzeichen (Zeilenumbrüche werden Leerzeichen) und auf
    /// <see cref="MaxWatcherText"/> Zeichen gekürzt — er landet in einem Claude-Prompt, eine lange „Anweisung“ im Event-Feld soll
    /// dort nicht als eigener Absatz stehen.</summary>
    internal static string? WatcherText(string? value)
    {
        if (value is null) return null;
        var clean = new string(value.Select(c => char.IsControl(c) ? ' ' : c).ToArray()).Trim();
        return clean.Length <= MaxWatcherText ? clean : clean[..MaxWatcherText].TrimEnd();
    }

    /// <summary>Bewertungen für den Watcher; <c>null</c> = keine Analyse.</summary>
    public async Task<GameEvalsDto?> WatcherEvalsAsync(int savedGameId, CancellationToken ct = default)
    {
        if ((await AnalysisOfAsync(null, savedGameId, ct)).AnalysisId is not int id) return null;
        var head = await GameEvalsStore.Heads(db.GameAnalyses.AsNoTracking().Where(a => a.Id == id)).FirstOrDefaultAsync(ct);
        return head is null ? null : await GameEvalsStore.ReadAsync(db, head, null, ct);
    }
}
