using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;
using System.Text.Json.Serialization;
using RookHub.Api.Exceptions;

namespace RookHub.Api.Services.Engines;

/// <summary>
/// Welche Partien der Explorer zählt: die Lichess-Datenbank (gefiltert nach Elo-Stufen und
/// Bedenkzeiten) oder die Meister-Datenbank (ohne Filter). Immer über <see cref="Create"/> bauen —
/// dort werden die Werte geprüft und sortiert, damit dieselbe Auswahl denselben Speicher-Schlüssel hat.
/// </summary>
public sealed record ExplorerQuery(string Database, IReadOnlyList<int> Ratings, IReadOnlyList<string> Speeds)
{
    public const string Lichess = "lichess";
    public const string Masters = "masters";

    /// <summary>Die Elo-Stufen, die der Lichess-Explorer kennt (je Stufe „ab diesem Wert").</summary>
    public static readonly IReadOnlyList<int> AllowedRatings = new[] { 0, 1000, 1200, 1400, 1600, 1800, 2000, 2200, 2500 };

    /// <summary>Die Bedenkzeiten des Lichess-Explorers, in seiner Schreibweise.</summary>
    public static readonly IReadOnlyList<string> AllowedSpeeds =
        new[] { "ultraBullet", "bullet", "blitz", "rapid", "classical", "correspondence" };

    /// <summary>Nur Partien ab hier (<c>since</c> des Explorers: Meister <c>JJJJ</c>, Lichess <c>JJJJ-MM</c>); <c>null</c> = alle.
    /// Gesetzt nur von <see cref="Recent"/>, ein freies Datum gibt es nicht.</summary>
    public string? Since { get; private init; }

    /// <summary>Dieselbe Auswahl für den Trend: Meister die letzten fünf Jahrgänge, Lichess die letzten zwölf Monate.</summary>
    public ExplorerQuery Recent(DateTime now) => this with
    {
        Since = Database == Masters
            ? (now.Year - 4).ToString("0000", CultureInfo.InvariantCulture)
            : now.AddMonths(-12).ToString("yyyy-MM", CultureInfo.InvariantCulture),
    };

    /// <summary>Speicher-Schlüssel ohne Stellung. Die Meister-Datenbank hat keine Filter. Ohne Zeitraum zeichengleich wie vor dem
    /// Trend, sonst wären alle gespeicherten Antworten verloren. Mit Zeitraum steht fest <c>recent</c> statt des Monats: so wird die
    /// Zeile überschrieben, statt dass jeden Monat neue dazukommen.</summary>
    public string CachePrefix => (Database == Masters
        ? "masters|"
        : $"lichess|{string.Join(',', Ratings)}|{string.Join(',', Speeds)}|") + (Since is null ? "" : "recent|");

    /// <summary>Prüft und ordnet die Auswahl. Wirft <see cref="DomainValidationException"/> (→ 400) bei unbekannten
    /// Werten; für Lichess braucht es mindestens eine Elo-Stufe und eine Bedenkzeit.</summary>
    public static ExplorerQuery Create(string? database, IEnumerable<int>? ratings, IEnumerable<string>? speeds)
    {
        var db = string.IsNullOrWhiteSpace(database) ? Lichess : database.Trim().ToLowerInvariant();
        if (db == Masters) return new ExplorerQuery(Masters, Array.Empty<int>(), Array.Empty<string>());
        if (db != Lichess) throw new DomainValidationException($"Unbekannte Datenbank: {database}");

        var r = (ratings ?? Array.Empty<int>()).Distinct().OrderBy(x => x).ToList();
        if (r.Count == 0) throw new DomainValidationException("Mindestens eine Elo-Stufe wählen.");
        if (r.Any(x => !AllowedRatings.Contains(x))) throw new DomainValidationException("Unbekannte Elo-Stufe.");

        // Reihenfolge = die des Explorers, nicht alphabetisch — so bleibt der Schlüssel lesbar.
        var wanted = (speeds ?? Array.Empty<string>()).ToHashSet(StringComparer.OrdinalIgnoreCase);
        if (wanted.Count == 0) throw new DomainValidationException("Mindestens eine Bedenkzeit wählen.");
        var s = AllowedSpeeds.Where(wanted.Contains).ToList();
        if (s.Count != wanted.Count) throw new DomainValidationException("Unbekannte Bedenkzeit.");

        return new ExplorerQuery(Lichess, r, s);
    }
}

