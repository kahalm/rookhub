using System.Text.Json;
using Microsoft.Extensions.Caching.Memory;

namespace RookHub.Api.Services.Tournaments.Live;

/// <summary>
/// Ein Spieler in einer Lichess-Übertragung (1.068.0): Turnier, die Runde für den Live-Link (laufende bzw. zuletzt gespielte), Stand
/// laut Rangliste von Lichess. <c>Active</c> = Lichess führt das Turnier unter <c>/api/broadcast/top</c> → <c>active</c>.
/// </summary>
public sealed record PlayerBroadcastHit(string TourId, string TourName, DateTime? Start, DateTime? End,
    string? RoundId, string? RoundName, bool RoundOngoing, bool Active,
    decimal? Score, int? Played, int? Rank, int PlayerCount, int? Rating, IReadOnlyList<string> ChessResultsIds)
{
    /// <summary>Läuft das Turnier gerade? Lichess führt es als aktiv, eine Runde läuft, oder heute liegt zwischen erstem und
    /// letztem Tag (Ruhetag eines Matches).</summary>
    public bool IsLive(DateTime now) =>
        Active || RoundOngoing || Start is { } s && End is { } e && s <= now && now <= e.AddDays(1);
}

/// <summary>
/// Lichess-Übertragungen im Turnierverlauf (1.068.0, Wunsch 2026-11-30: „Sindarov spielt die WM, im Verlauf steht nichts — sie ist
/// nicht auf chess-results“). Lichess hat keine Abfrage „Übertragungen eines FIDE-Spielers“ (die FIDE-Seite <c>/fide/{id}</c> steht
/// hinter einer Cloudflare-Prüfung), daher zwei Wege, beide gecacht und gedrosselt über die gemeinsame Quelle
/// (<see cref="ILichessLiveSource"/>, eine 429-Pause für alle Live-Abrufe):
/// <list type="number">
/// <item><b>Gemeinsamer Index</b> (für ALLE Nutzer, keine Abfrage je Seitenaufruf): <c>/api/broadcast/top</c> (über
///   <see cref="BroadcastFinder.TopJsonAsync"/>, 10 min, geteilt) → laufende, kommende und die jüngsten fertigen offiziellen
///   Übertragungen, dazu die laufenden Turniere ihrer Gruppen; je Turnier die Rangliste <c>/broadcast/{id}/players</c> (FIDE-ID,
///   Punkte, Partien, Platz) — laufende <see cref="LivePlayersTtl"/>, fertige <see cref="FinishedPlayersTtl"/> gecacht.
///   Aufgefrischt nur auf Nachfrage, höchstens alle <see cref="RefreshEvery"/>, im Hintergrund (eines zur Zeit); nach einem 429
///   ruht er <see cref="RateLimitPause"/>.</item>
/// <item><b>Suche nach dem Nachnamen</b> (<c>/api/broadcast/search</c>, je Name <see cref="SearchTtl"/> gecacht): die Suche
///   durchsucht auch <c>info.players</c> (gemessen 30.11.2026: „Sindarov“ → WM 2026), findet also Matches und Rundenturniere
///   mit dem Spieler im Steckbrief — auch ältere, die nicht mehr in /top stehen. Höchstens <see cref="MaxSearchTours"/> Treffer
///   werden über die Rangliste bestätigt (FIDE-ID entscheidet).</item>
/// </list>
/// </summary>
public sealed class PlayerBroadcastIndex
{
    public static readonly TimeSpan RefreshEvery = TimeSpan.FromMinutes(10);
    public static readonly TimeSpan LivePlayersTtl = TimeSpan.FromMinutes(10);
    public static readonly TimeSpan FinishedPlayersTtl = TimeSpan.FromHours(24);
    public static readonly TimeSpan SearchTtl = TimeSpan.FromHours(6);
    public static readonly TimeSpan GroupTtl = TimeSpan.FromMinutes(15);
    public static readonly TimeSpan RateLimitPause = TimeSpan.FromMinutes(5);
    public const int MaxTours = 70;
    public const int MaxGroupTours = 8;
    public const int MaxSearchTours = 4;

    private readonly ILichessLiveSource _source;
    private readonly BroadcastFinder _finder;
    private readonly IMemoryCache _cache;
    private readonly ILogger<PlayerBroadcastIndex> _logger;
    private readonly Lock _lock = new();
    private Task? _running;
    private DateTime _builtAt = DateTime.MinValue;
    private DateTime _pausedUntil = DateTime.MinValue;
    private IReadOnlyDictionary<string, IReadOnlyList<PlayerBroadcastHit>> _byFide =
        new Dictionary<string, IReadOnlyList<PlayerBroadcastHit>>();

