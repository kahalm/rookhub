using System.Globalization;
using System.Net;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Social;

/// <summary>
/// Zählt die von einem User auf Lichess und chess.com gespielten Rapid-/Classical-Partien
/// (öffentliche APIs, kein Login) und schreibt die Anzahl tagesweise in <see cref="PlayTimeDaily"/>
/// — Datenquelle für das wöchentliche Spielen-Ziel im Trainingsziele-Tracker. Ein
/// <see cref="PlayTimeSync"/>-Cursor je User/Plattform sorgt dafür, dass nur neue Partien gezählt
/// werden (kein Doppelzählen).
///
/// Was zählt: Lichess <c>speed</c> = <c>rapid</c> oder <c>classical</c>; chess.com <c>time_class</c>
/// = <c>rapid</c> (chess.com kennt keine eigene „classical"-Live-Klasse). Bullet/Blitz/Korrespondenz
/// zählen nicht. Tageszuordnung: Lichess über <c>createdAt</c>, chess.com über den PGN-Header UTCDate
/// (Fallback: <c>end_time</c>).
///
/// Die gespielte ZEIT (Blitz/Schnellschach/Klassisch, Trainingsziele) läuft getrennt davon: <c>PlayTimeService.GameTimes.cs</c>.
///
/// Konfiguration (appsettings/env): <c>PlayTime:FirstSyncLookbackDays</c> (Default 30).
/// </summary>
public partial class PlayTimeService
{
    public const string Lichess = "lichess";
    public const string ChessCom = "chesscom";

    private readonly HttpClient _http;
    private readonly AppDbContext _db;
    private readonly ILogger<PlayTimeService> _logger;
    private readonly int _firstSyncLookbackDays;

    public PlayTimeService(HttpClient http, AppDbContext db, IConfiguration config, ILogger<PlayTimeService> logger)
    {
        _http = http;
        _db = db;
        _logger = logger;
        _firstSyncLookbackDays = config.GetValue<int?>("PlayTime:FirstSyncLookbackDays") ?? 30;
    }

    /// <summary>
    /// Mindestabstand zweier vom Nutzer ausgelöster Abrufe je Plattform (Knopf „Spielzeit aktualisieren"). Vorher holte
    /// jeder Klick bzw. jede Anfrage von der Server-IP bei Lichess (bis <see cref="LichessMaxPages"/> Seiten) und zwei
    /// chess.com-Monatsarchive — mit frei gewähltem Namen; eine Serie davon brachte Lichess dazu, die Server-IP zu
    /// sperren, und damit scheiterten auch die Abrufe aller anderen. Rapid/Classical dauert länger als das Fenster,
    /// öfter bringt also nichts Neues. Der Hintergrund-Sync (<see cref="SyncUserAsync"/>, alle 6 h) ist ausgenommen.
    /// </summary>
    public static readonly TimeSpan ManualSyncCooldown = TimeSpan.FromMinutes(5);

    /// <summary>Synchronisiert beide Plattformen des Users, sofern der jeweilige Benutzername gesetzt ist.</summary>
    public async Task SyncUserAsync(int userId, CancellationToken ct = default) => await SyncAsync(userId, null, ct);

    /// <summary>Vom Nutzer ausgelöst: wie <see cref="SyncUserAsync"/>, aber eine Plattform, die vor weniger als
    /// <see cref="ManualSyncCooldown"/> abgefragt wurde (mit Erfolg ODER Fehler), bleibt aus. Rückgabe: <c>null</c>, wenn
    /// mindestens eine Plattform abgefragt wurde (oder keine verknüpft ist), sonst die Wartezeit bis zum nächsten Abruf.</summary>
    public Task<TimeSpan?> SyncUserOnRequestAsync(int userId, CancellationToken ct = default) =>
        SyncAsync(userId, ManualSyncCooldown, ct);