/// <summary>Ein Zug in einer Explorer-Stellung: wie oft er dort gespielt wurde, und (seit 0.504.0)
/// wie diese Partien ausgingen. Die Ergebnisfelder sind nullbar — Speicher-Einträge von vorher
/// tragen nur die Summe.</summary>
public sealed record ExplorerMoveStat(
    [property: JsonPropertyName("u")] string Uci,
    [property: JsonPropertyName("s")] string San,
    [property: JsonPropertyName("g")] long Games,
    [property: JsonPropertyName("o")] string? Opening,
    [property: JsonPropertyName("e")] string? Eco,
    [property: JsonPropertyName("w")] long? White = null,
    [property: JsonPropertyName("d")] long? Draws = null,
    [property: JsonPropertyName("b")] long? Black = null,
    [property: JsonPropertyName("r")] int? AverageRating = null);

/// <summary>Explorer-Daten einer Stellung: alle Partien dort (<see cref="Total"/>) und die gespielten
/// Züge. <see cref="Total"/> ist der Nenner für Anteile — nicht die Summe der gelieferten Züge.</summary>
public sealed record ExplorerPositionStats(
    [property: JsonPropertyName("t")] long Total,
    [property: JsonPropertyName("m")] List<ExplorerMoveStat> Moves,
    [property: JsonPropertyName("w")] long? White = null,
    [property: JsonPropertyName("d")] long? Draws = null,
    [property: JsonPropertyName("b")] long? Black = null,
    [property: JsonPropertyName("o")] string? Opening = null,
    [property: JsonPropertyName("e")] string? Eco = null)
{
    /// <summary>Trägt die Ergebnis-Aufteilung? Einträge von vor 0.504.0 nur die Summen — der
    /// Lochfinder braucht nicht mehr, der Explorer auf dem Analysebrett holt sie dann neu.</summary>
    [JsonIgnore]
    public bool HasResults => White is not null;

    private static readonly JsonSerializerOptions Options = new() { DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull };

    public string ToJson() => JsonSerializer.Serialize(this, Options);

    public static ExplorerPositionStats? FromJson(string json)
    {
        try { return JsonSerializer.Deserialize<ExplorerPositionStats>(json, Options); }
        catch (JsonException) { return null; }
    }
}

/// <summary>Eine Partie aus dem Explorer: wer gegen wen, mit welcher Wertungszahl, wie es ausging.
/// <see cref="Winner"/> ist <c>white</c>/<c>black</c> oder <c>null</c> (Remis).</summary>
public sealed record ExplorerGame(
    string Id, string White, int? WhiteRating, string Black, int? BlackRating,
    string? Winner, string? Month, int? Year, string? Speed);

public enum ExplorerFetchStatus { Ok, RateLimited, Unauthorized, Failed }

/// <summary>
/// Eine Leitung zum Explorer für den ganzen Prozess: Lichess bittet darum, Anfragen nacheinander
/// zu stellen und nach einem 429 eine Minute zu warten. Singleton — jeder Lauf jedes Nutzers geht
/// durch dieselbe Tür.
///
/// <para><b>Nacheinander allein genügt nicht — der Explorer rechnet mit einem Kontingent.</b> Gegen
/// den echten Explorer gemessen (2026-09-22, mit Token): 21 Anfragen dicht hintereinander → 429;
/// mit 0,5 s Abstand 429 nach 27 Anfragen (17 s), mit 1 s Abstand nach 33 (36 s). Das passt zu einem
/// Eimer von gut 20 Anfragen, der mit rund 0,3 je Sekunde nachläuft. Die Leitung hält deshalb selbst
/// einen etwas kleineren Eimer: <see cref="Burst"/> sofort, danach eine Anfrage je
/// <see cref="RefillInterval"/> (Vorgabe 15 und 4 s = 15 je Minute auf Dauer). Ein kleines Repertoire
/// ist damit in Sekunden durch, ein großes läuft gleichmäßig statt in Minuten-Strafpausen.</para>
/// </summary>
public sealed class LichessExplorerGate
{
    /// <summary>So lange ruht die Leitung nach einem 429 (Empfehlung der Lichess-API-Doku).</summary>
    public static readonly TimeSpan RateLimitPause = TimeSpan.FromMinutes(1);

