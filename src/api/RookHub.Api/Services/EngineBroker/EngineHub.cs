using System.Collections.Concurrent;
using System.Text.Json.Nodes;
using System.Threading.Channels;

namespace RookHub.Api.Services.EngineBroker;

/// <summary>
/// Ein Analyse-Auftrag auf dem Weg vom Anfragenden (Analysebrett-Proxy, Auftrags-Worker) zum Provider
/// und zurück. Wartet in der Schlange seines Selectors, bis ein Provider ihn abholt, dann in
/// <see cref="EngineHub"/>s „laufend"-Tabelle, bis der Upload beginnt.
/// </summary>
public sealed class PendingJob
{
    /// <summary>Wie viele fertige Zeilen zwischen Upload und Anfragendem liegen dürfen, bevor der Upload
    /// wartet (Rückstau bis zum Provider — lila-engine nimmt 1).</summary>
    public const int LineBuffer = 64;

    private readonly CancellationTokenSource _requesterGone = new();
    private int _cancelled;

    public PendingJob(string selector, string engineId, JsonObject engineJson, EngineWork work, string rootFen)
    {
        Selector = selector;
        EngineId = engineId;
        EngineJson = engineJson;
        Work = work;
        RootFen = rootFen;
        Lines = Channel.CreateBounded<string>(new BoundedChannelOptions(LineBuffer)
        {
            SingleReader = true,
            SingleWriter = true,
            FullMode = BoundedChannelFullMode.Wait,
        });
    }

    public string Selector { get; }
    public string EngineId { get; }
    /// <summary>Das <c>engine</c>-Objekt der Abhol-Antwort (Lichess-Form, mit clientSecret).</summary>
    public JsonObject EngineJson { get; }
    public EngineWork Work { get; }
    /// <summary>Stellung nach <c>initialFen</c> + <c>moves</c> — dort werden die Varianten nachgespielt.</summary>
    public string RootFen { get; }

    /// <summary>Vergeben beim Abholen (16 Zeichen).</summary>
    public string? Id { get; internal set; }
    public DateTime? AcquiredAt { get; internal set; }

    /// <summary>Fertige ndjson-Zeilen (mit <c>\n</c>) für den Anfragenden.</summary>
    public Channel<string> Lines { get; }

    /// <summary>Gesetzt, sobald der Provider mit dem Upload beginnt — der Anfragende wartet darauf höchstens
    /// <see cref="LocalBrokerOptions.ProviderTimeout"/>.</summary>
    public TaskCompletionSource Accepted { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

    /// <summary>Der Anfragende ist weg (Stellungswechsel, Pause, Timeout) — der Upload endet sofort mit 200.</summary>
    public CancellationToken RequesterGone => _requesterGone.Token;

    /// <summary>lila-engine <c>is_valid</c>: ein Auftrag, dessen Anfragender weg ist, wird beim Abholen übersprungen.</summary>
    public bool IsValid => !_requesterGone.IsCancellationRequested;

    private readonly CancellationTokenSource _providerDropped = new();

    /// <summary>Dem Provider ist der Auftrag entzogen (<see cref="EngineTokenRevocation"/>): ein laufender Upload endet mit dem
    /// letzten Stand, wie bei einer abgerissenen Verbindung.</summary>
    public CancellationToken ProviderDropped => _providerDropped.Token;

    /// <summary>Den Auftrag seinem Provider entziehen: wer auf den Beginn wartet, bekommt sofort „nicht erreichbar“, ein laufender
    /// Upload endet mit seinem letzten Stand — der Auftrags-Dienst gibt ihn dann weiter.</summary>
    public void DropProvider()
    {
        _providerDropped.Cancel();
        Accepted.TrySetCanceled();
    }

    public void CancelRequester()
    {
        if (Interlocked.Exchange(ref _cancelled, 1) == 1) return;
        try { _requesterGone.Cancel(); }
        catch (ObjectDisposedException) { }
        Lines.Writer.TryComplete();
    }
}

/// <summary>
/// Die Vermittlung des eigenen Brokers (Singleton, im Speicher — wie <c>hub.rs</c> + <c>ongoing.rs</c> von
/// lila-engine): je Provider-Selector eine Warteschlange, aus der der Long-Poll des Providers
/// (<c>POST /api/external-engine/work</c>) den ältesten GÜLTIGEN Auftrag holt, und die Tabelle der abgeholten
/// Aufträge, deren Upload noch nicht begonnen hat.
///
/// <para><b>Warum im Speicher:</b> der einzige Anfragende ist diese API selbst (in-Prozess), ein Auftrag
/// lebt Sekunden bis Minuten und ist ohne den wartenden Anfragenden wertlos. Eine zweite API-Instanz gegen
/// dieselbe Datenbank ist ohnehin ausgeschlossen (sie stritte mit dem Auftrags-Worker um die Engines).</para>
///
/// <para><b>Wartende Provider bekommen einen Auftrag DIREKT übergeben</b> (kein Umweg über die Schlange):
/// sonst läge er bis zum nächsten Weckruf herum. Eine Schlange wird nur entfernt, wenn sie leer ist UND
/// niemand wartet — unter ihrem eigenen Schloss und mit Marke, damit ein gleichzeitiges Einreihen nicht in
/// einer verwaisten Schlange landet.</para>
/// </summary>
public sealed class EngineHub : IDisposable
{
    private sealed class SelectorQueue
    {
        public readonly LinkedList<PendingJob> Items = new();
        public readonly LinkedList<TaskCompletionSource<PendingJob>> Waiters = new();
        public bool Removed;
    }

