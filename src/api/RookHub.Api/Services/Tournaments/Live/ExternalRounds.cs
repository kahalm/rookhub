using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Caching.Memory;

namespace RookHub.Api.Services.Tournaments.Live;

/// <summary>Eine fremde Lichess-Runde, wie Lichess sie meldet (für die Überschrift „Turnier · Runde“ der zusätzlichen Bretter).</summary>
public sealed record ExternalRoundInfo(string RoundId, string RoundName, string TourId, string TourName, string Url, bool Ongoing, bool Finished);

/// <summary>Ein zusätzliches Brett aus einer fremden Übertragung: <c>roundId.gameId</c> in der Adresse (<c>?ext=</c>).</summary>
public sealed record ExternalBoardRef(string RoundId, string GameId)
{
    public override string ToString() => $"{RoundId}.{GameId}";
}

/// <summary>Zeile der Partieauswahl im Dialog „Brett hinzufügen“ und der Seite „Lichess-Übertragung live“. Die FIDE-Ids (wie die
/// Quelle sie nennt, sonst <c>null</c>) lassen die Seite die Partie eines Spielers finden, bevor der Strom sie geliefert hat.</summary>
public sealed record ExternalGameRow(string Id, string White, string Black, string? WhiteTitle, string? BlackTitle,
    int? WhiteElo, int? BlackElo, string Result, string? WhiteFideId = null, string? BlackFideId = null);

/// <summary>Antwort von <c>GET /api/live-boards/external?url=</c>.</summary>
public sealed record ExternalRoundView(string RoundId, string RoundName, string TourName, string Url, bool Ongoing, bool Finished,
    string? GameId, IReadOnlyList<ExternalGameRow> Games);

/// <summary>Eine Runde in der Rundenwahl der Seite „Lichess-Übertragung live“ (1.068.0).</summary>
public sealed record LichessRoundRow(string Id, string Name, DateTime? StartsAt, bool Ongoing, bool Finished);

/// <summary>Antwort von <c>GET /api/live-boards/lichess/{roundId}</c>: Turnier, alle Runden, die Partien der gewählten Runde.</summary>
public sealed record LichessRoundPage(string TourId, string TourName, string RoundId, string RoundName, string Url, bool Ongoing,
    bool Finished, IReadOnlyList<LichessRoundRow> Rounds, IReadOnlyList<ExternalGameRow> Games);

/// <summary>
/// Zusätzliche Bretter aus FREMDEN Lichess-Übertragungen (1.025.0, Wunsch 2026-11-26: „Schwaz-Mannschaftskampf ansehen und
/// daneben die WM-Partie live“). Der Strom einer fremden Runde läuft über denselben <see cref="BroadcastLiveHub"/> (ein
/// Lichess-Strom je Runde für alle Zuschauer, Leerlauf-Schließen wie gehabt) — hier nur der Missbrauchsschutz:
/// <list type="bullet">
/// <item>nur Runden, die Lichess wirklich kennt (einmal <c>/api/broadcast/-/-/{roundId}</c>, Treffer 5 min, Fehltreffer
///   10 min gecacht — eine erfundene Kennung kostet höchstens einen Abruf je 10 min);</item>
/// <item>höchstens <see cref="MaxRounds"/> fremde Runden gleichzeitig serverweit (<c>LiveBoards:MaxExternalRounds</c>, Vorgabe
///   10), je Verbindung <see cref="MaxRoundsPerStream"/> Runden und <see cref="MaxBoardsPerStream"/> Bretter.</item>
/// </list>
/// Keine Speicherung in der Datenbank: die Auswahl steht nur in der Adresse der Seite.
/// </summary>
public sealed partial class ExternalRoundRegistry
{
    public const int MaxRoundsPerStream = 4;
    public const int MaxBoardsPerStream = 12;
    private static readonly TimeSpan HitTtl = TimeSpan.FromMinutes(5);
    private static readonly TimeSpan MissTtl = TimeSpan.FromMinutes(10);
    private static readonly TimeSpan GamesTtl = TimeSpan.FromSeconds(60);

