using System.Threading.Channels;
using RookHub.Api.Services.Games;

namespace RookHub.Api.Services.Tournaments.Live;

/// <summary>Was ein Zuschauer der Live-Bretter vom Hub bekommt.</summary>
public abstract record LiveEvent;
/// <summary>Vollstand der Runde (erstes Ereignis jeder Verbindung, sobald geladen).</summary>
public sealed record LiveSnapshot(IReadOnlyList<LiveGame> Games, string State) : LiveEvent;
/// <summary>Eine Partie hat sich geändert (neuer Zug, Uhr, Ergebnis) oder ist neu dazugekommen.</summary>
public sealed record LiveGameChanged(LiveGame Game) : LiveEvent;
/// <summary>Zustand der Verbindung zu Lichess: <c>connecting</c>, <c>live</c>, <c>reconnecting</c>, <c>finished</c>.</summary>
public sealed record LiveStateChanged(string State) : LiveEvent;

/// <summary>
/// Live-Bretter: hält je Lichess-Runde, die gerade mindestens ein Zuschauer offen hat, GENAU EINE Verbindung zum Strom
/// <c>/api/stream/broadcast/round/{id}.pgn</c> und den Stand aller Partien im Speicher (Singleton). Ablauf je Runde:
/// <list type="number">
/// <item>Erster Zuschauer → einmal das ganze Runden-PGN laden (Vollstand für alle), dann den Strom öffnen. Der schickt nach
///   dem Verbinden alle Partien noch einmal — Unverändertes (gleicher <see cref="LiveGame.Hash"/>) geht nicht hinaus.</item>
/// <item>Strom zu / Netzfehler → neu verbinden mit wachsender Pause (<see cref="HubOptions.ReconnectMin"/> …
///   <see cref="HubOptions.ReconnectMax"/>), 429 → <see cref="HubOptions.RateLimitPause"/>.</item>
/// <item>Fertige Runde (Lichess meldet sie fertig) → kein Strom; die Endstellungen bleiben <see cref="HubOptions.FinishedKeep"/> im
///   Speicher, weitere Zuschauer laden nichts nach. Haben nur alle bekannten Partien ein Ergebnis, steht ebenfalls „finished“ da,
///   der Hub sieht aber beim Öffnen und alle <see cref="HubOptions.FinishedRecheck"/> nach, ob Partien dazugekommen sind.</item>
/// <item>Unerwarteter Fehler → Warnung im Log, „reconnecting“, und nach einer wachsenden Pause von vorn, solange jemand zuschaut.</item>
/// <item>Der Bestand SPIEGELT den Runden-Export (1.035.1): jeder Vollabzug ERSETZT ihn — Partien, die Lichess nicht mehr führt,
///   fallen raus, und alle Zuschauer bekommen einen neuen Vollstand. Während der Strom läuft, gleicht der Hub alle
///   <see cref="HubOptions.ResyncEvery"/> und nach jeder Neuverbindung (frühestens <see cref="HubOptions.ResyncMinGap"/> nach dem
///   letzten Abgleich) mit dem Export ab — der Strom selbst meldet nie, dass eine Partie verschwunden ist. Prod 27.11.2026: der
///   Veranstalter der 1. BL legte Runde 3 zweimal neu an (neue Game-Ids), der Hub hielt drei Generationen (108 statt 36 Partien)
///   und zeigte je Brett zwei Partien.</item>
/// <item>Letzter Zuschauer weg → nach <see cref="HubOptions.IdleClose"/> wird der Strom geschlossen (ein Neuladen der
///   Seite reißt ihn also nicht ab).</item>
/// </list>
/// Engine-Balken: solange mindestens ein Zuschauer der Runde ihn an hat, fragt der Hub für Stellungen ohne
/// <c>[%eval]</c> das Lichess Cloud-Eval (<see cref="LichessCloudEval"/>) und schickt die Partie mit Bewertung erneut.
/// </summary>
public sealed class BroadcastLiveHub : IAsyncDisposable
{
    public sealed class HubOptions
    {
        public TimeSpan IdleClose { get; init; } = TimeSpan.FromSeconds(90);
        public TimeSpan ReconnectMin { get; init; } = TimeSpan.FromSeconds(2);
        public TimeSpan ReconnectMax { get; init; } = TimeSpan.FromSeconds(60);
        public TimeSpan RateLimitPause { get; init; } = HttpLichessLiveSource.RateLimitPause;
        public TimeSpan FinishedKeep { get; init; } = TimeSpan.FromMinutes(30);
        /// <summary>Haben alle bekannten Partien ein Ergebnis, die Quelle meldet die Runde aber noch als offen, sieht der Hub in
        /// diesem Abstand nach (nachträglich angelegte Partien, z. B. Stichkämpfe). Ein Abruf je Runde, solange jemand zuschaut.</summary>
        public TimeSpan FinishedRecheck { get; init; } = TimeSpan.FromMinutes(10);
        /// <summary>Kommt so lange gar nichts vom Lichess-Strom (auch kein Verbindungszeichen beim Aufbau), gilt er als hängend
        /// und wird neu aufgebaut — Lichess schickt beim Verbinden den ganzen Stand, verpasste Züge kommen so nach. Prod
        /// 26.11.2026: der Strom stand nach einer 429-Pause still, Brett 2 blieb bei Zug 32 stehen und die Uhr lief bei uns ab.</summary>
        public TimeSpan StallTimeout { get; init; } = TimeSpan.FromMinutes(3);
        /// <summary>Höchstzahl wartender Ereignisse je Zuschauer; ein hängender Browser verliert die ältesten (jedes
        /// Ereignis trägt den ganzen Stand seiner Partie, Späteres ersetzt Früheres).</summary>
        public int QueueLimit { get; init; } = 512;
        /// <summary>So oft gleicht ein laufender Feed seinen Bestand mit dem Runden-Export ab (ein Abruf je Runde, egal wie viele
        /// zuschauen; Lichess-schonend über die gemeinsame Drossel der Quelle, nach einem 429 fällt der Abgleich aus).</summary>
        public TimeSpan ResyncEvery { get; init; } = TimeSpan.FromMinutes(5);
        /// <summary>Mindestabstand zweier Abgleiche (eine Neuverbindung stößt einen an, ein flatternder Strom nicht jeden).</summary>
        public TimeSpan ResyncMinGap { get; init; } = TimeSpan.FromMinutes(1);
    }

