using System.Diagnostics;
using System.Text;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.Games;

namespace RookHub.Api.Services.League;

/// <summary>
/// Welche Liga-Partie der Stapel als Nächstes rechnet (0.665.0, Wunsch 2026-10-05: „analysier im Hintergrund auch alle
/// Partien für LeagueHub — zumindest von Spielern, die aktuell in der Liga mitspielen. Erst die neuesten Partien (2 Jahre
/// zurück), dann immer bevorzugt die Gegner von Schwaz nächste Runde (seit dem Mandanten-Schritt 2026-10-07: die Gegner JEDES
/// Vereins in <see cref="LeagueClub"/>), dann der Rest, und wenn das alles fertig ist erst
/// wieder die Meisterpartien").
/// <list type="bullet">
/// <item>Quelle: die Profile (<see cref="LeaguePlayerProfile.Pgn"/>: Lumbra, Megabase, chess-results, Übertragungen) aller
/// Spieler mit FIDE-ID auf einer Meldeliste der laufenden Saison; nur Partien der letzten <see cref="Years"/> Jahre
/// (Datum im Kopf, ein Jahr allein reicht), nur aus der Grundstellung.</item>
/// <item>Zweite Quelle (2026-10-05): die Online-Partien derselben Spieler, aber nur langsamer als Blitz
/// (<see cref="SlowSpeeds"/>) — rund 28 600 Partien neben den 13 000 aus den Profilen. Dieselbe Entdopplung
/// ueber den Zug-Schluessel: wer dieselbe Partie in beiden Quellen hat, bekommt sie einmal.</item>
/// <item>Die gebaute Liste haelt je Partie ihr PGN im Speicher, im Schnitt rund 2 KB. Am 2026-12-21 standen im
/// Fenster rund 150 000 Profilpartien (Dubletten mitgezaehlt) und 43 000 Online-Partien, geschaetzt also 300 bis
/// 400 MB in einem Prozess, der 6 GB darf. Waechst der Bestand weiter deutlich, muss die Liste Zeiger statt
/// Text halten.</item>
/// <item>Reihenfolge: erst die Spieler der Gegner der Vereine in der nächsten noch nicht gespielten Runde (je Mannschaft eines
/// Vereins), dann alle übrigen — jeweils die neueste Partie zuerst.</item>
/// <item>Dieselbe Partie in zwei Profilen (zwei Ligaspieler gegeneinander) zählt einmal; eine schon gerechnete (eigene
/// Liga-Analyse oder die Analyse einer Vereinspartie mit denselben Zügen) wird übersprungen.</item>
/// </list>
/// Die Liste lebt im Speicher und wird alle <see cref="Refresh"/> neu gebaut (die nächste Runde rückt vor, neue Partien
/// kommen in die Profile) — seit 2026-12-21 im HINTERGRUND (<see cref="RefreshIfDue"/>): bis die neue fertig ist, gilt die
/// alte weiter. <see cref="ParsedGames"/> merkt sich, was schon zerlegt ist.
/// <para><b>Nachgespielt wird nur die Partie, die gerade drankommt</b> (2026-12-21): ein Nachspielen kostet rund 15 ms und
/// 26 MB Müll. Die Schachzeichen aller 43 000 Online-Partien beim Aufbau hießen 12 Minuten auf knapp 5 Kernen, das Prüfen der
/// 49 000 schon gerechneten nach jedem Neustart noch einmal so viel. Jetzt setzt <see cref="NextAsync"/> die Zeichen
/// (<see cref="WithCheckMarks"/>), und der erste Aufbau lädt die gerechneten vorab (<see cref="AnalyzedKeysAsync"/>).</para>
/// </summary>
public sealed class LeagueAnalysisQueue
{
    /// <summary>Wie weit zurueck Partien aus den Profilen genommen werden. Seit 2026-10-05 fuenf statt
    /// zwei Jahre (Wunsch: „mach mal die letzten 5 Jahre der Ligaspieler") — gemessen am selben Tag rund
    /// 13 000 Partien statt 3500, waehrend die Profile insgesamt 56 000 tragen. Der Preis steht im
    /// Klassenkommentar: die Liste im Speicher waechst mit dem Fenster.</summary>
    public const int Years = 5;

