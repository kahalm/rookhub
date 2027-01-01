using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.Social;

namespace RookHub.Api.Services.League;

/// <summary>
/// LeagueHub: fertig gerechnete Liga-Ansichten, Spielerkarten, PGN und Teilen-Links.
///
/// <para>Die Ansichten werden beim Aktualisieren EINMAL gerechnet und als JSON abgelegt
/// (<see cref="LeagueView"/>) — eine Liga zu rechnen braucht die ganze Historie im Speicher, das soll
/// nicht bei jedem Seitenaufruf passieren.</para>
/// </summary>
public sealed class LeagueService
{
    /// <summary>So lange gilt ein Teilen-Link (seit 0.897.0, Wunsch 2026-11-08: „Freigabelinks sollen für 3 Monate gelten"; vorher 7 Tage).</summary>
    public const int ShareKeepMonths = 3;
    private static readonly JsonSerializerOptions Compact = new() { WriteIndented = false };

    private readonly AppDbContext _db;
    /// <summary>Das Tiroler Modell (DI); weitere Regionen kommen eingebettet dazu (<see cref="LeagueModels.WithEmbedded"/>).</summary>
    private readonly LeagueModel _model;
    private readonly ILogger<LeagueService> _log;
    private readonly IMemoryCache? _cache;

    /// <param name="cache">Der Cache der zerlegten Karten-Partien und geteilten Meldelisten
    /// (<see cref="LeagueProfileStore.CacheServiceKey"/>, Codereview N4-003); ohne (Tests) wird je Aufruf gerechnet.</param>
    public LeagueService(AppDbContext db, LeagueModel model, ILogger<LeagueService> log,
        [FromKeyedServices(LeagueProfileStore.CacheServiceKey)] IMemoryCache? cache = null)
    {
        _db = db; _model = model; _log = log; _cache = cache;
    }

    public async Task<string?> CurrentSeasonAsync(CancellationToken ct) =>
        await _db.LeagueTournaments.MaxAsync(t => (string?)t.Season, ct);

    public async Task<LeagueWorld> LoadWorldAsync(CancellationToken ct) => new(
        await _db.LeagueTournaments.AsNoTracking().ToListAsync(ct),
        await _db.LeagueRounds.AsNoTracking().ToListAsync(ct),
        await _db.LeagueMatches.AsNoTracking().ToListAsync(ct),
        await _db.LeagueGames.AsNoTracking().ToListAsync(ct),
        await _db.LeaguePlayers.AsNoTracking().ToListAsync(ct));

    /// <summary>Alle Ligen der laufenden Saison neu rechnen und ablegen.</summary>
    public async Task<int> RebuildViewsAsync(CancellationToken ct)
    {
        var w = await LoadWorldAsync(ct);
        if (w.Seasons.Count == 0) return 0;
        var season = w.Seasons[^1];
        var leagues = w.T.Values.Where(t => t.Season == season && t.Stage == "Liga").ToList();
        var tnrs = leagues.Select(t => t.Tnr).ToList();
        for (var attempt = 1; ; attempt++)
        {
            // Die Ansichten VOR Zählwerten und Konten laden (W5 N4-007): zieht ein Patch (hochgeladene Partie, Konto)
            // dazwischen nach, ist die Zeile beim Speichern eine andere (Json = Concurrency-Token) — dann neu lesen und
            // rechnen, statt seinen Stand mit den älteren Zählwerten zu überschreiben.
            var rows = await _db.LeagueViews.Where(v => tnrs.Contains(v.Tnr)).ToDictionaryAsync(v => v.Tnr, ct);
            // Nur die Zählung: ohne Projektion käme jede Zeile samt Pgn/ProfileJson (bis ~2 MB je Spieler) mit —
            // die Selektoren von ToDictionaryAsync laufen erst im Client.
            var counts = await _db.LeaguePlayerProfiles.AsNoTracking().Select(p => new { p.FideId, p.GameCount })
                .ToDictionaryAsync(p => p.FideId, p => p.GameCount, ct);
            // Konten Minderjähriger stehen nie in der Meldeliste (LeagueHiddenAccounts).
            var hidden = await LeagueHiddenAccounts.FidesAsync(_db, null, ct);
            var accounts = (await _db.LeagueOnlineAccounts.AsNoTracking().ToListAsync(ct))
                .Where(a => !hidden.Contains(a.FideId))
                .GroupBy(a => a.FideId).ToDictionary(g => g.Key, g => g.ToList());
            // Modell je Region (2026-10-07): Tirol = das eingespeiste, Bayern = Assets/league-model-bayern.json.
            var builder = new LeagueViewBuilder(w, LeagueModels.WithEmbedded(_model, _log), counts, accounts)
            {
                ClubBoardScores = await ClubBoardScoresAsync(tnrs, w, ct),
            };
            var now = DateTime.UtcNow;
            var n = 0;
            foreach (var t in leagues)
            {
                var json = builder.Build(t.Tnr, w.Games).ToJsonString(Compact);
                if (!rows.TryGetValue(t.Tnr, out var row)) _db.LeagueViews.Add(new LeagueView { Tnr = t.Tnr, Json = json, GeneratedAt = now });
                else { row.Json = json; row.GeneratedAt = now; }
                n++;
            }
            try { await _db.SaveChangesAsync(ct); }
            catch (DbUpdateConcurrencyException) when (attempt < ViewWriteAttempts)
            {
                DetachViews(_db);
                continue;
            }
            BumpViewsEpoch();
            await CleanupSharesAsync(ct);
            _log.LogInformation("LeagueHub: {Count} Ligen der Saison {Season} neu gerechnet", n, season);
            return n;
        }
    }

