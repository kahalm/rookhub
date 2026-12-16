using System.Net;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Social;

/// <summary>Welche Plattformen ein Lauf anfasst: alle, nur mit offenem Nachholen, nur mit abgeschlossenem.</summary>
public enum GameTimeScope { All, Pending, Finished }

/// <summary>
/// Gespielte Zeit auf Lichess und chess.com je Tag und Kategorie (<see cref="OnlineGameTime"/>), Trainingsquellen
/// Blitz/Schnellschach/Klassisch.
/// <list type="bullet">
/// <item>Dauer = Partiebeginn bis Partieende, höchstens <see cref="MaxGameSeconds"/>; ohne brauchbare Zeiten zählt die Partie
/// nicht. Die Kategorie kommt von der Plattform (chess.com <c>time_class</c>, Lichess <c>speed</c>), Fernpartien zählen nie.</item>
/// <item>Der erste Lauf holt das laufende Jahr ab 1. Jänner nach, Monat für Monat bzw. Seite für Seite; nach jedem Stück steht der
/// Fortschritt in <see cref="PlayTimeSync.TimeNext"/>, ein Abbruch setzt dort fort. Danach liest jeder Lauf nur das Ende neu.</item>
/// <item>Geschrieben wird die Summe einer Abruf-Einheit, nie ein Zuwachs. Liefert die Plattform dafür WENIGER Partien als
/// gespeichert (veralteter Zwischenspeicher, leere Antwort), bleibt der gespeicherte Stand.</item>
/// </list>
/// </summary>
public partial class PlayTimeService
{
    internal const int MaxGameSeconds = 4 * 3600;

    /// <summary>Lichess liefert ohne Anmeldung rund 20 Partien je Sekunde, die Anfrage hat 20 s.</summary>
    internal const int GameTimePageSize = 150;
    internal const int GameTimeMaxPages = 40;

    /// <summary>Nach einem Fehler beim Nachholen erst nach dieser Pause weiter.</summary>
    internal static readonly TimeSpan GameTimeRetry = TimeSpan.FromMinutes(30);

    /// <summary>Abstand zwischen zwei Abrufen desselben Laufs (Tests: 0).</summary>
    internal TimeSpan GameTimePause { get; set; } = TimeSpan.FromSeconds(1);

    // Plattform hat in diesem Lauf „zu viele Anfragen" gemeldet: auch die übrigen Konten warten.
    private readonly HashSet<string> _limited = [];

    internal readonly record struct OnlineGame(DateOnly Batch, DateOnly Day, GameSpeed Speed, int Seconds);

    /// <summary>Konten mit verknüpftem Namen, deren Nachholen noch aussteht und nicht eben erst gescheitert ist.</summary>
    public async Task<List<int>> PendingGameTimeUsersAsync(CancellationToken ct)
    {
        var retryBefore = DateTime.UtcNow - GameTimeRetry;
        var profiles = await _db.UserProfiles.AsNoTracking()
            .Where(p => (p.LichessUsername != null && p.LichessUsername != "") || (p.ChessComUsername != null && p.ChessComUsername != ""))
            .Select(p => new { p.UserId, p.LichessUsername, p.ChessComUsername }).ToListAsync(ct);
        var syncs = (await _db.PlayTimeSyncs.AsNoTracking().ToListAsync(ct)).ToDictionary(s => (s.UserId, s.Platform));
        bool Open(int userId, string platform, string? name) => !string.IsNullOrWhiteSpace(name)
            && (syncs.GetValueOrDefault((userId, platform)) is not { } s
                || ((s.TimeBackfilledAt is null || !SameAccount(s.TimeAccount, name)) && (s.TimeError is null || s.TimeCheckedAt < retryBefore)));
        return profiles.Where(p => Open(p.UserId, Lichess, p.LichessUsername) || Open(p.UserId, ChessCom, p.ChessComUsername))
            .Select(p => p.UserId).ToList();
    }