    private readonly ILichessLiveSource _source;
    private readonly LichessCloudEval? _cloud;
    private readonly LiveEngineQueue? _engine;
    private readonly LiveOnlyMoveOptions _onlyMove;
    private readonly ILogger<BroadcastLiveHub> _logger;
    private readonly HubOptions _options;
    private readonly Dictionary<string, Feed> _feeds = new(StringComparer.Ordinal);
    private readonly Dictionary<string, (List<LiveGame> Games, Dictionary<string, string> Pgn, DateTime Until)> _finished = new(StringComparer.Ordinal);
    private readonly Lock _lock = new();
    private readonly CancellationTokenSource _shutdown = new();

    public BroadcastLiveHub(ILichessLiveSource source, LichessCloudEval? cloud, ILogger<BroadcastLiveHub> logger, HubOptions? options = null,
        LiveEngineQueue? engine = null, LiveOnlyMoveOptions? onlyMove = null)
    {
        _source = source;
        _cloud = cloud;
        _engine = engine;
        _onlyMove = onlyMove ?? new LiveOnlyMoveOptions();
        _logger = logger;
        _options = options ?? new HubOptions();
    }

    /// <summary>Runden mit offenem Feed (Tests, Diagnose).</summary>
    public int OpenFeeds { get { lock (_lock) return _feeds.Count; } }

    /// <summary>Zuschauer einer Runde (Tests).</summary>
    public int Viewers(string roundId)
    {
        lock (_lock) return _feeds.TryGetValue(roundId, out var f) ? f.ViewerCount : 0;
    }

    /// <summary>
    /// Was der Server von einer Runde gerade ohnehin weiß — Partien eines offenen Feeds oder die 30 min gemerkten Endstellungen
    /// einer fertigen Runde —, OHNE einen Strom zu öffnen (Link-Vorschau, <c>docs/api/link-vorschau.md</c>). <c>null</c> = nichts
    /// im Speicher (niemand schaut zu); ein Vorschau-Abruf baut nie eine Verbindung zu Lichess auf.
    /// </summary>
    public IReadOnlyList<LiveGame>? Peek(string roundId)
    {
        lock (_lock)
        {
            if (_feeds.TryGetValue(roundId, out var feed) && !feed.IsClosed && feed.IsLoaded) return feed.Games();
            return _finished.TryGetValue(roundId, out var kept) && kept.Until > DateTime.UtcNow ? kept.Games : null;
        }
    }

    /// <summary>
    /// Partien einer Runde, die Zuschauer ausdrücklich gewählt haben (Partiefilter der zusätzlichen Bretter) — für Quellen, die
    /// abfragen statt streamen (chess.com, <see cref="ChessComLiveSource"/>): die holen diese Partien zuerst. <c>null</c> = keine
    /// Vorliebe (niemand schaut zu oder einer sieht die ganze Runde).
    /// </summary>
    public IReadOnlySet<string>? WantedGames(string roundId)
    {
        Feed? feed;
        lock (_lock) if (!_feeds.TryGetValue(roundId, out feed) || feed.IsClosed) return null;
        return feed.WantedGames();
    }

    /// <summary>
    /// Das zuletzt übertragene PGN einer Partie (Kopfzeilen, alle Züge, <c>[%clk]</c>) — für „Analysieren“ (1.026.0). Nur aus dem
    /// Speicher (offener Feed oder gemerkte fertige Runde), öffnet nie einen Strom; <c>null</c> = nicht da.
    /// </summary>
    public string? PeekPgn(string roundId, string gameId)
    {
        Feed? feed;
        lock (_lock)
        {
            if (_finished.TryGetValue(roundId, out var kept) && kept.Until > DateTime.UtcNow && kept.Pgn.TryGetValue(gameId, out var p)) return p;
            if (!_feeds.TryGetValue(roundId, out feed) || feed.IsClosed) return null;
        }
        return feed.PgnOf(gameId);
    }

