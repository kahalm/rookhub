using System.Globalization;
using System.Text.Json;
using System.Threading.Channels;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.Services.EngineBroker;
using RookHub.Api.Services.Engines;
using RookHub.Api.Services.League;

namespace RookHub.Api.Services.Tournaments.Live;

/// <summary>Was ein Engine-Link freigibt: die Engine <see cref="EngineId"/> von <see cref="OwnerUserId"/> für die Stellungen
/// EINER Live-Partie, bis <see cref="Expires"/>.</summary>
public sealed record LiveEngineShare(int OwnerUserId, string EngineId, string EngineName, string RoundId, string GameId, DateTimeOffset Expires);

/// <summary>
/// Marke eines Engine-Links der Live-Bretter (Wunsch 2026-12-10: „wenn jemand anders den Link aufmacht, sollte er auch meine
/// Engine sehen“ — auch Gäste im privaten Fenster). Versiegelt mit dem DataProtection-Schlüsselbund wie
/// <see cref="LeagueGameShares"/>: KEINE Tabelle, kein Widerruf — die Marke läuft nach <see cref="Lifetime"/> ab und gilt nur für
/// die Stellungen der einen Partie.
/// </summary>
public sealed class LiveEngineShareTokens(IDataProtectionProvider protection, TimeProvider? clock = null)
{
    /// <summary>So lange gilt ein Link (eine Partie dauert Stunden; Nachlesen am nächsten Tag soll gehen).</summary>
    public static readonly TimeSpan Lifetime = TimeSpan.FromDays(3);

    private readonly IDataProtector _protector = protection.CreateProtector("RookHub.LiveBoards.EngineShare.v1");
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;

    public string Seal(int ownerUserId, string engineId, string engineName, string roundId, string gameId)
    {
        var expires = _clock.GetUtcNow() + Lifetime;
        // Der Name zuletzt: er darf „|“ enthalten (Split mit Höchstzahl).
        return _protector.Protect(string.Join('|', ownerUserId.ToString(CultureInfo.InvariantCulture), engineId, roundId, gameId,
            expires.ToUnixTimeSeconds().ToString(CultureInfo.InvariantCulture), engineName));
    }

    /// <summary>Die Freigabe — <c>null</c> = Marke kaputt, fremd oder abgelaufen.</summary>
    public LiveEngineShare? Open(string? token)
    {
        if (string.IsNullOrWhiteSpace(token) || token.Length > 1000) return null;
        string payload;
        try { payload = _protector.Unprotect(token); }
        catch (System.Security.Cryptography.CryptographicException) { return null; }
        catch (FormatException) { return null; }
        var f = payload.Split('|', 6);
        if (f.Length != 6 || !int.TryParse(f[0], NumberStyles.None, CultureInfo.InvariantCulture, out var owner)
            || !long.TryParse(f[4], NumberStyles.None, CultureInfo.InvariantCulture, out var unix)) return null;
        var expires = DateTimeOffset.FromUnixTimeSeconds(unix);
        if (expires < _clock.GetUtcNow()) return null;
        return new LiveEngineShare(owner, f[1], f[5], f[2], f[3], expires);
    }
}

/// <summary>Ergebnis von <see cref="LiveEngineShareHub.Open"/>: Zeilen (ndjson ohne Zeilenende) oder warum nicht.</summary>
public sealed class LiveEngineShareStream : IDisposable
{
    public enum Kind { Lines, Busy }

    private readonly Action? _detach;

    internal LiveEngineShareStream(Kind kind, ChannelReader<string>? lines = null, Action? detach = null)
    {
        Status = kind;
        Lines = lines;
        _detach = detach;
    }

    public Kind Status { get; }
    public ChannelReader<string>? Lines { get; }

    public void Dispose() => _detach?.Invoke();
}