    public const int DefaultBurst = 15;
    public static readonly TimeSpan DefaultRefillInterval = TimeSpan.FromSeconds(4);

    private readonly SemaphoreSlim _one = new(1, 1);
    private readonly TimeProvider _time;
    private DateTimeOffset _blockedUntil = DateTimeOffset.MinValue;
    private double _tokens;
    private DateTimeOffset _lastRefill;

    /// <param name="burst">So viele Anfragen gehen ohne Wartezeit raus.</param>
    /// <param name="refillInterval">Danach eine je Intervall; <see cref="TimeSpan.Zero"/> = ohne Grenze (Tests).</param>
    public LichessExplorerGate(TimeProvider? time = null, int? burst = null, TimeSpan? refillInterval = null)
    {
        _time = time ?? TimeProvider.System;
        Burst = Math.Max(1, burst ?? DefaultBurst);
        RefillInterval = refillInterval ?? DefaultRefillInterval;
        _tokens = Burst;
        _lastRefill = _time.GetUtcNow();
    }

    public int Burst { get; }
    public TimeSpan RefillInterval { get; }

    /// <summary>Wartet (innerhalb der Leitung) auf eine freie Anfrage und verbraucht sie.</summary>
    internal async Task PaceAsync(CancellationToken ct)
    {
        Refill();
        if (_tokens < 1)
        {
            var wait = TimeSpan.FromTicks((long)((1 - _tokens) * RefillInterval.Ticks));
            if (wait > TimeSpan.Zero) await Task.Delay(wait, ct);
            Refill();
        }
        _tokens = Math.Max(0, _tokens - 1);
    }

    private void Refill()
    {
        var now = _time.GetUtcNow();
        _tokens = RefillInterval <= TimeSpan.Zero
            ? Burst
            : Math.Min(Burst, _tokens + Math.Max(0, (now - _lastRefill) / RefillInterval));
        _lastRefill = now;
    }

    /// <summary>So viele Anfragen bleiben für die normale Statistik frei; der Trend fragt nur darüber hinaus.</summary>
    public const int TrendReserve = 5;

    /// <summary>Darf eine Nebenanfrage (Trend) jetzt raus, ohne dass die normale Statistik ihretwegen wartet?</summary>
    public bool HasSpare => BlockedFor is null
        && (RefillInterval <= TimeSpan.Zero || _tokens + (_time.GetUtcNow() - _lastRefill) / RefillInterval > Math.Min(TrendReserve, Burst - 1));

    /// <summary>Restliche Sperrzeit nach einem 429, sonst <c>null</c>.</summary>
    public TimeSpan? BlockedFor
    {
        get
        {
            var left = _blockedUntil - _time.GetUtcNow();
            return left > TimeSpan.Zero ? left : null;
        }
    }

    /// <summary>Nach einem 429: eine Minute Ruhe, und der Eimer ist danach leer statt voll.</summary>
    public void Block()
    {
        _blockedUntil = _time.GetUtcNow() + RateLimitPause;
        _tokens = 0;
        _lastRefill = _blockedUntil;
    }

    public Task WaitAsync(CancellationToken ct) => _one.WaitAsync(ct);

    public void Release() => _one.Release();
}

/// <summary>
/// HTTP-Client für den Lichess-Eröffnungs-Explorer (<c>explorer.lichess.ovh</c>). Kennt nur die
/// Leitung — Speicher, Token-Wahl und Auswertung liegen in <see cref="RepertoireExplorerService"/>.
/// </summary>
public class LichessExplorerClient
{
    public const string BaseUrl = "https://explorer.lichess.ovh/";

