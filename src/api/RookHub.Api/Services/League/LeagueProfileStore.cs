using System.Globalization;
using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.Data;
using RookHub.Api.Models;

namespace RookHub.Api.Services.League;

/// <summary>
/// Die Spielerkarte aus ALLEN Quellen: gespeichert liegen in <see cref="LeaguePlayerProfile.Pgn"/> nur die fremden
/// Partien (Lumbra, chess-results), die Vereinspartien in <see cref="LeagueClubGame"/>. Karte, Partienzahl und
/// PGN-Download nehmen beides zusammen — so lässt sich eine Vereinspartie löschen, ohne das PGN umzuschreiben, und ein
/// neuer chess-results-Abruf überschreibt keine Vereinspartie.
///
/// <para><b>Doppelte über die ZÜGE</b>, nicht über die Namen: eine anonymisierte Vereinspartie heißt auf einer Seite
/// „Schwaz", dieselbe Partie von chess-results trägt den echten Namen. Gleiches Jahr + gleiche Hauptvariante = dieselbe
/// Partie; die fremde Fassung gewinnt (sie trägt das volle Datum).</para>
///
/// <para><b>Zerlegt wird je Karte und Stand EINMAL</b> (Codereview 2026-09-29, N4-003): Baum, Profil, letzte Partien und
/// PGN lesen die fremden Partien aus einem Cache (<see cref="CacheServiceKey"/>), Schlüssel FIDE-ID +
/// <see cref="LeaguePlayerProfile.UpdatedAt"/> — jedes Schreiben der Karte setzt den Zeitpunkt neu. Vorher zerlegte jeder
/// Klick im Eröffnungsbaum (auch anonym über einen Teilen-Link) das ganze gespeicherte PGN, bis 2 MB, und das zweimal.</para>
/// </summary>
public sealed class LeagueProfileStore
{
    public const string ClubSource = "Verein";
    /// <summary>DI-Schlüssel des eigenen Caches der zerlegten Karten-Partien (Program.cs) — mit Größengrenze, die der
    /// allgemeine <see cref="IMemoryCache"/> nicht hat (wie <see cref="RepertoireAnalyzeService.CacheServiceKey"/>).</summary>
    public const string CacheServiceKey = "league-profile-games";
    /// <summary>Größengrenze des eigenen Caches in Partien (Size eines Eintrags = Partien der Karte, eine Meldeliste eines
    /// Teilen-Links = 1). Grob geschätzt 7 KB je zerlegter Partie samt Hauptvariante — 10 000 sind rund 70 MB; die größte
    /// Karte hatte am 29.09. 2 418 Partien.</summary>
    public const long CacheSizeLimit = 10_000;
    /// <summary>So lange bleibt eine Karte ungenutzt im Cache — eine Sitzung im Eröffnungsbaum dauert ein paar Minuten.</summary>
    internal static readonly TimeSpan CacheIdle = TimeSpan.FromMinutes(10);

    private readonly AppDbContext _db;
    private readonly IMemoryCache? _cache;

    /// <param name="cache">Der Cache <see cref="CacheServiceKey"/> — ohne (Schreibwege, Tests) wird je Aufruf zerlegt.</param>
    public LeagueProfileStore(AppDbContext db, IMemoryCache? cache = null)
    {
        _db = db;
        _cache = cache;
    }

    /// <summary>Jahr + Hauptvariante — der Schlüssel, an dem dieselbe Partie in zwei Quellen erkannt wird.</summary>
    public static string MovesKey(IReadOnlyDictionary<string, string> headers, string raw) => MovesKey(headers, SansOf(raw));

    private static string MovesKey(IReadOnlyDictionary<string, string> headers, IReadOnlyList<string> sans)
    {
        headers.TryGetValue("Date", out var date);
        var year = date is { Length: >= 4 } && date[..4].All(char.IsDigit) ? date[..4] : "????";
        return year + "|" + string.Join(' ', sans);
    }

    /// <summary>Die Hauptvariante einer Partie (englische SAN, bereinigt wie überall, <c>PgnParser.ExtractMainlineSans</c>).</summary>
    private static List<string> SansOf(string raw) =>
        PgnParser.ExtractMainlineSans(PgnParser.SplitGames(raw).Select(g => g.MoveText).FirstOrDefault() ?? "");

    /// <summary>Eine Brettpartie, deren Hauptvariante beim ersten Bedarf EINMAL zerlegt wird und dann bleibt — auch über
    /// Anfragen hinweg, wenn die Partie im Cache liegt (gleichzeitige Leser rechnen schlimmstenfalls beide, das Ergebnis
    /// ist dasselbe).</summary>
    private sealed class BoardGame(LeagueProfileBuilder.Game game)
    {
        private List<string>? _sans;
        public LeagueProfileBuilder.Game Game { get; } = game;
        public IReadOnlyList<string> Sans => LazyInitializer.EnsureInitialized(ref _sans, () => SansOf(Game.Raw));
    }

    /// <summary>So viele Halbzüge vom Anfang genügen, um dieselbe Partie über zwei Quellen zu erkennen.</summary>
    public const int SameGamePlies = 20;