    /// <summary>Welche Online-Partien ueberhaupt in Frage kommen: alles LANGSAMER als Blitz (Wunsch
    /// 2026-10-05). Bullet und Blitz bleiben draussen — es sind mit Abstand die meisten (704 000 von
    /// 752 000), und eine Suche bis Tiefe 30 sagt ueber eine Partie, die in Minuten gespielt wurde,
    /// wenig ueber die Spielweise ihres Spielers. Fernschach ist ausdruecklich dabei.</summary>
    public static readonly string[] SlowSpeeds = ["rapid", "classical", "correspondence"];
    public static readonly TimeSpan Refresh = TimeSpan.FromHours(1);

    /// <summary>Nach einem gescheiterten Aufbau frühestens so viel später der nächste Versuch.</summary>
    internal static readonly TimeSpan RetryAfter = TimeSpan.FromMinutes(5);
    /// <summary>So lange darf EINE Abfrage des Aufbaus dauern. Die Vorgabe von 30 s riss auf Prod, sobald die Datenbank nebenher
    /// viel zu tun hatte (25./26.12.2026: neun gescheiterte Aufbauten); auf den Hintergrundaufbau wartet niemand.</summary>
    private static readonly TimeSpan QueryTimeout = TimeSpan.FromMinutes(3);
    /// <summary>So viele Online-Konten je Abfrage. Ein Konto trägt bis zu 56 000 Partien; 20 Konten brauchten auf Prod mit kaltem
    /// Datenbankspeicher 37 s (gemessen 2026-12-26).</summary>
    private const int AccountsPerQuery = 5;
    /// <summary>Ab dieser Dauer steht ein Durchlauf von <see cref="NextAsync"/> im Protokoll.</summary>
    private static readonly TimeSpan SlowWalk = TimeSpan.FromSeconds(5);

    /// <param name="Key">Zug-Schlüssel OHNE Schachzeichen — nicht der <see cref="GameAnalysis.MovesHash"/>, der sie mitzählt.</param>
    /// <param name="Bare">Online-Partie: im PGN fehlen die Schachzeichen noch.</param>
    public sealed record Item(string Pgn, string Key, bool Opponent, DateOnly Date, bool Bare = false);

    private readonly IServiceScopeFactory _scopes;
    private readonly ILogger<LeagueAnalysisQueue> _logger;
    private readonly object _gate = new();
    private List<Item>? _items;                       // null = es gab noch keinen erfolgreichen Aufbau
    private DateTime _nextBuild = DateTime.MinValue;
    private Task _building = Task.CompletedTask;
    private ParsedGames _parsed = new();              // nur der laufende Aufbau fasst ihn an, und es läuft höchstens einer
    private readonly HashSet<string> _done = new(StringComparer.Ordinal);
    private readonly HashSet<string> _retry = new(StringComparer.Ordinal);   // Einreihen gescheitert: mit der nächsten Liste wieder offen

    public LeagueAnalysisQueue(IServiceScopeFactory scopes, ILogger<LeagueAnalysisQueue> logger)
    {
        _scopes = scopes;
        _logger = logger;
    }

    /// <summary>Der laufende (oder zuletzt beendete) Aufbau. Wirft nie; beim Herunterfahren wartet der Stapel darauf.</summary>
    internal Task Building { get { lock (_gate) return _building; } }