    /// <summary>Endplatz-Prognose (1.062.0): Heimpunkte je Brettpaarung aus zugeordneten Vereinspartien (<c>LeagueGameId</c>) für
    /// Bretter, deren Ergebnis die Quelle noch nicht hat — wie der Saisonbericht („sonst das der Vereinspartie"). Farbe aus der
    /// Brettpaarung (<c>HomeColor</c> „s" = Heim hat Schwarz).</summary>
    private async Task<Dictionary<int, double>> ClubBoardScoresAsync(List<int> tnrs, LeagueWorld w, CancellationToken ct)
    {
        var open = w.Games.Where(g => tnrs.Contains(g.Tnr) && g.HomeScore is null).ToDictionary(g => g.Id);
        if (open.Count == 0) return new();
        var ids = open.Keys.ToList();
        var linked = new List<(int Id, string Result)>();
        foreach (var chunk in ids.Chunk(500))
            linked.AddRange((await _db.LeagueClubGames.AsNoTracking()
                    .Where(c => c.LeagueGameId != null && chunk.Contains(c.LeagueGameId.Value))
                    .Select(c => new { Id = c.LeagueGameId!.Value, c.Result }).ToListAsync(ct))
                .Select(x => (x.Id, x.Result)));
        var res = new Dictionary<int, double>();
        foreach (var (id, result) in linked)
        {
            var homeWhite = open[id].HomeColor != "s";
            if (LeagueSeasonReport.ScoreOf(result, homeWhite) is { } sc) res.TryAdd(id, sc);
        }
        return res;
    }

    /// <summary>So oft versucht ein Schreiber der Ansichten es, wenn ihm ein anderer dazwischen geschrieben hat.</summary>
    internal const int ViewWriteAttempts = 5;

    /// <summary>
    /// Die fertigen Ansichten nachziehen, ohne die Ligen neu zu rechnen (Partienzahl, Online-Konten): <paramref name="patch"/>
    /// bekommt das JSON einer Ansicht und liefert das geänderte oder <c>null</c> (unverändert). Speichert selbst.
    /// <para>Konkurrenzschutz (W5 N4-007): <see cref="LeagueView.Json"/> ist Concurrency-Token. Hat „Daten aktualisieren"
    /// oder ein paralleler Patch die Zeile seit dem Laden geändert, wird neu geladen und erneut gepatcht — sonst schriebe
    /// dieser Patch sein geändertes ALTES JSON über die frisch gerechnete Prognose bzw. die Korrektur des anderen.</para>
    /// </summary>
    internal static async Task PatchViewsAsync(AppDbContext db, Func<string, string?> patch, CancellationToken ct)
    {
        for (var attempt = 1; ; attempt++)
        {
            foreach (var view in await db.LeagueViews.ToListAsync(ct))
                if (patch(view.Json) is { } json) view.Json = json;
            try
            {
                await db.SaveChangesAsync(ct);
                BumpViewsEpoch();
                return;
            }
            catch (DbUpdateConcurrencyException) when (attempt < ViewWriteAttempts)
            {
                DetachViews(db);
            }
        }
    }

    private static long _viewsEpoch;

    /// <summary>Zähler der Schreibvorgänge auf die Ansichten in diesem Prozess (Rechnen, Patch): Teil des Schlüssels der
    /// gecachten Teilen-Ansicht (<see cref="PublicShareAsync"/>) — nach einem Patch (Konto, Partienzahl), der
    /// <see cref="LeagueView.GeneratedAt"/> nicht ändert, wird so trotzdem neu gelesen.</summary>
    internal static long ViewsEpoch => Interlocked.Read(ref _viewsEpoch);

    private static void BumpViewsEpoch() => Interlocked.Increment(ref _viewsEpoch);

    /// <summary>Geladene Ansichten vergessen, damit der nächste Versuch den Stand aus der Datenbank liest (ein noch
    /// verfolgter Eintrag käme sonst mit seinen alten Werten zurück).</summary>
    private static void DetachViews(AppDbContext db)
    {
        foreach (var e in db.ChangeTracker.Entries<LeagueView>().ToList()) e.State = EntityState.Detached;
    }

    /// <summary>Die laufende Saison einer Region (<see cref="LeagueRegions"/>; <c>null</c> = Tirol) — die jüngste Saison über
    /// alle Quellen der Region (Bayern: Ligamanager + Zugspitze).</summary>
    private async Task<string?> CurrentSeasonAsync(string? region, CancellationToken ct) =>
        await _db.LeagueTournaments.InRegion(region ?? LeagueRegions.Tirol).MaxAsync(t => (string?)t.Season, ct);

    /// <summary>Startseite: die Ligen der laufenden Saison — seit dem Mandanten-Schritt (2026-10-07) nur die der Region des
    /// Vereins (<see cref="LeagueClub.Region"/>: Schwaz sieht Tirol, Weilheim Bayern = Ligamanager UND Schachkreis Zugspitze;
    /// gleiche Stufe → erst die Ligamanager-Liga, dann nach Gruppe); dazu der Verein selbst (Name,
    /// Mannschafts-Anfang für die Vorauswahl, Anonymisierungs-Name).
    /// <para>Seit 0.710.0 (Wunsch 2026-10-07: „nur die Ligen, in denen der Verein vertreten ist") nur die Ligen, in denen der
    /// Verein mindestens eine Mannschaft hat (<see cref="LeagueClub.OwnsTeam"/> über Spielplan <c>LeagueMatches</c> und Meldelisten
    /// <c>LeaguePlayers</c> — drei DISTINCT-Abfragen für alle Ligen zusammen, nicht je Liga; das <c>teams</c> der Ansicht stammt aus
    /// demselben Spielplan, hieße aber jede Ansicht samt aller Prognosen zu laden). <paramref name="all"/> (nur Verwalter, das
    /// prüft der Controller) liefert weiter alle Ligen der Region. Antwort: <c>filtered</c> (ob gefiltert wurde) und
    /// <c>total</c> (Ligen der Region mit Ansicht — ohne eigene Liga unterscheidet die Oberfläche damit „keine Daten" von
    /// „keine Mannschaft").</para></summary>
    public async Task<JsonObject> IndexAsync(LeagueClub club, CancellationToken ct, bool all = false)
    {
        var region = club.Region;
        var season = await CurrentSeasonAsync(region, ct);
        var ts = await _db.LeagueTournaments.AsNoTracking().InRegion(region).Where(t => t.Season == season && t.Stage == "Liga")
            .OrderBy(t => t.Level).ThenBy(t => t.Source).ThenBy(t => t.Grp).ToListAsync(ct);
        var tnrs = ts.Select(t => t.Tnr).ToList();
        var views = await _db.LeagueViews.AsNoTracking().Where(v => tnrs.Contains(v.Tnr))
            .Select(v => new { v.Tnr, v.GeneratedAt }).ToListAsync(ct);
        var generated = views.Count > 0 ? views.Max(v => v.GeneratedAt) : (DateTime?)null;
        var shown = ts.Where(t => views.Any(v => v.Tnr == t.Tnr)).ToList();
        var total = shown.Count;
        var own = await OwnTeamsAsync(club, shown.Select(t => t.Tnr).ToList(), ct);
        if (!all) shown = shown.Where(t => own.ContainsKey(t.Tnr)).ToList();
        return new JsonObject
        {
            ["season"] = season,
            ["club"] = ClubJson(club),
            ["generated"] = generated is null ? null : ToLocal(generated.Value).ToString("dd.MM.yyyy, HH:mm"),
            ["filtered"] = !all,
            ["total"] = total,
            ["leagues"] = new JsonArray(shown.Select(t => (JsonNode)new JsonObject
            {
                ["tnr"] = t.Tnr, ["name"] = t.League + (string.IsNullOrEmpty(t.Grp) ? "" : $" {t.Grp}"),
                // UI-Sweep 2026-10-11 (r2-l-default-verein): die eigenen Mannschaften nach DERSELBEN Regel wie der Filter —
                // die Oberfläche wählte sonst über den Präfix vor und fand „Schachklub Schwaz" (1. BL) nicht.
                ["own"] = new JsonArray((own.GetValueOrDefault(t.Tnr) ?? []).Select(n => (JsonNode)n!).ToArray()),
            }).ToArray()),
        };
    }