    /// <summary>Zuschauen. <paramref name="finished"/> = Lichess meldet die Runde fertig (dann kein Strom).
    /// Abmelden über <see cref="RoundSubscription.DisposeAsync"/>.</summary>
    /// <remarks>Finden/Anlegen des Feeds UND das Anmelden daran laufen unter dem Hub-Lock — Schließen (<see cref="TryCloseIdle"/>)
    /// nimmt denselben Lock, ein Zuschauer kann also nie an einen Feed geraten, der gerade geschlossen wird (Sperrreihenfolge
    /// immer Hub → Feed).</remarks>
    /// <param name="only">Nur diese Partien (zusätzliche Bretter aus einer fremden Übertragung, 1.025.0): der Zuschauer bekommt
    /// nur sie, und nur für sie wird bewertet — eine Runde mit 100 Brettern rechnet für ein hinzugefügtes Brett nicht alle.</param>
    /// <param name="visible">Anfangs sichtbare Bretter für den Balken (<see cref="RoundSubscription.SetVisible"/>); mit Filter der
    /// Ansicht leer, bis die Zuordnung steht — sonst würde für einen Augenblick die ganze Runde bewertet.</param>
    public RoundSubscription Subscribe(string roundId, bool finished, bool wantsEval, IReadOnlySet<string>? only = null,
        IReadOnlySet<string>? visible = null)
    {
        RoundSubscription sub;
        lock (_lock)
        {
            if (!_feeds.TryGetValue(roundId, out var feed) || feed.IsClosed)
            {
                feed = new Feed(this, roundId);
                if (_finished.TryGetValue(roundId, out var kept) && kept.Until > DateTime.UtcNow) feed.Preload(kept.Games, kept.Pgn);
                _feeds[roundId] = feed;
            }
            if (finished) feed.MarkFinished();
            sub = feed.Add(wantsEval, only);
            sub.InitVisible(visible);
        }
        sub.AfterAdd();
        return sub;
    }

    /// <summary>Testhaken: läuft, nachdem der Leerlauf-Timer abgelaufen ist und BEVOR geschlossen wird (dort lag früher das
    /// Fenster, in dem ein neuer Zuschauer an den sterbenden Feed geriet).</summary>
    internal Func<Task>? BeforeIdleClose { get; set; }

    /// <summary>Leerlauf abgelaufen: atomar unter Hub- und Feed-Lock prüfen, ob noch niemand schaut, dann Feed schließen und
    /// aus der Liste nehmen. Kam inzwischen ein Zuschauer (oder ein neuerer Timer), bleibt alles, wie es ist.</summary>
    private void TryCloseIdle(Feed feed, CancellationTokenSource idle)
    {
        lock (_lock)
        {
            if (!feed.CloseIfIdle(idle)) return;
            if (_feeds.TryGetValue(feed.RoundId, out var f) && ReferenceEquals(f, feed)) _feeds.Remove(feed.RoundId);
            if (feed.IsFinished) _finished[feed.RoundId] = (feed.Games(), feed.Pgns(), DateTime.UtcNow + _options.FinishedKeep);
            foreach (var k in _finished.Where(x => x.Value.Until <= DateTime.UtcNow).Select(x => x.Key).ToList()) _finished.Remove(k);
        }
    }

    public async ValueTask DisposeAsync()
    {
        await _shutdown.CancelAsync();
        List<Feed> feeds;
        lock (_lock) feeds = _feeds.Values.ToList();
        foreach (var f in feeds) f.Stop();
        _shutdown.Dispose();
    }

    /// <summary>Ein Zuschauer: Ereignisse lesen, Engine-Balken umschalten, abmelden.</summary>
    public sealed class RoundSubscription : IAsyncDisposable
    {
        private readonly Feed _feed;
        internal readonly Channel<LiveEvent> Channel;
        internal volatile bool WantsEval;
        /// <summary>Nur diese Partien (<c>null</c> = alle).</summary>
        internal readonly IReadOnlySet<string>? Only;
        private int _disposed;

        internal RoundSubscription(Feed feed, bool wantsEval, int queueLimit, IReadOnlySet<string>? only = null)
        {
            _feed = feed;
            WantsEval = wantsEval;
            Only = only;
            Channel = System.Threading.Channels.Channel.CreateBounded<LiveEvent>(new BoundedChannelOptions(queueLimit)
            {
                FullMode = BoundedChannelFullMode.DropOldest, SingleReader = true,
            });
        }

        public ChannelReader<LiveEvent> Events => Channel.Reader;

        internal bool Accepts(string gameId) => Only is null || Only.Contains(gameId);

        /// <summary>Bretter, die dieser Zuschauer gerade SIEHT (Filter der Ansicht, 1.027.0); <c>null</c> = alle zugestellten.</summary>
        private volatile IReadOnlySet<string>? _evalOnly;