    /// <summary>Mehr Züge, als je in einer Stellung vorkommen, die über der Schwelle liegen können
    /// (die Grundstellung hat 20). Der Explorer liefert sie nach Häufigkeit sortiert.</summary>
    private const int MaxMoves = 40;

    private readonly HttpClient _http;
    private readonly LichessExplorerGate _gate;
    private readonly ILogger<LichessExplorerClient> _logger;

    public LichessExplorerClient(HttpClient http, LichessExplorerGate gate, ILogger<LichessExplorerClient> logger)
    {
        _http = http;
        _gate = gate;
        _logger = logger;
    }

    public Task<(ExplorerFetchStatus Status, ExplorerPositionStats? Stats)> FetchAsync(
        string fen, ExplorerQuery query, string token, CancellationToken ct) =>
        GetAsync(BuildUrl(fen, query), fen, Parse, token, ct);

    /// <summary>Partien, die diese Stellung erreicht haben (für den Explorer auf dem Analysebrett).</summary>
    public Task<(ExplorerFetchStatus Status, List<ExplorerGame>? Games)> FetchGamesAsync(
        string fen, ExplorerQuery query, string token, CancellationToken ct, int top = MaxGames) =>
        GetAsync(BuildGamesUrl(fen, query, top), fen, doc => ParseGames(doc, GamesLimit(query, top)), token, ct);

    /// <summary>Wie viele Partien eine Antwort höchstens trägt: nur die Meisterdatenbank kennt mehr als die Handvoll.</summary>
    internal static int GamesLimit(ExplorerQuery query, int top) =>
        query.Database == ExplorerQuery.Masters ? Math.Clamp(top, 1, MaxMasterGames) : MaxGames;

    /// <summary>EIN Abruf durch die Leitung — Drossel, Token und Fehlerbilder für alle Abfragen gleich.</summary>
    private async Task<(ExplorerFetchStatus Status, T? Value)> GetAsync<T>(
        string url, string fen, Func<JsonDocument, T?> parse, string token, CancellationToken ct) where T : class
    {
        if (_gate.BlockedFor is not null) return (ExplorerFetchStatus.RateLimited, null);

        await _gate.WaitAsync(ct);
        try
        {
            if (_gate.BlockedFor is not null) return (ExplorerFetchStatus.RateLimited, null);
            await _gate.PaceAsync(ct);

            using var request = new HttpRequestMessage(HttpMethod.Get, url);
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
            using var response = await _http.SendAsync(request, ct);

            if (response.StatusCode == HttpStatusCode.TooManyRequests)
            {
                _gate.Block();
                _logger.LogWarning("Lichess-Explorer: 429 — Leitung ruht {Pause}", LichessExplorerGate.RateLimitPause);
                return (ExplorerFetchStatus.RateLimited, null);
            }
            if (response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)
                return (ExplorerFetchStatus.Unauthorized, null);
            if (!response.IsSuccessStatusCode)
            {
                _logger.LogWarning("Lichess-Explorer: HTTP {Status} für {Fen}", (int)response.StatusCode, fen);
                return (ExplorerFetchStatus.Failed, null);
            }

            await using var body = await response.Content.ReadAsStreamAsync(ct);
            var value = parse(await JsonDocument.ParseAsync(body, cancellationToken: ct));
            return value is null ? (ExplorerFetchStatus.Failed, null) : (ExplorerFetchStatus.Ok, value);
        }
        catch (Exception ex) when (ex is HttpRequestException or JsonException
                                       || (ex is TaskCanceledException && !ct.IsCancellationRequested))
        {
            _logger.LogWarning(ex, "Lichess-Explorer nicht erreichbar für {Fen}", fen);
            return (ExplorerFetchStatus.Failed, null);
        }
        finally
        {
            _gate.Release();
        }
    }