    /// <summary>
    /// „Dieselbe Partie" ohne Datum: beide Nachnamen + die ersten <see cref="SameGamePlies"/> Halbzüge (kürzer: alle, aber
    /// mindestens 10). Nicht die ganze Partie — Abschriften (chess-results) verlieren gern die letzten Züge.
    /// <c>null</c> = zu kurz, um sicher zu sein.
    /// </summary>
    public static string? SameGameKey(LeagueProfileBuilder.Game g)
    {
        var moveText = PgnParser.SplitGames(g.Raw).Select(x => x.MoveText).FirstOrDefault() ?? "";
        var sans = PgnParser.ExtractMainlineSans(moveText);
        if (sans.Count < 10) return null;
        g.Headers.TryGetValue("White", out var w);
        g.Headers.TryGetValue("Black", out var b);
        return $"{LeagueProfileBuilder.LastName(w)}|{LeagueProfileBuilder.LastName(b)}|{string.Join(' ', sans.Take(SameGamePlies))}";
    }

    /// <summary>Vereinspartien dazunehmen, die nicht schon unter den fremden stehen.</summary>
    public static List<LeagueProfileBuilder.Game> WithClub(List<LeagueProfileBuilder.Game> external, IEnumerable<LeagueClubGame> club) =>
        WithClub(external.Select(g => new BoardGame(g)).ToList(), club).Select(b => b.Game).ToList();

    /// <summary>Wie oben über zerlegte Partien; die Schlüssel der fremden nur, wenn es überhaupt eine Vereinspartie gibt.</summary>
    private static List<BoardGame> WithClub(List<BoardGame> external, IEnumerable<LeagueClubGame> club)
    {
        HashSet<string>? known = null;
        var all = new List<BoardGame>(external);
        foreach (var c in club)
        {
            var parsed = LeagueProfileBuilder.Parse(c.Pgn, ClubSource).FirstOrDefault();
            if (parsed is null) continue;
            var b = new BoardGame(parsed);
            known ??= external.Select(x => MovesKey(x.Game.Headers, x.Sans)).ToHashSet(StringComparer.Ordinal);
            if (!known.Add(MovesKey(parsed.Headers, b.Sans))) continue;
            // Dieselbe Partie steht fremd mit ANDEREN Zügen da (1.051.0, Prod 29.11.2026, Vereinspartie 292): die Vereinspartie ist
            // die korrigierte Fassung — die fremde behält ihre Kopfzeilen, bekommt aber deren Züge, und die Partie zählt einmal.
            // Gilt bei jedem Aufbau, gleich, welcher Abruf (Übertragung, chess-results, Lumbra) die alte Fassung zurückbrachte.
            var i = all.FindIndex(x => x.Game.Source != ClubSource && IsSameGame(x.Game, x.Sans, c, parsed, b.Sans));
            if (i >= 0)
            {
                // Fehlt der Vereinspartie nur das Ende (Abschrift vom Formular), bleibt die längere fremde Fassung.
                if (all[i].Sans.Count > b.Sans.Count && all[i].Sans.Take(b.Sans.Count).SequenceEqual(b.Sans, StringComparer.Ordinal)) continue;
                all[i] = new BoardGame(WithMoves(all[i].Game, b.Sans));
                known.Add(MovesKey(all[i].Game.Headers, b.Sans));
                continue;
            }
            all.Add(b);
        }
        return ByDate(all);
    }

    /// <summary>Beim Aufbau: ist die fremde Partie <paramref name="ext"/> dieselbe wie die Vereinspartie? Gleiche <c>GameURL</c>,
    /// oder gleicher voller Tag, gleiche Nachnamen und dieselben ersten <see cref="SameGamePlies"/> Halbzüge.</summary>
    private static bool IsSameGame(LeagueProfileBuilder.Game ext, IReadOnlyList<string> extSans, LeagueClubGame club,
        LeagueProfileBuilder.Game parsed, IReadOnlyList<string> clubSans)
    {
        string H(Dictionary<string, string> h, string k) => h.TryGetValue(k, out var v) ? v.Trim() : "";
        if (!string.IsNullOrEmpty(club.SourceUrl) && string.Equals(H(ext.Headers, "GameURL"), club.SourceUrl, StringComparison.Ordinal)) return true;
        var day = club.PlayedOn is { } d ? d.ToString("yyyy.MM.dd", System.Globalization.CultureInfo.InvariantCulture) : H(parsed.Headers, "Date");
        var extDay = H(ext.Headers, "Date");
        if (day.Length < 10 || day.Contains('?') || extDay.Length < 10 || extDay[..10] != day[..10]) return false;
        if (extSans.Count < 10 || clubSans.Count < 10) return false;
        if (LeagueProfileBuilder.LastName(H(ext.Headers, "White")) != LeagueProfileBuilder.LastName(H(parsed.Headers, "White"))
            || LeagueProfileBuilder.LastName(H(ext.Headers, "Black")) != LeagueProfileBuilder.LastName(H(parsed.Headers, "Black"))) return false;
        return extSans.Take(SameGamePlies).SequenceEqual(clubSans.Take(SameGamePlies), StringComparer.Ordinal);
    }

    private static List<BoardGame> ByDate(IEnumerable<BoardGame> games) =>
        games.OrderByDescending(b => LeagueProfileBuilder.SortDate(b.Game.Headers.TryGetValue("Date", out var d) ? d : ""), StringComparer.Ordinal).ToList();

