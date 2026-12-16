using System.Globalization;
using System.Net;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.League;
using RookHub.Api.Services.Tournaments;

namespace RookHub.Api.Services.Social.YearReviews;

/// <summary>Was von einer Seite geholt wurde. <see cref="Account"/> = Kontoname bzw. FIDE-ID, für die es gilt (nach einer Änderung
/// im Profil ist der Stand hinfällig). <see cref="Failed"/>: der LETZTE Versuch scheiterte, die Werte sind die davor.</summary>
public sealed record YearReviewSource(string Account, DateTime FetchedAt, int? Games, List<YearReviewPoint> Points, bool Failed = false);

public sealed record YearReviewPoint(DateOnly Date, int Value);

/// <summary>Inhalt von <see cref="YearReview.ExternalJson"/>.</summary>
public sealed record YearReviewExternalData
{
    public YearReviewSource? Fide { get; init; }
    public YearReviewSource? ChessCom { get; init; }
    public YearReviewSource? Lichess { get; init; }

    public static YearReviewExternalData Parse(string? json)
    {
        if (string.IsNullOrEmpty(json)) return new();
        try { return JsonSerializer.Deserialize<YearReviewExternalData>(json) ?? new(); }
        catch (JsonException) { return new(); }
    }

    public string ToJson() => JsonSerializer.Serialize(this);

    public YearReviewSource? Of(string source) => source switch
    {
        YearReviewExternal.FideSource => Fide, YearReviewExternal.ChessComSource => ChessCom, _ => Lichess,
    };

    public YearReviewExternalData With(string source, YearReviewSource value) => source switch
    {
        YearReviewExternal.FideSource => this with { Fide = value },
        YearReviewExternal.ChessComSource => this with { ChessCom = value },
        _ => this with { Lichess = value },
    };
}

/// <summary>
/// Holt die Werte eines Jahres von chess.com, Lichess und FIDE — öffentlich, ohne Anmeldung; nach außen geht nur der
/// Kontoname bzw. die FIDE-ID. Online zählen gewertete Rapid-Partien im Standardschach. Läuft nur im
/// <see cref="YearReviewExternalWorker"/>, nie in einer Anfrage; fällt eine Seite aus, bleibt der vorige Stand.
/// </summary>
public sealed class YearReviewExternal
{
    public const string ClientName = "YearReview";
    public const string FideSource = "fide", ChessComSource = "chesscom", LichessSource = "lichess";
    public static readonly string[] Sources = [FideSource, ChessComSource, LichessSource];

    /// <summary>So lange gilt ein Stand im laufenden Jahr.</summary>
    internal static readonly TimeSpan RunningMaxAge = TimeSpan.FromHours(24);
    /// <summary>Frühestens danach wird eine ausgefallene Seite erneut gefragt.</summary>
    internal static readonly TimeSpan RetryAfterFailure = TimeSpan.FromHours(1);
    /// <summary>Abstand zwischen zwei Monatsarchiven von chess.com.</summary>
    private static readonly TimeSpan PauseBetweenRequests = TimeSpan.FromMilliseconds(300);
    private const char Bom = (char)0xFEFF;

    private readonly AppDbContext _db;
    private readonly IHttpClientFactory _http;
    private readonly ILogger<YearReviewExternal> _logger;
    private readonly TournamentHistoryService? _history;

    public YearReviewExternal(AppDbContext db, IHttpClientFactory http, ILogger<YearReviewExternal> logger, TournamentHistoryService? history = null)
    {
        _db = db; _http = http; _logger = logger; _history = history;
    }

    /// <summary>Konto je Quelle laut Profil; fehlende Quellen stehen nicht darin.</summary>
    public static Dictionary<string, string> AccountsOf(UserProfile? p)
    {
        var d = new Dictionary<string, string>();
        void Add(string source, string? value) { if (!string.IsNullOrWhiteSpace(value)) d[source] = value.Trim(); }
        if (p?.FideId?.Trim() is { Length: > 0 } f && f.All(char.IsAsciiDigit)) Add(FideSource, f);
        Add(ChessComSource, p?.ChessComUsername);
        Add(LichessSource, p?.LichessUsername);
        return d;
    }