        /// <summary>Will dieser Zuschauer für diese Partie den Balken (an, zugestellt, sichtbar)?</summary>
        internal bool WantsEvalFor(string gameId) => WantsEval && Accepts(gameId) && (_evalOnly is not { } v || v.Contains(gameId));

        internal void InitVisible(IReadOnlySet<string>? gameIds) => _evalOnly = gameIds;

        /// <summary>Sichtbare Bretter setzen (Mannschaft/Spieler/hinzugefügte); neu sichtbare werden bewertet.</summary>
        public void SetVisible(IReadOnlySet<string>? gameIds)
        {
            _evalOnly = gameIds;
            if (WantsEval) _feed.QueueAllEvals();
        }

        /// <summary>Ereignis zustellen — gefiltert auf <see cref="Only"/>.</summary>
        internal void Deliver(LiveEvent e)
        {
            switch (e)
            {
                case LiveGameChanged c when !Accepts(c.Game.Id): return;
                case LiveSnapshot s when Only is not null: e = s with { Games = s.Games.Where(g => Only.Contains(g.Id)).ToList() }; break;
            }
            Channel.Writer.TryWrite(e);
        }

        /// <summary>Nach dem Anmelden außerhalb der Locks: offene Bewertungen anstoßen.</summary>
        internal void AfterAdd()
        {
            if (WantsEval) _feed.QueueAllEvals();
        }

        /// <summary>Engine-Balken dieses Zuschauers an/aus.</summary>
        public void SetEval(bool on)
        {
            WantsEval = on;
            if (on) _feed.QueueAllEvals();
        }

        public ValueTask DisposeAsync()
        {
            if (Interlocked.Exchange(ref _disposed, 1) == 0) _feed.Remove(this);
            return ValueTask.CompletedTask;
        }
    }

    /// <summary>Eine Runde: Partien, Zuschauer, Strom-Schleife, Bewertungs-Schleife.</summary>
    internal sealed class Feed
    {
        private readonly BroadcastLiveHub _hub;
        private readonly Lock _lock = new();
        private readonly Dictionary<string, LiveGame> _games = new(StringComparer.Ordinal);
        /// <summary>Rohes PGN je Partie (zuletzt übertragen) — „Analysieren“ hebt es samt Zügen und Uhren aufs Analysebrett.</summary>
        private readonly Dictionary<string, string> _pgn = new(StringComparer.Ordinal);
        private readonly List<RoundSubscription> _subs = [];
        private readonly Channel<string> _evalQueue = Channel.CreateUnbounded<string>(new UnboundedChannelOptions { SingleReader = true });
        private readonly HashSet<string> _evalQueued = new(StringComparer.Ordinal);
        private CancellationTokenSource? _run;
        private CancellationTokenSource? _idle;
        private bool _loaded;
        private bool _lichessFinished;
        private string _state = "connecting";
        private bool _evalLoopStarted;
        private bool _closed;
        /// <summary>Laufnummer für <see cref="LiveGame.Seen"/> (je empfangener Partie hochgezählt).</summary>
        private long _seq;
        /// <summary>Weckt den Abgleich vorzeitig (Neuverbindung des Stroms).</summary>
        private readonly SemaphoreSlim _resyncNow = new(0, 1);
        private DateTime _lastResync = DateTime.MinValue;

        public Feed(BroadcastLiveHub hub, string roundId)
        {
            _hub = hub;
            RoundId = roundId;
        }

        /// <summary>Die Quelle meldet die Runde fertig: es kommt nichts mehr nach.</summary>
        public void MarkFinished()
        {
            lock (_lock) _lichessFinished = true;
        }

        /// <summary>Endstand da UND von der Quelle bestätigt — kein Abruf, kein Strom mehr.</summary>
        private bool IsClosedBySource { get { lock (_lock) return _lichessFinished && _state == "finished"; } }

        public string RoundId { get; }
        public bool IsFinished { get { lock (_lock) return _state == "finished"; } }
        public int ViewerCount { get { lock (_lock) return _subs.Count; } }

        /// <summary>Vereinigung der Partiefilter aller Zuschauer; <c>null</c>, sobald einer die ganze Runde sieht.</summary>
        public IReadOnlySet<string>? WantedGames()
        {
            lock (_lock)
            {
                var set = new HashSet<string>(StringComparer.Ordinal);
                foreach (var s in _subs)
                {
                    if (s.Only is null) return null;
                    set.UnionWith(s.Only);
                }
                return set;
            }
        }
        /// <summary>Geschlossen (Leerlauf) — nimmt keine Zuschauer mehr an; <see cref="Subscribe"/> legt dann einen neuen an.</summary>
        public bool IsClosed { get { lock (_lock) return _closed; } }
        /// <summary>Vollstand schon geladen (vorher gäbe <see cref="Games"/> eine halbe Runde).</summary>
        public bool IsLoaded { get { lock (_lock) return _loaded; } }

        public List<LiveGame> Games()
        {
            lock (_lock) return _games.Values.ToList();
        }