    private readonly ILichessLiveSource _source;
    private readonly ChessComLiveSource? _chessCom;
    private readonly IMemoryCache _cache;
    private readonly ILogger<ExternalRoundRegistry> _logger;
    private readonly Dictionary<string, int> _watched = new(StringComparer.Ordinal);
    /// <summary>Laufende Prüfungen je Runde: wer dieselbe Runde braucht, wartet auf denselben Abruf.</summary>
    private readonly Dictionary<string, Task<ExternalRoundInfo?>> _resolving = new(StringComparer.Ordinal);
    private readonly Lock _lock = new();

    public ExternalRoundRegistry(ILichessLiveSource source, IMemoryCache cache, ILogger<ExternalRoundRegistry> logger, int maxRounds = 10,
        ChessComLiveSource? chessCom = null)
    {
        _source = source;
        _chessCom = chessCom;
        _cache = cache;
        _logger = logger;
        MaxRounds = maxRounds;
    }

    public int MaxRounds { get; }

    /// <summary>So lange darf die Prüfung einer Runde höchstens dauern, samt Warten auf einen freien Abruf-Platz der Quelle.</summary>
    public TimeSpan ResolveTimeout { get; init; } = TimeSpan.FromSeconds(30);

    /// <summary>Pausen vor den weiteren Versuchen eines offenen Stroms, wenn die Quelle gerade nicht antwortet; danach gibt er
    /// auf. Zusammen länger als die Ruhe nach einem 429 (<see cref="HttpLichessLiveSource.RateLimitPause"/>).</summary>
    public IReadOnlyList<TimeSpan> RetryDelays { get; init; } =
        [TimeSpan.FromSeconds(10), TimeSpan.FromSeconds(30), TimeSpan.FromSeconds(60), TimeSpan.FromSeconds(120)];

    /// <summary>Fremde Runden, die gerade jemand ansieht (Tests, Diagnose).</summary>
    public int WatchedRounds { get { lock (_lock) return _watched.Count; } }