    /// <summary>Muss diese Quelle (neu) geholt werden?</summary>
    internal static bool IsDue(YearReviewSource? have, string account, YearReviewPeriod period, DateTime nowUtc)
    {
        if (have is null || !string.Equals(have.Account, account, StringComparison.OrdinalIgnoreCase)) return true;
        if (have.Failed) return nowUtc - have.FetchedAt >= RetryAfterFailure;
        if (period.Running) return nowUtc - have.FetchedAt >= RunningMaxAge;
        // Abgeschlossenes Jahr: ein Abruf nach seinem Ende gilt für immer.
        return DateOnly.FromDateTime(period.Local(have.FetchedAt)) <= period.LastDay;
    }

    /// <summary>Arbeitet offene Anforderungen ab, älteste zuerst. Gibt zurück, wie viele erledigt sind.</summary>
    public async Task<int> ProcessPendingAsync(DateTime nowUtc, int max, CancellationToken ct)
    {
        var ids = await _db.YearReviews.AsNoTracking().Where(r => r.ExternalRequestedAt != null)
            .OrderBy(r => r.ExternalRequestedAt).Select(r => r.Id).Take(max).ToListAsync(ct);
        var done = 0;
        foreach (var id in ids)
        {
            if (await FetchAsync(id, nowUtc, ct)) done++;
            _db.ChangeTracker.Clear();
        }
        return done;
    }

    /// <summary>Holt die fälligen Quellen einer Zeile. <c>false</c> = eine Seite drosselt gerade, die Anforderung bleibt stehen.</summary>
    internal async Task<bool> FetchAsync(int reviewId, DateTime nowUtc, CancellationToken ct)
    {
        var row = await _db.YearReviews.FirstOrDefaultAsync(r => r.Id == reviewId, ct);
        if (row is null) return true;
        var period = new YearReviewPeriod(row.Year, row.TimeZone, nowUtc);
        var profile = await _db.UserProfiles.AsNoTracking().FirstOrDefaultAsync(p => p.UserId == row.UserId, ct);
        var accounts = AccountsOf(profile);
        var data = YearReviewExternalData.Parse(row.ExternalJson);
        var throttled = false;
        foreach (var (source, account) in accounts)
        {
            var have = data.Of(source);
            if (!IsDue(have, account, period, nowUtc)) continue;
            var same = string.Equals(have?.Account, account, StringComparison.OrdinalIgnoreCase);
            try
            {
                var (games, points) = source switch
                {
                    FideSource => await FideAsync(account, period, ct),
                    ChessComSource => await ChessComAsync(account, period, ct),
                    _ => await LichessAsync(account, period, ct),
                };
                data = data.With(source, new YearReviewSource(account, nowUtc, games, points));
            }
            catch (LeagueOnlineSync.RateLimitedException)
            {
                throttled = true;   // das gemeinsame Tor hat schon gewarnt; der nächste Takt versucht es wieder
            }
            catch (Exception ex) when (!ct.IsCancellationRequested
                && ex is HttpRequestException or JsonException or OperationCanceledException or InvalidOperationException or IOException)
            {
                _logger.LogInformation(ex, "Jahresrückblick: Abruf bei {Source} fehlgeschlagen", source);
                data = data.With(source, new YearReviewSource(account, nowUtc, same ? have!.Games : null, same ? have!.Points : [], Failed: true));
            }
        }
        // Spielerkarten über den Crawler (der drosselt selbst); was nicht erreichbar ist, holt der Nachtlauf des Turnierverlaufs.
        if (_history is not null)
            foreach (var card in await YearReviewBoardGames.OutdatedCardsAsync(_db, profile, period, nowUtc, ct))
                await _history.FetchCardAsync(card.PlayerKey, card.ChessResultsId, card.Snr, ct);
        row.ExternalJson = data.ToJson();
        row.ExternalFetchedAt = nowUtc;
        if (!throttled) row.ExternalRequestedAt = null;
        await _db.SaveChangesAsync(ct);
        return !throttled;
    }

    // ── FIDE ────────────────────────────────────────────────────────────────────────────────────

