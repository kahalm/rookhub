using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;

namespace RookHub.Api.Services.Library;

/// <summary>Eine Partie aus der Kontosuche auf Lichess (<c>/api/games/user/{name}</c>) — nur Kopfdaten.</summary>
public sealed record LichessUserGame(string Id, string White, int? WhiteRating, string Black, int? BlackRating,
    string? Winner, string? Speed, DateTime? PlayedAt, string? Opening);

/// <summary>Ergebnis eines Lichess-Abrufs: <c>Reachable=false</c> heißt Lichess weg, gedrosselt oder Fehler
/// (Wiederholen hilft), <c>Reachable=true</c> mit <c>null</c> heißt „gibt es nicht“. <c>Master</c>: der Wert kommt aus einer
/// Meister-Datenbank (sonst: gewöhnliche Lichess-Partie).</summary>
public readonly record struct LichessFetch<T>(bool Reachable, T? Value, bool RateLimited = false, bool Denied = false, bool Master = false);

/// <summary>
/// Partien von lichess.org für die Punktepartie (1.137.0): eine Partie als PGN (<c>/game/export/{id}</c>, sonst die
/// Meisterpartie des Online-Explorers <c>explorer.lichess.ovh/masters/pgn/{id}</c>) und die letzten Partien eines
/// KONTOS (<c>/api/games/user/{name}</c>, NDJSON). Lichess kennt keine Namenssuche über Meisterpartien — der
/// Meister-Explorer sucht nur nach Stellung; das sagt die Oberfläche auch so.
///
/// <para><b>Gedrosselt</b>, alle Aufrufe hintereinander (Lichess bittet um eine Anfrage zur Zeit) mit mindestens
/// <see cref="MinSpacing"/> Abstand; nach einem 429 eine Minute Pause für alle (wie <c>LichessExplorerGate</c>).
/// Ergebnisse hält <see cref="ExplorerGameLibrary"/> im Arbeitsspeicher.</para>
/// </summary>
public class LichessGameClient
{
    public const string BaseUrl = "https://lichess.org/";
    public const string MastersPgnUrl = "https://explorer.lichess.ovh/masters/pgn/";
    public static readonly TimeSpan MinSpacing = TimeSpan.FromSeconds(1);
    public static readonly TimeSpan RateLimitPause = TimeSpan.FromMinutes(1);
    /// <summary>Höchstens so viele Partien je Kontosuche.</summary>
    public const int MaxUserGames = 30;

    private static readonly SemaphoreSlim One = new(1, 1);
    private static DateTime _next = DateTime.MinValue;
    private static DateTime _blockedUntil = DateTime.MinValue;

    /// <summary>So lange wartet ein Abruf höchstens, bis er an der Reihe ist; danach „gerade nicht erreichbar“.</summary>
    internal TimeSpan MaxQueueWait { get; init; } = TimeSpan.FromSeconds(10);

    private readonly HttpClient _http;
    private readonly IConfiguration _config;
    private readonly ILogger<LichessGameClient> _logger;

    public LichessGameClient(HttpClient http, IConfiguration config, ILogger<LichessGameClient> logger)
    {
        _http = http;
        _config = config;
        _logger = logger;
    }

    /// <summary>Lichess-Partiekennung: acht Zeichen aus Ziffern und Buchstaben. Die zwölfstellige Form aus der
    /// Spieler-Adresse (Partie + Farbe) wird auf die acht gekürzt.</summary>
    public static string? NormalizeId(string? id)
    {
        if (id is null) return null;
        id = id.Trim();
        if (id.Length == 12 && id.All(char.IsAsciiLetterOrDigit)) id = id[..8];
        return id.Length == 8 && id.All(char.IsAsciiLetterOrDigit) ? id : null;
    }

    /// <summary>Lichess-Kontoname: 2–30 Zeichen aus Buchstaben, Ziffern, <c>_</c> und <c>-</c>.</summary>
    public static bool IsUserName(string? name) =>
        name is { Length: >= 2 and <= 30 } && name.All(c => char.IsAsciiLetterOrDigit(c) || c is '_' or '-');

    /// <summary>Die Partie als PGN: erst lichess.org, sonst die Meisterpartie des Online-Explorers. Welche von beiden es war, sagt
    /// <see cref="LichessFetch{T}.Master"/>.</summary>
    public async Task<LichessFetch<string>> PgnAsync(string id, CancellationToken ct)
    {
        var game = await GetAsync(BaseUrl + "game/export/" + id + "?clocks=false&evals=false&opening=false",
            "application/x-chess-pgn", null, ct);
        if (!game.Reachable || game.Value is not null) return game;
        var token = _config["LichessExplorer:Token"];
        var master = await GetAsync(MastersPgnUrl + id, "application/x-chess-pgn",
            string.IsNullOrWhiteSpace(token) ? null : token.Trim(), ct);
        return master with { Master = master.Value is not null };
    }