    public async Task SyncGameTimesAsync(int userId, GameTimeScope scope, CancellationToken ct)
    {
        await SyncGameTimesAsync(userId, ChessCom, scope, ct);
        await SyncGameTimesAsync(userId, Lichess, scope, ct);
    }

    private async Task SyncGameTimesAsync(int userId, string platform, GameTimeScope scope, CancellationToken ct)
    {
        if (_limited.Contains(platform)) return;
        var name = (await _db.UserProfiles.AsNoTracking().Where(p => p.UserId == userId)
            .Select(p => platform == Lichess ? p.LichessUsername : p.ChessComUsername).FirstOrDefaultAsync(ct))?.Trim();
        if (string.IsNullOrEmpty(name)) return;
        var sync = await _db.PlayTimeSyncs.FirstOrDefaultAsync(s => s.UserId == userId && s.Platform == platform, ct);
        var finished = sync?.TimeBackfilledAt != null && SameAccount(sync.TimeAccount, name);
        if (scope != GameTimeScope.All && finished != (scope == GameTimeScope.Finished)) return;
        try
        {
            sync ??= AddSync(userId, platform);
            if (!SameAccount(sync.TimeAccount, name)) await StartOverAsync(sync, name, ct);
            var caughtUp = platform == Lichess ? await SyncLichessTimesAsync(sync, name, ct) : await SyncChessComTimesAsync(sync, name, ct);
            if (caughtUp) sync.TimeBackfilledAt ??= DateTime.UtcNow;
            sync.TimeError = null;
            sync.TimeCheckedAt = DateTime.UtcNow;
            await _db.SaveChangesAsync(ct);
        }
        catch (Exception ex) when (!ct.IsCancellationRequested)
        {
            if (ex is HttpRequestException { StatusCode: HttpStatusCode.TooManyRequests }) _limited.Add(platform);
            _logger.LogWarning(ex, "Spielzeit-Abruf fehlgeschlagen: user={UserId} platform={Platform}", userId, platform);
            await NoteGameTimeErrorAsync(userId, platform, ex.Message, ct);
        }
        finally { _db.ChangeTracker.Clear(); }
    }

    private static bool SameAccount(string? a, string? b) => a != null && string.Equals(a, b?.Trim(), StringComparison.OrdinalIgnoreCase);

    /// <summary>Beginn des Nachholens, auch nach einem Namenswechsel: Zeiten des vorigen Kontos weg, ab 1. Jänner.</summary>
    private async Task StartOverAsync(PlayTimeSync sync, string name, CancellationToken ct)
    {
        _db.OnlineGameTimes.RemoveRange(await _db.OnlineGameTimes
            .Where(g => g.UserId == sync.UserId && g.Platform == sync.Platform).ToListAsync(ct));
        sync.TimeAccount = name;
        sync.TimeFrom = new DateOnly(DateTime.UtcNow.Year, 1, 1);
        sync.TimeNext = null;
        sync.TimeBackfilledAt = null;
        await _db.SaveChangesAsync(ct);
    }

    // ----- Abruf (true = bis heute aufgeholt) --------------------------------

    private async Task<bool> SyncChessComTimesAsync(PlayTimeSync sync, string name, CancellationToken ct)
    {
        var user = Uri.EscapeDataString(name.ToLowerInvariant());
        var now = DateTime.UtcNow;
        var current = new DateOnly(now.Year, now.Month, 1);
        for (var month = FirstOfMonth(sync.TimeNext ?? sync.TimeFrom!.Value); month <= current; month = month.AddMonths(1))
        {
            if (await ChessComArchiveAsync(user, month.Year, month.Month, ct) is { } body)
                await StoreGameTimesAsync(sync, ParseChessComTimes(body, month), ct);
            sync.TimeNext = month;
            await _db.SaveChangesAsync(ct);
            if (month < current) await Task.Delay(GameTimePause, ct);
        }
        // Der Vormonat wird immer mitgelesen: das Archiv hinkt um den Monatswechsel nach.
        sync.TimeNext = Later(current.AddMonths(-1), FirstOfMonth(sync.TimeFrom!.Value));
        return true;
    }