    /// <summary>
    /// <c>?ext=roundId.gameId,…</c> → gültige, verschiedene Bretter in Reihenfolge; Ungültiges fällt still weg, gedeckelt auf
    /// <see cref="MaxBoardsPerStream"/> Bretter aus höchstens <see cref="MaxRoundsPerStream"/> Runden.
    /// </summary>
    public static List<ExternalBoardRef> ParseRefs(string? csv)
    {
        var list = new List<ExternalBoardRef>();
        var rounds = new HashSet<string>(StringComparer.Ordinal);
        foreach (var raw in (csv ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            var m = RefRe().Match(raw);
            if (!m.Success) continue;
            if (!IsGameIdFor(m.Groups[1].Value, m.Groups[2].Value)) continue;
            var r = new ExternalBoardRef(m.Groups[1].Value, m.Groups[2].Value);
            if (list.Contains(r)) continue;
            if (!rounds.Contains(r.RoundId) && rounds.Count >= MaxRoundsPerStream) continue;
            rounds.Add(r.RoundId);
            list.Add(r);
            if (list.Count >= MaxBoardsPerStream) break;
        }
        return list;
    }

    /// <summary>Lichess <c>roundId.gameId</c> (je acht Zeichen) oder chess.com <c>cc~event~runde.partie-slug</c> (1.040.0).</summary>
    [GeneratedRegex("^([A-Za-z0-9]{8}|cc~[A-Za-z0-9][A-Za-z0-9-]{0,99}~[A-Za-z0-9_-]{1,40})\\.([A-Za-z0-9_-]{1,80})$")]
    private static partial Regex RefRe();

    /// <summary>Lichess-Runde (acht Zeichen) oder chess.com-Runde (<c>cc~event~runde</c>)?</summary>
    public static bool IsRoundId(string? s) => LichessBroadcasts.IsId(s) || ChessComEvents.IsRoundId(s);

    /// <summary>Passt die Partie-Kennung zur Quelle der Runde?</summary>
    public static bool IsGameIdFor(string roundId, string? gameId) =>
        ChessComEvents.IsChessCom(roundId) ? ChessComEvents.IsGameId(gameId) : LichessBroadcasts.IsId(gameId);

    /// <summary>Kennt Lichess diese Runde? <c>null</c> = nein (oder Lichess gerade nicht erreichbar — dann ungecacht). Fürs
    /// PGN; wer „unbekannt“ und „gerade nicht erreichbar“ unterscheiden muss, nimmt <see cref="TryResolveAsync"/>.</summary>
    public async Task<ExternalRoundInfo?> ResolveAsync(string roundId, CancellationToken ct)
    {
        try { return await FetchRoundAsync(roundId, ct); }
        catch (Exception e) when (IsSourceBusy(e, ct)) { return null; }
    }

    /// <summary>
    /// Für den Strom: Runde, oder <c>(null, null)</c> = die Quelle kennt sie nicht, oder <c>(null, Code)</c> = gerade nicht zu
    /// bekommen (gedrosselt, Netz, Zeitgrenze, unerwarteter Fehler) — später noch einmal versuchen. Wirft nur beim Abbruch durch
    /// den Aufrufer.
    /// </summary>
    public async Task<(ExternalRoundInfo? Info, string? BusyCode)> TryResolveAsync(string roundId, CancellationToken ct)
    {
        try { return (await FetchRoundAsync(roundId, ct), null); }
        catch (Exception e) when (!ct.IsCancellationRequested)
        {
            if (!IsSourceBusy(e, ct)) _logger.LogWarning(e, "Live-Bretter: fremde Runde {Round} nicht aufzulösen", roundId);
            return (null, ChessComEvents.IsChessCom(roundId) ? "live_chesscom_unavailable" : "live_lichess_busy");
        }
    }

    /// <summary>
    /// Wie <see cref="ResolveAsync"/>, reicht Fehler der Quelle (<see cref="IsSourceBusy"/>) aber durch: <c>null</c> heißt hier
    /// immer „kennt Lichess nicht“. Ein 429 stand sonst als „Runde nicht gefunden“ da, obwohl es sie gibt
    /// (UI-Sweep 2026-12-13, d13-t-live-lichess-429-als-nicht-gefunden).
    /// </summary>
    private async Task<ExternalRoundInfo?> FetchRoundAsync(string roundId, CancellationToken ct)
    {
        if (!IsRoundId(roundId)) return null;
        if (_cache.TryGetValue(RoundKey(roundId), out ExternalRoundInfo? hit)) return hit;
        Task<ExternalRoundInfo?>? load;
        lock (_lock)
            if (!_resolving.TryGetValue(roundId, out load)) _resolving[roundId] = load = Task.Run(() => LoadRoundAsync(roundId), CancellationToken.None);
        return await load.WaitAsync(ct);   // geht der Aufrufer, läuft der Abruf für die anderen (und den Cache) zu Ende
    }

    private static string RoundKey(string roundId) => "live-ext-round:" + roundId;

    private async Task<ExternalRoundInfo?> LoadRoundAsync(string roundId)
    {
        using var timeout = new CancellationTokenSource(ResolveTimeout);
        try
        {
            ExternalRoundInfo? info = null;
            var json = await _source.GetTourOfRoundAsync(roundId, timeout.Token);
            if (json is not null && LichessBroadcasts.ParseTourDetail(json) is { } d && d.Rounds.FirstOrDefault(r => r.Id == roundId) is { } round)
                info = Info(d, round);
            _cache.Set(RoundKey(roundId), info, info is null ? MissTtl : HitTtl);
            return info;
        }
        catch (Exception e) when (IsSourceBusy(e, CancellationToken.None))
        {
            _logger.LogInformation("Live-Bretter: fremde Runde {Round} nicht gelesen ({Error})", roundId, e.Message);
            throw;
        }
        finally
        {
            lock (_lock) _resolving.Remove(roundId);
        }
    }

    /// <summary>Vorübergehender Fehler der Quelle: gedrosselt (429), Netz/5xx, unlesbare Antwort oder Zeitüberschreitung — nicht,
    /// wenn der Aufrufer selbst abgebrochen hat.</summary>
    public static bool IsSourceBusy(Exception e, CancellationToken ct) =>
        e is LichessRateLimitedException or HttpRequestException or JsonException
        || e is OperationCanceledException && !ct.IsCancellationRequested;

    private static ExternalRoundInfo Info(LichessBroadcasts.TourDetail d, LichessBroadcasts.Round r) =>
        new(r.Id, r.Name, d.Tour.Id, d.Tour.Name, RoundUrl(r.Id), r.Ongoing, r.Finished);

    /// <summary>Link der Runde bei ihrer Quelle: Lichess-Runde bzw. die Event-Seite bei chess.com (eine Runden-Seite gibt es dort nicht).</summary>
    public static string RoundUrl(string roundId) =>
        ChessComEvents.SplitRound(roundId) is { } cc ? ChessComEvents.RoomUrl(cc.Room) + "/games" : $"https://lichess.org/broadcast/-/-/{roundId}";

    /// <summary>Laufende Runde, sonst die zuletzt begonnene/fertige, sonst die erste.</summary>
    private static LichessBroadcasts.Round PickRound(LichessBroadcasts.TourDetail d) =>
        d.Rounds.LastOrDefault(x => x.Ongoing)
        ?? d.Rounds.LastOrDefault(x => x.Finished || x.StartsAt is { } s && s <= DateTime.UtcNow)
        ?? d.Rounds[0];

    /// <summary>
    /// Link aus dem Dialog → Runde + ihre Partien. Turnier-Link → die laufende Runde (sonst die zuletzt begonnene/fertige).
    /// Reason: <c>invalidUrl</c>, <c>notFound</c>, <c>gameNotFound</c>. Wirft, wenn Lichess gerade nicht antwortet (<see cref="IsSourceBusy"/>).
    /// </summary>
    public async Task<(ExternalRoundView? View, string? Reason)> LookupAsync(string? url, BroadcastLiveHub hub, CancellationToken ct)
    {
        if (ChessComEvents.LinkOf(url) is { } cc) return await LookupChessComAsync(cc, ct);
        if (LichessBroadcasts.BoardLinkOf(url) is not { } ids) return (null, "invalidUrl");
        ExternalRoundInfo? info;
        if (ids.TourId is { } tourId)
        {
            var json = await _source.GetTourAsync(tourId, ct);
            if (json is null || LichessBroadcasts.ParseTourDetail(json) is not { Rounds.Count: > 0 } d) return (null, "notFound");
            var r = PickRound(d);
            info = Info(d, r);
            _cache.Set(RoundKey(r.Id), info, HitTtl);
        }
        else info = await FetchRoundAsync(ids.RoundId!, ct);
        if (info is null) return (null, "notFound");
        var games = await GamesAsync(info.RoundId, hub, ct);
        if (ids.GameId is { } g && games.Count > 0 && games.All(x => x.Id != g)) return (null, "gameNotFound");
        return (new ExternalRoundView(info.RoundId, info.RoundName, info.TourName, info.Url, info.Ongoing, info.Finished, ids.GameId,
            games.Select(Row).ToList()), null);
    }

    /// <summary>
    /// Seite „Lichess-Übertragung live“ (1.068.0, aus dem Turnierverlauf): eine Lichess-Runde mit ihrem Turnier, allen Runden (für
    /// die Rundenwahl) und den Partien. Die Runde über <see cref="FetchRoundAsync"/> (5 min gecacht), die Rundenliste über den
    /// Turnier-Abruf (laufend <see cref="HitTtl"/>, fertig 6 h gecacht), die Partien wie in „Brett hinzufügen“ (Hub, sonst Runden-PGN
    /// 60 s). Nur Lichess-Runden; <c>null</c> = unbekannt. Wirft, wenn Lichess gerade nicht antwortet (<see cref="IsSourceBusy"/>).
    /// </summary>
    public async Task<LichessRoundPage?> RoundPageAsync(string roundId, BroadcastLiveHub hub, CancellationToken ct)
    {
        if (!LichessBroadcasts.IsId(roundId) || await FetchRoundAsync(roundId, ct) is not { } info) return null;
        var key = "live-lichess-tour:" + info.TourId;
        if (!_cache.TryGetValue(key, out IReadOnlyList<LichessBroadcasts.Round>? rounds) || rounds is null)
        {
            var json = await _source.GetTourAsync(info.TourId, ct);
            var detail = json is null ? null : LichessBroadcasts.ParseTourDetail(json);
            rounds = detail?.Rounds ?? [];
            _cache.Set(key, rounds, detail?.AllFinished == true ? TimeSpan.FromHours(6) : HitTtl);
        }
        if (rounds.Count == 0) rounds = [new LichessBroadcasts.Round(info.RoundId, info.RoundName, null, info.Ongoing, info.Finished)];
        var games = await GamesAsync(info.RoundId, hub, ct);
        return new LichessRoundPage(info.TourId, info.TourName, info.RoundId, info.RoundName, info.Url, info.Ongoing, info.Finished,
            rounds.Select(r => new LichessRoundRow(r.Id, r.Name, r.StartsAt, r.Ongoing, r.Finished)).ToList(),
            games.Select(Row).ToList());
    }

    /// <summary>
    /// chess.com-Link (1.040.0): Event (→ laufende Runde wie bei Lichess), Event-Gruppe (→ ihr zuletzt geänderter Raum), Partie
    /// (→ ihre Runde, Partie vorgewählt). Die Auswahl kommt direkt aus der Raum-Antwort — ohne die Züge jeder Partie zu holen.
    /// Wirft <see cref="ChessComUnavailableException"/>, wenn chess.com nicht antwortet.
    /// </summary>
    private async Task<(ExternalRoundView? View, string? Reason)> LookupChessComAsync(ChessComEvents.Link link, CancellationToken ct)
    {
        if (_chessCom is null) return (null, "invalidUrl");
        var slug = link.Room ?? (link.Index is { } index ? await _chessCom.ResolveIndexAsync(index, ct) : null);
        if (slug is null) return (null, "notFound");
        var room = await _chessCom.RoomAsync(slug, TimeSpan.FromSeconds(8), ct);
        if (room is null || room.Rounds.Count == 0) return (null, "notFound");
        if (LichessBroadcasts.ParseTourDetail(ChessComEvents.ToTourJson(room, DateTime.UtcNow)) is not { Rounds.Count: > 0 } d) return (null, "notFound");
        LichessBroadcasts.Round r;
        if (link.Round is { } rs)
        {
            if (d.Rounds.FirstOrDefault(x => x.Id == ChessComEvents.RoundId(room.Slug, rs)) is not { } given) return (null, "notFound");
            r = given;
        }
        else r = PickRound(d);
        var info = Info(d, r);
        _cache.Set(RoundKey(r.Id), info, HitTtl);
        var round = room.RoundBySlug(ChessComEvents.SplitRound(r.Id)!.Value.Round)!;
        var games = room.GamesOf(round).OrderBy(g => g.Board ?? int.MaxValue).ToList();
        if (link.Game is { } g && games.All(x => x.Slug != g)) return (null, "gameNotFound");
        return (new ExternalRoundView(info.RoundId, info.RoundName, info.TourName, info.Url, info.Ongoing, info.Finished, link.Game,
            games.Select(x => new ExternalGameRow(x.Slug, x.White.Name, x.Black.Name, x.White.Title, x.Black.Title, x.White.Elo, x.Black.Elo, x.Result,
                x.White.FideId, x.Black.FideId))
                .ToList()), null);
    }

    private static ExternalGameRow Row(LiveGame x) => new(x.Id, x.White.Name, x.Black.Name, x.White.Title, x.Black.Title,
        x.White.Elo, x.Black.Elo, x.Result, x.White.FideId, x.Black.FideId);

    /// <summary>Partien einer Runde für die Auswahl: was der Hub ohnehin hat, sonst einmal das Runden-PGN (60 s gecacht).</summary>
    private async Task<IReadOnlyList<LiveGame>> GamesAsync(string roundId, BroadcastLiveHub hub, CancellationToken ct)
    {
        if (hub.Peek(roundId) is { } open) return open;
        return (await RoundPgnsAsync(roundId, ct)).Select(x => x.Game).ToList();
    }

    /// <summary>Partien des Runden-PGN samt Rohtext — einmal abgerufen, 60 s gecacht (Auswahl und „Analysieren“ teilen den Abruf).</summary>
    private async Task<IReadOnlyList<(LiveGame Game, string Pgn)>> RoundPgnsAsync(string roundId, CancellationToken ct)
    {
        var key = "live-ext-games:" + roundId;
        if (_cache.TryGetValue(key, out IReadOnlyList<(LiveGame, string)>? cached) && cached is not null) return cached;
        string? pgn;
        try { pgn = await _source.GetRoundPgnAsync(roundId, ct); }
        catch (Exception e) when (e is LichessRateLimitedException or HttpRequestException or TaskCanceledException && !ct.IsCancellationRequested)
        {
            return [];
        }
        var splitter = new BroadcastPgnSplitter();
        var games = splitter.Feed(pgn ?? "").Concat(splitter.Flush())
            .Select(text => (Game: LiveGameParser.Parse(text), Pgn: text)).Where(x => x.Game is not null)
            .Select(x => (x.Game!, x.Pgn)).ToList();
        _cache.Set(key, (IReadOnlyList<(LiveGame, string)>)games, GamesTtl);
        return games;
    }

    /// <summary>
    /// PGN EINER Partie für „Analysieren“ (1.026.0): aus dem Hub (offener Strom), sonst — nur für Runden, die Lichess kennt — aus
    /// dem gecachten Runden-PGN. <c>null</c> = unbekannte Runde oder Partie.
    /// </summary>
    public async Task<string?> GamePgnAsync(string roundId, string gameId, BroadcastLiveHub hub, CancellationToken ct)
    {
        if (!IsRoundId(roundId) || !IsGameIdFor(roundId, gameId)) return null;
        // chess.com: das PGN im Hub kann noch ohne Züge sein (nur die Stellung aus der Raum-Antwort) — die Quelle holt sie nach.
        if (ChessComEvents.IsChessCom(roundId)) return _chessCom is null ? null : await _chessCom.GetGamePgnAsync(roundId, gameId, ct);
        if (hub.PeekPgn(roundId, gameId) is { } live) return live;
        if (await ResolveAsync(roundId, ct) is null) return null;
        return (await RoundPgnsAsync(roundId, ct)).FirstOrDefault(x => x.Game.Id == gameId).Pgn;
    }

    /// <summary>Platz für eine fremde Runde belegen (Freigabe per Dispose). Eine schon beobachtete Runde kostet keinen neuen
    /// Platz; <c>null</c> = serverweit schon <see cref="MaxRounds"/> verschiedene fremde Runden offen.</summary>
    public IDisposable? TryWatch(string roundId)
    {
        lock (_lock)
        {
            var n = _watched.GetValueOrDefault(roundId);
            if (n == 0 && _watched.Count >= MaxRounds) return null;
            _watched[roundId] = n + 1;
        }
        return new Lease(this, roundId);
    }

    private void Release(string roundId)
    {
        lock (_lock)
        {
            if (_watched.TryGetValue(roundId, out var n) && n > 1) _watched[roundId] = n - 1;
            else _watched.Remove(roundId);
        }
    }

    private sealed class Lease(ExternalRoundRegistry owner, string roundId) : IDisposable
    {
        private int _done;
        public void Dispose()
        {
            if (Interlocked.Exchange(ref _done, 1) == 0) owner.Release(roundId);
        }
    }
}