    private async Task<TimeSpan?> SyncAsync(int userId, TimeSpan? cooldown, CancellationToken ct)
    {
        _lastArchive = _previousArchive = null;
        var profile = await _db.UserProfiles.AsNoTracking().FirstOrDefaultAsync(p => p.UserId == userId, ct);
        if (profile == null) return null;

        var lastSynced = cooldown is null
            ? new Dictionary<string, DateTime?>()
            : await _db.PlayTimeSyncs.AsNoTracking().Where(s => s.UserId == userId)
                .ToDictionaryAsync(s => s.Platform, s => s.LastSyncedAt, ct);
        TimeSpan? wait = null;
        var fetched = false;
        foreach (var (platform, username) in new[] { (Lichess, profile.LichessUsername), (ChessCom, profile.ChessComUsername) })
        {
            if (string.IsNullOrWhiteSpace(username)) continue;
            var remaining = cooldown is { } c && lastSynced.GetValueOrDefault(platform) is DateTime at
                ? at + c - DateTime.UtcNow
                : TimeSpan.Zero;
            if (remaining > TimeSpan.Zero)
            {
                if (wait is null || remaining < wait) wait = remaining;
                continue;
            }
            await SyncPlatformAsync(userId, platform, username.Trim(), ct);
            // Das Nachholen eines ganzen Jahres gehört in den Hintergrund, nicht in eine Anfrage.
            if (cooldown is not null) await SyncGameTimesAsync(userId, platform, GameTimeScope.Finished, ct);
            fetched = true;
        }
        return fetched ? null : wait;
    }