    /// <summary>Relativer Pfad samt Abfrage — gilt für den Lichess-Explorer UND den lokalen
    /// (<see cref="LocalExplorerClient"/>, dieselbe Software mit denselben Endpunkten).</summary>
    internal static string BuildUrl(string fen, ExplorerQuery query) => (query.Database == ExplorerQuery.Masters
        ? $"masters?fen={Uri.EscapeDataString(fen)}&moves={MaxMoves}&topGames=0"
        : $"lichess?variant=standard&fen={Uri.EscapeDataString(fen)}"
          + $"&ratings={string.Join(',', query.Ratings)}&speeds={string.Join(',', query.Speeds)}"
          + $"&moves={MaxMoves}&topGames=0&recentGames=0") + (query.Since is null ? "" : "&since=" + query.Since);

    /// <summary>Höchstens so viele Partien je Stellung — „eine Handvoll" für die Anzeige.</summary>
    public const int MaxGames = 5;
    /// <summary>Obergrenze, wenn ein Aufrufer mehr Meisterpartien verlangt (<c>topGames</c> des Explorers endet bei 15) —
    /// für das Nachzählen der Meister-Buchzüge (<see cref="RookHub.Api.Services.Games.GameMasterBook"/>) und
    /// <c>GET /api/explorer/games?top=</c>.</summary>
    public const int MaxMasterGames = 15;

    /// <summary>Partien einer Stellung: Meister = die bestbewerteten, Lichess = die bestbewerteten und
    /// die jüngsten (bei mittleren Elo-Stufen führt der Explorer gar keine „top"-Partien).</summary>
    /// <param name="top">Nur Meister: so viele der bestbewerteten Partien (1..<see cref="MaxMasterGames"/>); Lichess bleibt bei
    /// der Handvoll.</param>
    internal static string BuildGamesUrl(string fen, ExplorerQuery query, int top = MaxGames) => query.Database == ExplorerQuery.Masters
        ? $"masters?fen={Uri.EscapeDataString(fen)}&moves=0&topGames={Math.Clamp(top, 1, MaxMasterGames)}"
        : $"lichess?variant=standard&fen={Uri.EscapeDataString(fen)}"
          + $"&ratings={string.Join(',', query.Ratings)}&speeds={string.Join(',', query.Speeds)}"
          + $"&moves=0&topGames=3&recentGames={MaxGames}";

    /// <summary>Die Partien einer Explorer-Antwort: erst die bestbewerteten, dann die jüngsten, ohne
    /// Doppelte, höchstens <see cref="MaxGames"/>.</summary>
    internal static List<ExplorerGame>? ParseGames(JsonDocument doc) => ParseGames(doc, MaxGames);

    internal static List<ExplorerGame>? ParseGames(JsonDocument doc, int max)
    {
        var root = doc.RootElement;
        if (root.ValueKind != JsonValueKind.Object) return null;
        var games = new List<ExplorerGame>();
        foreach (var list in new[] { "topGames", "recentGames" })
        {
            if (!root.TryGetProperty(list, out var arr) || arr.ValueKind != JsonValueKind.Array) continue;
            foreach (var g in arr.EnumerateArray())
            {
                var id = g.TryGetProperty("id", out var i) ? i.GetString() : null;
                if (string.IsNullOrEmpty(id) || games.Any(x => x.Id == id)) continue;
                var (white, whiteRating) = PlayerOf(g, "white");
                var (black, blackRating) = PlayerOf(g, "black");
                games.Add(new ExplorerGame(id, white, whiteRating, black, blackRating,
                    g.TryGetProperty("winner", out var w) && w.ValueKind == JsonValueKind.String ? w.GetString() : null,
                    g.TryGetProperty("month", out var m) && m.ValueKind == JsonValueKind.String ? m.GetString() : null,
                    g.TryGetProperty("year", out var y) && y.TryGetInt32(out var yv) ? yv : null,
                    g.TryGetProperty("speed", out var sp) && sp.ValueKind == JsonValueKind.String ? sp.GetString() : null));
                if (games.Count >= max) return games;
            }
        }
        return games;
    }