    private async Task<(int?, List<YearReviewPoint>)> FideAsync(string fideId, YearReviewPeriod period, CancellationToken ct)
    {
        // period: 2 = zwei Jahre, 0 = alles, was die Seite zeigt.
        var span = period.Year >= period.Today.Year - 1 ? 2 : 0;
        using var req = new HttpRequestMessage(HttpMethod.Post,
            $"https://ratings.fide.com/a_chart_data.phtml?event={fideId}&period={span}") { Content = new StringContent(string.Empty) };
        req.Headers.Referrer = new Uri($"https://ratings.fide.com/profile/{fideId}/chart");
        req.Headers.Add("X-Requested-With", "XMLHttpRequest");
        using var r = await Client().SendAsync(req, ct);
        r.EnsureSuccessStatusCode();
        return (null, ParseFide(await r.Content.ReadAsStringAsync(ct), period.Year));
    }

    /// <summary>Monatswerte der klassischen FIDE-Wertung. Die Antwort beginnt mit einem BOM; Monate ohne Wert tragen 0 oder null.</summary>
    internal static List<YearReviewPoint> ParseFide(string json, int year)
    {
        using var doc = JsonDocument.Parse(json.TrimStart(Bom, ' ', '\r', '\n'));
        var points = new List<YearReviewPoint>();
        if (doc.RootElement.ValueKind != JsonValueKind.Array) return points;
        foreach (var m in doc.RootElement.EnumerateArray())
        {
            if (!m.TryGetProperty("date_2", out var d) || !DateOnly.TryParseExact(d.GetString(), "yyyy-MMM", CultureInfo.InvariantCulture,
                    DateTimeStyles.None, out var month) || month.Year != year) continue;
            if (Number(m, "rating") is int rating and > 0) points.Add(new YearReviewPoint(month, rating));
        }
        return points.OrderBy(p => p.Date).ToList();
    }

    // ── chess.com ───────────────────────────────────────────────────────────────────────────────

    private async Task<(int?, List<YearReviewPoint>)> ChessComAsync(string user, YearReviewPeriod period, CancellationToken ct)
    {
        var name = Uri.EscapeDataString(user.ToLowerInvariant());
        var list = await GetAsync($"https://api.chess.com/pub/player/{name}/games/archives", ct);
        if (list is null) return (0, []);
        var games = new List<(DateTime At, int Rating)>();
        var prefix = $"https://api.chess.com/pub/player/{name}/games/{period.Year}/";
        foreach (var url in LeagueOnlineSync.ArchivesFrom(list, period.Year, 1))
        {
            // Nur Archive dieses Jahres und nur Adressen, die wirklich zum Konto gehören.
            if (!url.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) continue;
            await Task.Delay(PauseBetweenRequests, ct);
            if (await GetAsync(url, ct) is { } month) games.AddRange(ParseChessCom(month, user));
        }
        return Summarize(games, period);
    }

    /// <summary>Gewertete Rapid-Partien eines Monatsarchivs; die Wertung steht dort NACH der Partie.</summary>
    internal static List<(DateTime At, int Rating)> ParseChessCom(string json, string user)
    {
        var list = new List<(DateTime, int)>();
        using var doc = JsonDocument.Parse(json);
        if (!doc.RootElement.TryGetProperty("games", out var games) || games.ValueKind != JsonValueKind.Array) return list;
        foreach (var g in games.EnumerateArray())
        {
            if (Text(g, "time_class") != "rapid" || Text(g, "rules") != "chess") continue;
            if (!g.TryGetProperty("rated", out var rated) || rated.ValueKind != JsonValueKind.True) continue;
            if (!g.TryGetProperty("end_time", out var end) || !end.TryGetInt64(out var seconds)) continue;
            if (OwnPlayer(g, user, p => Text(p, "username")) is not { } me) continue;
            list.Add((DateTimeOffset.FromUnixTimeSeconds(seconds).UtcDateTime, Number(me, "rating") ?? 0));
        }
        return list;
    }

    // ── Lichess ─────────────────────────────────────────────────────────────────────────────────