    private readonly ConcurrentDictionary<string, SelectorQueue> _queues = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, PendingJob> _ongoing = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<PendingJob, byte> _running = new();
    private readonly ConcurrentDictionary<string, int> _uploads = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, DateTime> _pickups = new(StringComparer.Ordinal);
    private readonly LocalBrokerOptions _options;
    private readonly Func<DateTime> _now;
    private readonly Timer? _sweeper;

    public EngineHub(LocalBrokerOptions options) : this(options, () => DateTime.UtcNow, startSweeper: true) { }

    public EngineHub(LocalBrokerOptions options, Func<DateTime> now, bool startSweeper)
    {
        _options = options;
        _now = now;
        if (startSweeper)
            _sweeper = new Timer(_ => Sweep(), null, TimeSpan.FromSeconds(31), TimeSpan.FromSeconds(31));
    }

    /// <summary>So lange gilt ein Provider nach dem Abholen als beschäftigt, auch wenn der Anfragende längst aufgegeben hat:
    /// während die Engine lädt, fragt er nicht nach Arbeit (siehe <see cref="HasProviderContact"/>).</summary>
    public static readonly TimeSpan EngineStartGrace = TimeSpan.FromMinutes(5);

    public BrokerStats Stats { get; } = new();

    /// <summary>Einreihen. <c>false</c> = Schlange des Selectors voll (→ 503 an den Anfragenden).</summary>
    public bool Submit(PendingJob job)
    {
        while (true)
        {
            var q = _queues.GetOrAdd(job.Selector, _ => new SelectorQueue());
            lock (q)
            {
                if (q.Removed) continue;
                while (q.Waiters.First is { } waiter)
                {
                    q.Waiters.RemoveFirst();
                    if (waiter.Value.TrySetResult(job)) return true;
                }
                PruneInvalid(q);
                if (q.Items.Count >= _options.MaxQueuedPerEngine) return false;
                q.Items.AddLast(job);
                return true;
            }
        }
    }

    /// <summary>Long-Poll des Providers: ältester gültiger Auftrag des Selectors, sonst nach
    /// <paramref name="wait"/> <c>null</c>. Ein abgeholter Auftrag bekommt seine Kennung und steht bis zum
    /// Upload in der „laufend"-Tabelle.</summary>
    public async Task<PendingJob?> AcquireAsync(string selector, TimeSpan wait, CancellationToken ct)
    {
        _pickups.TryRemove(selector, out var _);   // er fragt wieder: mit dem vorigen Auftrag ist er fertig
        SelectorQueue q;
        TaskCompletionSource<PendingJob> waiter;
        while (true)
        {
            q = _queues.GetOrAdd(selector, _ => new SelectorQueue());
            lock (q)
            {
                if (q.Removed) continue;
                while (q.Items.First is { } node)
                {
                    q.Items.RemoveFirst();
                    if (node.Value.IsValid) return Claim(node.Value);
                }
                waiter = new TaskCompletionSource<PendingJob>(TaskCreationOptions.RunContinuationsAsynchronously);
                q.Waiters.AddLast(waiter);
                break;
            }
        }

        try
        {
            var job = await waiter.Task.WaitAsync(wait, ct);
            return Claim(job);
        }
        catch (Exception ex) when (ex is TimeoutException or OperationCanceledException)
        {
            PendingJob? handedOver = null;
            lock (q)
            {
                // Zwischen Ablauf und Schloss kann ein Auftrag übergeben worden sein — er darf nicht verloren gehen.
                if (!q.Waiters.Remove(waiter) && waiter.Task.IsCompletedSuccessfully) handedOver = waiter.Task.Result;
                if (handedOver is not null && ct.IsCancellationRequested)
                {
                    // Der Provider ist weg: zurück an den Anfang der Schlange statt verfallen lassen.
                    if (handedOver.IsValid) q.Items.AddFirst(handedOver);
                    handedOver = null;
                }
                RemoveIfIdle(selector, q);
            }
            if (handedOver is not null) return Claim(handedOver);
            if (ex is OperationCanceledException) throw;
            return null;
        }
    }

