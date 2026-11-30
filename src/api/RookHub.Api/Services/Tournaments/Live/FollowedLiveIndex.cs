using System.Text.Json;
using Microsoft.Extensions.Caching.Memory;

namespace RookHub.Api.Services.Tournaments.Live;

/// <summary>Eine Partie einer gerade laufenden Lichess-Runde im Index (ohne Züge — die kommen über den Hub-Strom).</summary>
public sealed record IndexedLiveGame(string RoundId, string GameId, string TourName, string RoundName,
    LichessBroadcasts.RoundPlayer White, LichessBroadcasts.RoundPlayer Black, string Status)
{
    /// <summary>Lichess-Link der Partie (die Seite der Übertragung, Partie gewählt).</summary>
    public string Url => $"https://lichess.org/broadcast/-/-/{RoundId}/{GameId}";
}

/// <summary>Eine Partie, in der jemand spielt, dem der Nutzer folgt — Antwortzeile von <c>GET /api/live-boards/followed</c>.</summary>
public sealed record FollowedLiveGame(string RoundId, string GameId, string TourName, string RoundName, string Url,
    string White, string Black, string? WhiteTitle, string? BlackTitle, int? WhiteElo, int? BlackElo, string Status,
    IReadOnlyList<string> Followed, bool FollowedIsBlack);

/// <summary>Antwort von <c>GET /api/live-boards/followed</c>: höchstens <see cref="ExternalRoundRegistry.MaxBoardsPerStream"/>
/// Partien aus <see cref="ExternalRoundRegistry.MaxRoundsPerStream"/> Runden (die Grenzen des Stroms); <c>More</c> = was darüber hinaus läuft.</summary>
public sealed record FollowedLiveResponse(IReadOnlyList<FollowedLiveGame> Games, int More);

/// <summary>
/// Live-Bretter verfolgter Spieler (1.066.0, Wunsch 2026-11-30: „ich folge Sindarov und sehe die WM-Partie nirgends“): EIN
/// gemeinsamer Index „wer spielt gerade in einer offiziellen Lichess-Übertragung“ für ALLE Nutzer — keine Abfrage je Nutzer
/// gegen Lichess. Aufbau:
/// <list type="number">
/// <item><c>/api/broadcast/top</c> über <see cref="BroadcastFinder.TopJsonAsync"/> (10 min gecacht, mit dem Finder geteilt) →
///   <c>active[]</c> mit laufender Runde (<c>ongoing</c>). Die WM 2026 steht dort (gemessen 30.11.: Tour <c>qfkdt8mn</c>, Runde
///   <c>b0ACq4LF</c> „Game 6“, ongoing).</item>
/// <item>Gruppen (z. B. London Chess Classic: /top zeigt nur EIN Turnier der Gruppe): Turnier-Abruf (15 min gecacht) → die übrigen
///   als <c>live</c> geführten Turniere der Gruppe → deren laufende Runde (höchstens <see cref="MaxGroupTours"/> je Auffrischen).</item>
/// <item>Je laufender Runde <c>/api/broadcast/-/-/{roundId}</c> (Spieler mit FIDE-ID, ohne Züge — leichter als das Runden-PGN;
///   <see cref="RoundTtl"/> gecacht), höchstens <see cref="MaxRounds"/> Runden, <see cref="Pause"/> zwischen zwei Abrufen.</item>
/// </list>
/// Aufgefrischt wird NUR auf Nachfrage (jemand öffnet die Übersicht angemeldet) und höchstens alle <see cref="RefreshEvery"/>; das
/// Auffrischen läuft im Hintergrund (EINES zur Zeit), der Aufrufer bekommt den letzten Stand — nur beim allerersten Mal wartet er
/// kurz (<see cref="FirstWait"/>). Nach einem 429 ruht der Index <see cref="RateLimitPause"/> und behält den alten Stand.
/// Abgleich je Nutzer (<see cref="Match"/>): FIDE-ID entscheidet, Name nur als Rückfall — dieselbe Regel und dieselben Personen wie
/// die Auto-Favoriten (<see cref="AutoSubscriptionService.LoadFavoriteCandidatesAsync"/>: man selbst, Freunde, verfolgte Spieler).
/// Der Strom läuft danach über den bestehenden <see cref="BroadcastLiveHub"/> (fremde Runden, <see cref="ExternalRoundRegistry"/>).
/// chess.com-Events: nicht durchsucht (dort gibt es keine Liste laufender Übertragungen).
/// </summary>
public sealed class FollowedLiveIndex
{
    public static readonly TimeSpan RefreshEvery = TimeSpan.FromMinutes(3);
    public static readonly TimeSpan RoundTtl = TimeSpan.FromMinutes(3);
    public static readonly TimeSpan GroupTtl = TimeSpan.FromMinutes(15);
    public static readonly TimeSpan RateLimitPause = TimeSpan.FromMinutes(5);
    public const int MaxRounds = 40;
    public const int MaxGroupTours = 12;