        public string? PgnOf(string gameId)
        {
            lock (_lock) return _pgn.GetValueOrDefault(gameId);
        }

        public Dictionary<string, string> Pgns()
        {
            lock (_lock) return new Dictionary<string, string>(_pgn, StringComparer.Ordinal);
        }

        public void Preload(List<LiveGame> games, Dictionary<string, string> pgn)
        {
            lock (_lock)
            {
                foreach (var g in games)
                {
                    _games[g.Id] = g;
                    _seq = Math.Max(_seq, g.Seen);                         // der nächste Vollabzug zählt weiter und ersetzt Fehlendes
                }
                foreach (var (id, text) in pgn) _pgn[id] = text;
                _loaded = true;
                _state = "finished";
            }
        }

        public RoundSubscription Add(bool wantsEval, IReadOnlySet<string>? only = null)
        {
            var sub = new RoundSubscription(this, wantsEval, _hub._options.QueueLimit, only);
            lock (_lock)
            {
                if (_closed) throw new InvalidOperationException("Feed ist geschlossen");   // kann unter dem Hub-Lock nicht passieren
                _subs.Add(sub);
                _idle?.Cancel();
                _idle = null;
                sub.Deliver(_loaded ? new LiveSnapshot(_games.Values.ToList(), _state) : new LiveStateChanged(_state));
                if (_run is null && !IsClosedBySource)
                {
                    _run = CancellationTokenSource.CreateLinkedTokenSource(_hub._shutdown.Token);
                    var token = _run.Token;
                    _ = Task.Run(() => RunAsync(token), CancellationToken.None);
                }
            }
            return sub;
        }

        public void Remove(RoundSubscription sub)
        {
            lock (_lock)
            {
                _subs.Remove(sub);
                sub.Channel.Writer.TryComplete();
                if (_subs.Count > 0) return;
                _idle?.Cancel();
                var idle = _idle = CancellationTokenSource.CreateLinkedTokenSource(_hub._shutdown.Token);
                _ = IdleAsync(idle);
            }
        }

        private async Task IdleAsync(CancellationTokenSource idle)
        {
            try { await Task.Delay(_hub._options.IdleClose, idle.Token); }
            catch (OperationCanceledException) { return; }
            if (_hub.BeforeIdleClose is { } hook) await hook();
            _hub.TryCloseIdle(this, idle);
        }

        /// <summary>Schließen, falls noch leer und dieser Timer der aktuelle ist (Aufrufer hält den Hub-Lock). → geschlossen?</summary>
        public bool CloseIfIdle(CancellationTokenSource idle)
        {
            lock (_lock)
            {
                if (_closed || _subs.Count > 0 || !ReferenceEquals(_idle, idle)) return false;
                _closed = true;
                _run?.Cancel();
                _run = null;
                _evalQueue.Writer.TryComplete();
                return true;
            }
        }

        public void Stop()
        {
            lock (_lock)
            {
                _run?.Cancel();
                foreach (var s in _subs) s.Channel.Writer.TryComplete();
            }
        }

        private void Broadcast(LiveEvent e)
        {
            lock (_lock)
                foreach (var s in _subs) s.Deliver(e);
        }

        private void SetState(string state)
        {
            lock (_lock)
            {
                if (_state == state) return;
                _state = state;
            }
            Broadcast(new LiveStateChanged(state));
        }

        private bool AllFinished()
        {
            lock (_lock) return _games.Count > 0 && _games.Values.All(g => g.Finished);
        }

        /// <summary>Partie übernehmen; → geändert? Eine schon geholte Cloud-Bewertung bleibt bei gleicher Stellung stehen. Auch eine
        /// unveränderte Wiederholung zählt als „gesehen“ (<see cref="LiveGame.Seen"/>).</summary>
        private LiveGame? Apply(string pgn) => Apply(LiveGameParser.Parse(pgn), pgn);

        private LiveGame? Apply(LiveGame? g, string pgn)
        {
            if (g is null) return null;
            lock (_lock)
            {
                _pgn[g.Id] = pgn;
                g = g with { Seen = ++_seq };
                if (_games.TryGetValue(g.Id, out var old))
                {
                    if (old.Hash == g.Hash)
                    {
                        _games[g.Id] = old with { Seen = g.Seen };
                        return null;
                    }
                    if (g.Eval is null && old.Eval is { Source: "cloud" or "engine" } && old.Fen == g.Fen) g = g with { Eval = old.Eval };
                }
                _games[g.Id] = g;
            }
            return g;
        }

        /// <summary>Laufnummer jetzt — vor einem Export-Abruf merken: was danach aus dem Strom kam, ist nie „verschwunden“.</summary>
        internal long Mark()
        {
            lock (_lock) return _seq;
        }

