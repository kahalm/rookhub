namespace RookHub.Api.Services.Engines.AnalysisRooms;

/// <summary>
/// Tagesgrenzen der Analyseräume je Anschluss (<see cref="IpBucket"/>) bzw. Konto, im Speicher des API-Prozesses (Singleton)
/// — wie <c>EbookAnonymousUploadGuard</c>: keine Adresse in der Datenbank, ein Neustart setzt zurück. Zwei Zähler: neue Räume
/// (<see cref="TryTake"/>, VOR dem Aufbau der Stellungen, der kostet Rechenzeit) und die Bytes, um die Gast-Räume wachsen
/// (<see cref="TryGrow"/>, Anlegen und Operationen zusammen). Gleichzeitige Anfragen zählen sofort.
/// </summary>
public sealed class AnalysisRoomGuard
{
    public static readonly TimeSpan Window = TimeSpan.FromHours(24);
    private static readonly TimeSpan SweepEvery = TimeSpan.FromMinutes(10);

    private readonly object _lock = new();
    private readonly Dictionary<string, Queue<DateTime>> _rooms = new(StringComparer.Ordinal);
    /// <summary>Bytes je Schlüssel und Stunde (höchstens 25 Einträge): einzelne Operationen festzuhalten wären zu viele.</summary>
    private readonly Dictionary<string, Dictionary<long, long>> _bytes = new(StringComparer.Ordinal);
    private DateTime _lastSweep = DateTime.MinValue;

    /// <summary>Einen Raum anrechnen; <c>false</c> = im Fenster sind schon <paramref name="limit"/> angelegt.</summary>
    public bool TryTake(string key, int limit, DateTime now)
    {
        lock (_lock)
        {
            Sweep(now);
            if (!_rooms.TryGetValue(key, out var times)) _rooms[key] = times = new Queue<DateTime>();
            Expire(times, now);
            if (times.Count >= limit) return false;
            times.Enqueue(now);
            return true;
        }
    }

    /// <summary><paramref name="bytes"/> Zuwachs anrechnen; <c>false</c> (und nichts angerechnet) = im Fenster kämen mehr als
    /// <paramref name="limit"/> zusammen. Gezählt wird je angefangene Stunde, das Fenster ist also 24 bis 25 Stunden lang.</summary>
    public bool TryGrow(string key, long bytes, long limit, DateTime now)
    {
        if (bytes <= 0) return true;
        lock (_lock)
        {
            Sweep(now);
            if (!_bytes.TryGetValue(key, out var hours)) _bytes[key] = hours = [];
            Expire(hours, now);
            if (hours.Values.Sum() + bytes > limit) return false;
            var hour = Hour(now);
            hours[hour] = hours.GetValueOrDefault(hour) + bytes;
            return true;
        }
    }

    private void Sweep(DateTime now)
    {
        if (now - _lastSweep < SweepEvery) return;
        _lastSweep = now;
        foreach (var (key, times) in _rooms.ToList())
        {
            Expire(times, now);
            if (times.Count == 0) _rooms.Remove(key);
        }
        foreach (var (key, hours) in _bytes.ToList())
        {
            Expire(hours, now);
            if (hours.Count == 0) _bytes.Remove(key);
        }
    }

    private static long Hour(DateTime now) => now.Ticks / TimeSpan.TicksPerHour;

    private static void Expire(Queue<DateTime> times, DateTime now)
    {
        while (times.Count > 0 && now - times.Peek() >= Window) times.Dequeue();
    }

    private static void Expire(Dictionary<long, long> hours, DateTime now)
    {
        var oldest = Hour(now) - (long)Window.TotalHours;
        foreach (var hour in hours.Keys.Where(h => h < oldest).ToList()) hours.Remove(hour);
    }
}