    private async Task<bool> SyncLichessTimesAsync(PlayTimeSync sync, string name, CancellationToken ct)
    {
        var since = new DateTimeOffset((sync.TimeNext ?? sync.TimeFrom!.Value).ToDateTime(TimeOnly.MinValue), TimeSpan.Zero).ToUnixTimeMilliseconds();
        var open = new List<OnlineGame>();
        for (var page = 0; page < GameTimeMaxPages; page++)
        {
            if (page > 0) await Task.Delay(GameTimePause, ct);
            using var req = new HttpRequestMessage(HttpMethod.Get, $"https://lichess.org/api/games/user/{Uri.EscapeDataString(name)}" +
                $"?since={since}&sort=dateAsc&moves=false&clocks=false&evals=false&opening=false&pgnInJson=false&max={GameTimePageSize}");
            req.Headers.Accept.ParseAdd("application/x-ndjson");
            using var resp = await _http.SendAsync(req, ct);
            // Unbekanntes Konto: es gibt nichts zu holen. Der Fortschritt bleibt stehen, jeder Lauf fragt ab dort wieder.
            if (resp.StatusCode == HttpStatusCode.NotFound) return true;
            resp.EnsureSuccessStatusCode();
            var (games, total, newest) = ParseLichessTimes(await resp.Content.ReadAsStringAsync(ct));
            open.AddRange(games);

            if (total < GameTimePageSize || newest < since)
            {
                await StoreGameTimesAsync(sync, open, ct);
                // Gestern noch einmal: eine Partie erscheint erst, wenn sie zu Ende ist.
                sync.TimeNext = Later(DateOnly.FromDateTime(DateTime.UtcNow).AddDays(-1), sync.TimeFrom!.Value);
                return true;
            }
            // Der letzte Tag der Seite geht auf der nächsten weiter — nur die Tage davor sind vollständig.
            var day = DateOnly.FromDateTime(DateTimeOffset.FromUnixTimeMilliseconds(newest).UtcDateTime);
            await StoreGameTimesAsync(sync, open.Where(g => g.Day < day), ct);
            open.RemoveAll(g => g.Day < day);
            sync.TimeNext = day;
            await _db.SaveChangesAsync(ct);
            since = newest + 1;
        }
        return false;
    }

    private static DateOnly FirstOfMonth(DateOnly d) => new(d.Year, d.Month, 1);
    private static DateOnly Later(DateOnly a, DateOnly b) => a > b ? a : b;

    /// <summary>Summen je Abruf-Einheit ersetzen (gespeichert wird mit dem Fortschritt zusammen, in EINEM SaveChanges).</summary>
    private async Task StoreGameTimesAsync(PlayTimeSync sync, IEnumerable<OnlineGame> games, CancellationToken ct)
    {
        var batches = games.GroupBy(g => g.Batch).ToList();
        if (batches.Count == 0) return;
        DateOnly from = batches.Min(b => b.Key), to = batches.Max(b => b.Key);
        var stored = (await _db.OnlineGameTimes
            .Where(g => g.UserId == sync.UserId && g.Platform == sync.Platform && g.Batch >= from && g.Batch <= to).ToListAsync(ct)).ToLookup(g => g.Batch);
        foreach (var batch in batches)
        {
            var old = stored[batch.Key].ToDictionary(g => (g.Day, g.Speed));
            if (batch.Count() < old.Values.Sum(g => g.Games)) continue;
            foreach (var sum in batch.GroupBy(g => (g.Day, g.Speed)))
            {
                if (!old.Remove(sum.Key, out var row))
                    _db.OnlineGameTimes.Add(row = new OnlineGameTime
                        { UserId = sync.UserId, Platform = sync.Platform, Batch = batch.Key, Day = sum.Key.Day, Speed = sum.Key.Speed });
                row.Seconds = sum.Sum(g => g.Seconds);
                row.Games = sum.Count();
            }
            _db.OnlineGameTimes.RemoveRange(old.Values);
        }
    }