    private static (string Name, int? Rating) PlayerOf(JsonElement game, string side)
    {
        if (!game.TryGetProperty(side, out var p) || p.ValueKind != JsonValueKind.Object) return ("?", null);
        var name = p.TryGetProperty("name", out var n) && n.ValueKind == JsonValueKind.String ? n.GetString() : null;
        int? rating = p.TryGetProperty("rating", out var r) && r.TryGetInt32(out var rv) ? rv : null;
        return (string.IsNullOrWhiteSpace(name) ? "?" : name, rating);
    }

    /// <summary>Explorer-Antwort → kompakte Form. Gesamtzahl = Weiß + Remis + Schwarz der Stellung.</summary>
    internal static ExplorerPositionStats? Parse(JsonDocument doc)
    {
        var root = doc.RootElement;
        if (root.ValueKind != JsonValueKind.Object) return null;
        var total = Count(root);
        var moves = new List<ExplorerMoveStat>();
        if (root.TryGetProperty("moves", out var arr) && arr.ValueKind == JsonValueKind.Array)
        {
            foreach (var m in arr.EnumerateArray())
            {
                var uci = m.TryGetProperty("uci", out var u) ? u.GetString() : null;
                var san = m.TryGetProperty("san", out var s) ? s.GetString() : null;
                if (string.IsNullOrEmpty(uci) || string.IsNullOrEmpty(san)) continue;
                var (opening, eco) = OpeningOf(m);
                int? rating = m.TryGetProperty("averageRating", out var ar) && ar.TryGetInt32(out var rv) ? rv : null;
                moves.Add(new ExplorerMoveStat(uci, san, Count(m), opening, eco,
                    Field(m, "white"), Field(m, "draws"), Field(m, "black"), rating));
            }
        }
        var (posOpening, posEco) = OpeningOf(root);
        return new ExplorerPositionStats(total, moves,
            Field(root, "white") ?? 0, Field(root, "draws") ?? 0, Field(root, "black") ?? 0, posOpening, posEco);
    }

    private static (string? Name, string? Eco) OpeningOf(JsonElement e)
    {
        if (!e.TryGetProperty("opening", out var o) || o.ValueKind != JsonValueKind.Object) return (null, null);
        return (o.TryGetProperty("name", out var n) ? n.GetString() : null,
                o.TryGetProperty("eco", out var c) ? c.GetString() : null);
    }

    private static long? Field(JsonElement e, string key) =>
        e.TryGetProperty(key, out var v) && v.TryGetInt64(out var x) ? x : null;

    private static long Count(JsonElement e)
    {
        long n = 0;
        foreach (var key in new[] { "white", "draws", "black" })
            if (e.TryGetProperty(key, out var v) && v.TryGetInt64(out var x)) n += x;
        return n;
    }
}

/// <summary>
/// Der LOKALE Eröffnungs-Explorer (<c>lila-openingexplorer</c> im eigenen Stack, Adresse aus
/// <c>LichessExplorer:LocalUrl</c>): dieselben Endpunkte und Antworten wie
/// <c>explorer.lichess.ovh</c>, aber ohne Token, ohne Drossel und mit wenigen Millisekunden je Stellung (warm).
/// Deshalb keine Leitung (<see cref="LichessExplorerGate"/>), aber ein prozessweiter Deckel gleichzeitiger Abfragen
/// (<see cref="MaxConcurrent"/>, R4-018) — kalt sind es nur ~12 Stellungen/s von der Platte. Datenbank-Speicher nur für die Schätzung der
/// Trainingslinien (<see cref="Models.LocalExplorerPosition"/>, 45 Tage, 0.884.0): dort sind es Tausende Stellungen je Abfrage.
///
/// <para>Datenstand dort (Absprache mit der Stack-Sitzung, 2026-09-22): Lichess-Partien erst ab
/// Elo-Schnitt 1600 und ohne (Ultra-)Bullet — eine Auswahl darunter liefert korrekt 0 Partien —,
/// Meister = Lumbra-GigaBase (OTB, Elo-Schnitt ab 2200).</para>
/// </summary>
public class LocalExplorerClient
{
    public const string ConfigKey = "LichessExplorer:LocalUrl";