    public PlayerBroadcastIndex(ILichessLiveSource source, BroadcastFinder finder, IMemoryCache cache, ILogger<PlayerBroadcastIndex> logger)
    {
        _source = source;
        _finder = finder;
        _cache = cache;
        _logger = logger;
    }

    /// <summary>Pause zwischen zwei Lichess-Abrufen eines Auffrischens.</summary>
    public TimeSpan Pause { get; init; } = TimeSpan.FromMilliseconds(600);

    /// <summary>So lange wartet der allererste Aufrufer auf den ersten Aufbau.</summary>
    public TimeSpan FirstWait { get; init; } = TimeSpan.FromSeconds(6);

    /// <summary>Uhr (Tests).</summary>
    public Func<DateTime> Clock { get; init; } = () => DateTime.UtcNow;

    /// <summary>Wie viele Auffrischungen begonnen wurden (Tests, Diagnose).</summary>
    public int Refreshes { get; private set; }

    /// <summary>
    /// Treffer des gemeinsamen Index für eine FIDE-ID (letzter Stand) und ob gerade (erstmals) aufgebaut wird — dann lohnt dem
    /// Aufrufer ein zweiter Blick. Stößt bei Bedarf ein Auffrischen im Hintergrund an.
    /// </summary>
    public async Task<(IReadOnlyList<PlayerBroadcastHit> Hits, bool Building)> GetAsync(string fideId, CancellationToken ct)
    {
        Task? running;
        bool first;
        lock (_lock)
        {
            var now = Clock();
            if (_running is null && now - _builtAt >= RefreshEvery && now >= _pausedUntil)
            {
                Refreshes++;
                _running = Task.Run(RefreshGuardedAsync, CancellationToken.None);
            }
            running = _running;
            first = _builtAt == DateTime.MinValue;
        }
        if (first && running is not null)
        {
            try { await running.WaitAsync(FirstWait, ct); }
            catch (TimeoutException) { /* erster Aufbau dauert — der nächste Aufruf bekommt ihn */ }
        }
        bool building;
        lock (_lock) building = _running is not null && _builtAt == DateTime.MinValue;
        var map = Volatile.Read(ref _byFide);
        return (map.TryGetValue(fideId, out var hits) ? hits : [], building);
    }

    private async Task RefreshGuardedAsync()
    {
        using var cts = new CancellationTokenSource(TimeSpan.FromMinutes(3));
        try
        {
            var map = await BuildAsync(cts.Token);
            Volatile.Write(ref _byFide, map);
        }
        catch (LichessRateLimitedException)
        {
            lock (_lock) _pausedUntil = Clock() + RateLimitPause;
            _logger.LogInformation("Lichess-Übertragungen im Verlauf: Lichess drosselt — Index ruht {Minutes} min", RateLimitPause.TotalMinutes);
        }
        catch (Exception e) when (e is HttpRequestException or JsonException or OperationCanceledException)
        {
            _logger.LogInformation("Lichess-Übertragungen im Verlauf: Auffrischen fehlgeschlagen ({Error})", e.Message);
        }
        finally
        {
            lock (_lock)
            {
                _builtAt = Clock();
                _running = null;
            }
        }
    }

    /// <summary>Ein Aufbau des Index (ohne Takt-Regeln; Tests rufen ihn direkt).</summary>
    internal async Task<IReadOnlyDictionary<string, IReadOnlyList<PlayerBroadcastHit>>> BuildAsync(CancellationToken ct)
    {
        var top = await _finder.TopJsonAsync(ct);
        var previews = top.Length == 0 ? [] : LichessBroadcasts.ParsePreviews(top);
        var tours = previews.ToList();
        var seen = tours.Select(p => p.Tour.Id).ToHashSet(StringComparer.Ordinal);

        // Gruppen: /top zeigt je Gruppe nur EIN Turnier — die übrigen laufenden über den Turnier-Abruf (Cache mit dem Index der
        // Live-Bretter verfolgter Spieler geteilt).
        var groupTours = 0;
        foreach (var a in previews.Where(p => p.Active && p.Group is not null))
        {
            if (groupTours >= MaxGroupTours) break;
            var json = await TourJsonAsync(a.Tour.Id, ct);
            if (json is null) continue;
            foreach (var tourId in LichessBroadcasts.ParseLiveGroupTours(json))
            {
                if (groupTours >= MaxGroupTours) break;
                if (!seen.Add(tourId)) continue;
                groupTours++;
                var detailJson = await TourJsonAsync(tourId, ct);
                if (detailJson is null || LichessBroadcasts.ParseTourDetail(detailJson) is not { } d) continue;
                tours.Add(new LichessBroadcasts.TourPreview(d.Tour, PickRound(d.Rounds, Clock()), a.Group, true));
            }
        }

        var map = new Dictionary<string, List<PlayerBroadcastHit>>(StringComparer.Ordinal);
        foreach (var t in tours.Take(MaxTours))
        {
            var players = await PlayersAsync(t, ct);
            foreach (var p in players)
                if (p.FideId is { } id)
                {
                    if (!map.TryGetValue(id, out var list)) map[id] = list = [];
                    list.Add(HitOf(t, p, players.Count));
                }
        }
        return map.ToDictionary(kv => kv.Key, kv => (IReadOnlyList<PlayerBroadcastHit>)kv.Value, StringComparer.Ordinal);
    }