        /// <summary>
        /// Vollabzug übernehmen und den Bestand dabei ERSETZEN: alle Partien des Exports übernehmen, jede andere, die seit
        /// <paramref name="mark"/> nicht mehr gesehen wurde, entfernen. Ein leerer Export (Runde noch ohne Partien, Lichess-Störung)
        /// entfernt nichts. → (geänderte Partien, ob etwas entfernt wurde).
        /// </summary>
        internal (List<LiveGame> Changed, List<string> Removed) Replace(string pgn, long mark)
        {
            var splitter = new BroadcastPgnSplitter();
            var changed = new List<LiveGame>();
            var ids = new HashSet<string>(StringComparer.Ordinal);
            foreach (var block in splitter.Feed(pgn).Concat(splitter.Flush()))
            {
                var parsed = LiveGameParser.Parse(block);
                if (parsed is null) continue;
                ids.Add(parsed.Id);
                if (Apply(parsed, block) is { } g) changed.Add(g);
            }
            var removed = new List<string>();
            if (ids.Count == 0) return (changed, removed);
            lock (_lock)
            {
                foreach (var (id, g) in _games)
                    if (!ids.Contains(id) && g.Seen <= mark) removed.Add(id);
                foreach (var id in removed)
                {
                    _games.Remove(id);
                    _pgn.Remove(id);
                }
            }
            return (changed, removed);
        }

        /// <summary>Abgleich mit dem Runden-Export während des Stroms: Verschwundenes raus (neuer Vollstand an alle), Geändertes als
        /// Einzelereignis.</summary>
        private async Task ResyncAsync(CancellationToken ct)
        {
            var mark = Mark();
            var pgn = await _hub._source.GetRoundPgnAsync(RoundId, ct);
            lock (_lock) _lastResync = DateTime.UtcNow;
            if (pgn is null) return;
            var (changed, removed) = Replace(pgn, mark);
            if (removed.Count > 0)
            {
                _hub._logger.LogInformation("Live-Bretter: Runde {Round} — {Count} Partie(n) nicht mehr bei Lichess, entfernt ({Ids})",
                    RoundId, removed.Count, string.Join(",", removed.Take(20)));
                List<LiveGame> games;
                string state;
                lock (_lock) { games = _games.Values.ToList(); state = _state; }
                Broadcast(new LiveSnapshot(games, state));
                QueueAllEvals();
                return;
            }
            foreach (var g in changed) Changed(g);
        }

        /// <summary>Neuverbindung: Abgleich vorziehen.</summary>
        private void RequestResync()
        {
            if (_resyncNow.CurrentCount == 0) try { _resyncNow.Release(); } catch (SemaphoreFullException) { }
        }

        private async Task ResyncLoopAsync(CancellationToken ct)
        {
            var o = _hub._options;
            while (!ct.IsCancellationRequested)
            {
                try
                {
                    await _resyncNow.WaitAsync(o.ResyncEvery, ct);
                    TimeSpan wait;
                    lock (_lock) wait = _lastResync + o.ResyncMinGap - DateTime.UtcNow;
                    if (wait > TimeSpan.Zero) await Task.Delay(wait, ct);
                    await ResyncAsync(ct);
                }
                catch (OperationCanceledException) when (ct.IsCancellationRequested) { return; }
                catch (LichessRateLimitedException) { lock (_lock) _lastResync = DateTime.UtcNow; }
                catch (Exception e)
                {
                    lock (_lock) _lastResync = DateTime.UtcNow;
                    var expected = e is HttpRequestException or IOException or TaskCanceledException;
                    _hub._logger.Log(expected ? LogLevel.Information : LogLevel.Warning, expected ? null : e,
                        "Live-Bretter: Abgleich der Runde {Round} fehlgeschlagen ({Error})", RoundId, e.Message);
                }
            }
        }

        /// <summary>Laden → Strom, bis der letzte Zuschauer weg ist oder die Quelle die Runde fertig meldet. Ein unerwarteter Fehler
        /// beendet den Lauf nicht: wachsende Pause, dann von vorn (die Zuschauer behalten ihre Verbindung).</summary>
        private async Task RunAsync(CancellationToken ct)
        {
            var o = _hub._options;
            var backoff = o.ReconnectMin;
            var looked = false;                                            // Vorgeladenes gleich einmal nachsehen
            while (!ct.IsCancellationRequested)
            {
                var started = DateTime.UtcNow;
                try
                {
                    if (looked && IsClosedBySource) return;
                    if (looked && IsFinished) await Task.Delay(o.FinishedRecheck, ct);
                    await LoadAsync(ct);
                    looked = true;
                    if (IsClosedBySource) return;
                    if (!IsFinished) await StreamWithResyncAsync(ct);
                }
                catch (OperationCanceledException) when (ct.IsCancellationRequested) { return; }   // letzter Zuschauer weg / Herunterfahren
                catch (Exception e)
                {
                    _hub._logger.LogWarning(e, "Live-Bretter: Runde {Round} abgebrochen — neuer Versuch", RoundId);
                    if (!IsFinished) SetState("reconnecting");
                    if (DateTime.UtcNow - started > o.ReconnectMax) backoff = o.ReconnectMin;
                    try { await Task.Delay(backoff, ct); }
                    catch (OperationCanceledException) { return; }
                    backoff = Next(backoff);
                }
            }
        }