    /// <summary>
    /// Stößt den Aufbau im Hintergrund an, wenn er fällig ist und keiner läuft. → Gibt es eine Liste (auch eine leere oder
    /// die alte)? <c>false</c> nur bis zum ersten gelungenen Aufbau: dann darf der Aufrufer NICHT zu den Meisterpartien
    /// weitergehen, sonst kämen sie nach jedem Neustart vor den Liga-Partien dran.
    /// </summary>
    /// <param name="stopping">Gilt für den ganzen Aufbau, nicht nur für diesen Aufruf — das Signal zum Herunterfahren.</param>
    public bool RefreshIfDue(DateTime now, CancellationToken stopping)
    {
        lock (_gate)
        {
            if (_building.IsCompleted && now >= _nextBuild) _building = Task.Run(() => RebuildAsync(now, stopping), CancellationToken.None);
            return _items is not null;
        }
    }

    private async Task RebuildAsync(DateTime now, CancellationToken stopping)
    {
        var watch = Stopwatch.StartNew();
        try
        {
            using var scope = _scopes.CreateScope();   // eigener DbContext: der des Takts ist längst wieder weg
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            if (db.Database.IsRelational()) db.Database.SetCommandTimeout(QueryTimeout);
            bool first;
            lock (_gate) first = _items is null;
            // Nur einmal: was danach gerechnet wird, merkt sich NextAsync selbst.
            var analyzed = first ? await AnalyzedKeysAsync(db, stopping) : [];
            var (items, parsed, fresh) = await BuildAsync(db, now, _parsed, stopping);
            _parsed = parsed;
            // Leer kostet nichts und heißt meist „noch keine Liga eingespielt" — dann wie bisher beim nächsten Takt wieder nachsehen.
            lock (_gate) { _done.UnionWith(analyzed); _done.ExceptWith(_retry); _retry.Clear(); _items = items; _nextBuild = items.Count == 0 ? now : now + Refresh; }
            _logger.Log(items.Count == 0 ? LogLevel.Debug : LogLevel.Information,
                "Liga-Warteschlange aufgebaut in {ElapsedMs} ms: {Games} Partien, {Parsed} neu zerlegt, {Cached} aus dem Zwischenspeicher",
                watch.ElapsedMilliseconds, items.Count, fresh, items.Count - fresh);
        }
        catch (Exception) when (stopping.IsCancellationRequested) { /* Herunterfahren */ }
        catch (Exception ex)
        {
            lock (_gate) _nextBuild = now + watch.Elapsed + RetryAfter;
            _logger.LogError(ex, "Liga-Warteschlange: Aufbau nach {ElapsedMs} ms gescheitert, die bisherige Liste gilt weiter", watch.ElapsedMilliseconds);
        }
    }

    /// <summary>Eine Partie, die sich nicht rechnen ließ (unspielbares PGN), nicht noch einmal anbieten.</summary>
    public void Skip(string key) { lock (_gate) _done.Add(key); }

    /// <summary>Das Einreihen ist gescheitert (Datenbank o. Ä.): die Partie steht mit dem nächsten Aufbau der Liste wieder an. Nicht
    /// sofort — eine, die immer scheitert, hielte sonst alle dahinter auf.</summary>
    public void Retry(string key) { lock (_gate) _retry.Add(key); }

