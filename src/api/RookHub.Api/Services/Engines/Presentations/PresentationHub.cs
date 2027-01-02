using System.Security.Cryptography;
using System.Text.Json;
using System.Threading.Channels;
using RookHub.Api.DTOs.Engines;

namespace RookHub.Api.Services.Engines.Presentations;

/// <summary>
/// Präsentation auf einem anderen Bildschirm (<c>docs/api/praesentation.md</c>): der Bildschirm holt sich einen Code, jemand mit
/// Konto koppelt ihn und schickt danach Bilder. Alles nur im Speicher (die API läuft als EINE Instanz): ein Neustart trennt die
/// Kopplung, der Bildschirm zeigt dann von selbst einen neuen Code. Es zählt immer nur das neueste Bild.
/// </summary>
public sealed class PresentationHub(TimeProvider clock)
{
    /// <summary>So lange gilt ein Code, der nicht benutzt wurde.</summary>
    public static readonly TimeSpan CodeLifetime = TimeSpan.FromMinutes(15);
    /// <summary>Eine gekoppelte Präsentation ohne neues Bild endet danach.</summary>
    public static readonly TimeSpan IdleLifetime = TimeSpan.FromHours(6);
    /// <summary>Bildschirme insgesamt.</summary>
    public const int MaxScreens = 1000;
    /// <summary>Zuschauende Ströme je Bildschirm (neu geladen, zweiter Tab).</summary>
    public const int MaxStreamsPerScreen = 4;

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    { DefaultIgnoreCondition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull };

    private readonly Lock _lock = new();
    private readonly Dictionary<string, Screen> _byId = new(StringComparer.Ordinal);
    private readonly Dictionary<string, Screen> _byCode = new(StringComparer.Ordinal);
    private readonly Dictionary<string, Screen> _byKey = new(StringComparer.Ordinal);

    private sealed class Screen
    {
        public required string Id { get; init; }
        public required string Code { get; init; }
        public string? Key { get; set; }
        public int? UserId { get; set; }
        public DateTimeOffset Until { get; set; }
        public string Last { get; set; } = Event("waiting", "{}");
        public List<Channel<string>> Streams { get; } = [];
    }

    public int Count { get { lock (_lock) return _byId.Count; } }

    /// <summary>Neuer Bildschirm; <c>null</c> = es sind gerade zu viele.</summary>
    public PresentationScreenDto? Create()
    {
        lock (_lock)
        {
            Sweep();
            if (_byId.Count >= MaxScreens) return null;
            string code;
            do code = RandomNumberGenerator.GetInt32(0, 1_000_000).ToString("D6"); while (_byCode.ContainsKey(code));
            var s = new Screen { Id = Token(), Code = code, Until = clock.GetUtcNow() + CodeLifetime };
            _byId[s.Id] = _byCode[code] = s;
            return new(s.Id, code, s.Until.UtcDateTime);
        }
    }

    /// <summary>Code einlösen (gilt einmal). <c>null</c> = unbekannt oder abgelaufen.</summary>
    public string? Pair(string code, int userId)
    {
        lock (_lock)
        {
            Sweep();
            if (!_byCode.Remove(new string([.. code.Where(char.IsAsciiDigit)]), out var s)) return null;
            s.Key = Token();
            s.UserId = userId;
            s.Until = clock.GetUtcNow() + IdleLifetime;
            _byKey[s.Key] = s;
            Send(s, Event("paired", "{}"));
            return s.Key;
        }
    }

    /// <summary>Neues Bild zeigen; <c>false</c> = die Präsentation gibt es nicht (mehr) oder sie gehört einem anderen Konto.</summary>
    public bool Show(string? key, int userId, PresentationFrame frame)
    {
        lock (_lock)
        {
            if (Find(key, userId) is not { } s) return false;
            s.Until = clock.GetUtcNow() + IdleLifetime;
            Send(s, Event("frame", JsonSerializer.Serialize(frame, Json)));
            return true;
        }
    }

    /// <summary>Beenden: der Bildschirm erfährt es und holt sich einen neuen Code.</summary>
    public void End(string? key, int userId)
    {
        lock (_lock) { if (Find(key, userId) is { } s) Remove(s); }
    }

    /// <summary>Strom eines Bildschirms, beginnt mit dem letzten Stand. <c>null</c> = unbekannt oder schon zu viele Ströme.</summary>
    public Subscription? Subscribe(string id)
    {
        lock (_lock)
        {
            Sweep();
            if (!_byId.TryGetValue(id, out var s) || s.Streams.Count >= MaxStreamsPerScreen) return null;
            // Nur das Neueste zählt: ein langsamer Bildschirm überspringt Bilder, statt hinterherzulaufen.
            var channel = Channel.CreateBounded<string>(new BoundedChannelOptions(1) { FullMode = BoundedChannelFullMode.DropOldest });
            channel.Writer.TryWrite(s.Last);
            s.Streams.Add(channel);
            return new Subscription(channel.Reader, () => { lock (_lock) s.Streams.Remove(channel); });
        }
    }

    public sealed class Subscription(ChannelReader<string> events, Action leave) : IDisposable
    {
        public ChannelReader<string> Events { get; } = events;
        public void Dispose() => leave();
    }

    private Screen? Find(string? key, int userId) =>
        key is not null && _byKey.TryGetValue(key, out var s) && s.UserId == userId && s.Until > clock.GetUtcNow() ? s : null;

    private void Send(Screen s, string evt)
    {
        s.Last = evt;
        foreach (var c in s.Streams) c.Writer.TryWrite(evt);
    }

    private void Remove(Screen s)
    {
        Send(s, Event("end", "{}"));
        foreach (var c in s.Streams) c.Writer.TryComplete();
        _byId.Remove(s.Id);
        if (s.Key is null) _byCode.Remove(s.Code);   // nach der Kopplung kann der Code neu vergeben sein
        if (s.Key is not null) _byKey.Remove(s.Key);
    }

    private void Sweep()
    {
        var now = clock.GetUtcNow();
        foreach (var s in _byId.Values.Where(s => s.Until <= now).ToList()) Remove(s);
    }

    private static string Event(string name, string json) => $"event: {name}\ndata: {json}\n\n";
    private static string Token() => Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(16));
}
