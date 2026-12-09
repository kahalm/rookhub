using System.Globalization;
using System.Net.Http.Headers;
using System.Text.RegularExpressions;

namespace RookHub.Api.Services.Games;

/// <summary>Kopfdaten einer Lichess-Partie aus dem öffentlichen Export (Spieler, Ergebnis, Wertungen, Bedenkzeit, Datum).</summary>
public sealed record LichessGameHeaderInfo(string? White, string? Black, string? Result, int? WhiteElo, int? BlackElo,
    string? TimeControl, DateTime? PlayedAt);

/// <summary>
/// Holt die Kopfdaten einer Lichess-Partie (<c>GET /game/export/{id}?moves=false</c>). „Partie speichern" fragt hier nach,
/// wenn RepCheck sie nicht selbst mitbringt (1.132.0, Prod-Partie 3120 am 09.12.2026: Lichess zeigt Partien jetzt unter
/// <c>/game/{id}</c>, RepCheck ≤ 1.73.3 erkannte die Adresse nicht und schickte „*", keine Wertungen und „Rapid Chess •
/// kahalm" als Weiß). Eigene Schnittstelle, damit die Tests ohne Netz laufen.
/// </summary>
public interface ILichessGameHeaders
{
    /// <summary>Kopfdaten zur Partie-Id; <c>null</c> bei Fehler, 404, 429 oder Zeitüberschreitung (best effort).</summary>
    Task<LichessGameHeaderInfo?> FetchAsync(string gameId, CancellationToken ct = default);
}

/// <summary>Abruf über HTTP — ohne Anmeldung, mit dem User-Agent des übrigen Lichess-Codes (ohne persönliche Daten).</summary>
public sealed class HttpLichessGameHeaders(IHttpClientFactory factory, ILogger<HttpLichessGameHeaders> logger) : ILichessGameHeaders
{
    public const string ClientName = "lichess-game-export";

    public async Task<LichessGameHeaderInfo?> FetchAsync(string gameId, CancellationToken ct = default)
    {
        if (!LichessGameIds.IsGameId(gameId)) return null;
        try
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeout.CancelAfter(TimeSpan.FromSeconds(8));
            var client = factory.CreateClient(ClientName);
            using var req = new HttpRequestMessage(HttpMethod.Get,
                $"game/export/{Uri.EscapeDataString(gameId)}?moves=false&clocks=false&evals=false&opening=false");
            req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/x-chess-pgn"));
            using var resp = await client.SendAsync(req, timeout.Token);
            if (!resp.IsSuccessStatusCode)
            {
                logger.LogInformation("Lichess-Export {GameId}: HTTP {Status}", gameId, (int)resp.StatusCode);
                return null;
            }
            var pgn = await resp.Content.ReadAsStringAsync(timeout.Token);
            return LichessGameIds.ParseHeaders(pgn);
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or OperationCanceledException)
        {
            if (ct.IsCancellationRequested) throw;
            logger.LogInformation("Lichess-Export {GameId} nicht erreichbar: {Message}", gameId, ex.Message);
            return null;
        }
    }
}

/// <summary>Lichess-Partie-Ids aus Adressen lesen, Spielernamen säubern, Export-Kopf lesen. Reine Funktionen.</summary>
public static partial class LichessGameIds
{
    // Kurze Wege von lichess.org, die wie eine Partie-Id aussehen (8 Zeichen), aber keine sind — wie in RepCheck.
    private static readonly HashSet<string> Reserved = new(StringComparer.OrdinalIgnoreCase)
    {
        "analysis", "training", "practice", "tutorial", "insights", "streamer", "features",
        "timeline", "calendar", "marathon", "download", "settings", "coaching", "openings",
    };

    [GeneratedRegex(@"^[A-Za-z0-9]{8}$")]
    private static partial Regex GameIdRegex();