    /// <summary>
    /// Alle Brettpartien der Karte: fremde + Vereinspartien (<see cref="WithClub(List{BoardGame}, IEnumerable{LeagueClubGame})"/>)
    /// + die Teilpartien aus von Hand eingegebenen ersten Zügen (<see cref="LeaguePartialGames"/>, 0.725.0) — ohne die, zu deren
    /// Brett es eine volle Partie gibt. Für Karte (Zählung + Profil), Baum, gefiltertes Profil und <see cref="GamesAsync"/>
    /// (Spielervorbereitung, Team-Suche); NICHT für „letzte Partien" und den PGN-Download — eine Teilpartie ist keine Partie zum
    /// Nachspielen. Ohne Teilpartie kostet das eine kleine Abfrage (Join der Zug-Einträge auf die Paarungen dieses Spielers).
    /// </summary>
    private async Task<List<BoardGame>> BoardAsync(string fide, List<BoardGame> external, List<LeagueClubGame> club, CancellationToken ct)
    {
        var all = WithClub(external, club);
        var partials = await LeaguePartialGames.LoadAsync(_db, new[] { fide }, ct);
        if (partials.Count == 0) return all;
        partials = await LeaguePartialGames.FilterAsync(_db, partials, external.Select(b => LeaguePartialGames.RefOf(b.Game.Headers)), ct);
        return partials.Count == 0 ? all : ByDate(all.Concat(partials.Select(x => new BoardGame(x.Game))));
    }

    /// <summary>Die fremden Partien einer Karte, zerlegt; <c>null</c> = keine Karte. <see cref="HasPgn"/>: das gespeicherte
    /// PGN ist nicht leer (der Download fragt das).</summary>
    private sealed record Card(string Name, List<BoardGame> Games, bool HasPgn);

    private sealed record CardKey(string Fide, DateTime UpdatedAt);

    /// <summary>Die Karte mit ihren fremden Partien — aus dem Cache, solange sich <see cref="LeaguePlayerProfile.UpdatedAt"/>
    /// nicht geändert hat; sonst einmal gelesen und zerlegt. Ohne Cache je Aufruf.</summary>
    private async Task<Card?> CardAsync(string fide, CancellationToken ct)
    {
        var head = await _db.LeaguePlayerProfiles.AsNoTracking().Where(x => x.FideId == fide)
            .Select(x => new { x.Name, x.UpdatedAt }).FirstOrDefaultAsync(ct);
        if (head is null) return null;
        var key = new CardKey(fide, head.UpdatedAt);
        if (_cache != null && _cache.TryGetValue(key, out Card? hit) && hit != null) return hit;
        var pgn = await _db.LeaguePlayerProfiles.AsNoTracking().Where(x => x.FideId == fide).Select(x => x.Pgn).FirstOrDefaultAsync(ct);
        var card = new Card(head.Name, Stored(pgn).Select(g => new BoardGame(g)).ToList(), !string.IsNullOrEmpty(pgn));
        _cache?.Set(key, card, new MemoryCacheEntryOptions { Size = Math.Max(1, card.Games.Count), SlidingExpiration = CacheIdle });
        return card;
    }

    /// <summary>Alle Brettpartien eines Spielers (fremde + Vereinspartien + Teilpartien aus ersten Zügen, 0.725.0 — erkennbar an
    /// <see cref="LeaguePartialGames.Is"/>) samt seinem Namen — für die Spielervorbereitung, die Trainingslinien und den Stellungs-Abgleich der
    /// Team-Suche (<see cref="LeagueTeamScout"/>). Leer, wenn es keine Karte gibt.</summary>
    public async Task<(string Name, List<LeagueProfileBuilder.Game> Games)> GamesAsync(string fide, CancellationToken ct)
    {
        var row = await _db.LeaguePlayerProfiles.AsNoTracking().Where(p => p.FideId == fide).Select(p => new { p.Name, p.Pgn }).FirstOrDefaultAsync(ct);
        var name = await NameAsync(fide, row?.Name, ct);
        var all = await BoardAsync(fide, Stored(row?.Pgn).Select(g => new BoardGame(g)).ToList(), await ClubGamesAsync(fide, ct), ct);
        return (name, all.Select(b => b.Game).ToList());
    }

    private Task<List<LeagueClubGame>> ClubGamesAsync(string fide, CancellationToken ct) =>
        _db.LeagueClubGames.AsNoTracking().Where(g => g.WhiteFide == fide || g.BlackFide == fide).ToListAsync(ct);

    private static List<LeagueProfileBuilder.Game> Stored(string? pgn) =>
        string.IsNullOrEmpty(pgn) ? new() : PgnParser.SplitGameBlocks(pgn)
            .Select(b => new LeagueProfileBuilder.Game(b.Headers, b.Raw.Trim(), LeagueProfileBuilder.StoredSource(b.Headers))).ToList();

    private async Task<string> NameAsync(string fide, string? stored, CancellationToken ct) =>
        !string.IsNullOrEmpty(stored) ? stored
            : LeagueNames.IsNoFideKey(fide) ? (await LeagueNoFidePlayers.PlayerAsync(_db, fide, ct))?.Name ?? ""
            : await _db.LeaguePlayers.Where(x => x.FideId == fide).OrderByDescending(x => x.Tnr).Select(x => x.Name).FirstOrDefaultAsync(ct) ?? "";

    private static readonly SemaphoreSlim CardWrites = new(1, 1);