    /// <summary>Upload beginnt: den abgeholten Auftrag aus der Tabelle nehmen (genau einmal).</summary>
    public PendingJob? TakeOngoing(string jobId)
    {
        if (!_ongoing.TryRemove(jobId, out var job)) return null;
        // Nur den eigenen Stempel: ein zweiter Provider desselben Selectors kann inzwischen abgeholt haben.
        if (job.AcquiredAt is { } at) _pickups.TryRemove(new KeyValuePair<string, DateTime>(job.Selector, at));
        return job;
    }

    /// <summary>Ein Upload dieses Selectors läuft, bis das Ergebnis freigegeben wird (siehe <see cref="HasProviderContact"/>).</summary>
    public IDisposable TrackUpload(string selector)
    {
        _uploads.AddOrUpdate(selector, 1, (_, n) => n + 1);
        return new UploadLease(this, selector);
    }

    /// <summary>Wie <see cref="TrackUpload(string)"/>, dazu ist der Auftrag selbst erreichbar (<see cref="DropEngines"/>).</summary>
    public IDisposable TrackUpload(PendingJob job)
    {
        _running[job] = 0;
        return new RunningLease(this, job, TrackUpload(job.Selector));
    }

    /// <summary>Alle Aufträge dieser Engines ihrem Provider entziehen: wartende, abgeholte und laufende. → Zahl.</summary>
    public int DropEngines(IReadOnlyCollection<string> engineIds)
    {
        var jobs = new HashSet<PendingJob>();
        foreach (var (_, q) in _queues)
            lock (q)
                foreach (var job in q.Items.Where(j => engineIds.Contains(j.EngineId)).ToList())
                {
                    q.Items.Remove(job);
                    jobs.Add(job);
                }
        foreach (var (id, job) in _ongoing)
            if (engineIds.Contains(job.EngineId) && _ongoing.TryRemove(new KeyValuePair<string, PendingJob>(id, job))) jobs.Add(job);
        jobs.UnionWith(_running.Keys.Where(j => engineIds.Contains(j.EngineId)));
        foreach (var job in jobs) job.DropProvider();
        return jobs.Count(j => j.IsValid);
    }

    private sealed class RunningLease(EngineHub hub, PendingJob job, IDisposable upload) : IDisposable
    {
        public void Dispose()
        {
            hub._running.TryRemove(job, out _);
            upload.Dispose();
        }
    }

    private sealed class UploadLease(EngineHub hub, string selector) : IDisposable
    {
        private int _done;
        public void Dispose()
        {
            if (Interlocked.Exchange(ref _done, 1) == 0) hub._uploads.AddOrUpdate(selector, 0, (_, n) => n - 1);
        }
    }

    /// <summary>Hat der Provider dieses Selectors GERADE mit uns zu tun: wartet er auf Arbeit, hat er einen Auftrag abgeholt
    /// (die Engine lädt vielleicht noch) oder schickt er Ergebnisse? Dann ist er nicht weg, auch wenn sein letzter Abruf
    /// länger her ist. Das Abholen zählt über einen eigenen Stempel (<see cref="EngineStartGrace"/>), nicht über die
    /// „laufend"-Tabelle: aus der nimmt <see cref="Sweep"/> den Auftrag, sobald der Anfragende aufgegeben hat.</summary>
    public bool HasProviderContact(string selector)
    {
        if (_uploads.TryGetValue(selector, out var running) && running > 0) return true;
        if (_pickups.TryGetValue(selector, out var pickedUp) && _now() - pickedUp <= EngineStartGrace) return true;
        if (!_queues.TryGetValue(selector, out var q)) return false;
        lock (q) return q.Waiters.Count > 0;
    }