/// <summary>
/// Rechnet für Engine-Links (<see cref="LiveEngineShareTokens"/>) auf der Engine des Teilenden (Singleton). Lastgrenzen, damit
/// Gäste keine unbegrenzte Rechenzeit auslösen:
/// <list type="bullet">
/// <item>je Engine höchstens EINE Suche; wer dieselbe Stellung will, hängt sich an (alle Zuschauer teilen sie), eine andere
///   Stellung bekommt „belegt“ (429, der Browser fragt später wieder);</item>
/// <item>die Engine gehört zuerst dem Besitzer: rechnet er selbst live darauf (Analysebrett, feste Engine) oder läuft dort ein
///   Hintergrund-Auftrag, startet nichts — und beginnt er während einer geteilten Suche, bricht diese ab;</item>
/// <item>Zieltiefe 30 bzw. bei Lc0 500 000 Knoten (wie die feste Engine der Live-Bretter), höchstens <see cref="MaxSearch"/>;
///   das Ergebnis bleibt 6 h je Engine und Stellung gecacht — ein späterer Gast kostet nichts;</item>
/// <item>serverweit höchstens <see cref="MaxRunning"/> geteilte Suchen; ohne Zuschauer endet eine Suche sofort.</item>
/// </list>
/// Welche Stellungen erlaubt sind (nur die der freigegebenen Partie), prüft der Controller.
/// </summary>
public sealed class LiveEngineShareHub
{
    public const int Depth = 30;
    public const long Lc0Nodes = 500_000;
    public const int MaxRunning = 8;
    public const int MaxSubscribers = 200;
    public static readonly TimeSpan MaxSearch = TimeSpan.FromMinutes(3);
    private static readonly TimeSpan HitTtl = TimeSpan.FromHours(6);
    private const string SessionId = "rh-live-share";

    private sealed class Search(string engineId, string key, CancellationTokenSource cts)
    {
        public string EngineId { get; } = engineId;
        public string Key { get; } = key;
        public CancellationTokenSource Cts { get; } = cts;
        public List<Channel<string>> Subscribers { get; } = new();
        public string? Last { get; set; }
    }

    private readonly Func<EngineRef, EngineWork, CancellationToken, Task<EngineAnalysisSession>> _analyse;
    private readonly IMemoryCache _cache;
    private readonly EngineActivityTracker _activity;
    private readonly LiveEngineLane? _lane;
    private readonly ILogger _logger;
    private readonly Lock _lock = new();
    private readonly Dictionary<string, Search> _running = new(StringComparer.Ordinal);   // key = Engine

    public LiveEngineShareHub(IServiceScopeFactory scopes, IMemoryCache cache, EngineActivityTracker activity, ILogger<LiveEngineShareHub> logger,
        LiveEngineLane? lane = null)
        : this(async (engine, work, ct) =>
        {
            var scope = scopes.CreateAsyncScope();
            try
            {
                var session = await scope.ServiceProvider.GetRequiredService<IEngineBroker>().AnalyseAsync(engine, work, ct);
                return new EngineAnalysisSession(session.StatusCode, session.Ndjson, session.Error, async () =>
                {
                    await session.DisposeAsync();
                    await scope.DisposeAsync();
                });
            }
            catch
            {
                await scope.DisposeAsync();
                throw;
            }
        }, cache, activity, logger, lane)
    { }

    /// <summary>Tests: Broker als Funktion.</summary>
    internal LiveEngineShareHub(Func<EngineRef, EngineWork, CancellationToken, Task<EngineAnalysisSession>> analyse, IMemoryCache cache,
        EngineActivityTracker activity, ILogger logger, LiveEngineLane? lane = null)
    {
        _analyse = analyse;
        _cache = cache;
        _activity = activity;
        _lane = lane;
        _logger = logger;
    }

    /// <summary>Gerade laufende geteilte Suchen (Tests, Diagnose).</summary>
    public int RunningCount { get { lock (_lock) return _running.Count; } }