    /// <summary>
    /// Der Riegel für alles, was Karten schreibt: <see cref="LeaguePlayerProfile.Pgn"/> wird gelesen, gemischt und als Ganzes
    /// zurückgeschrieben — zwei Schreiber zugleich (Übertragung, Aktualisierung, Zugkorrektur) laufen darum nacheinander, vom
    /// Lesen bis zum Speichern. Vorher gelesene Karten werden unter dem Riegel neu geladen, damit der aktuelle Stand gilt.
    /// Nicht verschachteln. Im Speicher: die API läuft als EINE Instanz.
    /// </summary>
    public async Task<IDisposable> LockCardsAsync(CancellationToken ct)
    {
        await CardWrites.WaitAsync(ct);
        var held = new CardLock();
        try
        {
            foreach (var e in _db.ChangeTracker.Entries<LeaguePlayerProfile>().Where(e => e.State == EntityState.Unchanged).ToList())
                await e.ReloadAsync(ct);
            return held;
        }
        catch
        {
            held.Dispose();
            throw;
        }
    }

    private sealed class CardLock : IDisposable
    {
        private int _released;
        public void Dispose() { if (Interlocked.Exchange(ref _released, 1) == 0) CardWrites.Release(); }
    }

    /// <summary>Karte eines Spielers neu rechnen: fremde Partien (optional um <paramref name="fresh"/> ergänzt, dann auch
    /// gespeichert) + Vereinspartien. Legt die Zeile an, wenn es noch keine gibt. Speichert NICHT — der Aufrufer tut es, unter
    /// <see cref="LockCardsAsync"/>.</summary>
    public async Task RebuildAsync(string fide, CancellationToken ct, IEnumerable<LeagueProfileBuilder.Game>? fresh = null,
        DateTime? crFetchedAt = null, DateTime? now = null)
    {
        var row = await _db.LeaguePlayerProfiles.FindAsync(new object[] { fide }, ct);
        var name = await NameAsync(fide, row?.Name, ct);
        var external = Stored(row?.Pgn);
        string? externalPgn = null;
        if (fresh is not null)
        {
            external = LeagueProfileBuilder.Merge(external, fresh);
            externalPgn = LeagueProfileBuilder.Build(fide, name, external).Pgn;
        }
        var club = await ClubGamesAsync(fide, ct);
        var all = await BoardAsync(fide, external.Select(g => new BoardGame(g)).ToList(), club, ct);
        if (row is null && all.Count == 0 && fresh is null) return;
        var (profile, _, count) = LeagueProfileBuilder.Build(fide, name, all.Select(b => b.Game).ToList());
        if (row is null)
        {
            row = new LeaguePlayerProfile { FideId = fide };
            _db.LeaguePlayerProfiles.Add(row);
        }
        row.Name = name;
        row.GameCount = count;
        row.ProfileJson = profile.ToJsonString();
        if (externalPgn is not null) row.Pgn = externalPgn;
        if (crFetchedAt is not null) row.CrFetchedAt = crFetchedAt;
        row.UpdatedAt = now ?? DateTime.UtcNow;
    }

    /// <summary>
    /// Zugkorrektur einer Vereinspartie in die FREMDE Fassung derselben Partie auf der Karte (1.051.0, Prod 29.11.2026:
    /// Vereinspartie 292 korrigiert, die Lichess-Übertragung in <see cref="LeaguePlayerProfile.Pgn"/> beider Spieler behielt
    /// die alte Zugfolge — und weil die Züge nun verschieden waren, stand die Partie zweimal auf der Karte). Dieselbe Partie ist
    /// eine fremde mit derselben <c>GameURL</c> wie <see cref="LeagueClubGame.SourceUrl"/>, mit genau der alten Hauptvariante
    /// im selben Jahr, oder mit demselben Tag, denselben Nachnamen und denselben ersten <see cref="SameGamePlies"/> Halbzügen
    /// der alten Fassung. Sie behält ihre Kopfzeilen (Quelle, Turnier, Link), nur der Zugtext wird neu geschrieben — damit
    /// deckt die Vereinspartie sie wieder (<see cref="MovesKey(IReadOnlyDictionary{string, string}, string)"/>), und ein
    /// späterer Abruf derselben Übertragung ändert nichts mehr (<see cref="LeagueProfileBuilder.Merge"/> behält die
    /// gespeicherte Fassung, <c>skipSameMoves</c> überspringt sie). Speichert NICHT; die Karte rechnet danach
    /// <see cref="RebuildAsync"/>. Unter <see cref="LockCardsAsync"/> aufrufen. → so viele fremde Partien wurden umgeschrieben.
    /// </summary>
    public async Task<int> ApplyClubCorrectionAsync(string fide, LeagueClubGame game, IReadOnlyList<string> oldSans,
        IReadOnlyList<string> newSans, CancellationToken ct)
    {
        var row = await _db.LeaguePlayerProfiles.FindAsync(new object[] { fide }, ct);
        if (row is null || string.IsNullOrEmpty(row.Pgn)) return 0;
        var games = Stored(row.Pgn);
        var changed = 0;
        for (var i = 0; i < games.Count; i++)
        {
            var sans = SansOf(games[i].Raw);
            if (sans.SequenceEqual(newSans, StringComparer.Ordinal) || !IsSameGame(games[i], sans, game, oldSans)) continue;
            games[i] = WithMoves(games[i], newSans);
            changed++;
        }
        if (changed == 0) return 0;
        row.Pgn = string.Join("\n\n", games.Select(g => g.Raw)) + "\n";
        return changed;
    }

