using RookHub.Api.Services.Tournaments.Live;

namespace RookHub.Api.Services.Engines.AnalysisRooms;

/// <summary>
/// Gleichzeitige Raum-Ströme je Adresse — EIGENER Topf mit höherem Deckel als die Live-Bretter (6): ein Vereins-WLAN mit 10–15
/// Kindern hinter einer Adresse muss gehen (<c>AnalysisRooms:MaxStreamsPerIp</c>, Vorgabe 40; gesamt
/// <c>AnalysisRooms:MaxStreams</c>, Vorgabe 2000). Technik wie <see cref="SseConnectionLimiter"/>.
/// </summary>
public sealed class AnalysisRoomStreamLimiter(int maxPerKey = AnalysisRoomStreamLimiter.DefaultPerIp, int maxTotal = 2000)
{
    public const int DefaultPerIp = 40;

    private readonly SseConnectionLimiter _inner = new(maxPerKey, maxTotal);

    public int MaxPerKey => _inner.MaxPerKey;

    public IDisposable? TryAcquire(string key) => _inner.TryAcquire(key);

    public int Count(string key) => _inner.Count(key);
}