    private async Task<(int?, List<YearReviewPoint>)> LichessAsync(string user, YearReviewPeriod period, CancellationToken ct)
    {
        var since = new DateTimeOffset(period.LoadFromUtc).ToUnixTimeMilliseconds();
        var until = new DateTimeOffset(period.LoadToUtc).ToUnixTimeMilliseconds();
        var url = $"https://lichess.org/api/games/user/{Uri.EscapeDataString(user)}?perfType=rapid&rated=true&moves=false&sort=dateAsc&since={since}&until={until}";
        using var req = new HttpRequestMessage(HttpMethod.Get, url);
        req.Headers.Accept.ParseAdd("application/x-ndjson");
        using var r = await Client().SendAsync(req, HttpCompletionOption.ResponseHeadersRead, ct);
        if (r.StatusCode == HttpStatusCode.NotFound) return (0, []);
        r.EnsureSuccessStatusCode();
        var games = new List<(DateTime At, int Rating)>();
        using var reader = new StreamReader(await r.Content.ReadAsStreamAsync(ct));
        while (await reader.ReadLineAsync(ct) is { } line)
            if (ParseLichess(line, user) is { } g) games.Add(g);
        return Summarize(games, period);
    }

    /// <summary>Eine Zeile des Exports; die Wertung steht dort VOR der Partie, <c>ratingDiff</c> kommt dazu.</summary>
    internal static (DateTime At, int Rating)? ParseLichess(string line, string user)
    {
        if (string.IsNullOrWhiteSpace(line)) return null;
        using var doc = JsonDocument.Parse(line);
        var g = doc.RootElement;
        if (Text(g, "variant") != "standard" || Text(g, "speed") != "rapid") return null;
        if (!g.TryGetProperty("rated", out var rated) || rated.ValueKind != JsonValueKind.True) return null;
        if (!g.TryGetProperty("createdAt", out var created) || !created.TryGetInt64(out var ms) || !g.TryGetProperty("players", out var players)) return null;
        if (OwnPlayer(players, user, p => p.TryGetProperty("user", out var u) ? Text(u, "name") : null) is not { } me) return null;
        return (DateTimeOffset.FromUnixTimeMilliseconds(ms).UtcDateTime, (Number(me, "rating") ?? 0) + (Number(me, "ratingDiff") ?? 0));
    }

    // ── gemeinsam ───────────────────────────────────────────────────────────────────────────────

    /// <summary>Partienzahl des Jahres (Ortszeit) und die Wertung je Tag (nach der letzten Partie des Tages).</summary>
    internal static (int?, List<YearReviewPoint>) Summarize(IEnumerable<(DateTime At, int Rating)> games, YearReviewPeriod period)
    {
        var inYear = games.OrderBy(g => g.At).Select(g => (Day: DateOnly.FromDateTime(period.Local(g.At)), g.Rating))
            .Where(g => period.Contains(g.Day)).ToList();
        var points = inYear.Where(g => g.Rating > 0).GroupBy(g => g.Day).Select(g => new YearReviewPoint(g.Key, g.Last().Rating)).ToList();
        return (inYear.Count, points);
    }

    private static JsonElement? OwnPlayer(JsonElement game, string user, Func<JsonElement, string?> nameOf)
    {
        foreach (var side in new[] { "white", "black" })
            if (game.TryGetProperty(side, out var p) && string.Equals(nameOf(p), user, StringComparison.OrdinalIgnoreCase)) return p;
        return null;
    }

    private static string? Text(JsonElement e, string name) =>
        e.ValueKind == JsonValueKind.Object && e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;

    private static int? Number(JsonElement e, string name)
    {
        if (!e.TryGetProperty(name, out var v)) return null;
        if (v.ValueKind == JsonValueKind.Number) return v.TryGetInt32(out var n) ? n : null;
        return v.ValueKind == JsonValueKind.String && int.TryParse(v.GetString(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var s) ? s : null;
    }

    /// <summary><c>null</c> = 404 (Konto gibt es nicht).</summary>
    private async Task<string?> GetAsync(string url, CancellationToken ct)
    {
        using var r = await Client().GetAsync(url, ct);
        if (r.StatusCode == HttpStatusCode.NotFound) return null;
        r.EnsureSuccessStatusCode();
        return await r.Content.ReadAsStringAsync(ct);
    }

    private HttpClient Client() => _http.CreateClient(ClientName);
}