    private static bool IsSameGame(LeagueProfileBuilder.Game ext, IReadOnlyList<string> extSans, LeagueClubGame club,
        IReadOnlyList<string> oldSans)
    {
        string H(string k) => ext.Headers.TryGetValue(k, out var v) ? v.Trim() : "";
        if (!string.IsNullOrEmpty(club.SourceUrl) && string.Equals(H("GameURL"), club.SourceUrl, StringComparison.Ordinal)) return true;
        var date = H("Date");
        var year = date.Length >= 4 && date[..4].All(char.IsDigit) ? int.Parse(date[..4], System.Globalization.CultureInfo.InvariantCulture) : 0;
        if (year != club.Year) return false;
        if (extSans.SequenceEqual(oldSans, StringComparer.Ordinal)) return true;
        if (club.PlayedOn is not { } day || date.Length < 10 || date[..10] != day.ToString("yyyy.MM.dd", System.Globalization.CultureInfo.InvariantCulture))
            return false;
        if (extSans.Count < 10 || oldSans.Count < 10) return false;
        if (LeagueProfileBuilder.LastName(H("White")) != LeagueProfileBuilder.LastName(club.White)
            || LeagueProfileBuilder.LastName(H("Black")) != LeagueProfileBuilder.LastName(club.Black)) return false;
        return extSans.Take(SameGamePlies).SequenceEqual(oldSans.Take(SameGamePlies), StringComparer.Ordinal);
    }

    /// <summary>Dieselben Kopfzeilen, neuer Zugtext (Ergebnis aus dem Kopf, Startstellung aus <c>FEN</c>).</summary>
    private static LeagueProfileBuilder.Game WithMoves(LeagueProfileBuilder.Game g, IReadOnlyList<string> sans)
    {
        var head = string.Join("\n", g.Raw.Replace("\r\n", "\n").Split('\n').TakeWhile(l => l.TrimStart().StartsWith('[')));
        g.Headers.TryGetValue("Result", out var result);
        g.Headers.TryGetValue("FEN", out var fen);
        var raw = head + "\n\n" + PgnWriter.MoveText(sans, string.IsNullOrWhiteSpace(fen) ? null : fen.Trim(),
            result: string.IsNullOrWhiteSpace(result) ? "*" : result.Trim());
        return g with { Raw = raw.Trim() };
    }

    /// <summary>
    /// Die Partienzahl in den fertig gerechneten Liga-Ansichten nachziehen (Meldeliste, Feld <c>g</c>), ohne die Ligen
    /// neu zu rechnen — das bräuchte die ganze Historie im Speicher und gehört zum Knopf „Daten aktualisieren", nicht zu
    /// jeder hochgeladenen Vereinspartie. Speichert selbst, mit Konkurrenzschutz (<see cref="LeagueService.PatchViewsAsync"/>).
    /// </summary>
    public async Task PatchViewCountsAsync(IReadOnlyCollection<string> fides, CancellationToken ct)
    {
        if (fides.Count == 0) return;
        var ids = fides.ToList();
        var counts = await _db.LeaguePlayerProfiles.AsNoTracking().Where(p => ids.Contains(p.FideId))
            .Select(p => new { p.FideId, p.GameCount }).ToDictionaryAsync(p => p.FideId, p => p.GameCount, ct);
        await LeagueService.PatchViewsAsync(_db, json =>
        {
            var root = System.Text.Json.Nodes.JsonNode.Parse(json) as System.Text.Json.Nodes.JsonObject;
            if (root?["fixtures"] is not System.Text.Json.Nodes.JsonObject teams) return null;
            var changed = false;
            void Patch(System.Text.Json.Nodes.JsonNode? r)
            {
                var f = r?["fide"]?.GetValue<string>();
                if (f is null || !ids.Contains(f)) return;
                var g = counts.GetValueOrDefault(f);
                if (r!["g"]?.GetValue<int>() == g) return;
                r["g"] = g;
                changed = true;
            }
            foreach (var (_, rounds) in teams)
                foreach (var (_, fx) in rounds?.AsObject() ?? new System.Text.Json.Nodes.JsonObject())
                {
                    foreach (var r in fx?["roster"] as System.Text.Json.Nodes.JsonArray ?? new System.Text.Json.Nodes.JsonArray()) Patch(r);
                    // die Vorschläge je Brett tragen die Zahl seit 0.649.0 ebenfalls
                    foreach (var bo in fx?["boards"] as System.Text.Json.Nodes.JsonArray ?? new System.Text.Json.Nodes.JsonArray())
                        foreach (var c in bo?["cand"] as System.Text.Json.Nodes.JsonArray ?? new System.Text.Json.Nodes.JsonArray()) Patch(c);
                }
            return changed ? root.ToJsonString() : null;
        }, ct);
    }