    /// <summary>Aufräumen (alle 31 s): ungültige Aufträge aus den Schlangen, verfallene aus der
    /// „laufend"-Tabelle (abgeholt, aber kein Upload binnen <see cref="LocalBrokerOptions.OngoingExpiry"/>).</summary>
    public void Sweep()
    {
        var now = _now();
        foreach (var (selector, q) in _queues)
        {
            lock (q)
            {
                PruneInvalid(q);
                RemoveIfIdle(selector, q);
            }
        }
        foreach (var (id, job) in _ongoing)
        {
            if (!job.IsValid || (job.AcquiredAt is { } at && now - at > _options.OngoingExpiry))
            {
                if (_ongoing.TryRemove(new KeyValuePair<string, PendingJob>(id, job)))
                {
                    job.CancelRequester();
                    Stats.Note(job.EngineId, s => s.OngoingExpired++);
                }
            }
        }
    }

    /// <summary>Wartende Aufträge dieses Selectors (für Tests und Diagnose).</summary>
    public int QueuedCount(string selector)
    {
        if (!_queues.TryGetValue(selector, out var q)) return 0;
        lock (q) return q.Items.Count(j => j.IsValid);
    }

    public int OngoingCount => _ongoing.Count;

    /// <summary>Je Selector: wartende gültige Aufträge und gerade wartende Long-Polls (ein wartender Poll = der Provider
    /// ist da und hat nichts zu tun). Für die Admin-Seite „Engines".</summary>
    public IReadOnlyDictionary<string, (int Queued, int Polling)> QueueSnapshot()
    {
        var result = new Dictionary<string, (int, int)>(StringComparer.Ordinal);
        foreach (var (selector, q) in _queues)
            lock (q) result[selector] = (q.Items.Count(j => j.IsValid), q.Waiters.Count);
        return result;
    }

    private PendingJob Claim(PendingJob job)
    {
        job.Id = ProviderSecrets.NewJobId();
        var now = _now();
        job.AcquiredAt = now;
        _pickups[job.Selector] = now;
        _ongoing[job.Id] = job;
        return job;
    }

    private static void PruneInvalid(SelectorQueue q)
    {
        var node = q.Items.First;
        while (node is not null)
        {
            var next = node.Next;
            if (!node.Value.IsValid) q.Items.Remove(node);
            node = next;
        }
    }

    /// <summary>Unter dem Schloss von <paramref name="q"/> aufrufen.</summary>
    private void RemoveIfIdle(string selector, SelectorQueue q)
    {
        if (q.Items.Count > 0 || q.Waiters.Count > 0) return;
        q.Removed = true;
        _queues.TryRemove(new KeyValuePair<string, SelectorQueue>(selector, q));
    }

    public void Dispose() => _sweeper?.Dispose();
}

/// <summary>Zähler je Engine für das Protokoll (Aufträge, Uploads ohne bestmove, Provider-Timeouts, vom
/// Anfragenden abgebrochene Uploads, volle Schlangen, verfallene Abholungen).</summary>
public sealed class BrokerStats
{
    public sealed class EngineCounters
    {
        public long Jobs;
        public long Completed;
        public long WithoutBestmove;
        public long RequesterGone;
        public long ProviderGone;
        public long ProviderTimeouts;
        public long QueueFull;
        public long OngoingExpired;

        public override string ToString() =>
            $"jobs={Jobs} completed={Completed} noBestmove={WithoutBestmove} requesterGone={RequesterGone} "
            + $"providerGone={ProviderGone} providerTimeout={ProviderTimeouts} queueFull={QueueFull} expired={OngoingExpired}";
    }

    private readonly ConcurrentDictionary<string, EngineCounters> _byEngine = new(StringComparer.Ordinal);
    private long _version;

    public void Note(string engineId, Action<EngineCounters> change)
    {
        var c = _byEngine.GetOrAdd(engineId, _ => new EngineCounters());
        lock (c) change(c);
        Interlocked.Increment(ref _version);
    }

    public long Version => Interlocked.Read(ref _version);

    public IReadOnlyDictionary<string, string> Snapshot() =>
        _byEngine.ToDictionary(kv => kv.Key, kv => { lock (kv.Value) return kv.Value.ToString(); });

    public EngineCounters? For(string engineId) => _byEngine.TryGetValue(engineId, out var c) ? c : null;
}
