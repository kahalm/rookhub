using System.Globalization;
using System.Net;
using System.Text.Json;
using Microsoft.Extensions.Caching.Memory;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// Holt die Partien eines Kontos von Lichess oder chess.com für „Partien prüfen“ (Issue #91), nur auf Anforderung und ohne sie zu
/// speichern. Höchstens <see cref="MaxGames"/> je Plattform, die jüngsten; keine Schachvarianten. Ein Ergebnis bleibt
/// <see cref="CacheFor"/> im Speicher, damit wiederholtes Prüfen die Plattform nicht erneut fragt. Beide sperren bei zu vielen
/// Anfragen die Adresse des Servers und damit alle Konten.
/// </summary>
public class OnlineGameFetcher(HttpClient http, IMemoryCache cache, ILogger<OnlineGameFetcher> logger)
{
    public const string Lichess = "lichess";
    public const string ChessCom = "chess.com";
    public const int MaxGames = 200;
    /// <summary>chess.com liefert je Monat ein Archiv: so viele werden höchstens gelesen.</summary>
    public const int MaxMonths = 12;
    public static readonly TimeSpan CacheFor = TimeSpan.FromMinutes(10);
    /// <summary>So lange fragt nach einer Sperre (429) niemand die Plattform; Lichess verlangt eine volle Minute.</summary>
    public static readonly TimeSpan PauseAfterLimit = TimeSpan.FromMinutes(1);
    /// <summary>Lichess erlaubt einen Partien-Abruf zur Zeit.</summary>
    private static readonly SemaphoreSlim LichessGate = new(1);

    public enum Status { Ok, NotFound, Limited, Failed }

    /// <param name="Color">Farbe des Kontos, <c>w</c> oder <c>b</c>.</param>
    /// <param name="Pgn">Züge, bei Lichess ohne Kopf und Zugnummern.</param>
    public sealed record Game(string Id, string Url, string White, string Black, string? Result, DateTime PlayedAt, char Color, string Pgn);

    /// <param name="Truncated">Es gibt ältere Partien im Zeitraum.</param>
    public sealed record Fetched(Status Status, List<Game> Games, bool Truncated = false);

    /// <param name="speeds">Bedenkzeiten wie in <see cref="RepertoireGameCheckService"/>.</param>
    public async Task<Fetched> FetchAsync(string platform, string username, DateOnly from, IReadOnlySet<string> speeds, CancellationToken ct)
    {
        username = username.Trim().ToLowerInvariant();
        var key = $"game-check:{platform}:{username}:{from:yyyyMMdd}:{string.Join(',', speeds.Order(StringComparer.Ordinal))}";
        if (cache.TryGetValue(key, out Fetched? kept)) return kept!;
        var pause = $"game-check:{platform}:pause";
        if (cache.TryGetValue(pause, out _)) return new Fetched(Status.Limited, []);
        try
        {
            var fetched = platform == Lichess ? await LichessAsync(username, from, speeds, ct) : await ChessComAsync(username, from, speeds, ct);
            if (fetched.Status == Status.Ok) cache.Set(key, fetched, CacheFor);
            return fetched;
        }
        catch (Exception ex) when ((ex is HttpRequestException or JsonException or KeyNotFoundException or InvalidOperationException or FormatException
            || ex is OperationCanceledException) && !ct.IsCancellationRequested)
        {
            var status = (ex as HttpRequestException)?.StatusCode switch
            {
                HttpStatusCode.NotFound => Status.NotFound,
                HttpStatusCode.TooManyRequests => Status.Limited,
                _ => Status.Failed,
            };
            if (status == Status.Limited) cache.Set(pause, true, PauseAfterLimit);
            logger.LogInformation("Partien prüfen: Abruf von {Platform} gescheitert ({Status}, {Error})", platform, status, ex.GetType().Name);
            return new Fetched(status, []);
        }
    }

    // ─── Lichess ────────────────────────────────────────────────────────

    private static readonly Dictionary<string, string> LichessSpeeds = new()
    {
        ["bullet"] = "ultraBullet,bullet", ["blitz"] = "blitz", ["rapid"] = "rapid", ["classical"] = "classical", ["daily"] = "correspondence",
    };

    private const long FirstLichessDay = 1356998400070;