    /// <summary>
    /// Eine Sammlung fremder Partien einspielen (<paramref name="source"/>, z. B. „Mega" für die ChessBase-Megabase): jede
    /// Partie geht an die Ligaspieler, deren FIDE-ID im Kopf steht (<c>WhiteFideId</c>/<c>BlackFideId</c>) — Namen allein
    /// zählen nicht. Zusammengeführt wie ein chess-results-Abruf (Dubletten über Datum + Nachnamen + Ergebnis, die schon
    /// gespeicherte Fassung bleibt), die Quelle steht als <see cref="LeagueProfileBuilder.SourceHeader"/> im Kopf. Danach
    /// Karten neu und die Partienzahl in den Ansichten nachgezogen. Speichert selbst.
    /// </summary>
    public async Task<(int Games, int Players)> ImportGamesAsync(string pgn, string source, CancellationToken ct,
        bool skipSameMoves = false)
    {
        var known = (await _db.LeaguePlayers.AsNoTracking().Where(p => p.FideId != null && p.FideId != "")
            .Select(p => p.FideId!).Distinct().ToListAsync(ct)).ToHashSet(StringComparer.Ordinal);
        var byFide = new Dictionary<string, List<LeagueProfileBuilder.Game>>(StringComparer.Ordinal);
        var games = 0;
        foreach (var b in PgnParser.SplitGameBlocks(pgn))
        {
            var fides = new[] { "WhiteFideId", "BlackFideId" }
                .Select(k => b.Headers.TryGetValue(k, out var f) ? f.Trim() : null)
                .Where(f => f != null && known.Contains(f)).Select(f => f!).Distinct().ToList();
            if (fides.Count == 0) continue;
            var headers = new Dictionary<string, string>(b.Headers, StringComparer.OrdinalIgnoreCase)
            {
                [LeagueProfileBuilder.SourceHeader] = source,
            };
            var raw = b.Raw.Trim();
            if (!b.Headers.ContainsKey(LeagueProfileBuilder.SourceHeader))
                raw = PgnWriter.Tag(LeagueProfileBuilder.SourceHeader, source) + raw;
            var g = new LeagueProfileBuilder.Game(headers, raw, source);
            foreach (var f in fides)
            {
                if (!byFide.TryGetValue(f, out var list)) byFide[f] = list = new();
                list.Add(g);
            }
            games++;
        }
        foreach (var block in byFide.Chunk(20))
        {
            using var _ = await LockCardsAsync(ct);
            foreach (var (fide, all) in block)
            {
                var list = all;
                if (skipSameMoves)
                {
                    // Dieselbe Partie aus einer anderen Quelle MIT anderem Datum (Lichess-Übertragungen tragen es gelegentlich
                    // falsch — Kufstein 2026: 30.05. statt 31.07.) fiele durch die Datums-Regel von Merge und stünde doppelt da.
                    var row = await _db.LeaguePlayerProfiles.AsNoTracking().FirstOrDefaultAsync(p => p.FideId == fide, ct);
                    var have = WithClub(Stored(row?.Pgn), await ClubGamesAsync(fide, ct))
                        .Select(SameGameKey).Where(k => k is not null).ToHashSet(StringComparer.Ordinal);
                    list = all.Where(g => SameGameKey(g) is not { } k || !have.Contains(k)).ToList();
                    if (list.Count == 0) continue;
                }
                await RebuildAsync(fide, ct, list);
            }
            await _db.SaveChangesAsync(ct);
            _db.ChangeTracker.Clear();
        }
        await PatchViewCountsAsync(byFide.Keys.ToList(), ct);
        return (games, byFide.Count);
    }

    /// <summary>Höchstens so viele Halbzüge tief geht der Eröffnungsbaum.</summary>
    public const int TreeMaxPlies = 30;

    /// <summary>
    /// Filter des Eröffnungsbaums (0.605.0, Wunsch 2026-09-30: „Filtermöglichkeiten fürs Eröffnungsrepertoire: online ja/nein,
    /// wenn online: Zeitformat; außerdem nur Partien der letzten x Jahre"). <see cref="Source"/>: <c>board</c> (Vorgabe, die
    /// Brettpartien wie bisher), <c>both</c> oder <c>online</c>; <see cref="Speeds"/> gilt nur für Online-Partien (leer = alle);
    /// <see cref="Years"/> für beide (Brettpartien kennen oft nur das Jahr — gezählt wird ab dem Jahr der Grenze).
    /// <see cref="OnlySure"/> (Teilen-Links): nur Partien gesicherter Konten.
    /// </summary>
    public sealed record TreeFilter(string Source, IReadOnlyList<string> Speeds, int? Years, bool OnlySure)
    {
        public static readonly TreeFilter Default = new("board", Array.Empty<string>(), null, false);
        public bool Board => Source is "board" or "both";
        public bool Online => Source is "online" or "both";

        /// <summary>Aus der Adresse — Unbekanntes fällt auf die Vorgabe zurück, statt die Anfrage scheitern zu lassen.</summary>
        public static TreeFilter Parse(string? source, string? speeds, int? years, bool onlySure) => new(
            source is "board" or "both" or "online" ? source : "board",
            (speeds ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                .Where(x => LeagueOnlineSync.Speeds.Contains(x)).Distinct().ToList(),
            years is >= 1 and <= 50 ? years : null, onlySure);
    }

    /// <summary>Die Online-Partien eines Spielers nach <paramref name="filter"/> — Tempo, ab <paramref name="cutoff"/>, ohne
    /// <c>unsure</c> nur die gesicherter Konten. Dieselbe Auswahl für Baum und Profil der Karte und für die Spielervorbereitung
    /// (<c>Services/Prep</c>, 0.633.0), damit die Regel nur hier steht.</summary>
    public static IQueryable<LeagueOnlineGame> OnlineGames(AppDbContext db, string fide, TreeFilter filter, DateTime? cutoff)
    {
        var q = db.LeagueOnlineGames.AsNoTracking().Where(g => g.FideId == fide);
        if (filter.Speeds.Count > 0) q = q.Where(g => filter.Speeds.Contains(g.Speed));
        if (cutoff is { } c) q = q.Where(g => g.PlayedAt >= c);
        if (filter.OnlySure) q = q.Where(g => g.Account.Confidence == LeagueOnlineAccountService.Sure);
        return q;
    }

