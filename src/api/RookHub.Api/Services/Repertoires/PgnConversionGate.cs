using RookHub.Api.Exceptions;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// Wie viele Umwandlungen (<see cref="PgnTreeMerger.ToTree"/>, <see cref="PgnTreeMerger.ToLines"/>) im ganzen Prozess
/// gleichzeitig laufen — über alle Konten. Eine Datei an der Zuggrenze belegt dabei knapp 1 GB
/// (<see cref="PgnTreeMerger.MaxTreeMoves"/>), übliche Dateien wenige MB und Bruchteile einer Sekunde; sie warten deshalb
/// höchstens kurz.
/// </summary>
public sealed class PgnConversionGate(int slots, TimeSpan wait)
{
    /// <summary>Zwei große Umwandlungen zusammen bleiben unter 2 GB.</summary>
    public const int DefaultSlots = 2;

    /// <summary>So lange wartet eine Umwandlung auf einen Platz.</summary>
    public static readonly TimeSpan DefaultWait = TimeSpan.FromSeconds(15);

    /// <summary>Die eine Schranke des Prozesses.</summary>
    public static PgnConversionGate Shared { get; } = new(DefaultSlots, DefaultWait);

    private readonly SemaphoreSlim _slots = new(slots, slots);

    /// <exception cref="ServerBusyException">In der Wartezeit wurde kein Platz frei (→ 429).</exception>
    public async Task<T> RunAsync<T>(Func<T> convert, CancellationToken ct = default)
    {
        if (!await _slots.WaitAsync(wait, ct))
            throw new ServerBusyException("Other large PGN files are being converted right now. Please try again in a moment.")
            {
                Code = ApiErrorCodes.PgnConversionBusy,
            };
        try { return convert(); }
        finally { _slots.Release(); }
    }
}