    private async Task<Fetched> LichessAsync(string username, DateOnly from, IReadOnlySet<string> speeds, CancellationToken ct)
    {
        // `perfType` hält zugleich die Varianten heraus.
        var perfs = string.Join(',', LichessSpeeds.Where(s => speeds.Contains(s.Key)).Select(s => s.Value));
        if (perfs.Length == 0) return new Fetched(Status.Ok, []);
        // Vor 2013 gab es Lichess nicht; frühere Zeitpunkte lehnt es ab.
        var since = Math.Max(FirstLichessDay, new DateTimeOffset(from.ToDateTime(TimeOnly.MinValue), TimeSpan.Zero).ToUnixTimeMilliseconds());
        using var request = new HttpRequestMessage(HttpMethod.Get,
            $"https://lichess.org/api/games/user/{Uri.EscapeDataString(username)}?since={since}&perfType={perfs}&max={MaxGames}&finished=true");
        request.Headers.Accept.ParseAdd("application/x-ndjson");
        string body;
        if (!await LichessGate.WaitAsync(TimeSpan.FromSeconds(20), ct)) return new Fetched(Status.Failed, []);
        try
        {
            using var response = await http.SendAsync(request, ct);
            response.EnsureSuccessStatusCode();
            body = await response.Content.ReadAsStringAsync(ct);
        }
        finally { LichessGate.Release(); }
        var lines = body.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        var games = new List<Game>();
        foreach (var line in lines)
        {
            using var doc = JsonDocument.Parse(line);
            var g = doc.RootElement;
            if (Text(g, "variant") is { } variant && variant != "standard") continue;
            var (white, black) = (LichessPlayer(g, "white"), LichessPlayer(g, "black"));
            if (Side(username, white, black) is not { } color || Text(g, "id") is not { } id || Text(g, "moves") is not { Length: > 0 } moves) continue;
            var result = Text(g, "winner") switch { "white" => "1-0", "black" => "0-1", _ => "1/2-1/2" };
            games.Add(new Game(id, $"https://lichess.org/{id}", white ?? "", black ?? "", result,
                DateTimeOffset.FromUnixTimeMilliseconds(g.GetProperty("createdAt").GetInt64()).UtcDateTime, color, moves));
        }
        return new Fetched(Status.Ok, games, lines.Length >= MaxGames);
    }

    private static string? LichessPlayer(JsonElement game, string side) =>
        game.TryGetProperty("players", out var players) && players.TryGetProperty(side, out var player)
            ? player.TryGetProperty("user", out var user) ? Text(user, "name")
            : player.TryGetProperty("aiLevel", out var level) ? $"Stockfish {level}" : null
            : null;

    // ─── chess.com ──────────────────────────────────────────────────────

    private static readonly string[] ChessComSpeeds = ["bullet", "blitz", "rapid", "daily"];

    private async Task<Fetched> ChessComAsync(string username, DateOnly from, IReadOnlySet<string> speeds, CancellationToken ct)
    {
        if (!speeds.Overlaps(ChessComSpeeds)) return new Fetched(Status.Ok, []);
        var games = new List<Game>();
        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        var month = new DateOnly(today.Year, today.Month, 1);
        var first = new DateOnly(from.Year, from.Month, 1);
        for (var i = 0; i < MaxMonths && month >= first; i++, month = month.AddMonths(-1))
        {
            using var response = await http.GetAsync(
                $"https://api.chess.com/pub/player/{Uri.EscapeDataString(username)}/games/{month.Year}/{month.Month:D2}", ct);
            // Beim jüngsten Monat heißt 404 „kein Konto“ oder „diesen Monat nichts gespielt“: das Konto selbst fragen.
            if (response.StatusCode == HttpStatusCode.NotFound)
            {
                if (i > 0) continue;
                using var account = await http.GetAsync($"https://api.chess.com/pub/player/{Uri.EscapeDataString(username)}", ct);
                account.EnsureSuccessStatusCode();
                continue;
            }
            response.EnsureSuccessStatusCode();
            using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync(ct));
            if (!doc.RootElement.TryGetProperty("games", out var list)) continue;
            foreach (var g in list.EnumerateArray().Reverse())   // aufsteigend geliefert, die jüngste zuerst
            {
                if (ChessComGame(g, username, speeds) is not { } game || DateOnly.FromDateTime(game.PlayedAt) < from) continue;
                if (games.Count == MaxGames) return new Fetched(Status.Ok, games, true);
                games.Add(game);
            }
        }
        return new Fetched(Status.Ok, games, month >= first);
    }

    private static Game? ChessComGame(JsonElement g, string username, IReadOnlySet<string> speeds)
    {
        if (Text(g, "rules") != "chess" || Text(g, "time_class") is not { } speed || !speeds.Contains(speed)) return null;
        var (white, black) = (Text(g.GetProperty("white"), "username"), Text(g.GetProperty("black"), "username"));
        if (Side(username, white, black) is not { } color || Text(g, "pgn") is not { } pgn || Text(g, "url") is not { } url) return null;
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) || uri.Scheme != Uri.UriSchemeHttps
            || !(uri.Host == "chess.com" || uri.Host.EndsWith(".chess.com", StringComparison.Ordinal))) return null;
        var headers = PgnParser.SplitGameBlocks(pgn).Select(b => b.Headers).FirstOrDefault() ?? [];
        // Beginn wie bei einer gespeicherten Partie; `end_time` nur ersatzweise.
        var playedAt = DateTime.TryParseExact($"{headers.GetValueOrDefault("UTCDate")} {headers.GetValueOrDefault("UTCTime")}", "yyyy.MM.dd HH:mm:ss",
            CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal, out var start)
            ? start : DateTimeOffset.FromUnixTimeSeconds(g.GetProperty("end_time").GetInt64()).UtcDateTime;
        return new Game(uri.Segments[^1].Trim('/'), url, white ?? "", black ?? "", headers.GetValueOrDefault("Result"), playedAt, color, pgn);
    }

    private static string? Text(JsonElement e, string name) =>
        e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;

    private static char? Side(string username, string? white, string? black) =>
        string.Equals(white, username, StringComparison.OrdinalIgnoreCase) ? 'w'
        : string.Equals(black, username, StringComparison.OrdinalIgnoreCase) ? 'b' : null;
}