    /// <summary>Die letzten <see cref="MaxUserGames"/> Partien eines Kontos (ohne Züge). Kein Konto = <c>null</c>.</summary>
    public async Task<LichessFetch<List<LichessUserGame>>> UserGamesAsync(string user, CancellationToken ct)
    {
        var raw = await GetAsync(BaseUrl + "api/games/user/" + Uri.EscapeDataString(user)
            + "?max=" + MaxUserGames + "&moves=false&pgnInJson=false&opening=true", "application/x-ndjson", null, ct);
        if (!raw.Reachable || raw.Value is null)
            return new LichessFetch<List<LichessUserGame>>(raw.Reachable, null, raw.RateLimited);
        return new LichessFetch<List<LichessUserGame>>(true, ParseUserGames(raw.Value));
    }

    internal static List<LichessUserGame> ParseUserGames(string ndjson)
    {
        var list = new List<LichessUserGame>();
        foreach (var line in ndjson.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            try
            {
                using var doc = JsonDocument.Parse(line);
                var r = doc.RootElement;
                if (NormalizeId(Str(r, "id")) is not { } id) continue;
                var players = r.TryGetProperty("players", out var p) ? p : default;
                (string Name, int? Rating) Side(string color)
                {
                    if (players.ValueKind != JsonValueKind.Object || !players.TryGetProperty(color, out var s)) return ("?", null);
                    var name = s.TryGetProperty("user", out var u) ? Str(u, "name") : null;
                    if (name is null && s.TryGetProperty("aiLevel", out var ai)) name = "Stockfish " + ai.GetRawText();
                    int? rating = s.TryGetProperty("rating", out var rt) && rt.TryGetInt32(out var n) ? n : null;
                    return (name ?? "?", rating);
                }
                var (w, wr) = Side("white");
                var (b, br) = Side("black");
                DateTime? at = r.TryGetProperty("createdAt", out var c) && c.TryGetInt64(out var ms)
                    ? DateTimeOffset.FromUnixTimeMilliseconds(ms).UtcDateTime : null;
                var opening = r.TryGetProperty("opening", out var o) ? Str(o, "name") : null;
                list.Add(new LichessUserGame(id, w, wr, b, br, Str(r, "winner"), Str(r, "speed"), at, opening));
            }
            catch (JsonException) { /* kaputte Zeile überspringen */ }
        }
        return list;
    }

    private static string? Str(JsonElement e, string name) =>
        e.ValueKind == JsonValueKind.Object && e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;

    private async Task<LichessFetch<string>> GetAsync(string url, string accept, string? token, CancellationToken ct)
    {
        if (DateTime.UtcNow < _blockedUntil) return new LichessFetch<string>(false, null, true);
        if (!await One.WaitAsync(MaxQueueWait, ct)) return new LichessFetch<string>(false, null, true);
        try
        {
            if (DateTime.UtcNow < _blockedUntil) return new LichessFetch<string>(false, null, true);   // während des Wartens gedrosselt
            var wait = _next - DateTime.UtcNow;
            if (wait > TimeSpan.Zero) await Task.Delay(wait, ct);
            using var request = new HttpRequestMessage(HttpMethod.Get, url);
            request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue(accept));
            if (token is not null) request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
            using var response = await _http.SendAsync(request, ct);
            _next = DateTime.UtcNow + MinSpacing;
            if (response.StatusCode == HttpStatusCode.TooManyRequests)
            {
                _blockedUntil = DateTime.UtcNow + RateLimitPause;
                _logger.LogWarning("Lichess drosselt (429) — eine Minute Pause");
                return new LichessFetch<string>(false, null, true);
            }
            if (response.StatusCode is HttpStatusCode.NotFound or HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)
                return new LichessFetch<string>(true, null, Denied: response.StatusCode != HttpStatusCode.NotFound);
            if (!response.IsSuccessStatusCode)
            {
                _logger.LogWarning("Lichess: HTTP {Status} für {Url}", (int)response.StatusCode, url);
                return new LichessFetch<string>(false, null);
            }
            var text = (await response.Content.ReadAsStringAsync(ct)).Trim();
            return new LichessFetch<string>(true, text.Length > 0 ? text : null);
        }
        catch (Exception ex) when (ex is HttpRequestException || (ex is TaskCanceledException && !ct.IsCancellationRequested))
        {
            _logger.LogWarning(ex, "Lichess nicht erreichbar ({Url})", url);
            return new LichessFetch<string>(false, null);
        }
        finally
        {
            One.Release();
        }
    }
}