    /// <summary>Stellungsschlüssel: Brett, Seite am Zug, Rochade (en passant schreiben chess.js und Gera.Chess verschieden).</summary>
    public static string? PositionKey(string? fen)
    {
        var parts = (fen ?? "").Split(' ', StringSplitOptions.RemoveEmptyEntries);
        return parts.Length < 3 ? null : string.Join(' ', parts.Take(3));
    }

    /// <summary>Zeilen für <paramref name="fen"/> auf <paramref name="engine"/>: gecacht, an eine laufende Suche angehängt oder neu
    /// gestartet. <see cref="LiveEngineShareStream.Kind.Busy"/> = die Engine rechnet anderes (Besitzer, Auftrag, andere Stellung).</summary>
    public LiveEngineShareStream Open(LiveEngineShare share, EngineRef engine, string fen, int multiPv)
    {
        var key = engine.Id + "|" + PositionKey(fen) + "|" + multiPv;
        if (_cache.TryGetValue(CacheKey(key), out string? hit) && hit is not null)
        {
            var done = Channel.CreateUnbounded<string>();
            done.Writer.TryWrite(hit);
            done.Writer.TryComplete();
            return new LiveEngineShareStream(LiveEngineShareStream.Kind.Lines, done.Reader);
        }
        var channel = Channel.CreateBounded<string>(new BoundedChannelOptions(4) { FullMode = BoundedChannelFullMode.DropOldest });
        Search search;
        lock (_lock)
        {
            if (_running.TryGetValue(engine.Id, out var running))
            {
                if (running.Key != key || running.Subscribers.Count >= MaxSubscribers) return new LiveEngineShareStream(LiveEngineShareStream.Kind.Busy);
                running.Subscribers.Add(channel);
                if (running.Last is { } last) channel.Writer.TryWrite(last);
                return new LiveEngineShareStream(LiveEngineShareStream.Kind.Lines, channel.Reader, () => Detach(running, channel));
            }
            if (_running.Count >= MaxRunning || _activity.IsEngineBusy(engine.Id) || _lane?.JobRunning(engine.Id) == true)
                return new LiveEngineShareStream(LiveEngineShareStream.Kind.Busy);
            search = new Search(engine.Id, key, new CancellationTokenSource(MaxSearch));
            search.Subscribers.Add(channel);
            _running[engine.Id] = search;
            _activity.Begin(share.OwnerUserId, engine.Id);
        }
        _ = Task.Run(() => RunAsync(search, share, engine, fen, multiPv), CancellationToken.None);
        return new LiveEngineShareStream(LiveEngineShareStream.Kind.Lines, channel.Reader, () => Detach(search, channel));
    }

    private void Detach(Search search, Channel<string> channel)
    {
        lock (_lock)
        {
            search.Subscribers.Remove(channel);
            if (search.Subscribers.Count == 0) TryCancel(search.Cts);   // niemand sieht mehr hin
        }
    }