    /// <summary>
    /// Eröffnungsbaum eines Spielers (Knopf „Eröffnungsbaum anzeigen" auf der Spielerkarte, Wunsch 2026-09-28): alle
    /// seine Partien (fremde + Vereinspartien, mit <paramref name="filter"/> auch die Online-Partien seiner Konten) mit
    /// <paramref name="color"/> („w"/„s"), die die STELLUNG nach <paramref name="line"/> erreichen — über welche Zugfolge auch
    /// immer (<see cref="OpeningTreeCounter"/>, seit 1.050.0; vorher nur die, die mit <paramref name="line"/> beginnen);
    /// je nächstem Zug Anzahl, Punkte aus SEINER Sicht und das jüngste Jahr. Die Züge kommen aus dem Partietext (ohne Brett —
    /// bei 2000 Partien je Klick zählt die Zeit), bereinigt wie überall (<c>PgnParser.ExtractMainlineSans</c>); Online-Partien
    /// über ihre gespeicherte Zeile (alle seiner Farbe, kein SQL-Präfix mehr). <c>null</c> = weder Karte noch Online-Konto.
    /// </summary>
    public async Task<JsonObject?> TreeAsync(string fide, string color, string? line, CancellationToken ct, TreeFilter? filter = null)
    {
        filter ??= TreeFilter.Default;
        var p = await CardAsync(fide, ct);
        var club = await ClubGamesAsync(fide, ct);
        // Online-Konten zählen nur für Spieler von LeagueHub — die eines Spielers der Spielervorbereitung nicht (0.638.0).
        var league = p is not null || await LeagueOnlineAccountService.LeagueKnowsAsync(_db, fide, ct);
        if (p is null && club.Count == 0 && !(league && await _db.LeagueOnlineAccounts.AnyAsync(a => a.FideId == fide, ct))) return null;
        var name = await NameAsync(fide, p?.Name, ct);
        var prefix = (line ?? "").Split(' ', StringSplitOptions.RemoveEmptyEntries).Take(TreeMaxPlies).ToList();
        var cutoff = filter.Years is { } y ? DateTime.UtcNow.AddYears(-y) : (DateTime?)null;
        var games = new List<OpeningTreeCounter.Game>();

        if (filter.Board)
            foreach (var b in await BoardAsync(fide, p?.Games ?? new(), club, ct))
            {
                var g = b.Game;
                if (LeagueProfileBuilder.ColorOf(g, fide, name) != color) continue;
                if (g.Headers.TryGetValue("FEN", out var fen) && !string.IsNullOrWhiteSpace(fen)) continue;
                var year = g.Headers.TryGetValue("Date", out var d) && d.Length >= 4 && d[..4].All(char.IsDigit) ? d[..4] : "";
                if (cutoff is { } c && (year.Length == 0 || int.Parse(year) < c.Year)) continue;
                games.Add(new(b.Sans, LeagueProfileBuilder.Points(g, color), year, false));
            }

        if (filter.Online && league)
        {
            var white = color == "w";
            // ohne SQL-Präfix (bis 1.049.x): die Stellung kann über jede Zugfolge kommen
            var q = OnlineGames(_db, fide, filter, cutoff).Where(g => g.White == white);
            foreach (var g in await q.Select(g => new { g.Line, g.Result, g.PlayedAt }).ToListAsync(ct))
            {
                double? pts = g.Result switch
                {
                    "1-0" => white ? 1 : 0,
                    "0-1" => white ? 0 : 1,
                    "1/2-1/2" => 0.5,
                    _ => null,
                };
                games.Add(new(g.Line.Split(' ', StringSplitOptions.RemoveEmptyEntries), pts,
                    g.PlayedAt.Year.ToString(CultureInfo.InvariantCulture), true));
            }
        }

        var o = new JsonObject { ["fide"] = fide, ["name"] = name, ["color"] = color, ["line"] = string.Join(' ', prefix) };
        WriteTree(o, OpeningTreeCounter.Count(prefix, games, TreeMaxPlies));
        return o;
    }

    /// <summary>Zählung des Baums in die Antwort (<c>total</c>, <c>ended</c>, <c>board</c>, <c>online</c>, <c>moves</c>) —
    /// gemeinsam für LeagueHub und die Spielervorbereitung. <c>w</c>/<c>d</c>/<c>l</c> je Zug aus SEINER Sicht.</summary>
    public static void WriteTree(JsonObject o, OpeningTreeCounter.Result r)
    {
        o["total"] = r.Total;
        o["ended"] = r.Ended;
        o["board"] = r.Board;
        o["online"] = r.OnlineGames;
        o["moves"] = new JsonArray(r.Moves.Select(m => (JsonNode)new JsonObject
        {
            ["san"] = m.San, ["n"] = m.N,
            ["score"] = m.Scored > 0 ? (int)Math.Round(100 * m.Pts / m.Scored, MidpointRounding.ToEven) : null,
            ["last"] = m.Last.Length > 0 ? m.Last : null,
            ["w"] = m.Wins, ["d"] = m.Draws, ["l"] = m.Losses,
        }).ToArray());
    }