    // ----- Parsen (rein) -----------------------------------------------------

    private static GameSpeed? SpeedOf(string? platformSpeed) => platformSpeed switch
    {
        "ultraBullet" or "bullet" or "blitz" => GameSpeed.Blitz,
        "rapid" => GameSpeed.Rapid,
        "classical" => GameSpeed.Classical,
        _ => null,     // Fernpartie (daily/correspondence) oder unbekannt
    };

    private static int Capped(double seconds) => (int)Math.Min(Math.Round(seconds), MaxGameSeconds);

    internal static List<OnlineGame> ParseChessComTimes(string json, DateOnly archive)
    {
        var result = new List<OnlineGame>();
        using var doc = JsonDocument.Parse(json);
        if (!doc.RootElement.TryGetProperty("games", out var games) || games.ValueKind != JsonValueKind.Array) return result;
        foreach (var g in games.EnumerateArray())
        {
            if (SpeedOf(g.TryGetProperty("time_class", out var tc) ? tc.GetString() : null) is not { } speed) continue;
            if ((g.TryGetProperty("pgn", out var p) ? p.GetString() : null) is not { } pgn) continue;
            if (ParsePgnDateTime(PgnHeader(pgn, "UTCDate"), PgnHeader(pgn, "UTCTime")) is not { } start) continue;
            // EndTime trägt manchmal einen Zusatz („22:13:20 GMT+0000"); ohne brauchbare Köpfe gilt das Ende laut Schnittstelle.
            var end = ParsePgnDateTime(PgnHeader(pgn, "EndDate"), PgnHeader(pgn, "EndTime")?.Split(' ')[0])
                ?? (g.TryGetProperty("end_time", out var et) ? DateTimeOffset.FromUnixTimeSeconds(et.GetInt64()).UtcDateTime : null);
            if (end is not { } e || e <= start) continue;
            result.Add(new OnlineGame(archive, DateOnly.FromDateTime(start), speed, Capped((e - start).TotalSeconds)));
        }
        return result;
    }

    /// <summary>Zeiten, Zahl ALLER Partien der Seite und der jüngste Beginn (Grenze der nächsten Seite).</summary>
    internal static (List<OnlineGame> Games, int Total, long Newest) ParseLichessTimes(string ndjson)
    {
        var games = new List<OnlineGame>();
        var total = 0;
        long newest = 0;
        foreach (var line in ndjson.Split('\n', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries))
        {
            using var doc = JsonDocument.Parse(line);
            var g = doc.RootElement;
            if (!g.TryGetProperty("createdAt", out var created)) continue;
            total++;
            var start = created.GetInt64();
            newest = Math.Max(newest, start);
            if (SpeedOf(g.TryGetProperty("speed", out var s) ? s.GetString() : null) is not { } speed) continue;
            var seconds = g.TryGetProperty("lastMoveAt", out var last) ? (last.GetInt64() - start) / 1000.0 : 0;
            if (seconds < 1) continue;
            var day = DateOnly.FromDateTime(DateTimeOffset.FromUnixTimeMilliseconds(start).UtcDateTime);
            games.Add(new OnlineGame(day, day, speed, Capped(seconds)));
        }
        return (games, total, newest);
    }

    /// <summary>Was der Fehler unterbrach, ist verworfen; Gespeichertes und der Fortschritt bleiben.</summary>
    private async Task NoteGameTimeErrorAsync(int userId, string platform, string message, CancellationToken ct)
    {
        _db.ChangeTracker.Clear();
        try
        {
            var sync = await _db.PlayTimeSyncs.FirstOrDefaultAsync(s => s.UserId == userId && s.Platform == platform, ct) ?? AddSync(userId, platform);
            sync.TimeError = Truncate(message, 500);
            sync.TimeCheckedAt = DateTime.UtcNow;
            await _db.SaveChangesAsync(ct);
        }
        catch (DbUpdateException) { /* ein zweiter Lauf war schneller; der nächste Takt versucht es wieder */ }
    }
}
