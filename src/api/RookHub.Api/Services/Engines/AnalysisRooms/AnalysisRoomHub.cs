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
        /// <summary>Probiert gerade privat aus (1.104.0): die anderen sehen nur den Hinweis, keine Züge.</summary>
        public bool Private { get; set; }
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
        /// <summary>Hash des Teilnehmer-Tokens je Kennung, soweit bekannt (Phase 3: cursor/lines ohne Datenbank prüfen).</summary>
        internal readonly Dictionary<string, string> Secrets = new(StringComparer.Ordinal);
        /// <summary>Gerade geteilte Engine-Ausgabe (Rahmen <c>lines</c>), wer sie teilt und wann zuletzt.</summary>
        internal string? LinesFrame;
        internal string? LinesBy;
        internal DateTime LinesAt;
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

    /// <summary>Raum, falls gerade im Speicher (geteilte Linien: wer teilt, ist im Strom — der Raum lebt also).</summary>
    public Room? Find(string token) => Peek(token);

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
        bool gone;
        lock (room.People)
        {
            if (!room.People.TryGetValue(id, out var p)) return;
            gone = --p.Connections <= 0;
            if (gone) room.People.Remove(id);
        }
        // Wer seine Engine teilt und geht, teilt nicht mehr (sonst stünden alte Linien bei allen).
        if (gone && LinesOwner(room) == id) StopLines(room);
        Broadcast(room, PresenceFrame(room));
    }

    /// <summary>Wie viele Teilnehmer gerade im Raum sind („Meine Analyseräume“).</summary>
    public static int PeopleCount(Room room)
    {
        lock (room.People) return room.People.Count;
    }

    /// <summary>Gerade im Raum (mindestens ein Strom)?</summary>
    public static bool IsPresent(Room room, string id)
    {
        lock (room.People) return room.People.ContainsKey(id);
    }

    /// <summary>Ist <paramref name="id"/> Leiter UND gerade im Raum?</summary>
    public static bool IsLeaderPresent(Room room, string id)
    {
        lock (room.People) return room.Leader == id && room.People.ContainsKey(id);
    }

    // ── Teilnehmer-Token (Phase 3) ──────────────────────────────────────────────────────────────────────────────────

    public static void RememberSecret(Room room, string id, string hash)
    {
        lock (room.Secrets) room.Secrets[id] = hash;
    }

    /// <summary>Passt das Token (als Hash) zur Kennung? Unbekannte Kennung = nein (wer meldet, hat sich vorher angemeldet).</summary>
    public static bool SecretMatches(Room room, string id, string hash)
    {
        string? known;
        lock (room.Secrets) known = room.Secrets.GetValueOrDefault(id);
        return known is not null && System.Security.Cryptography.CryptographicOperations.FixedTimeEquals(
            Encoding.ASCII.GetBytes(known), Encoding.ASCII.GetBytes(hash));
    }

    // ── Geteilte Engine-Linien (Phase 3, nur im Speicher) ──────────────────────────────────────────────────────────

    private static string? LinesOwner(Room room)
    {
        lock (room.Secrets) return room.LinesBy;
    }

    /// <summary>
    /// Engine-Ausgabe des Leiters an alle (Rahmen <c>lines</c> ohne Id/Version — geht nicht in den Ring). Gedrosselt: kam die
    /// letzte vor weniger als <paramref name="every"/>, wird diese verworfen (<c>false</c>). Ein Neuer bekommt die zuletzt
    /// geteilte beim Beitritt (<see cref="CurrentLinesFrame"/>).
    /// </summary>
    public static bool ShareLines(Room room, string by, IReadOnlyList<string> path, int depth, IReadOnlyList<SharedEngineLineDto> lines,
        DateTime now, TimeSpan every)
    {
        string frame;
        lock (room.Secrets)
        {
            if (room.LinesBy == by && now - room.LinesAt < every) return false;
            frame = Frame("lines", new { by, name = NameOf(room, by), path, depth, lines });
            room.LinesFrame = frame;
            room.LinesBy = by;
            room.LinesAt = now;
        }
        Broadcast(room, frame);
        return true;
    }

    /// <summary>Teilen beenden (Leiter hört auf, Leitung wechselt, Engine-Stufe ändert sich, Leiter geht): alle nehmen die Karte weg.</summary>
    public static void StopLines(Room room)
    {
        string? by;
        lock (room.Secrets)
        {
            if (room.LinesFrame is null) return;
            by = room.LinesBy;
            room.LinesFrame = null;
            room.LinesBy = null;
            room.LinesAt = default;
        }
        Broadcast(room, Frame("lines", new { by, stopped = true }));
    }

    public static string? CurrentLinesFrame(Room room)
    {
        lock (room.Secrets) return room.LinesFrame;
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
    /// <c>isPrivate</c> (1.104.0): „Privat ausprobieren“ an/aus (<c>null</c> = unverändert) — geht im selben Ereignis mit.
    public bool SetCursor(string token, string id, string secretHash, IReadOnlyList<string> path, bool? isPrivate = null)
    {
        var room = Peek(token);
        if (room is null || !SecretMatches(room, id, secretHash)) return false;
        bool priv;
        lock (room.People)
        {
            if (!room.People.TryGetValue(id, out var p)) return false;
            if (p.Cursor.SequenceEqual(path) && (isPrivate is null || isPrivate == p.Private)) return true;
            p.Cursor = [.. path];
            if (isPrivate is bool b) p.Private = b;
            priv = p.Private;
        }
        Broadcast(room, Frame("cursor", new { id, path, @private = priv }));
        return true;
    }

    public static List<AnalysisRoomParticipantDto> Participants(Room room)
    {
        lock (room.People)
            return [.. room.People.Values.OrderBy(p => p.Name, StringComparer.CurrentCultureIgnoreCase)
                .Select(p => new AnalysisRoomParticipantDto(p.Id, p.Name, p.User, p.Cursor, p.Color, p.Private))];
    }

    private static string PresenceFrame(Room room)
    {
        string? leader;
        lock (room.People) leader = room.Leader;
        return Frame("presence", new { participants = Participants(room), leader });
    }
}
