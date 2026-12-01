using System.Text;
using System.Text.Json;
using System.Threading.Channels;
using RookHub.Api.DTOs.Engines;

namespace RookHub.Api.Services.Engines.AnalysisRooms;

/// <summary>
/// Laufzeit der Analyseräume (Singleton, im Speicher — die API läuft als EINE Instanz, wie bei <c>LiveViewChanges</c>): je
/// offenem Raum eine Schleuse, durch die Operationen und Beitritte nacheinander gehen, die offenen Ströme, die letzten
/// <see cref="RingSize"/> Ereignisse zum Nachschicken beim Wiederverbinden, wer gerade da ist, und ein Zwischenspeicher der
/// Stellungen. Ein Raum lebt hier nur, solange ihn jemand benutzt (Zählung); danach bekommt ein Wiederverbinder den Vollstand.
/// </summary>
public sealed class AnalysisRoomHub
{
    /// <summary>So viele Ereignisse hält der Raum zum Nachschicken; eine größere Lücke = Vollstand.</summary>
    public const int RingSize = 256;
    /// <summary>Ströme je Raum (ein Vereinsabend mit 15 Kindern + Trainer passt weit hinein).</summary>
    public const int MaxConnectionsPerRoom = 60;
    /// <summary>Puffer je Strom; wer so weit zurückliegt, wird getrennt und verbindet mit Last-Event-ID neu.</summary>
    public const int SubscriberBuffer = 512;

    internal static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    private readonly Dictionary<string, Room> _rooms = new(StringComparer.Ordinal);

    /// <summary>Wie viele Räume gerade im Speicher sind (Tests, Diagnose).</summary>
    public int RoomCount { get { lock (_rooms) return _rooms.Count; } }

    public sealed class Participant
    {
        public required string Id { get; init; }
        public required string Name { get; set; }
        public bool User { get; set; }
        public int Connections { get; set; }
        /// <summary>Feste Farbe (Index in die Palette des Browsers, <see cref="RoomNotes.ColorOf"/>).</summary>
        public int Color { get; set; }
        public List<string> Cursor { get; set; } = [];
    }

    public sealed class Subscriber
    {
        internal Subscriber() { }
        internal readonly Channel<string> Channel = System.Threading.Channels.Channel.CreateBounded<string>(
            new BoundedChannelOptions(SubscriberBuffer) { SingleReader = true, FullMode = BoundedChannelFullMode.Wait });
        public ChannelReader<string> Frames => Channel.Reader;
        internal void Push(string frame)
        {
            if (!Channel.Writer.TryWrite(frame)) Channel.Writer.TryComplete();   // zu weit zurück → neu verbinden
        }
    }

    public sealed class Room
    {
        internal readonly SemaphoreSlim Gate = new(1, 1);
        internal int Refs;
        internal readonly LinkedList<(int V, string Frame)> Ring = new();
        internal readonly List<Subscriber> Subscribers = [];
        internal readonly Dictionary<string, Participant> People = new(StringComparer.Ordinal);
        /// <summary>Stellung je Weg (Schlüssel <see cref="RoomTree.Key"/>), gefüllt beim Ziehen.</summary>
        public Dictionary<string, string> Fens { get; } = new(StringComparer.Ordinal);
        /// <summary>Leiter laut letztem bekannten Stand (für die Teilnehmerliste).</summary>
        internal string? Leader;
    }

    /// <summary>Platz im Raum belegen (anlegen, falls nötig); Dispose gibt ihn frei.</summary>
    public Handle Acquire(string token)
    {
        lock (_rooms)
        {
            if (!_rooms.TryGetValue(token, out var r)) _rooms[token] = r = new Room();
            r.Refs++;
            return new Handle(this, token, r);
        }
    }

    private void Release(string token, Room r)
    {
        lock (_rooms)
        {
            if (--r.Refs > 0) return;
            _rooms.Remove(token);
        }
    }

    /// <summary>Raum, falls gerade im Speicher (für die Stelle eines Teilnehmers — dafür lohnt kein Anlegen).</summary>
    private Room? Peek(string token)
    {
        lock (_rooms) return _rooms.GetValueOrDefault(token);
    }

    public sealed class Handle : IDisposable
    {
        private readonly AnalysisRoomHub _hub;
        private readonly string _token;
        private int _done;
        public Room Room { get; }

        internal Handle(AnalysisRoomHub hub, string token, Room room) => (_hub, _token, Room) = (hub, token, room);

        /// <summary>Schleuse des Raums: Operationen und Beitritte nacheinander.</summary>
        public async Task<IDisposable> LockAsync(CancellationToken ct)
        {
            await Room.Gate.WaitAsync(ct);
            return new Unlock(Room.Gate);
        }

        public void Dispose()
        {
            if (Interlocked.Exchange(ref _done, 1) == 0) _hub.Release(_token, Room);
        }
    }