    /// <summary>Die nächste noch nicht gerechnete Liga-Partie der vorhandenen Liste (<see cref="RefreshIfDue"/>) samt ihrem
    /// Zug-Schlüssel (kanonische SAN) — oder <c>null</c>.</summary>
    public async Task<(Item Item, string MovesHash)?> NextAsync(AppDbContext db, CancellationToken ct)
    {
        List<Item> items;
        lock (_gate) items = _items ?? [];
        var watch = Stopwatch.StartNew();
        int skipped = 0, looked = 0;
        var next = await WalkAsync();
        if (watch.Elapsed >= SlowWalk)
            _logger.LogInformation("Liga-Warteschlange: Durchlauf dauerte {ElapsedMs} ms, {Skipped} von {Games} Partien übersprungen, {Looked} davon neu geprüft",
                watch.ElapsedMilliseconds, skipped, items.Count, looked);
        return next;

        async Task<(Item Item, string MovesHash)?> WalkAsync()
        {
            foreach (var it in items)
            {
                lock (_gate) if (_done.Contains(it.Key)) { skipped++; continue; }
                var plies = GamePlies.Parse(it.Pgn, GameAnalysisDefaults.MaxPlies);
                if (plies is not { } p || p.Plies.Count == 0) { Skip(it.Key); skipped++; looked++; continue; }
                var hash = LeagueClubService.HashOf(p.Plies.Select(x => x.San).ToList());
                var analyzed = await db.GameAnalyses.AnyAsync(a => a.MovesHash == hash && a.Status != GameAnalysisStatus.Failed, ct)
                    || await db.GameAnalyses.AnyAsync(a => a.Origin == GameAnalysisOrigin.Club && a.EngineId == null && a.Status != GameAnalysisStatus.Failed
                        && db.LeagueClubGames.Any(c => c.Id == a.LeagueClubGameId && c.MovesHash == hash), ct);
                Skip(it.Key);   // so oder so erledigt: gleich eingereiht oder schon gerechnet
                if (!analyzed) return (it.Bare ? it with { Pgn = WithCheckMarks(it.Pgn), Bare = false } : it, hash);
                skipped++; looked++;
            }
            return null;
        }
    }

    /// <summary>
    /// Die Zug-Schlüssel (<see cref="Item.Key"/>) aller schon gerechneten Partien — dieselben Bedingungen wie die Prüfung in
    /// <see cref="NextAsync"/>, die vor dem Einreihen bestehen bleibt. Aus dem PGN gelesen, nicht nachgespielt:
    /// <see cref="GameAnalysis.MovesHash"/> zählt die Schachzeichen mit und passt deshalb nicht zum Schlüssel der Liste. Was
    /// hier durchrutscht (andere Schreibweise eines Zugs), findet die Einzelprüfung.
    /// </summary>
    internal static async Task<HashSet<string>> AnalyzedKeysAsync(AppDbContext db, CancellationToken ct)
    {
        var keys = new HashSet<string>(StringComparer.Ordinal);
        var own = db.GameAnalyses.AsNoTracking().Where(a => a.MovesHash != null && a.Status != GameAnalysisStatus.Failed).Select(a => a.Pgn);
        var club = db.LeagueClubGames.AsNoTracking().Where(c => db.GameAnalyses.Any(a => a.LeagueClubGameId == c.Id
            && a.Origin == GameAnalysisOrigin.Club && a.EngineId == null && a.Status != GameAnalysisStatus.Failed)).Select(c => c.Pgn);
        foreach (var pgns in new[] { own, club })
            await foreach (var pgn in pgns.AsAsyncEnumerable().WithCancellation(ct))
                if (PgnParser.SplitGames(pgn).FirstOrDefault().MoveText is { } moveText)
                    keys.Add(LeagueClubService.HashOf(PgnParser.ExtractMainlineSans(moveText)));
        return keys;
    }

    /// <summary>Das PGN einer Online-Partie der Liste mit Schach- und Mattzeichen — dafür wird sie nachgespielt.</summary>
    internal static string WithCheckMarks(string pgn)
    {
        var body = pgn.LastIndexOf("\n\n", StringComparison.Ordinal) + 2;
        var sans = pgn[body..].Split((char[])[' ', '\n'], StringSplitOptions.RemoveEmptyEntries).Where(t => !t.EndsWith('.')).ToList();
        return pgn[..body] + Numbered(SavedGamePgn.WithCheckMarks(sans)) + "\n";
    }

    /// <summary>
    /// Was ein Aufbau zerlegt hat, für den nächsten. Jeder Aufbau füllt einen NEUEN und übernimmt daraus nur, was er noch
    /// braucht — verschwundene Partien fallen so von selbst heraus. Die PGN-Texte sind dieselben Objekte wie in der Liste,
    /// der Zwischenspeicher hält also kaum eigenen Text (nur Partien, die in einem zweiten Profil stehen).
    /// </summary>
    internal sealed class ParsedGames
    {
        /// <summary>Je Profil (FIDE-ID) seine Partien im Fenster; gilt, solange <see cref="LeaguePlayerProfile.UpdatedAt"/> gleich bleibt.</summary>
        public Dictionary<string, (DateTime UpdatedAt, List<ProfileGame> Games)> Profiles { get; } = new(StringComparer.Ordinal);
        /// <summary>Je Online-Konto (Id) seine langsamen Partien im Fenster; gilt, solange der <see cref="AccountState"/> gleich bleibt.</summary>
        public Dictionary<int, (AccountState State, List<ProfileGame> Games)> Online { get; } = new();
    }