        /// <summary>Vollstand laden (Netzfehler: neue Versuche) und als Vollstand an alle geben — nach dem ersten Mal nur, wenn sich
        /// etwas geändert hat.</summary>
        private async Task LoadAsync(CancellationToken ct)
        {
            var o = _hub._options;
            var backoff = o.ReconnectMin;
            while (true)
            {
                try
                {
                    var mark = Mark();
                    var pgn = await _hub._source.GetRoundPgnAsync(RoundId, ct) ?? "";
                    var (changed, removed) = Replace(pgn, mark);
                    List<LiveGame> games;
                    string state;
                    lock (_lock)
                    {
                        state = _lichessFinished || AllFinished() ? "finished" : "live";
                        var same = _loaded && _state == state && changed.Count == 0 && removed.Count == 0;
                        _loaded = true;
                        _lastResync = DateTime.UtcNow;
                        _state = state;
                        if (same) return;
                        games = _games.Values.ToList();
                    }
                    Broadcast(new LiveSnapshot(games, state));
                    QueueAllEvals();
                    return;
                }
                catch (LichessRateLimitedException) { await Task.Delay(o.RateLimitPause, ct); }
                catch (Exception e) when (e is HttpRequestException or IOException or TaskCanceledException && !ct.IsCancellationRequested)
                {
                    _hub._logger.LogInformation("Live-Bretter: Runde {Round} nicht geladen ({Error}) — neuer Versuch", RoundId, e.Message);
                    await Task.Delay(backoff, ct);
                    backoff = Next(backoff);
                }
            }
        }

        /// <summary>Strom — daneben der Abgleich mit dem Export (endet mit dem Strom).</summary>
        private async Task StreamWithResyncAsync(CancellationToken ct)
        {
            using var resyncStop = CancellationTokenSource.CreateLinkedTokenSource(ct);
            var resync = ResyncLoopAsync(resyncStop.Token);
            try
            {
                await StreamLoopAsync(ct);
            }
            finally
            {
                await resyncStop.CancelAsync();
                try { await resync; } catch (OperationCanceledException) { }
            }
        }

        /// <summary>Der Strom mit Neuverbindung; endet bei fertiger Runde oder Abbruch. Jede Neuverbindung zieht den Abgleich vor.</summary>
        private async Task StreamLoopAsync(CancellationToken ct)
        {
            var o = _hub._options;
            var backoff = o.ReconnectMin;
            var first = true;
            while (!ct.IsCancellationRequested)
            {
                if (!first) RequestResync();
                first = false;
                var gotData = false;
                using var stall = CancellationTokenSource.CreateLinkedTokenSource(ct);
                stall.CancelAfter(o.StallTimeout);
                try
                {
                    var splitter = new BroadcastPgnSplitter();
                    await foreach (var chunk in _hub._source.StreamRoundAsync(RoundId, stall.Token))
                    {
                        stall.CancelAfter(o.StallTimeout);                 // Lebenszeichen: Wächter neu stellen
                        if (!gotData) { gotData = true; SetState("live"); }
                        foreach (var pgn in splitter.Feed(chunk)) Changed(Apply(pgn));
                    }
                    foreach (var pgn in splitter.Flush()) Changed(Apply(pgn));
                }
                catch (OperationCanceledException) when (!ct.IsCancellationRequested && stall.IsCancellationRequested)
                {
                    _hub._logger.LogInformation("Live-Bretter: Strom der Runde {Round} {Minutes} min still — neu aufbauen", RoundId,
                        (int)o.StallTimeout.TotalMinutes);
                }
                catch (LichessRateLimitedException)
                {
                    SetState("reconnecting");
                    await Task.Delay(o.RateLimitPause, ct);
                    continue;
                }
                catch (Exception e) when (e is HttpRequestException or IOException or TaskCanceledException && !ct.IsCancellationRequested)
                {
                    _hub._logger.LogInformation("Live-Bretter: Strom der Runde {Round} unterbrochen ({Error})", RoundId, e.Message);
                }
                if (ct.IsCancellationRequested) break;
                if (AllFinished()) { SetState("finished"); return; }
                if (gotData) backoff = o.ReconnectMin;
                SetState("reconnecting");
                await Task.Delay(backoff, ct);
                backoff = Next(backoff);
            }
        }

        private TimeSpan Next(TimeSpan t) => TimeSpan.FromTicks(Math.Min(t.Ticks * 2, _hub._options.ReconnectMax.Ticks));

        private void Changed(LiveGame? g)
        {
            if (g is null) return;
            Broadcast(new LiveGameChanged(g));
            if (NeedsEval(g)) QueueEval(g.Id);
        }