    /// <summary>Die Mannschaften des Vereins je Liga unter <paramref name="tnrs"/> — aus dem Spielplan (Heim oder Gast) oder einer
    /// Meldeliste; Ligen ohne eigene Mannschaft fehlen. Die Namen kommen als DISTINCT aus der Datenbank, verglichen wird im Speicher
    /// (<see cref="LeagueClub.OwnsTeam"/> ist keine SQL-Bedingung).</summary>
    private async Task<Dictionary<int, List<string>>> OwnTeamsAsync(LeagueClub club, List<int> tnrs, CancellationToken ct)
    {
        if (tnrs.Count == 0) return new();
        var home = await _db.LeagueMatches.AsNoTracking().Where(m => tnrs.Contains(m.Tnr)).Select(m => new { m.Tnr, Team = m.Home })
            .Distinct().ToListAsync(ct);
        var away = await _db.LeagueMatches.AsNoTracking().Where(m => tnrs.Contains(m.Tnr)).Select(m => new { m.Tnr, Team = m.Away })
            .Distinct().ToListAsync(ct);
        var roster = await _db.LeaguePlayers.AsNoTracking().Where(p => tnrs.Contains(p.Tnr)).Select(p => new { p.Tnr, p.Team })
            .Distinct().ToListAsync(ct);
        return home.Concat(away).Concat(roster).Where(x => club.OwnsTeam(x.Team))
            .GroupBy(x => x.Tnr).ToDictionary(g => g.Key, g => g.Select(x => x.Team).Distinct().Order(StringComparer.Ordinal).ToList());
    }

    /// <summary>Was die Oberfläche vom Verein wissen darf (kein Mitglied, keine Gruppe).</summary>
    public static JsonObject ClubJson(LeagueClub c) => new()
    {
        ["id"] = c.Id, ["name"] = c.Name, ["anonName"] = c.AnonName, ["teamPrefix"] = c.TeamPrefix, ["region"] = c.Region,
    };