    // /{id}, /{id}{4 Zeichen Spieler-Id}, je mit /white|/black — und seit Dezember 2026 auch /game/{id}/… .
    [GeneratedRegex(@"^/(?:game/)?([A-Za-z0-9]{8})([A-Za-z0-9]{4})?(?:/(?:white|black))?/?$")]
    private static partial Regex GamePathRegex();

    [GeneratedRegex(@"\[(\w+)\s+""([^""]*)""\]")]
    private static partial Regex HeaderRegex();

    public static bool IsGameId(string? id) => id is not null && GameIdRegex().IsMatch(id) && !Reserved.Contains(id);

    /// <summary>Partie-Id aus einem Lichess-Link (<c>https://lichess.org/game/jod5CT1N/white#51</c> → <c>jod5CT1N</c>);
    /// Analysebrett, Studien, Übertragungen und fremde Wirte → <c>null</c>.</summary>
    public static string? FromUrl(string? url)
    {
        if (string.IsNullOrWhiteSpace(url) || !Uri.TryCreate(url.Trim(), UriKind.Absolute, out var uri)) return null;
        var host = uri.Host;
        if (!host.Equals("lichess.org", StringComparison.OrdinalIgnoreCase)
            && !host.EndsWith(".lichess.org", StringComparison.OrdinalIgnoreCase)) return null;
        var m = GamePathRegex().Match(uri.AbsolutePath);
        if (!m.Success) return null;
        var full = m.Groups[1].Value + m.Groups[2].Value;
        return Reserved.Contains(full) || Reserved.Contains(m.Groups[1].Value) ? null : m.Groups[1].Value;
    }

    /// <summary>
    /// Spielername ohne den Vorspann aus dem Seitentitel: RepCheck las bei unerkannter Adresse den og:title
    /// („Rapid Chess • kahalm vs albert_rus") und schickte „Rapid Chess • kahalm" als Weiß. Lichess-Namen enthalten
    /// weder „•" noch Leerzeichen, der Teil nach dem letzten „ • " ist der Name.
    /// </summary>
    public static string? CleanName(string? name)
    {
        if (string.IsNullOrWhiteSpace(name)) return name;
        var i = name.LastIndexOf('•');
        return i < 0 ? name.Trim() : name[(i + 1)..].Trim() is { Length: > 0 } rest ? rest : null;
    }

    /// <summary>Trägt der Name den Vorspann (siehe <see cref="CleanName"/>)?</summary>
    public static bool HasTitlePrefix(string? name) => name is not null && name.Contains('•');

    /// <summary>Kopf eines Lichess-Exports lesen; <c>null</c>, wenn es kein PGN ist.</summary>
    public static LichessGameHeaderInfo? ParseHeaders(string? pgn)
    {
        if (string.IsNullOrWhiteSpace(pgn) || pgn.TrimStart().StartsWith('<')) return null;
        var h = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (Match m in HeaderRegex().Matches(pgn))
            h.TryAdd(m.Groups[1].Value, m.Groups[2].Value);
        if (h.Count == 0) return null;
        string? Get(string k) => h.TryGetValue(k, out var v) && !string.IsNullOrWhiteSpace(v) && v != "?" ? v.Trim() : null;
        int? Elo(string k) => int.TryParse(Get(k), NumberStyles.None, CultureInfo.InvariantCulture, out var n)
            && n is >= 100 and <= 4000 ? n : null;
        var result = Get("Result");
        if (result is not ("1-0" or "0-1" or "1/2-1/2")) result = null;
        DateTime? playedAt = null;
        if (Get("UTCDate") is { } d && DateTime.TryParseExact(d + " " + (Get("UTCTime") ?? "00:00:00"), "yyyy.MM.dd HH:mm:ss",
                CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal, out var at))
            playedAt = DateTime.SpecifyKind(at, DateTimeKind.Utc);
        return new LichessGameHeaderInfo(Get("White"), Get("Black"), result, Elo("WhiteElo"), Elo("BlackElo"),
            Get("TimeControl"), playedAt);
    }
}