    /// <summary>Die Elo-Stufen, für die der lokale Bestand Partien hat.</summary>
    public static readonly IReadOnlyList<int> LocalRatings = new[] { 1600, 1800, 2000, 2200, 2500 };

    /// <summary>Die Bedenkzeiten, für die der lokale Bestand Partien hat.</summary>
    public static readonly IReadOnlyList<string> LocalSpeeds = new[] { "blitz", "rapid", "classical", "correspondence" };

    /// <summary>Höchstens so viele Abfragen gleichzeitig an den lokalen Explorer — PROZESSWEIT, über alle Konten und
    /// Dienste (R4-018). Kalt schafft er ~12 Stellungen/s von der Platte; je Zugfolgen-Suche gehen 8 parallel, zehn Konten
    /// zugleich wären 80 — dann warteten Analysebrett, Lochfinder und die Trainingslinien-Schätzung aller in den Timeout.</summary>
    public const int MaxConcurrent = 16;
    /// <summary>So lange wartet eine Abfrage höchstens auf einen freien Platz; danach wie „nicht erreichbar" (<c>null</c>).</summary>
    internal static TimeSpan MaxQueueWait = TimeSpan.FromSeconds(30);
    private static readonly SemaphoreSlim Slots = new(MaxConcurrent, MaxConcurrent);

    private readonly HttpClient _http;
    private readonly ILogger<LocalExplorerClient> _logger;

    public LocalExplorerClient(HttpClient http, ILogger<LocalExplorerClient> logger)
    {
        _http = http;
        _logger = logger;
    }

    /// <summary>Ist eine Adresse eingerichtet? Ohne sie gibt es die Quelle „lokal" nicht.</summary>
    public bool IsConfigured => _http.BaseAddress is not null;

    public Task<ExplorerPositionStats?> FetchAsync(string fen, ExplorerQuery query, CancellationToken ct) =>
        GetAsync(LichessExplorerClient.BuildUrl(fen, query), fen, LichessExplorerClient.Parse, ct);

    public Task<List<ExplorerGame>?> FetchGamesAsync(string fen, ExplorerQuery query, CancellationToken ct, int top = LichessExplorerClient.MaxGames) =>
        GetAsync(LichessExplorerClient.BuildGamesUrl(fen, query, top), fen,
            doc => LichessExplorerClient.ParseGames(doc, LichessExplorerClient.GamesLimit(query, top)), ct);

    /// <summary>Kennung einer Partie im Explorer: acht Zeichen aus Ziffern und Buchstaben (wie bei Lichess).</summary>
    public static bool IsGameId(string? id) => id is { Length: 8 } && id.All(char.IsAsciiLetterOrDigit);

    /// <summary>Pfad der Ansicht „Meisterpartie“ im Frontend (<c>/explorer/game/masters/&lt;id&gt;</c>) — EINE Stelle für das
    /// Linkziel, das <c>GET /api/explorer/games</c> mitliefert und das die Partie-Zusammenfassung als Link annimmt
    /// (Spiegel: <c>MASTER_GAME_PATH</c> in <c>summary-markdown.util.ts</c>).</summary>
    public static string MasterGamePath(string id) => "/explorer/game/masters/" + id;

    /// <summary>Ergebnis von <see cref="FetchMasterPgnAsync"/>: <c>Pgn</c> gesetzt = gefunden; sonst <c>Reachable</c> =
    /// der Explorer hat geantwortet und kennt die Partie nicht.</summary>
    public readonly record struct MasterPgnResult(bool Reachable, string? Pgn);

    /// <summary>Eine Meisterpartie ändert sich nicht; ein Tag im Arbeitsspeicher hält wiederholte Aufrufe vom Explorer fern.</summary>
    public static readonly TimeSpan MasterPgnMemoryTtl = TimeSpan.FromDays(1);