    private async Task SyncPlatformAsync(int userId, string platform, string username, CancellationToken ct)
    {
        var sync = await _db.PlayTimeSyncs.FirstOrDefaultAsync(s => s.UserId == userId && s.Platform == platform, ct);
        var cursor = sync?.LastGameTimestamp ?? 0;
        try
        {
            var (gamesPerDay, newCursor) = platform == Lichess
                ? await FetchLichessAsync(username, cursor, ct)
                : await FetchChessComAsync(username, cursor, ct);

            await UpsertDailyAsync(userId, platform, gamesPerDay, ct);

            sync ??= AddSync(userId, platform);
            if (newCursor > sync.LastGameTimestamp) sync.LastGameTimestamp = newCursor;
            sync.LastSyncedAt = DateTime.UtcNow;
            sync.LastError = null;
            await _db.SaveChangesAsync(ct);
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "PlayTime-Sync fehlgeschlagen: user={UserId} platform={Platform}", userId, platform);
            sync ??= AddSync(userId, platform);
            sync.LastSyncedAt = DateTime.UtcNow;
            sync.LastError = Truncate(ex.Message, 500);
            try { await _db.SaveChangesAsync(ct); } catch { _db.ChangeTracker.Clear(); }
        }
    }

    private PlayTimeSync AddSync(int userId, string platform)
    {
        var s = new PlayTimeSync { UserId = userId, Platform = platform };
        _db.PlayTimeSyncs.Add(s);
        return s;
    }

    /// <summary>Addiert die je-Tag-Partienanzahl auf die bestehenden Zeilen (Cursor verhindert Doppelzählen).</summary>
    private async Task UpsertDailyAsync(int userId, string platform, Dictionary<DateOnly, int> gamesPerDay, CancellationToken ct)
    {
        if (gamesPerDay.Count == 0) return;
        var dates = gamesPerDay.Keys.ToList();
        var existing = await _db.PlayTimeDailies
            .Where(p => p.UserId == userId && p.Platform == platform && dates.Contains(p.Date))
            .ToListAsync(ct);
        var byDate = existing.ToDictionary(p => p.Date);
        var now = DateTime.UtcNow;
        foreach (var (date, games) in gamesPerDay)
        {
            if (byDate.TryGetValue(date, out var row)) { row.Games += games; row.UpdatedAt = now; }
            else _db.PlayTimeDailies.Add(new PlayTimeDaily { UserId = userId, Platform = platform, Date = date, Games = games, UpdatedAt = now });
        }
    }

    // ----- Lichess ---------------------------------------------------------

    /// <summary>Partien je Lichess-Abruf. Lichess deckelt die Antwort auf <c>max</c>; mehr als das
    /// braucht weitere Seiten (siehe <see cref="FetchLichessAsync"/>).</summary>
    internal const int LichessPageSize = 300;

    /// <summary>Deckel für EINEN Sync-Lauf (Seiten × <see cref="LichessPageSize"/> = 6000 Partien).
    /// Was darüber liegt, holt der nächste Lauf — der Cursor steht dann auf der letzten Seite.</summary>
    internal const int LichessMaxPages = 20;

    private async Task<(Dictionary<DateOnly, int>, long)> FetchLichessAsync(string username, long cursor, CancellationToken ct)
    {
        var since = cursor > 0
            ? cursor + 1
            : DateTimeOffset.UtcNow.AddDays(-_firstSyncLookbackDays).ToUnixTimeMilliseconds();
        var perDay = new Dictionary<DateOnly, int>();
        long newCursor = 0;

        // SEITENWEISE, ÄLTESTE ZUERST (`sort=dateAsc`). Vorher ging genau EIN Abruf mit `max=300` in der
        // Lichess-Vorgabe-Sortierung (neueste zuerst) raus: wer seit dem letzten Lauf mehr als 300 Partien
        // gespielt hatte, bekam die 300 NEUESTEN gezählt — und weil der Cursor danach auf deren jüngsten
        // Zeitstempel sprang, fielen alle älteren dazwischen für immer aus der Statistik. Aufsteigend
        // sortiert wandert der Cursor stattdessen nur bis zum Ende der geholten Seite, und die nächste
        // Seite setzt exakt dort an.
        for (var page = 0; page < LichessMaxPages; page++)
        {
            var url = $"https://lichess.org/api/games/user/{Uri.EscapeDataString(username)}" +
                      $"?since={since}&sort=dateAsc&moves=false&clocks=false&evals=false&opening=false" +
                      $"&pgnInJson=false&max={LichessPageSize}";
            using var req = new HttpRequestMessage(HttpMethod.Get, url);
            req.Headers.Accept.ParseAdd("application/x-ndjson");
            using var resp = await _http.SendAsync(req, ct);
            resp.EnsureSuccessStatusCode();
            var body = await resp.Content.ReadAsStringAsync(ct);

            var pageResult = ParseLichessPage(body);
            foreach (var kv in pageResult.PerDay)
                perDay[kv.Key] = (perDay.TryGetValue(kv.Key, out var v) ? v : 0) + kv.Value;
            if (pageResult.NewCursor > newCursor) newCursor = pageResult.NewCursor;

            if (pageResult.Total < LichessPageSize) break;          // letzte Seite
            // Weiter ab der jüngsten ANGELEGTEN Partie dieser Seite — nicht ab `lastMoveAt`: eine lange
            // Partie endet nach dem Beginn der nächsten, ihr Ende als Grenze übersprang die dazwischen
            // begonnenen. Ohne Fortschritt abbrechen, sonst dreht die Schleife auf derselben Seite.
            if (pageResult.MaxCreatedAt <= 0 || pageResult.MaxCreatedAt + 1 <= since) break;
            since = pageResult.MaxCreatedAt + 1;
        }

        return (perDay, newCursor);
    }

    /// <summary>Ergebnis EINER Lichess-Seite: Partien je Tag, Cursor-Kandidat (max <c>lastMoveAt</c>),
    /// jüngstes <c>createdAt</c> (Seitengrenze) und Gesamtzahl der Zeilen (auch nicht gezählter Partien).</summary>
    public readonly record struct LichessPage(
        Dictionary<DateOnly, int> PerDay, long NewCursor, long MaxCreatedAt, int Total);

    /// <summary>Parst Lichess-NDJSON zur Anzahl Rapid-/Classical-Partien je UTC-Tag (über createdAt)
    /// + neuem Cursor (max lastMoveAt über ALLE Partien). Rein/testbar.</summary>
    public static (Dictionary<DateOnly, int> perDay, long newCursor) ParseLichess(string ndjson)
    {
        var page = ParseLichessPage(ndjson);
        return (page.PerDay, page.NewCursor);
    }

    /// <summary>Wie <see cref="ParseLichess"/>, liefert zusätzlich die Angaben fürs Weiterblättern.</summary>
    public static LichessPage ParseLichessPage(string ndjson)
    {
        var perDay = new Dictionary<DateOnly, int>();
        long newCursor = 0;
        long maxCreated = 0;
        var total = 0;
        foreach (var rawLine in ndjson.Split('\n'))
        {
            var line = rawLine.Trim();
            if (line.Length == 0) continue;
            using var doc = JsonDocument.Parse(line);
            var root = doc.RootElement;
            if (!root.TryGetProperty("createdAt", out var ca)) continue;
            total++;
            var createdMs = ca.GetInt64();
            if (createdMs > maxCreated) maxCreated = createdMs;
            var lastMs = root.TryGetProperty("lastMoveAt", out var la) ? la.GetInt64() : createdMs;
            // Cursor verfolgt ALLE Partien (auch Bullet/Blitz/Korrespondenz), damit sie nicht erneut geladen werden.
            if (lastMs > newCursor) newCursor = lastMs;
            var speed = root.TryGetProperty("speed", out var sp) ? sp.GetString() : null;
            if (speed != "rapid" && speed != "classical") continue;   // nur Rapid/Classical zählen
            var date = DateOnly.FromDateTime(DateTimeOffset.FromUnixTimeMilliseconds(createdMs).UtcDateTime);
            perDay[date] = (perDay.TryGetValue(date, out var v) ? v : 0) + 1;
        }
        return new LichessPage(perDay, newCursor, maxCreated, total);
    }

    // ----- chess.com -------------------------------------------------------

    private async Task<(Dictionary<DateOnly, int>, long)> FetchChessComAsync(string username, long cursor, CancellationToken ct)
    {
        // Aktuelles + vorheriges Monatsarchiv (deckt Monatsgrenzen ab); per Cursor gefiltert.
        var now = DateTimeOffset.UtcNow;
        var prev = now.AddMonths(-1);
        var months = new[] { (prev.Year, prev.Month), (now.Year, now.Month) };
        var user = Uri.EscapeDataString(username.ToLowerInvariant());
        var perDay = new Dictionary<DateOnly, int>();
        long newCursor = cursor;
        foreach (var (y, m) in months)
        {
            if (await ChessComArchiveAsync(user, y, m, ct) is not { } body) continue; // kein Archiv für den Monat
            var (md, mc) = ParseChessCom(body, cursor);
            foreach (var kv in md) perDay[kv.Key] = (perDay.TryGetValue(kv.Key, out var v) ? v : 0) + kv.Value;
            if (mc > newCursor) newCursor = mc;
        }
        return (perDay, newCursor);
    }

    private (string Url, string? Body, DateTime At)? _lastArchive, _previousArchive;

    /// <summary>Ein Monatsarchiv; <c>null</c> = 404. Die letzten zwei bleiben kurz liegen: Partienzahl und Spielzeit lesen
    /// im selben Lauf dieselben beiden Monate.</summary>
    private async Task<string?> ChessComArchiveAsync(string user, int year, int month, CancellationToken ct)
    {
        var url = $"https://api.chess.com/pub/player/{user}/games/{year}/{month:D2}";
        foreach (var kept in new[] { _lastArchive, _previousArchive })
            if (kept is { } k && k.Url == url && DateTime.UtcNow - k.At < TimeSpan.FromMinutes(1)) return k.Body;
        using var resp = await GetPatientlyAsync(url, ct);
        string? body = null;
        if (resp.StatusCode != HttpStatusCode.NotFound)
        {
            resp.EnsureSuccessStatusCode();
            body = await resp.Content.ReadAsStringAsync(ct);
        }
        (_previousArchive, _lastArchive) = (_lastArchive, (url, body, DateTime.UtcNow));
        return body;
    }

    /// <summary>chess.com antwortet auf ein lange nicht gefragtes Archiv manchmal erst nach der Wartezeit (Dev 16.12.2026: 20 s, danach
    /// 0,1 s): einmal gleich noch einmal fragen, statt das Nachholen abzubrechen.</summary>
    private async Task<HttpResponseMessage> GetPatientlyAsync(string url, CancellationToken ct)
    {
        try { return await _http.GetAsync(url, ct); }
        catch (TaskCanceledException ex) when (ex.InnerException is TimeoutException && !ct.IsCancellationRequested) { return await _http.GetAsync(url, ct); }
    }

    /// <summary>Parst ein chess.com-Monatsarchiv zur Anzahl Rapid-Partien je UTC-Tag (Datum aus PGN-Header
    /// UTCDate, Fallback end_time) + Cursor (max end_time·1000 über ALLE Partien). Rein/testbar.</summary>
    public static (Dictionary<DateOnly, int> perDay, long newCursor) ParseChessCom(string json, long cursor)
    {
        var perDay = new Dictionary<DateOnly, int>();
        long newCursor = cursor;
        using var doc = JsonDocument.Parse(json);
        if (!doc.RootElement.TryGetProperty("games", out var games) || games.ValueKind != JsonValueKind.Array)
            return (perDay, newCursor);

        foreach (var g in games.EnumerateArray())
        {
            if (!g.TryGetProperty("end_time", out var et)) continue;
            var endSec = et.GetInt64();
            var endMs = endSec * 1000;
            if (endMs <= cursor) continue;               // bereits gezählt
            if (endMs > newCursor) newCursor = endMs;     // Cursor über ALLE Partien

            // chess.com hat keine eigene „classical"-Live-Klasse → nur "rapid" zählt als Rapid/Classical.
            if (!(g.TryGetProperty("time_class", out var tc) && tc.GetString() == "rapid")) continue;
            var pgn = g.TryGetProperty("pgn", out var p) ? p.GetString() : null;
            var date = ChessComGameDate(pgn, endSec);
            perDay[date] = (perDay.TryGetValue(date, out var v) ? v : 0) + 1;
        }
        return (perDay, newCursor);
    }

    /// <summary>UTC-Tag einer chess.com-Partie: PGN-Header UTCDate/UTCTime, Fallback auf end_time.</summary>
    private static DateOnly ChessComGameDate(string? pgn, long endSec)
    {
        var endDate = DateOnly.FromDateTime(DateTimeOffset.FromUnixTimeSeconds(endSec).UtcDateTime);
        if (string.IsNullOrEmpty(pgn)) return endDate;
        var start = ParsePgnDateTime(PgnHeader(pgn, "UTCDate"), PgnHeader(pgn, "UTCTime"));
        return start.HasValue ? DateOnly.FromDateTime(start.Value) : endDate;
    }

    private static string? PgnHeader(string pgn, string tag)
    {
        var m = Regex.Match(pgn, "\\[" + tag + " \"([^\"]*)\"\\]");
        return m.Success ? m.Groups[1].Value : null;
    }

    private static DateTime? ParsePgnDateTime(string? date, string? time)
    {
        if (string.IsNullOrEmpty(date) || string.IsNullOrEmpty(time)) return null;
        return DateTime.TryParseExact($"{date} {time}", "yyyy.MM.dd HH:mm:ss",
            CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal, out var dt)
            ? dt : null;
    }

    private static string Truncate(string s, int max) => s.Length <= max ? s : s[..max];
}