    private readonly ILichessLiveSource _source;
    private readonly BroadcastFinder _finder;
    private readonly IMemoryCache _cache;
    private readonly ILogger<FollowedLiveIndex> _logger;
    private readonly Lock _lock = new();
    private Task? _running;
    private DateTime _builtAt = DateTime.MinValue;
    private DateTime _pausedUntil = DateTime.MinValue;
    private IReadOnlyList<IndexedLiveGame> _games = [];

    public FollowedLiveIndex(ILichessLiveSource source, BroadcastFinder finder, IMemoryCache cache, ILogger<FollowedLiveIndex> logger)
    {
        _source = source;
        _finder = finder;
        _cache = cache;
        _logger = logger;
    }

    /// <summary>Pause zwischen zwei Lichess-Abrufen eines Auffrischens.</summary>
    public TimeSpan Pause { get; init; } = TimeSpan.FromMilliseconds(400);

    /// <summary>So lange wartet der allererste Aufrufer auf den ersten Aufbau.</summary>
    public TimeSpan FirstWait { get; init; } = TimeSpan.FromSeconds(10);

    /// <summary>Uhr (Tests).</summary>
    public Func<DateTime> Clock { get; init; } = () => DateTime.UtcNow;

    /// <summary>Wie viele Auffrischungen begonnen wurden (Tests, Diagnose).</summary>
    public int Refreshes { get; private set; }