    private async Task RunAsync(Search search, LiveEngineShare share, EngineRef engine, string fen, int multiPv)
    {
        var lc0 = IsLc0(engine.Name);
        var work = new EngineWork(SessionId, Math.Max(1, engine.MaxThreads), Math.Clamp(engine.MaxHash, 16, 4096), multiPv, fen, [],
            Depth: lc0 ? null : Depth, Nodes: lc0 ? Lc0Nodes : null);
        var ct = search.Cts.Token;
        var finished = false;
        try
        {
            await using var session = await _analyse(engine, work, ct);
            if (session.IsSuccess && session.Ndjson is { } ndjson)
            {
                using var reader = new StreamReader(ndjson);
                while (await reader.ReadLineAsync(ct) is { } line)
                {
                    // Der Besitzer rechnet jetzt selbst auf seiner Engine (unsere Suche zählt 1): er hat Vorrang.
                    if (_activity.LiveEngines().GetValueOrDefault(engine.Id) > 1) { TryCancel(search.Cts); break; }
                    if (!line.Contains("\"pvs\"", StringComparison.Ordinal)) continue;   // Lebenszeichen, keepalive
                    lock (_lock)
                    {
                        search.Last = line;
                        foreach (var s in search.Subscribers) s.Writer.TryWrite(line);
                    }
                }
                finished = !ct.IsCancellationRequested && search.Last is { } end && IsComplete(end, lc0);
            }
            else
            {
                _logger.LogDebug("Engine-Link: Engine {Engine} lehnt ab ({Status} {Error})", engine.Id, session.StatusCode, session.Error);
            }
        }
        catch (Exception e) when (e is OperationCanceledException or HttpRequestException or IOException)
        {
            _logger.LogDebug(e, "Engine-Link: Suche beendet");
        }
        catch (Exception e)
        {
            _logger.LogWarning(e, "Engine-Link: Suche fehlgeschlagen (Engine {Engine})", engine.Id);
        }
        finally
        {
            _activity.End(share.OwnerUserId, engine.Id, grace: false);
            lock (_lock)
            {
                if (_running.TryGetValue(engine.Id, out var r) && ReferenceEquals(r, search)) _running.Remove(engine.Id);
                // Zeitdeckel erreicht zählt wie fertig — das Erreichte gilt; abgebrochen (Besitzer, niemand sieht hin) nicht.
                var timedOut = search.Cts.IsCancellationRequested && search.Subscribers.Count > 0 && !_activity.IsEngineBusy(engine.Id);
                if ((finished || timedOut) && search.Last is { } last) _cache.Set(CacheKey(search.Key), last, HitTtl);
                foreach (var s in search.Subscribers) s.Writer.TryComplete();
                search.Subscribers.Clear();
            }
            search.Cts.Dispose();
        }
    }

    /// <summary>Fertige Suche: von der Engine beendet (<c>bestmove</c>) oder das Ziel (Tiefe, bei Lc0 Knoten) erreicht. Endet der
    /// Strom vorher (Anbieter weg), sehen die Zuschauer den Zwischenstand, gemerkt wird er nicht.</summary>
    private static bool IsComplete(string line, bool lc0)
    {
        if (AnalysisJobStream.HasBestMove(line)) return true;
        try
        {
            using var doc = JsonDocument.Parse(line);
            return doc.RootElement.TryGetProperty(lc0 ? "nodes" : "depth", out var v) && v.TryGetInt64(out var n) && n >= (lc0 ? Lc0Nodes : Depth);
        }
        catch (Exception e) when (e is JsonException or InvalidOperationException) { return false; }
    }

    private static string CacheKey(string key) => "live-engine-share:" + key;

    /// <summary>Wie das Analysebrett (<c>isLc0Engine</c>): Lc0 rechnet nach Knoten, nicht nach Tiefe.</summary>
    public static bool IsLc0(string? name) =>
        !string.IsNullOrEmpty(name) && (name.Contains("lc0", StringComparison.OrdinalIgnoreCase) || name.Contains("leela", StringComparison.OrdinalIgnoreCase));

    private static void TryCancel(CancellationTokenSource cts)
    {
        try { cts.Cancel(); }
        catch (ObjectDisposedException) { /* gerade fertig geworden */ }
    }
}

/// <summary>Welche Stellungen ein Engine-Link rechnen darf: die der Hauptlinie der freigegebenen Partie (samt Grundstellung).</summary>
public static class LiveEngineSharePositions
{
    private const string StartKey = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq";

    public static HashSet<string> KeysOf(string? pgn)
    {
        var keys = new HashSet<string>(StringComparer.Ordinal) { StartKey };
        if (string.IsNullOrWhiteSpace(pgn)) return keys;
        var moveText = PgnParser.SplitGames(pgn).Select(g => g.MoveText).FirstOrDefault() ?? "";
        foreach (var fen in ClubBroadcastPreAnalysis.PositionsOf(PgnParser.ExtractMainlineSans(moveText)))
            if (LiveEngineShareHub.PositionKey(fen) is { } k) keys.Add(k);
        return keys;
    }
}