    internal sealed record ProfileGame(string Pgn, string Key, DateOnly Date);

    /// <summary>Woran man sieht, dass sich an den Partien eines Kontos nichts getan hat. Gespeicherte Online-Partien ändert niemand:
    /// <see cref="LeagueOnlineSync"/> hängt nur an (dann wandert der Merker oder die Anzahl), gelöscht wird das ganze Konto oder,
    /// bei einem anderen Namen, sein ganzer Bestand.</summary>
    internal readonly record struct AccountState(string FideId, string Site, string UserName, long SyncCursor, int GameCount);

    /// <summary>Die geordnete Liste ganz neu bauen, ohne Zwischenspeicher.</summary>
    internal static async Task<List<Item>> BuildAsync(AppDbContext db, DateTime now, CancellationToken ct) =>
        (await BuildAsync(db, now, new ParsedGames(), ct)).Items;

    /// <summary>Die geordnete Liste bauen (siehe Klassenkommentar). Was <paramref name="known"/> schon kennt, wird nicht noch
    /// einmal zerlegt; zurück kommen der Zwischenspeicher für das nächste Mal und wie viele Partien der Liste neu zerlegt sind.</summary>
    internal static async Task<(List<Item> Items, ParsedGames Parsed, int Fresh)> BuildAsync(AppDbContext db, DateTime now,
        ParsedGames known, CancellationToken ct)
    {
        var parsed = new ParsedGames();
        var fresh = 0;
        // Die laufende Saison JE REGION (Rest-Bug aus 0.712.0, behoben 0.720.0): mit der globalen jüngsten Saison fiele eine Region,
        // deren neue Saison noch nicht eingespielt ist, ganz heraus — und Vorsaisonen (z. B. Bundesliga 2024/25 für die Merkmale)
        // zählen nie mit.
        var leagues = await db.LeagueTournaments.AsNoTracking().Where(t => t.Stage == "Liga")
            .Select(t => new { t.Tnr, t.Season, t.Source }).ToListAsync(ct);
        if (leagues.Count == 0) return ([], parsed, 0);
        var current = leagues.GroupBy(t => LeagueRegions.Of(t.Source))
            .ToDictionary(g => g.Key, g => g.Select(t => t.Season).Max(StringComparer.Ordinal)!);
        var tnrs = leagues.Where(t => t.Season == current[LeagueRegions.Of(t.Source)]).Select(t => t.Tnr).ToList();
        var players = await db.LeaguePlayers.AsNoTracking().Where(p => tnrs.Contains(p.Tnr) && p.FideId != null && p.FideId != "")
            .Select(p => new { p.Tnr, p.Team, p.FideId }).ToListAsync(ct);
        var opponents = await NextRoundOpponentFidesAsync(db, tnrs, players.Select(p => (p.Tnr, p.Team, p.FideId!)).ToList(), ct);
        var fides = players.Select(p => p.FideId!).Distinct().ToList();

        var cutoff = DateOnly.FromDateTime(now).AddYears(-Years);
        var items = new List<Item>();
        var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var chunk in fides.Chunk(100))
        {
            // Erst nur der Stand: die Texte aller Profile sind zusammen Hunderte MB, gelesen werden die geänderten.
            var profiles = await db.LeaguePlayerProfiles.AsNoTracking().Where(p => chunk.Contains(p.FideId))
                .Select(p => new { p.FideId, p.UpdatedAt }).ToListAsync(ct);
            var changed = profiles.Where(p => !known.Profiles.TryGetValue(p.FideId, out var k) || k.UpdatedAt != p.UpdatedAt)
                .Select(p => p.FideId).ToList();
            var texts = changed.Count == 0 ? [] : await db.LeaguePlayerProfiles.AsNoTracking().Where(p => changed.Contains(p.FideId))
                .Select(p => new { p.FideId, p.UpdatedAt, p.Pgn }).ToDictionaryAsync(p => p.FideId, ct);
            foreach (var prof in profiles)
            {
                ct.ThrowIfCancellationRequested();
                var isNew = texts.TryGetValue(prof.FideId, out var text);
                if (!isNew && changed.Contains(prof.FideId)) continue;   // zwischen den beiden Abfragen gelöscht
                var entry = isNew ? (text!.UpdatedAt, GamesOf(text.Pgn, cutoff)) : known.Profiles[prof.FideId];
                parsed.Profiles[prof.FideId] = entry;
                foreach (var g in entry.Item2)
                {
                    if (g.Date < cutoff || !seen.Add(g.Key)) continue;   // seit dem Zerlegen aus dem Fenster gerutscht / doppelt
                    items.Add(new Item(g.Pgn, g.Key, opponents.Contains(prof.FideId), g.Date));
                    if (isNew) fresh++;
                }
            }
        }
        fresh += await AddOnlineGamesAsync(db, fides, opponents, cutoff, seen, items, known, parsed, ct);
        return (items.OrderByDescending(i => i.Opponent).ThenByDescending(i => i.Date).ToList(), parsed, fresh);
    }

    /// <summary>Die Partien eines Profils, die in Frage kommen: aus der Grundstellung, im Fenster, mit Zügen.</summary>
    private static List<ProfileGame> GamesOf(string? pgn, DateOnly cutoff)
    {
        var games = new List<ProfileGame>();
        foreach (var (headers, moveText) in PgnParser.SplitGames(pgn ?? string.Empty))
        {
            if (headers.TryGetValue("FEN", out var fen) && !string.IsNullOrWhiteSpace(fen)) continue;   // Stellungspartie
            if (DateOf(headers.GetValueOrDefault("Date")) is not { } date || date < cutoff) continue;
            var sans = PgnParser.ExtractMainlineSans(moveText);
            if (sans.Count < 2) continue;
            games.Add(new ProfileGame(PgnOf(headers, moveText), LeagueClubService.HashOf(sans), date));
        }
        return games;
    }

    /// <summary>
    /// Zweite Quelle (2026-10-05): die Online-Partien derselben Spieler (lichess, chess.com), aber nur die
    /// langsamen (<see cref="SlowSpeeds"/>). Gemessen an diesem Tag kommen damit rund 28 600 Partien dazu,
    /// waehrend die Profile 13 000 beisteuern.
    ///
    /// <para>Konten BEIDER Sicherheitsstufen zaehlen mit („sicher" und „wahrscheinlich", 23 300 zu 5300) —
    /// dieselbe Menge, die der Eroeffnungsbaum im Profil zeigt. Eine falsch zugeordnete Partie kostet hier
    /// Rechenzeit, aber nichts Bleibendes: die Analyse haengt an der PARTIE, nicht am Spieler.</para>
    ///
    /// <para>Entdoppelt wird ueber denselben Zug-Schluessel wie die Profilpartien: dieselbe Partie aus zwei
    /// Quellen steht einmal in der Liste. Die Zuege liegen als blankes SAN in einer Spalte, die Nummern
    /// kommen hier dazu — ohne sie liest kein PGN-Parser den Text als Partie.</para>
    /// </summary>
    /// <returns>Wie viele davon neu zerlegt wurden.</returns>
    private static async Task<int> AddOnlineGamesAsync(AppDbContext db, List<string> fides, HashSet<string> opponents,
        DateOnly cutoff, HashSet<string> seen, List<Item> items, ParsedGames known, ParsedGames parsed, CancellationToken ct)
    {
        var fresh = 0;
        var since = cutoff.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
        // Erst nur der Stand der Konten (ein paar tausend kurze Zeilen), dann die Partien der geänderten: alle Züge jede Stunde
        // neu zu lesen, hieß eine Million Zeilen zu durchsuchen. Der Stand wird VOR den Partien gelesen — kommt dazwischen
        // etwas dazu, passt er beim nächsten Aufbau nicht mehr, und das Konto wird noch einmal gelesen.
        var rank = fides.Select((f, i) => (f, i)).ToDictionary(x => x.f, x => x.i, StringComparer.Ordinal);
        var accounts = (await db.LeagueOnlineAccounts.AsNoTracking()
                .Select(a => new { a.Id, a.FideId, a.Site, a.UserName, a.SyncCursor, a.GameCount }).ToListAsync(ct))
            .Where(a => rank.ContainsKey(a.FideId))
            .OrderBy(a => rank[a.FideId]).ThenBy(a => a.Id)
            .Select(a => (a.Id, State: new AccountState(a.FideId, a.Site, a.UserName, a.SyncCursor, a.GameCount))).ToList();
        foreach (var chunk in accounts.Chunk(AccountsPerQuery))
        {
            var changed = chunk.Where(a => !known.Online.TryGetValue(a.Id, out var k) || k.State != a.State).Select(a => a.Id).ToList();
            var rows = changed.Count == 0 ? [] : (await db.LeagueOnlineGames.AsNoTracking()
                    .Where(g => changed.Contains(g.AccountId) && g.PlayedAt >= since && SlowSpeeds.Contains(g.Speed) && g.Plies >= 2)
                    .Select(g => new OnlineRow(g.Id, g.AccountId, g.PlayedAt, g.Speed, g.White, g.Result, g.Opponent, g.Moves))
                    .ToListAsync(ct))
                .GroupBy(g => g.AccountId).ToDictionary(g => g.Key, g => g.OrderBy(x => x.Id).ToList());

            foreach (var (id, state) in chunk)
            {
                ct.ThrowIfCancellationRequested();
                var isNew = changed.Contains(id);
                var entry = isNew ? (state, OnlineGamesOf(state, rows.GetValueOrDefault(id) ?? [])) : known.Online[id];
                parsed.Online[id] = entry;
                foreach (var g in entry.Item2)
                {
                    if (g.Date < cutoff || !seen.Add(g.Key)) continue;   // seit dem Lesen aus dem Fenster gerutscht / doppelt
                    items.Add(new Item(g.Pgn, g.Key, opponents.Contains(state.FideId), g.Date, Bare: true));
                    if (isNew) fresh++;
                }
            }
        }
        return fresh;
    }

    private sealed record OnlineRow(long Id, int AccountId, DateTime PlayedAt, string Speed, bool White, string Result, string? Opponent, string Moves);

    /// <summary>Die Partien eines Online-Kontos als Listeneinträge.</summary>
    private static List<ProfileGame> OnlineGamesOf(AccountState account, List<OnlineRow> rows)
    {
        var games = new List<ProfileGame>(rows.Count);
        var me = string.IsNullOrWhiteSpace(account.UserName) ? account.FideId : account.UserName;
        foreach (var g in rows)
        {
            var sans = g.Moves.Split(' ', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).ToList();
            if (sans.Count < 2) continue;
            var date = DateOnly.FromDateTime(g.PlayedAt);
            var other = string.IsNullOrWhiteSpace(g.Opponent) ? "?" : g.Opponent!;
            games.Add(new ProfileGame(OnlinePgn(account.Site, g.Speed, date, g.White ? me : other, g.White ? other : me, g.Result, sans),
                LeagueClubService.HashOf(sans), date));
        }
        return games;
    }

    /// <summary>Noch ohne Schachzeichen (<see cref="WithCheckMarks"/>).</summary>
    private static string OnlinePgn(string site, string speed, DateOnly date, string white, string black, string result, List<string> sans) => PgnOf(new Dictionary<string, string>
    {
        ["Event"] = $"{site} {speed}",
        ["Site"] = site,
        ["Date"] = date.ToString("yyyy.MM.dd"),
        ["White"] = white,
        ["Black"] = black,
        ["Result"] = result,
    }, Numbered(sans));

    /// <summary>„e4 e5 Nf3" → „1. e4 e5 2. Nf3".</summary>
    internal static string Numbered(IReadOnlyList<string> sans)
    {
        var sb = new StringBuilder();
        for (var i = 0; i < sans.Count; i++)
        {
            if (i % 2 == 0) sb.Append(i / 2 + 1).Append(". ");
            sb.Append(sans[i]);
            if (i < sans.Count - 1) sb.Append(' ');
        }
        return sb.ToString();
    }

    /// <summary>
    /// Die FIDE-IDs der Gegner der Vereine in der nächsten Runde: je Mannschaft eines Vereins (<see cref="LeagueClub.OwnsTeam"/>,
    /// alle Vereine — ein Verein ist dem anderen kein Vorrang schuldig) die kleinste Runde ihrer Begegnungen ohne Ergebnis, dort
    /// der Gegner und dessen Meldeliste.
    /// </summary>
    internal static async Task<HashSet<string>> NextRoundOpponentFidesAsync(AppDbContext db, List<int> tnrs,
        List<(int Tnr, string Team, string Fide)> players, CancellationToken ct)
    {
        var clubs = await db.LeagueClubs.AsNoTracking().ToListAsync(ct);
        bool Own(string team) => clubs.Any(c => c.OwnsTeam(team));
        // offene Begegnungen der laufenden Ligen (eine Saison, ein paar hundert Zeilen) — die Vereinsregel prüft der Speicher
        var open = (await db.LeagueMatches.AsNoTracking()
                .Where(m => tnrs.Contains(m.Tnr) && m.HomePts == null && m.AwayPts == null)
                .Select(m => new { m.Tnr, m.Round, m.Home, m.Away }).ToListAsync(ct))
            .Where(m => Own(m.Home) || Own(m.Away)).ToList();
        // eine Begegnung zweier Vereine zählt für beide: jede eigene Mannschaft hat ihren Gegner
        var opponentTeams = open
            .SelectMany(m => new[] { (m.Tnr, m.Round, Team: m.Home, Opp: m.Away), (m.Tnr, m.Round, Team: m.Away, Opp: m.Home) })
            .Where(x => Own(x.Team))
            .GroupBy(x => (x.Tnr, x.Team))
            .Select(g => g.OrderBy(x => x.Round).First())
            .Select(x => (x.Tnr, x.Opp))
            .ToHashSet();
        return players.Where(p => opponentTeams.Contains((p.Tnr, p.Team))).Select(p => p.Fide).ToHashSet(StringComparer.Ordinal);
    }

    /// <summary>„2025.03.14" → Datum; „2025.??.??" → 1. Jänner 2025; sonst <c>null</c>.</summary>
    internal static DateOnly? DateOf(string? date)
    {
        if (string.IsNullOrWhiteSpace(date)) return null;
        var parts = date.Trim().Split('.');
        if (!int.TryParse(parts[0], out var y) || y < 1900) return null;
        var m = parts.Length > 1 && int.TryParse(parts[1], out var mm) && mm is >= 1 and <= 12 ? mm : 1;
        var d = parts.Length > 2 && int.TryParse(parts[2], out var dd) && dd >= 1 && dd <= DateTime.DaysInMonth(y, m) ? dd : 1;
        return new DateOnly(y, m, d);
    }

    private static string PgnOf(Dictionary<string, string> headers, string moveText)
    {
        var sb = new StringBuilder();
        foreach (var (k, v) in headers) sb.Append('[').Append(k).Append(" \"").Append(v.Replace("\"", "")).Append("\"]\n");
        sb.Append('\n').Append(moveText.Trim()).Append('\n');
        return sb.ToString();
    }
}