    private sealed class Unlock(SemaphoreSlim gate) : IDisposable
    {
        private int _done;
        public void Dispose()
        {
            if (Interlocked.Exchange(ref _done, 1) == 0) gate.Release();
        }
    }

    // ── Ereignisse ──────────────────────────────────────────────────────────────────────────────────────────────────

    public static string Frame(string evt, object data, int? id = null)
    {
        var sb = new StringBuilder();
        if (id is { } i) sb.Append("id: ").Append(i).Append('\n');
        sb.Append("event: ").Append(evt).Append('\n');
        sb.Append("data: ").Append(JsonSerializer.Serialize(data, Json)).Append("\n\n");
        return sb.ToString();
    }

    /// <summary>Nummeriertes Ereignis merken und an alle Ströme geben (unter der Schleuse aufrufen).</summary>
    public static void Publish(Room room, int version, string frame)
    {
        lock (room.Ring)
        {
            room.Ring.AddLast((version, frame));
            while (room.Ring.Count > RingSize) room.Ring.RemoveFirst();
        }
        Broadcast(room, frame);
    }

    private static void Broadcast(Room room, string frame)
    {
        lock (room.Subscribers) foreach (var s in room.Subscribers) s.Push(frame);
    }

    /// <summary>Ereignisse nach <paramref name="since"/> bis <paramref name="current"/>, falls der Ring sie lückenlos hat.</summary>
    public static List<string>? Replay(Room room, int since, int current)
    {
        if (since >= current) return since == current ? [] : null;
        lock (room.Ring)
        {
            var frames = new List<string>();
            var expect = since + 1;
            foreach (var (v, frame) in room.Ring)
            {
                if (v < expect) continue;
                if (v != expect) return null;
                frames.Add(frame);
                expect++;
            }
            return expect == current + 1 ? frames : null;
        }
    }

    // ── Teilnehmer ──────────────────────────────────────────────────────────────────────────────────────────────────

    public static int Connections(Room room)
    {
        lock (room.Subscribers) return room.Subscribers.Count;
    }

    /// <summary>Strom anmelden; die ersten Rahmen (Vollstand bzw. Nachschub) gehen VOR jedem späteren Ereignis hinein.</summary>
    public static Subscriber Subscribe(Room room, IEnumerable<string> first)
    {
        var s = new Subscriber();
        foreach (var f in first) s.Push(f);
        lock (room.Subscribers) room.Subscribers.Add(s);
        return s;
    }

    public static void Unsubscribe(Room room, Subscriber s)
    {
        lock (room.Subscribers) room.Subscribers.Remove(s);
        s.Channel.Writer.TryComplete();
    }

    public static void Join(Room room, string id, string name, bool user, string? leader, int color = 0)
    {
        lock (room.People)
        {
            room.Leader = leader;
            if (!room.People.TryGetValue(id, out var p)) room.People[id] = p = new Participant { Id = id, Name = name };
            p.Name = name;
            p.User = user;
            p.Color = color;
            p.Connections++;
        }
        Broadcast(room, PresenceFrame(room));
    }

    public static void Leave(Room room, string id)
    {
        lock (room.People)
        {
            if (!room.People.TryGetValue(id, out var p)) return;
            if (--p.Connections <= 0) room.People.Remove(id);
        }
        Broadcast(room, PresenceFrame(room));
    }

    /// <summary>Name eines anwesenden Teilnehmers (für „X hat gezogen“).</summary>
    public static string? NameOf(Room room, string? id)
    {
        if (id is null) return null;
        lock (room.People) return room.People.GetValueOrDefault(id)?.Name;
    }

    public static void SetLeader(Room room, string? leader)
    {
        lock (room.People) room.Leader = leader;
    }

    /// <summary>Stelle eines Teilnehmers (freier Modus) — nur, wenn er gerade da ist; geht als <c>cursor</c> an alle.</summary>
    public bool SetCursor(string token, string id, IReadOnlyList<string> path)
    {
        var room = Peek(token);
        if (room is null) return false;
        lock (room.People)
        {
            if (!room.People.TryGetValue(id, out var p)) return false;
            if (p.Cursor.SequenceEqual(path)) return true;
            p.Cursor = [.. path];
        }
        Broadcast(room, Frame("cursor", new { id, path }));
        return true;
    }

    public static List<AnalysisRoomParticipantDto> Participants(Room room)
    {
        lock (room.People)
            return [.. room.People.Values.OrderBy(p => p.Name, StringComparer.CurrentCultureIgnoreCase)
                .Select(p => new AnalysisRoomParticipantDto(p.Id, p.Name, p.User, p.Cursor, p.Color))];
    }

    private static string PresenceFrame(Room room)
    {
        string? leader;
        lock (room.People) leader = room.Leader;
        return Frame("presence", new { participants = Participants(room), leader });
    }
}