    /// <summary>Partien aller laufenden Runden (letzter Stand); stößt bei Bedarf ein Auffrischen im Hintergrund an.</summary>
    public async Task<IReadOnlyList<IndexedLiveGame>> GetAsync(CancellationToken ct)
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
        return Volatile.Read(ref _games);
    }

    private async Task RefreshGuardedAsync()
    {
        using var cts = new CancellationTokenSource(TimeSpan.FromMinutes(2));
        try
        {
            var games = await BuildAsync(cts.Token);
            Volatile.Write(ref _games, games);
        }
        catch (LichessRateLimitedException)
        {
            lock (_lock) _pausedUntil = Clock() + RateLimitPause;
            _logger.LogInformation("Live verfolgter Spieler: Lichess drosselt — Index ruht {Minutes} min", RateLimitPause.TotalMinutes);
        }
        catch (Exception e) when (e is HttpRequestException or JsonException or OperationCanceledException)
        {
            _logger.LogInformation("Live verfolgter Spieler: Auffrischen fehlgeschlagen ({Error})", e.Message);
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

    /// <summary>Ein Aufbau des Index (ohne die Gleichzeitigkeits-/Takt-Regeln von <see cref="GetAsync"/>; Tests rufen ihn direkt).</summary>
    internal async Task<IReadOnlyList<IndexedLiveGame>> BuildAsync(CancellationToken ct)
    {
        var top = await _finder.TopJsonAsync(ct);
        if (top.Length == 0) return [];
        var active = LichessBroadcasts.ParseTopActive(top);
        var rounds = new List<(string RoundId, string TourName, string RoundName)>();
        var seenRounds = new HashSet<string>(StringComparer.Ordinal);
        foreach (var a in active.Where(a => a.Ongoing))
            if (seenRounds.Add(a.RoundId)) rounds.Add((a.RoundId, a.TourName, a.RoundName));

        // Gruppen: /top zeigt je Gruppe nur ein Turnier — die übrigen gerade laufenden über den Turnier-Abruf.
        var groupTours = 0;
        var seenTours = active.Select(a => a.TourId).ToHashSet(StringComparer.Ordinal);
        foreach (var a in active.Where(a => a.Group is not null))
        {
            if (groupTours >= MaxGroupTours) break;
            var json = await TourJsonAsync(a.TourId, ct);
            if (json is null) continue;
            foreach (var tourId in LichessBroadcasts.ParseLiveGroupTours(json))
            {
                if (groupTours >= MaxGroupTours) break;
                if (!seenTours.Add(tourId)) continue;
                groupTours++;
                var detailJson = await TourJsonAsync(tourId, ct);
                if (detailJson is null || LichessBroadcasts.ParseTourDetail(detailJson) is not { } d) continue;
                foreach (var r in d.Rounds.Where(r => r.Ongoing))
                    if (seenRounds.Add(r.Id)) rounds.Add((r.Id, d.Tour.Name, r.Name));
            }
        }

        var games = new List<IndexedLiveGame>();
        foreach (var (roundId, tourName, roundName) in rounds.Take(MaxRounds))
        {
            foreach (var g in await RoundGamesAsync(roundId, ct))
                games.Add(new IndexedLiveGame(roundId, g.Id, tourName, roundName, g.White, g.Black, g.Status));
        }
        return games;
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

    private async Task<IReadOnlyList<LichessBroadcasts.RoundGame>> RoundGamesAsync(string roundId, CancellationToken ct)
    {
        var key = "followed-live-round:" + roundId;
        if (_cache.TryGetValue(key, out IReadOnlyList<LichessBroadcasts.RoundGame>? hit) && hit is not null) return hit;
        var json = await _source.GetTourOfRoundAsync(roundId, ct);
        await Wait(ct);
        IReadOnlyList<LichessBroadcasts.RoundGame> games = json is null ? [] : LichessBroadcasts.ParseRoundGames(json);
        _cache.Set(key, games, RoundTtl);
        return games;
    }

    private Task Wait(CancellationToken ct) => Pause > TimeSpan.Zero ? Task.Delay(Pause, ct) : Task.CompletedTask;

    /// <summary>
    /// Partien, in denen einer der Kandidaten spielt — FIDE-ID entscheidet, wenn beide eine tragen, sonst der Name
    /// (<see cref="AutoSubscriptionService.Matches"/>). Reihenfolge des Index (= Lichess-Reihenfolge der Übertragungen), gedeckelt auf
    /// die Grenzen EINES Stroms (<see cref="ExternalRoundRegistry.MaxBoardsPerStream"/> Bretter aus
    /// <see cref="ExternalRoundRegistry.MaxRoundsPerStream"/> Runden); der Rest zählt als <c>More</c>.
    /// </summary>
    public static FollowedLiveResponse Match(IReadOnlyList<IndexedLiveGame> games, IReadOnlyList<AutoSubscriptionService.FavoriteCandidate> candidates)
    {
        if (games.Count == 0 || candidates.Count == 0) return new FollowedLiveResponse([], 0);
        var fide = candidates.Where(c => !string.IsNullOrWhiteSpace(c.FideId)).Select(c => c.FideId!.Trim())
            .ToHashSet(StringComparer.OrdinalIgnoreCase);
        var withoutFide = candidates.Where(c => string.IsNullOrWhiteSpace(c.FideId)).ToList();

        bool Hit(LichessBroadcasts.RoundPlayer p)
        {
            if (p.FideId is { } id)
                return fide.Contains(id) || withoutFide.Any(c => AutoSubscriptionService.Matches(c, p.Name, id));
            return candidates.Any(c => AutoSubscriptionService.Matches(c, p.Name, null));
        }

        var list = new List<FollowedLiveGame>();
        var rounds = new HashSet<string>(StringComparer.Ordinal);
        var more = 0;
        var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var g in games)
        {
            var w = Hit(g.White);
            var b = Hit(g.Black);
            if (!w && !b) continue;
            if (!seen.Add(g.RoundId + "." + g.GameId)) continue;
            var fits = list.Count < ExternalRoundRegistry.MaxBoardsPerStream
                && (rounds.Contains(g.RoundId) || rounds.Count < ExternalRoundRegistry.MaxRoundsPerStream);
            if (!fits) { more++; continue; }
            rounds.Add(g.RoundId);
            var followed = new List<string>();
            if (w) followed.Add(g.White.Name);
            if (b) followed.Add(g.Black.Name);
            list.Add(new FollowedLiveGame(g.RoundId, g.GameId, g.TourName, g.RoundName, g.Url,
                g.White.Name, g.Black.Name, g.White.Title, g.Black.Title, g.White.Rating, g.Black.Rating, g.Status,
                followed, FollowedIsBlack: b && !w));
        }
        return new FollowedLiveResponse(list, more);
    }
}