    /// <summary>
    /// Das Eröffnungsprofil der Karte („Mit Weiß", „Mit Schwarz gegen 1.e4" … samt häufigster Zugfolgen) über GEFILTERTE Partien
    /// (0.617.0, Wunsch 2026-09-30: „auch an der Stelle will ich die vollen Filtermöglichkeiten") — dieselben Regeln wie
    /// <see cref="TreeAsync"/>: Brett- und/oder Online-Partien, Tempo, letzte x Jahre, nur gesicherte Konten. Die Züge wie im Baum
    /// aus dem Partietext bzw. der gespeicherten Zeile (ohne Brett); Partien ab eigener Stellung zählen nicht. Die gespeicherte
    /// Karte (Brettpartien, alle Jahre) bleibt die Vorgabe — diese Fassung fragt die Seite nur mit gesetztem Filter.
    /// <c>null</c> = weder Karte noch Online-Konto.
    /// </summary>
    public async Task<JsonObject?> ProfileAsync(string fide, CancellationToken ct, TreeFilter? filter = null)
    {
        filter ??= TreeFilter.Default;
        var p = await CardAsync(fide, ct);
        var club = await ClubGamesAsync(fide, ct);
        // Online-Konten zählen nur für Spieler von LeagueHub — die eines Spielers der Spielervorbereitung nicht (0.638.0).
        var league = p is not null || await LeagueOnlineAccountService.LeagueKnowsAsync(_db, fide, ct);
        if (p is null && club.Count == 0 && !(league && await _db.LeagueOnlineAccounts.AnyAsync(a => a.FideId == fide, ct))) return null;
        var name = await NameAsync(fide, p?.Name, ct);
        var cutoff = filter.Years is { } y ? DateTime.UtcNow.AddYears(-y) : (DateTime?)null;
        var games = new List<LeagueProfileBuilder.ProfileGame>();
        var years = new List<string>();
        int board = 0, online = 0;

        if (filter.Board)
            foreach (var b in await BoardAsync(fide, p?.Games ?? new(), club, ct))
            {
                var g = b.Game;
                var color = LeagueProfileBuilder.ColorOf(g, fide, name);
                if (color is null) continue;
                if (g.Headers.TryGetValue("FEN", out var fen) && !string.IsNullOrWhiteSpace(fen)) continue;
                var year = g.Headers.TryGetValue("Date", out var d) && d.Length >= 4 && d[..4].All(char.IsDigit) ? d[..4] : "";
                if (cutoff is { } c && (year.Length == 0 || int.Parse(year) < c.Year)) continue;
                board++;
                if (year.Length > 0) years.Add(year);
                games.Add(new(b.Sans.Take(8).ToList(), color, LeagueProfileBuilder.Points(g, color)));
            }

        if (filter.Online && league)
        {
            var q = OnlineGames(_db, fide, filter, cutoff);
            foreach (var g in await q.Select(g => new { g.Line, g.Result, g.White, g.PlayedAt }).ToListAsync(ct))
            {
                online++;
                years.Add(g.PlayedAt.Year.ToString(CultureInfo.InvariantCulture));
                double? pts = g.Result switch
                {
                    "1-0" => g.White ? 1 : 0,
                    "0-1" => g.White ? 0 : 1,
                    "1/2-1/2" => 0.5,
                    _ => null,
                };
                games.Add(new(g.Line.Split(' ', StringSplitOptions.RemoveEmptyEntries).Take(8).ToList(), g.White ? "w" : "s", pts));
            }
        }

        var o = new JsonObject
        {
            ["fide"] = fide, ["name"] = name, ["n"] = board + online, ["board"] = board, ["online"] = online,
            ["with_moves"] = games.Count(x => x.Moves.Count > 0),
            ["years"] = years.Count > 0 ? new JsonArray(years.Min(StringComparer.Ordinal), years.Max(StringComparer.Ordinal)) : null,
        };
        LeagueProfileBuilder.AddSections(o, games);
        return o;
    }

    /// <summary>
    /// Die letzten Partien der Karte MIT PGN (Wunsch 2026-09-28: „die letzten Partien sollen auch klickbar sein") — dieselbe
    /// Auswahl und Reihenfolge wie <c>recent</c> im Profil (<see cref="LeagueProfileBuilder.Recent"/>), aus dem aktuellen
    /// Bestand gerechnet. Datum, Gegner und Farbe gehen mit, damit die Seite eine Zeile auch dann wiederfindet, wenn die
    /// Karte älter ist. <c>null</c> = keine Karte.
    /// </summary>
    public async Task<JsonObject?> RecentAsync(string fide, CancellationToken ct, string? color = null)
    {
        var p = await CardAsync(fide, ct);
        var club = await ClubGamesAsync(fide, ct);
        if (p is null && club.Count == 0) return null;
        var name = await NameAsync(fide, p?.Name, ct);
        color = color is "w" or "s" ? color : null;
        var games = WithClub(p?.Games ?? new(), club).Select(b => b.Game).ToList();
        return new JsonObject
        {
            ["fide"] = fide,
            ["games"] = new JsonArray(LeagueProfileBuilder.Recent(fide, name, games, color)
                .Select(x =>
                {
                    var e = LeagueProfileBuilder.RecentEntry(x.G, x.Color);   // dieselben Angaben wie die Karte …
                    e["pgn"] = x.G.Raw.Trim() + "\n";                          // … plus die Partie zum Nachspielen
                    return (JsonNode)e;
                }).ToArray()),
        };
    }

    /// <summary>Alle Partien eines Spielers als PGN (fremde + Vereinspartien) — für den Download.</summary>
    public async Task<(string Name, string Pgn)?> PgnAsync(string fide, CancellationToken ct)
    {
        var p = await CardAsync(fide, ct);
        var club = await ClubGamesAsync(fide, ct);
        if ((p is null || !p.HasPgn) && club.Count == 0) return null;
        var games = WithClub(p?.Games ?? new(), club);
        var name = await NameAsync(fide, p?.Name, ct);
        return (name, string.Join("\n\n", games.Select(b => b.Game.Raw)) + "\n");
    }
}