        /// <summary>
        /// Braucht diese Stellung (noch) eine Bewertung? Ohne Bewertung immer; eine aus der Übertragung genügt; eine Cloud- oder
        /// Engine-Bewertung flacher als die Zieltiefe nur, solange die Engine-Schlange die Stellung nicht schon fertig gerechnet
        /// hat (1.027.0: Zwischenstände der Engine sind flacher, die Rechnung soll weiterlaufen bzw. neu starten).
        /// </summary>
        private bool NeedsEval(LiveGame g)
        {
            if (g.Eval is null) return true;
            if (g.Eval.Source == "broadcast" || _hub._engine is not { } q) return false;
            return (g.Eval.Depth ?? 0) < q.TargetDepth && !q.IsSettled(g.Fen);
        }

        /// <summary>Will ein Zuschauer den Balken — für diese Partie (<paramref name="gameId"/>) bzw. überhaupt?</summary>
        private bool AnyWantsEval(string? gameId = null)
        {
            lock (_lock) return _subs.Any(s => gameId is null ? s.WantsEval : s.WantsEvalFor(gameId));
        }

        public void QueueAllEvals()
        {
            if (!CanEval || !AnyWantsEval()) return;
            List<string> ids;
            lock (_lock) ids = _games.Values.Where(g => NeedsEval(g) && _subs.Any(s => s.WantsEvalFor(g.Id))).Select(g => g.Id).ToList();
            foreach (var id in ids) QueueEval(id);
        }

        private void QueueEval(string id)
        {
            if (!CanEval || !AnyWantsEval(id)) return;
            lock (_lock)
            {
                if (_closed || !_evalQueued.Add(id)) return;
                if (!_evalLoopStarted)
                {
                    _evalLoopStarted = true;
                    var token = _hub._shutdown.Token;
                    _ = Task.Run(() => EvalLoopAsync(token), CancellationToken.None);
                }
            }
            _evalQueue.Writer.TryWrite(id);
        }

        /// <summary>Matt oder Patt: kein Zug mehr, also auch keine Bewertung (Cloud und Engine liefern dafür keine Linie).</summary>
        private static bool IsFinalPosition(string fen) => TacticsBoard.TryParse(fen) is { } b && b.LegalMoves().Count == 0;

        private bool CanEval => _hub._cloud is not null || _hub._engine is not null;

        /// <summary>Wird diese Stellung noch gebraucht? Zuschauer mit Balken da, Feed offen, Partie steht noch dort, ohne Bewertung.</summary>
        private bool StillWanted(string id, string fen)
        {
            lock (_lock)
                return !_closed && _subs.Any(s => s.WantsEvalFor(id))
                       && _games.TryGetValue(id, out var g) && g.Fen == fen && g.Eval?.Source != "broadcast";
        }

        private void ApplyEval(string id, string fen, LiveEval ev)
        {
            // „Nur ein Zug“ (1.033.0) EINMAL hier für Cloud und Engine (auch Treffer aus dem Cache), der Browser zeigt nur das Feld.
            ev = LiveOnlyMove.Mark(ev, FenFields.WhiteToMove(fen), _hub._onlyMove);
            LiveGame? updated = null;
            lock (_lock)
            {
                // Tiefer ersetzt flacher (Zwischenstände der Engine, 1.027.0); eine Bewertung aus der Übertragung bleibt.
                if (_games.TryGetValue(id, out var now) && now.Fen == fen
                    && (now.Eval is null || now.Eval.Source != "broadcast" && (ev.Depth ?? 0) > (now.Eval.Depth ?? 0)))
                    _games[id] = updated = now with { Eval = ev };
            }
            if (updated is not null) Broadcast(new LiveGameChanged(updated));
        }

        /// <summary>Eine Bewertung nach der anderen (die Drossel sitzt in <see cref="LichessCloudEval"/>); hört auf zu fragen,
        /// sobald niemand mehr den Balken an hat — offene Wünsche fallen dann weg.</summary>
        private async Task EvalLoopAsync(CancellationToken ct)
        {
            try
            {
                await foreach (var id in _evalQueue.Reader.ReadAllAsync(ct))
                {
                    lock (_lock) _evalQueued.Remove(id);
                    if (!AnyWantsEval(id) || ViewerCount == 0) continue;
                    LiveGame? g;
                    lock (_lock) _games.TryGetValue(id, out g);
                    if (g is null || !NeedsEval(g) || IsFinalPosition(g.Fen)) continue;
                    var ev = g.Eval is null && _hub._cloud is not null ? await _hub._cloud.GetAsync(g.Fen, ct) : null;
                    if (ev is not null) ApplyEval(id, g.Fen, ev);
                    // Cloud mindestens so tief wie die Zieltiefe genügt; sonst (bei Mittelspielstellungen der Normalfall) die
                    // Hintergrund-Engines — über die EINE globale Schlange (je Brett nur die neueste Stellung, parallel auf den
                    // freien Engines, Zwischenstände laufend).
                    if (_hub._engine is null || (ev?.Depth ?? 0) >= _hub._engine.TargetDepth) continue;
                    var gameId = id;
                    _hub._engine?.Enqueue($"{RoundId}/{gameId}", g.Fen, fen => StillWanted(gameId, fen), (fen, e) => ApplyEval(gameId, fen, e));
                }
            }
            catch (OperationCanceledException) { /* Herunterfahren */ }
        }
    }
}