    private static DateTime ToLocal(DateTime utc)
    {
        try { return TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(utc, DateTimeKind.Utc), TimeZoneInfo.FindSystemTimeZoneById("Europe/Vienna")); }
        catch (TimeZoneNotFoundException) { return utc; }
    }

    public async Task<string?> LeagueJsonAsync(int tnr, CancellationToken ct) =>
        (await _db.LeagueViews.AsNoTracking().FirstOrDefaultAsync(v => v.Tnr == tnr, ct))?.Json;

    /// <summary>
    /// Wie oft die Prognose in den bisherigen Runden der laufenden Saison getroffen hat (0.650.0, Wunsch 2026-10-04: „Statistik
    /// auf Runden aufdröseln und auf Ligen und gesamt — nicht nur für Schwaz, sondern für alle Begegnungen"). Zählt jede
    /// gespielte Begegnung aus Sicht beider Teams (je eine Prognose für die Aufstellung des Gegners) aus dem Feld <c>eval</c>
    /// der fertig gerechneten Ansichten → <c>{ season, total, rounds[], leagues[{ tnr, name, rounds[], … }] }</c>, je Eintrag
    /// <c>fixtures, top1, top2, top3, of</c> (seit 0.658.0; Plätze am Brett, siehe <c>LeagueViewBuilder.Evaluate</c>). Ansichten
    /// ohne diese Felder (vor 0.658.0 gerechnet) zählen erst nach dem nächsten Neurechnen. Gemerkt, bis eine Ansicht neu gerechnet wird.
    /// </summary>
    /// <param name="region">Die Region des Vereins (<see cref="LeagueClub.Region"/>, <c>null</c> = Tirol): gezählt werden nur
    /// die Ligen ihrer Quellen.</param>
    public async Task<JsonObject> ForecastStatsAsync(string? region, CancellationToken ct)
    {
        region ??= LeagueRegions.Tirol;
        var season = await CurrentSeasonAsync(region, ct);
        var ts = await _db.LeagueTournaments.AsNoTracking().InRegion(region).Where(t => t.Season == season && t.Stage == "Liga")
            .OrderBy(t => t.Level).ThenBy(t => t.Source).ThenBy(t => t.Grp).ToListAsync(ct);
        var tnrs = ts.Select(t => t.Tnr).ToList();
        var stamp = await _db.LeagueViews.AsNoTracking().Where(v => tnrs.Contains(v.Tnr)).Select(v => v.GeneratedAt).ToListAsync(ct);
        var key = $"league-forecast-stats:{region}:{season}:{stamp.Count}:{(stamp.Count > 0 ? stamp.Max().Ticks : 0)}";
        if (_cache?.TryGetValue(key, out JsonObject? hit) == true && hit is not null) return (JsonObject)hit.DeepClone();

        var views = await _db.LeagueViews.AsNoTracking().Where(v => tnrs.Contains(v.Tnr)).ToDictionaryAsync(v => v.Tnr, v => v.Json, ct);
        var total = new Tally();
        var calibration = new long[10, 3];
        var byRound = new SortedDictionary<int, Tally>();
        var leagues = new JsonArray();
        foreach (var t in ts)
        {
            if (!views.TryGetValue(t.Tnr, out var json) || JsonNode.Parse(json)?["fixtures"] is not JsonObject teams) continue;
            var lt = new Tally();
            var lr = new SortedDictionary<int, Tally>();
            foreach (var (_, rounds) in teams)
                foreach (var (rnd, fx) in rounds?.AsObject() ?? new JsonObject())
                {
                    if (fx?["eval"] is not JsonObject ev || ev["top1"] is null || !int.TryParse(rnd, out var r)) continue;
                    int P(string k) => ev[k]?.GetValue<int>() ?? 0;
                    var (t1, t2, t3, of) = (P("top1"), P("top2"), P("top3"), P("of"));
                    var (e1, e2, e3) = (P("e1"), P("e2"), P("e3"));
                    var (pa, pb) = (P("pa"), P("pb"));
                    foreach (var x in new[] { total, lt, Get(byRound, r), Get(lr, r) }) x.Add(t1, t2, t3, of, e1, e2, e3, pa, pb);
                    if (ev["cal"] is JsonArray cal)
                        for (var i = 0; i < Math.Min(10, cal.Count); i++)
                            if (cal[i] is JsonArray c && c.Count == 3)
                                for (var j = 0; j < 3; j++) calibration[i, j] += c[j]!.GetValue<long>();
                }
            if (lt.Fixtures == 0) continue;
            var lo = lt.ToJson();
            lo["tnr"] = t.Tnr;
            lo["name"] = t.League + (string.IsNullOrEmpty(t.Grp) ? "" : $" {t.Grp}");
            lo["rounds"] = Rounds(lr);
            leagues.Add(lo);
        }
        var calJson = new JsonArray();
        for (var i = 0; i < 10; i++)
            calJson.Add(new JsonObject { ["from"] = i * 10, ["n"] = calibration[i, 0], ["p"] = calibration[i, 1], ["hits"] = calibration[i, 2] });
        var res = new JsonObject
        {
            ["season"] = season, ["total"] = total.ToJson(), ["rounds"] = Rounds(byRound), ["leagues"] = leagues,
            // Kalibrierung (0.658.0): je Stufe Fälle, Summe der Angaben (Tausendstel), eingetroffen
            ["calibration"] = calJson,
        };
        // Der Cache hat eine Größengrenze (SizeLimit, Codereview N4-003): ohne Size wirft Set — bis 0.657.2 antwortete der
        // Endpunkt deshalb mit jedem Aufruf 500 (log-watcher HIGH 05.10.).
        _cache?.Set(key, res, new MemoryCacheEntryOptions { Size = 1, AbsoluteExpirationRelativeToNow = TimeSpan.FromHours(6) });
        return (JsonObject)res.DeepClone();

        static Tally Get(SortedDictionary<int, Tally> d, int r) => d.TryGetValue(r, out var x) ? x : d[r] = new Tally();
        static JsonArray Rounds(SortedDictionary<int, Tally> d) => new(d.Select(kv =>
        {
            var o = kv.Value.ToJson();
            o["round"] = kv.Key;
            return (JsonNode)o;
        }).ToArray());
    }

    private sealed class Tally
    {
        public int Fixtures, Top1, Top2, Top3, Of;
        /// <summary>Erwartete Treffer (Tausendstel): Summe der angesagten Wahrscheinlichkeiten der ersten 1/2/3.</summary>
        public long E1, E2, E3;
        /// <summary>Summe der Wahrscheinlichkeit, die die Prognose dem gab, der wirklich kam (<c>pa</c>), und die gleichmäßiges
        /// Raten über die Meldeliste ergäbe (<c>pb</c>) — Tausendstel (0.659.0).</summary>
        public long Pa, Pb;
        public void Add(int top1, int top2, int top3, int of, int e1, int e2, int e3, int pa, int pb)
        {
            Fixtures++; Top1 += top1; Top2 += top2; Top3 += top3; Of += of; E1 += e1; E2 += e2; E3 += e3; Pa += pa; Pb += pb;
        }
        public JsonObject ToJson() => new()
        {
            ["fixtures"] = Fixtures, ["top1"] = Top1, ["top2"] = Top2, ["top3"] = Top3, ["of"] = Of,
            ["e1"] = E1, ["e2"] = E2, ["e3"] = E3, ["pa"] = Pa, ["pb"] = Pb,
        };
    }

    /// <summary>Spielerkarte: Eröffnungsprofil + Online-Konten (<paramref name="onlySure"/>: nur „sicher" — für Teilen-Links).
    /// <paramref name="reveal"/> = ein Admin fragt: Konten Minderjähriger vollständig (0.625.0) — nie zusammen mit <paramref name="onlySure"/>.
    /// <paramref name="prep"/>: die Spielervorbereitung fragt (0.638.0) — nur dann trägt ein Spieler ohne Meldeliste und Liga-Karte allein
    /// mit seinen Konten eine Karte; LeagueHub kennt ihn nicht, wie vor 0.637.0.</summary>
    public async Task<JsonObject?> CardAsync(string fide, bool onlySure, CancellationToken ct, bool reveal = false, bool prep = false)
    {
        var p = await _db.LeaguePlayerProfiles.AsNoTracking().Where(x => x.FideId == fide)
            .Select(x => new { x.ProfileJson, x.Name, x.GameCount }).FirstOrDefaultAsync(ct);
        var acc = await _db.LeagueOnlineAccounts.AsNoTracking().Where(a => a.FideId == fide).ToListAsync(ct);
        // Spieler ohne FIDE-ID (0.730.0): nie eine Liga-Karte, aber eine Karte zum Pflegen der Konten, sobald er in einer
        // Meldeliste steht — auch ohne Konto.
        var noFide = LeagueNames.IsNoFideKey(fide) ? await LeagueNoFidePlayers.PlayerAsync(_db, fide, ct) : null;
        if (p is null && noFide is null
            && (acc.Count == 0 || !prep && !await LeagueOnlineAccountService.LeagueKnowsAsync(_db, fide, ct))) return null;
        var card = noFide is not null ? new JsonObject { ["fide"] = "", ["key"] = fide, ["name"] = noFide.Name, ["n"] = 0 }
            : p is null ? new JsonObject { ["fide"] = fide, ["n"] = 0 } : JsonNode.Parse(p.ProfileJson)!.AsObject();
        // „Letzte Partien“ nicht aus der gespeicherten Karte: die behielte ihre alte Reihenfolge bis zum nächsten Neurechnen, und
        // der Klick sucht die Zeile in RecentAsync. Die Spielervorbereitung rechnet ihre eigenen.
        if (p is not null && noFide is null && !prep && (await RecentAsync(fide, ct))?["games"] is JsonArray games)
        {
            foreach (var g in games) g!.AsObject().Remove("pgn");
            card["recent"] = games.DeepClone();
        }
        var shown = acc.Where(a => !onlySure || a.Confidence == LeagueOnlineAccountService.Sure).OrderBy(a => a.Id).ToList();
        // Minderjährige (0.610.0): angemeldet steht nur DASS es ein Konto gibt, über einen Teilen-Link gar nichts.
        var hidden = (await LeagueHiddenAccounts.FidesAsync(_db, new[] { fide }, ct)).Contains(fide);
        card["accounts"] = new JsonArray((hidden && onlySure ? new List<LeagueOnlineAccount>() : shown)
            .Select(a => (JsonNode)LeagueOnlineAccountService.ToJson(a, full: !onlySure, hidden: hidden, reveal: reveal && !onlySure)).ToArray());
        // Online-Partien der gezeigten Konten — der Baum kann sie einbeziehen, auch ohne eine einzige Brettpartie. Die der
        // UNSICHEREN zählt der Baum seit 0.612.0 nur auf Wunsch mit (Schalter „auch unsichere Konten").
        card["online"] = shown.Sum(a => a.GameCount);
        card["onlineUnsure"] = shown.Where(a => a.Confidence != LeagueOnlineAccountService.Sure).Sum(a => a.GameCount);
        return card;
    }

    /// <summary>Alle Partien des Spielers — die fremden UND die der Vereins-Datenbank (auch auf Teilen-Links: „pgn sind
    /// nicht geschützt", Wunsch des Nutzers).</summary>
    public Task<(string Name, string Pgn)?> PgnAsync(string fide, CancellationToken ct) => new LeagueProfileStore(_db, _cache).PgnAsync(fide, ct);

    /// <summary>Fremde Partiesammlung einspielen (<see cref="LeagueProfileStore.ImportGamesAsync"/>).</summary>
    public Task<(int Games, int Players)> ImportGamesAsync(string pgn, string source, CancellationToken ct) =>
        new LeagueProfileStore(_db).ImportGamesAsync(pgn, source, ct);

    /// <summary>Die letzten Partien der Karte samt PGN (<see cref="LeagueProfileStore.RecentAsync"/>).</summary>
    public Task<JsonObject?> RecentAsync(string fide, CancellationToken ct, string? color = null) =>
        new LeagueProfileStore(_db, _cache).RecentAsync(fide, ct, color);

    /// <summary>Eröffnungsbaum des Spielers mit einer Farbe ab einer Zugfolge (<see cref="LeagueProfileStore.TreeAsync"/>).</summary>
    public Task<JsonObject?> TreeAsync(string fide, string color, string? line, CancellationToken ct,
        LeagueProfileStore.TreeFilter? filter = null) =>
        new LeagueProfileStore(_db, _cache).TreeAsync(fide, color is "s" or "b" ? "s" : "w", line, ct, filter);

    /// <summary>Eröffnungsprofil der Karte über gefilterte Partien (<see cref="LeagueProfileStore.ProfileAsync"/>, 0.617.0).</summary>
    public Task<JsonObject?> ProfileAsync(string fide, CancellationToken ct, LeagueProfileStore.TreeFilter? filter = null) =>
        new LeagueProfileStore(_db, _cache).ProfileAsync(fide, ct, filter);

    // ---- Teilen-Links -------------------------------------------------------------------------------

    /// <summary>Wie oft diese Instanz eine Liga-Ansicht ganz geparst hat (Tests: Cache der Teilen-Ansicht).</summary>
    internal int FixtureParses { get; private set; }

    private async Task<(JsonObject League, JsonObject Fixture)?> FixtureAsync(int tnr, int round, string team, CancellationToken ct)
    {
        var json = await LeagueJsonAsync(tnr, ct);
        if (json is null) return null;
        FixtureParses++;
        var l = JsonNode.Parse(json)!.AsObject();
        var fx = l["fixtures"]?[team]?[round.ToString()]?.AsObject();
        return fx is null ? null : (l, fx);
    }

    private static bool Shareable(JsonObject fx) =>
        fx["bye"] is null && fx["status"]?.GetValue<string>() is "open" or "played" && fx["boards"] is JsonArray;

    /// <summary>144 Bit statt der 128 der anderen Teilen-Links; ohne Eindeutigkeits-Abfrage, weil das Token hier der
    /// Primaerschluessel ist (eine Kollision scheitert laut am Insert).</summary>
    public static string NewToken() => ShareTokens.New(18);

    /// <summary>Ablauf: <see cref="ShareKeepMonths"/> Monate nach der Runde — bei einer schon gespielten (oder undatierten) Runde
    /// <see cref="ShareKeepMonths"/> Monate ab heute, ein frisch angelegter Link gilt also immer mindestens so lange.</summary>
    public static DateOnly ExpiresFor(string? date, DateOnly today)
    {
        var d = (date ?? "").Split(' ').LastOrDefault();
        var day = LeagueDates.Parse(d) ?? today;
        if (day < today) day = today;
        return day.AddMonths(ShareKeepMonths);
    }

    /// <summary>Dieselbe Frist für einen Rundentermin als Datum (Link auf eine einzelne Partie, <see cref="LeagueGameShares"/>).</summary>
    public static DateOnly ExpiresForDate(DateOnly? date, DateOnly today) => (date is { } d && d > today ? d : today).AddMonths(ShareKeepMonths);

    /// <summary>Link anlegen (gleiche Begegnung = gleicher Link, solange er gilt — je Verein). null = nicht teilbar. Der Link
    /// gehört dem Verein <paramref name="club"/>: was darüber hochgeladen wird, landet in SEINER Vereins-Datenbank.</summary>
    public async Task<LeagueShare?> CreateShareAsync(LeagueClub club, int tnr, int round, string team, int? userId, CancellationToken ct)
    {
        var f = await FixtureAsync(tnr, round, team, ct);
        if (f is null || !Shareable(f.Value.Fixture)) return null;
        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        var existing = await _db.LeagueShares.FirstOrDefaultAsync(s => s.ClubId == club.Id && s.Tnr == tnr && s.Round == round && s.Team == team, ct);
        if (existing is not null)
        {
            if (existing.Expires >= today) return existing;
            // Abgelaufen, aber noch nicht aufgeräumt (das passiert nur beim Aktualisieren): der eindeutige Index
            // ließe keinen zweiten Link zu, und den toten zurückzugeben hieße „Link ungültig" beim Empfänger.
            _db.LeagueShares.Remove(existing);
        }
        var share = new LeagueShare
        {
            Token = NewToken(), ClubId = club.Id, Tnr = tnr, Round = round, Team = team, CreatedByUserId = userId, CreatedAt = DateTime.UtcNow,
            Expires = ExpiresFor(f.Value.Fixture["date"]?.GetValue<string>(), today),
        };
        _db.LeagueShares.Add(share);
        // Zwei gleichzeitige Anfragen (Doppeltipp, zwei Verwalter) laufen in den eindeutigen Index (ClubId, Tnr, Round, Team):
        // dann gilt der Link der anderen Anfrage — an Ort und Stelle aufgelöst wie in Startup/DatabaseSetup.cs beschrieben,
        // statt 500 (G1-006).
        try
        {
            if (!await _db.SaveIgnoringUniqueRaceAsync(_log, ct))
                return await _db.LeagueShares.AsNoTracking()
                    .FirstAsync(s => s.ClubId == club.Id && s.Tnr == tnr && s.Round == round && s.Team == team, ct);
        }
        catch (DbUpdateConcurrencyException) when (existing is not null)
        {
            // Derselbe Wettlauf auf dem Pfad „abgelaufener Link wird ersetzt“: die andere Anfrage hat den toten Link schon
            // gelöscht, unser Löschen trifft 0 Zeilen. Dann gilt ihr frischer Link (GA-07/G1-006) statt 500.
            _db.ChangeTracker.Clear();
            var current = await _db.LeagueShares.AsNoTracking()
                .FirstOrDefaultAsync(s => s.ClubId == club.Id && s.Tnr == tnr && s.Round == round && s.Team == team && s.Expires >= today, ct);
            if (current is null) throw;
            return current;
        }
        return share;
    }

    /// <summary>Einen Link des Vereins löschen (der eines anderen Vereins ist „nicht gefunden").</summary>
    public async Task<bool> DeleteShareAsync(LeagueClub club, string token, CancellationToken ct)
    {
        var s = await _db.LeagueShares.FindAsync(new object[] { token }, ct);
        if (s is null || s.ClubId != club.Id) return false;
        _db.LeagueShares.Remove(s);
        await _db.SaveChangesAsync(ct);
        return true;
    }

    /// <summary>Gilt dieser Teilen-Link noch? (Die Upload-Wege ohne Anmeldung hängen daran.)</summary>
    public async Task<bool> ShareValidAsync(string token, CancellationToken ct) => await ValidShareAsync(token, ct) != null;

    /// <summary>Liga, Runde und Verein eines gültigen Teilen-Links, sonst <c>null</c> (0.673.0, Paarungen der Begegnung).</summary>
    public async Task<(int Tnr, int Round, string Team)?> ShareFixtureAsync(string token, CancellationToken ct) =>
        await ValidShareAsync(token, ct) is { } s ? (s.Tnr, s.Round, s.Team) : null;

    /// <summary>Die Liga (Turnier-Nr.) eines gültigen Teilen-Links, sonst <c>null</c> (0.628.0, Spalte „Liga" der Quellen-Tabelle).</summary>
    public async Task<int?> ShareTnrAsync(string token, CancellationToken ct) => (await ValidShareAsync(token, ct))?.Tnr;

    /// <summary>Das Token des gültigen Links in der Schreibweise SEINER Zeile — <c>null</c> = kein gültiger Link. Die
    /// Spalte vergleicht in MariaDB groß/klein- und akzent-blind (Collation der Datenbank): „abc…" und „Ábc…" finden auch
    /// den Link „AbC…". Was am Link hängt (Vermerk an den Partien, Deckel je Link), hängt deshalb an diesem Token und
    /// nie am Wert aus der Route — sonst bekäme jede Schreibweise ihren eigenen Deckel, und der Rückbau per Original
    /// fände ihre Partien nicht (Codereview 2026-09-29, A2-009).</summary>
    public async Task<string?> ValidShareTokenAsync(string token, CancellationToken ct) => (await ValidShareAsync(token, ct))?.Token;

    /// <summary>Token (in der Schreibweise seiner Zeile, siehe <see cref="ValidShareTokenAsync"/>) und VEREIN eines gültigen
    /// Links (Mandanten-Schritt 2026-10-07: der Verein kommt bei <c>/api/league/s/{token}/…</c> aus <see cref="LeagueShare.ClubId"/>,
    /// nie aus der Anfrage) — <c>null</c> = kein gültiger Link.</summary>
    public async Task<(string Token, LeagueClub Club)?> ShareContextAsync(string token, CancellationToken ct)
    {
        if (await ValidShareAsync(token, ct) is not { } s) return null;
        var club = await _db.LeagueClubs.AsNoTracking().FirstOrDefaultAsync(c => c.Id == s.ClubId, ct);
        return club is null ? null : (s.Token, club);
    }

    /// <summary>Trenner zwischen Token und gewählter Runde (0.899.0): <c>{token}~{runde}</c>. Base64url kennt kein „~".</summary>
    public const char ShareRoundSeparator = '~';

    /// <summary>„abc~5" → („abc", 5); ohne oder mit unlesbarer Runde → (Eingabe, null).</summary>
    internal static (string Token, int? Round) SplitShareToken(string token)
    {
        var i = token.LastIndexOf(ShareRoundSeparator);
        if (i <= 0) return (token, null);
        return int.TryParse(token.AsSpan(i + 1), System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out var r) && r > 0
            ? (token[..i], r) : (token, null);
    }

    /// <summary>Gültiger Link — mit <c>{token}~{runde}</c> (0.899.0, Wunsch 2026-11-08: „der anonyme Link soll es ermöglichen, innerhalb
    /// der Liga, in der er geteilt wurde, die Runden zu wechseln") eine Kopie, die auf DIESE Runde derselben Liga und Mannschaft zeigt,
    /// sofern sie teilbar ist (<see cref="ShareRoundsAsync"/>); alles, was am Link hängt (Token, Verein, Ablauf), bleibt das des Links.</summary>
    private async Task<LeagueShare?> ValidShareAsync(string token, CancellationToken ct)
    {
        var (raw, round) = SplitShareToken(token);
        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        var s = await _db.LeagueShares.AsNoTracking().FirstOrDefaultAsync(x => x.Token == raw && x.Expires >= today, ct);
        if (s is null || round is null || round == s.Round) return s;
        if (!(await ShareRoundsAsync(s, ct)).Any(r => r.Round == round)) return null;
        return new LeagueShare
        {
            Token = s.Token, ClubId = s.ClubId, Tnr = s.Tnr, Round = round.Value, Team = s.Team, Expires = s.Expires,
            CreatedByUserId = s.CreatedByUserId, CreatedAt = s.CreatedAt,
        };
    }

    /// <summary>Eine teilbare Runde der Mannschaft des Links (Auswahl auf der Teilen-Seite).</summary>
    public sealed record ShareRound(int Round, string? Date, string? Opp, bool? Home, string? Status);

    private sealed record ShareRoundsKey(int Tnr, string Team, DateTime GeneratedAt);

    /// <summary>Die teilbaren Runden der Liga des Links für seine Mannschaft, aufsteigend — im Cache bis zum nächsten Rechnen der Ansicht.</summary>
    private async Task<IReadOnlyList<ShareRound>> ShareRoundsAsync(LeagueShare s, CancellationToken ct)
    {
        var generated = await _db.LeagueViews.AsNoTracking().Where(v => v.Tnr == s.Tnr)
            .Select(v => (DateTime?)v.GeneratedAt).FirstOrDefaultAsync(ct);
        if (generated is null) return Array.Empty<ShareRound>();
        var key = new ShareRoundsKey(s.Tnr, s.Team, generated.Value);
        if (_cache != null && _cache.TryGetValue(key, out IReadOnlyList<ShareRound>? hit) && hit != null) return hit;
        var json = await LeagueJsonAsync(s.Tnr, ct);
        var list = new List<ShareRound>();
        if (json != null && JsonNode.Parse(json)?["fixtures"]?[s.Team] is JsonObject byRound)
            foreach (var (k, v) in byRound)
                if (int.TryParse(k, out var r) && v is JsonObject fx && Shareable(fx))
                    list.Add(new ShareRound(r, fx["date"]?.GetValue<string>(), fx["opp"]?.GetValue<string>(),
                        fx["home"]?.GetValue<bool>(), fx["status"]?.GetValue<string>()));
        list.Sort((a, b) => a.Round.CompareTo(b.Round));
        _cache?.Set(key, (IReadOnlyList<ShareRound>)list, new MemoryCacheEntryOptions { Size = 1, SlidingExpiration = LeagueProfileStore.CacheIdle });
        return list;
    }

    /// <summary>Wohin ein Teilen-Link zeigt — AUCH wenn er abgelaufen ist (0.846.4, Wunsch 2026-10-26: „wenn man eingeloggt ist und
    /// ein Link abgelaufen ist, aber das sowieso sehen darf, sollte die Seite auch aufgehen"): ein Angemeldeter mit
    /// <c>league.view</c> wird damit auf die Prognose der Begegnung geleitet statt vor „Link ungültig" zu stehen. <c>null</c> =
    /// den Link gab es nie oder er wurde widerrufen (Zeile gelöscht). Nur für Angemeldete gedacht — ohne Anmeldung gilt weiter
    /// <see cref="ValidShareAsync"/>.</summary>
    public async Task<(int Tnr, int Round, string Team, DateOnly Expires, bool Expired)?> ShareTargetAsync(string token, CancellationToken ct)
    {
        var (raw, round) = SplitShareToken(token);
        var s = await _db.LeagueShares.AsNoTracking().FirstOrDefaultAsync(x => x.Token == raw, ct);
        return s is null ? null : (s.Tnr, round ?? s.Round, s.Team, s.Expires, s.Expires < DateOnly.FromDateTime(DateTime.UtcNow));
    }

    /// <summary>So lange hält der Cache die fertige Teilen-Ansicht eines Links (Codereview N4-003).</summary>
    internal static readonly TimeSpan ShareViewTtl = TimeSpan.FromSeconds(60);

    private sealed record ShareViewKey(string Token, int Round, DateOnly Expires, DateTime? GeneratedAt, long Epoch);

    /// <summary>Öffentliche Ansicht eines Links: genau diese Begegnung, Online-Konten nur „sicher".
    /// <para>Jeder Aufruf der Seite (und <c>/sources</c>) parste die GANZE Liga-Ansicht und klonte die Begegnung (Codereview
    /// 2026-09-29, N4-003). Jetzt je Link <see cref="ShareViewTtl"/> lang im Cache, Schlüssel samt
    /// <see cref="LeagueView.GeneratedAt"/> und <see cref="ViewsEpoch"/> (jedes Rechnen/Patchen der Ansichten liest neu);
    /// geprüft wird der Link trotzdem bei jedem Aufruf (ein widerrufener gilt sofort nicht mehr). Ausgeliefert wird eine
    /// Kopie — byte-gleich zur frisch gebauten.</para></summary>
    public async Task<JsonObject?> PublicShareAsync(string token, CancellationToken ct)
    {
        var s = await ValidShareAsync(token, ct);
        if (s is null) return null;
        var gen = await _db.LeagueViews.AsNoTracking().Where(v => v.Tnr == s.Tnr).Select(v => (DateTime?)v.GeneratedAt).FirstOrDefaultAsync(ct);
        var key = new ShareViewKey(s.Token, s.Round, s.Expires, gen, ViewsEpoch);
        if (_cache != null && _cache.TryGetValue(key, out JsonObject? hit) && hit != null) return (JsonObject)hit.DeepClone();
        var view = await BuildPublicShareAsync(s, gen ?? default, ct);
        if (view != null)
            _cache?.Set(key, (JsonObject)view.DeepClone(), new MemoryCacheEntryOptions { Size = 1, AbsoluteExpirationRelativeToNow = ShareViewTtl });
        return view;
    }

    private async Task<JsonObject?> BuildPublicShareAsync(LeagueShare s, DateTime gen, CancellationToken ct)
    {
        var f = await FixtureAsync(s.Tnr, s.Round, s.Team, ct);
        if (f is null || !Shareable(f.Value.Fixture)) return null;
        var fx = f.Value.Fixture.DeepClone().AsObject();
        foreach (var r in fx["roster"]?.AsArray() ?? new JsonArray())
        {
            var acc = r?["acc"]?.AsArray();
            if (acc is null) continue;
            r!["acc"] = new JsonArray(acc.Where(a => a?["conf"]?.GetValue<string>() == "sicher").Select(a => a!.DeepClone()).ToArray());
        }
        var club = await _db.LeagueClubs.AsNoTracking().FirstOrDefaultAsync(c => c.Id == s.ClubId, ct);
        var rounds = new JsonArray((await ShareRoundsAsync(s, ct)).Select(r => (JsonNode)new JsonObject
        {
            ["round"] = r.Round, ["date"] = r.Date, ["opp"] = r.Opp, ["home"] = r.Home, ["status"] = r.Status,
        }).ToArray());
        return new JsonObject
        {
            // 0.899.0: die teilbaren Runden derselben Liga für die Mannschaft — die Seite wechselt mit {token}~{runde} dorthin
            ["rounds"] = rounds,
            // der Verein des Links (Name + Anonymisierungs-Name) — die Seite des Links ersetzt mit SEINEM Namen
            ["club"] = club is null ? null : new JsonObject { ["id"] = club.Id, ["name"] = club.Name, ["anonName"] = club.AnonName },
            ["league"] = f.Value.League["name"]?.DeepClone(), ["season"] = f.Value.League["season"]?.DeepClone(),
            ["round"] = s.Round, ["team"] = s.Team, ["fixture"] = fx,
            ["generated"] = ToLocal(gen).ToString("dd.MM.yyyy, HH:mm"), ["expires"] = s.Expires.ToString("yyyy-MM-dd"),
        };
    }

    /// <summary>Darf dieser Link die Karte/PGN dieses Spielers zeigen? (Nur Spieler der geteilten Meldeliste.) Jeder Klick
    /// auf einer geteilten Karte fragt das, auch jeder im Eröffnungsbaum — die Meldeliste kommt deshalb je Ansicht EINMAL
    /// aus dem Liga-JSON (<see cref="ShareRosterAsync"/>), statt je Anfrage die ganze Liga zu parsen und die Begegnung zu
    /// klonen (Codereview 2026-09-29, N4-003).</summary>
    public async Task<bool> ShareCoversAsync(string token, string fide, CancellationToken ct)
    {
        var s = await ValidShareAsync(token, ct);
        return s is not null && (await ShareRosterAsync(s, ct)).Contains(fide);
    }

    private sealed record ShareRosterKey(int Tnr, int Round, string Team, DateTime GeneratedAt);

    /// <summary>Die FIDE-IDs der Meldeliste einer geteilten Begegnung (leer, wenn sie nicht teilbar ist) — im Cache bis zum
    /// nächsten Rechnen der Ansicht (<see cref="LeagueView.GeneratedAt"/>). Was danach noch in das JSON geschrieben wird
    /// (Partienzahlen, Konten), ändert die Meldeliste nicht.</summary>
    private async Task<HashSet<string>> ShareRosterAsync(LeagueShare s, CancellationToken ct)
    {
        var generated = await _db.LeagueViews.AsNoTracking().Where(v => v.Tnr == s.Tnr)
            .Select(v => (DateTime?)v.GeneratedAt).FirstOrDefaultAsync(ct);
        if (generated is null) return new HashSet<string>(StringComparer.Ordinal);
        var key = new ShareRosterKey(s.Tnr, s.Round, s.Team, generated.Value);
        if (_cache != null && _cache.TryGetValue(key, out HashSet<string>? hit) && hit != null) return hit;
        var f = await FixtureAsync(s.Tnr, s.Round, s.Team, ct);
        var fides = f is null || !Shareable(f.Value.Fixture) ? new HashSet<string>(StringComparer.Ordinal)
            : (f.Value.Fixture["roster"]?.AsArray() ?? new JsonArray()).Select(r => r?["fide"]?.GetValue<string>() ?? r?["key"]?.GetValue<string>())
                .OfType<string>().ToHashSet(StringComparer.Ordinal);
        _cache?.Set(key, fides, new MemoryCacheEntryOptions { Size = 1, SlidingExpiration = LeagueProfileStore.CacheIdle });
        return fides;
    }

    private async Task CleanupSharesAsync(CancellationToken ct)
    {
        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        var old = await _db.LeagueShares.Where(s => s.Expires < today).ToListAsync(ct);
        if (old.Count == 0) return;
        _db.LeagueShares.RemoveRange(old);
        await _db.SaveChangesAsync(ct);
    }
}