    /// <summary><see cref="FetchMasterPgnAsync"/> mit einem Tag Arbeitsspeicher davor — EIN Weg für die Seite
    /// (<c>GET /api/explorer/master-games/{id}</c>) und ihre Link-Vorschau (2026-11-22).</summary>
    public async Task<MasterPgnResult> CachedMasterPgnAsync(Microsoft.Extensions.Caching.Memory.IMemoryCache memory, string id, CancellationToken ct)
    {
        var key = "explorer:master-game:" + id;
        if (Microsoft.Extensions.Caching.Memory.CacheExtensions.TryGetValue<string>(memory, key, out var cached) && cached is not null)
            return new MasterPgnResult(true, cached);
        var result = await FetchMasterPgnAsync(id, ct);
        if (result.Pgn is not null) Microsoft.Extensions.Caching.Memory.CacheExtensions.Set(memory, key, result.Pgn, MasterPgnMemoryTtl);
        return result;
    }

    /// <summary>
    /// Eine Meisterpartie des lokalen Bestands als PGN (<c>GET masters/pgn/{id}</c> des lila-openingexplorer). Die Kennung
    /// muss <see cref="IsGameId"/> erfüllen — sie geht in den Pfad der Anfrage. Teilt sich den Deckel
    /// <see cref="MaxConcurrent"/> mit den Stellungsabfragen.
    /// </summary>
    public async Task<MasterPgnResult> FetchMasterPgnAsync(string id, CancellationToken ct)
    {
        if (!IsGameId(id)) return new MasterPgnResult(true, null);
        if (!IsConfigured) return new MasterPgnResult(false, null);
        if (!await Slots.WaitAsync(MaxQueueWait, ct))
        {
            _logger.LogWarning("Lokaler Explorer ausgelastet ({Max} Abfragen laufen) — Partie {Id} übersprungen", MaxConcurrent, id);
            return new MasterPgnResult(false, null);
        }
        try
        {
            using var response = await _http.GetAsync("masters/pgn/" + id, ct);
            if (response.StatusCode == System.Net.HttpStatusCode.NotFound) return new MasterPgnResult(true, null);
            if (!response.IsSuccessStatusCode)
            {
                _logger.LogWarning("Lokaler Explorer: HTTP {Status} für Partie {Id}", (int)response.StatusCode, id);
                return new MasterPgnResult(false, null);
            }
            var pgn = (await response.Content.ReadAsStringAsync(ct)).Trim();
            return new MasterPgnResult(true, pgn.Length > 0 ? pgn : null);
        }
        catch (Exception ex) when (ex is HttpRequestException || (ex is TaskCanceledException && !ct.IsCancellationRequested))
        {
            _logger.LogWarning(ex, "Lokaler Explorer nicht erreichbar für Partie {Id}", id);
            return new MasterPgnResult(false, null);
        }
        finally
        {
            Slots.Release();
        }
    }

    private async Task<T?> GetAsync<T>(string url, string fen, Func<JsonDocument, T?> parse, CancellationToken ct) where T : class
    {
        if (!await Slots.WaitAsync(MaxQueueWait, ct))
        {
            _logger.LogWarning("Lokaler Explorer ausgelastet ({Max} Abfragen laufen) — {Fen} übersprungen", MaxConcurrent, fen);
            return null;
        }
        try
        {
            return await SendAsync(url, fen, parse, ct);
        }
        finally
        {
            Slots.Release();
        }
    }

    private async Task<T?> SendAsync<T>(string url, string fen, Func<JsonDocument, T?> parse, CancellationToken ct) where T : class
    {
        try
        {
            using var response = await _http.GetAsync(url, ct);
            if (!response.IsSuccessStatusCode)
            {
                _logger.LogWarning("Lokaler Explorer: HTTP {Status} für {Fen}", (int)response.StatusCode, fen);
                return null;
            }
            await using var body = await response.Content.ReadAsStreamAsync(ct);
            return parse(await JsonDocument.ParseAsync(body, cancellationToken: ct));
        }
        catch (Exception ex) when (ex is HttpRequestException or JsonException
                                       || (ex is TaskCanceledException && !ct.IsCancellationRequested))
        {
            _logger.LogWarning(ex, "Lokaler Explorer nicht erreichbar für {Fen}", fen);
            return null;
        }
    }
}