    /// <summary>
    /// Übertragungen, in deren Steckbrief der Nachname steht (Lichess-Suche, <see cref="SearchTtl"/> gecacht), bestätigt über die
    /// Rangliste: nur Turniere, in denen <paramref name="fideId"/> wirklich spielt. Wirft wie die Quelle (429).
    /// </summary>
    public async Task<IReadOnlyList<PlayerBroadcastHit>> SearchAsync(string fideId, string? lastName, CancellationToken ct)
    {
        var name = (lastName ?? "").Trim();
        if (name.Length < 3 || name.Length > 60) return [];
        var key = "player-bc-search:" + name.ToLowerInvariant();
        if (!_cache.TryGetValue(key, out List<LichessBroadcasts.TourPreview>? previews) || previews is null)
        {
            var json = await _source.SearchAsync(name, ct);
            previews = json is null ? [] : LichessBroadcasts.ParsePreviews(json);
            _cache.Set(key, previews, SearchTtl);
            await Wait(ct);
        }
        var hits = new List<PlayerBroadcastHit>();
        foreach (var t in previews.Take(MaxSearchTours))
        {
            var players = await PlayersAsync(t, ct);
            if (players.FirstOrDefault(p => p.FideId == fideId) is { } me) hits.Add(HitOf(t, me, players.Count));
        }
        return hits;
    }

    private static PlayerBroadcastHit HitOf(LichessBroadcasts.TourPreview t, LichessBroadcasts.TourPlayer p, int count) =>
        new(t.Tour.Id, t.Tour.Name, t.Tour.Start, t.Tour.End, t.Round?.Id, t.Round?.Name, t.Round?.Ongoing == true, t.Active,
            p.Score, p.Played, p.Rank, count, p.Rating, t.Tour.ChessResultsIds);

    /// <summary>Laufende Runde, sonst die zuletzt begonnene/fertige, sonst die erste (wie die fremden Bretter).</summary>
    internal static LichessBroadcasts.Round? PickRound(IReadOnlyList<LichessBroadcasts.Round> rounds, DateTime now) =>
        rounds.LastOrDefault(x => x.Ongoing)
        ?? rounds.LastOrDefault(x => x.Finished || x.StartsAt is { } s && s <= now)
        ?? rounds.FirstOrDefault();

    /// <summary>Rangliste eines Turniers; läuft es noch, kurz gecacht, sonst einen Tag.</summary>
    private async Task<IReadOnlyList<LichessBroadcasts.TourPlayer>> PlayersAsync(LichessBroadcasts.TourPreview t, CancellationToken ct)
    {
        var key = "player-bc-players:" + t.Tour.Id;
        if (_cache.TryGetValue(key, out IReadOnlyList<LichessBroadcasts.TourPlayer>? hit) && hit is not null) return hit;
        var json = await _source.GetTourPlayersAsync(t.Tour.Id, ct);
        await Wait(ct);
        IReadOnlyList<LichessBroadcasts.TourPlayer> players;
        try { players = json is null ? [] : LichessBroadcasts.ParseTourPlayers(json); }
        catch (JsonException) { players = []; }
        var now = Clock();
        var live = t.Active || t.Round?.Ongoing == true || t.Round?.Finished != true
            || t.Tour.End is not { } end || end.AddDays(1) >= now;
        _cache.Set(key, players, live ? LivePlayersTtl : FinishedPlayersTtl);
        return players;
    }

    private async Task<string?> TourJsonAsync(string tourId, CancellationToken ct)
    {
        var key = "followed-live-tour:" + tourId;
        if (_cache.TryGetValue(key, out string? hit)) return hit;
        var json = await _source.GetTourAsync(tourId, ct);
        await Wait(ct);
        _cache.Set(key, json, GroupTtl);
        return json;
    }

    private Task Wait(CancellationToken ct) => Pause > TimeSpan.Zero ? Task.Delay(Pause, ct) : Task.CompletedTask;
}
