using System.Collections.Concurrent;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// Wie viele Stellungsgraphen (<see cref="RepertoireReach.Build"/>) EIN Konto gleichzeitig in seinen Anfragen bauen darf —
/// Lochfinder und Trainingslinien gemeinsam. Ein sehr großes Repertoire rechnet daran eine halbe Minute; ohne Deckel band jede
/// parallele Anfrage einen weiteren Kern. Wer keinen Platz hat, WARTET (ohne einen Thread zu halten, bis der Aufrufer trennt):
/// übliche Repertoires brauchen Bruchteile einer Sekunde, eine Absage müsste die Oberfläche nur erklären.
/// </summary>
public sealed class RepertoireGraphGate(int perAccount)
{
    /// <summary>Wie beim Baummodus der Stellungssuche (<see cref="RateLimitPartitions.RepertoireScanConcurrentPerAccount"/>).</summary>
    public const int DefaultPerAccount = RateLimitPartitions.RepertoireScanConcurrentPerAccount;

    /// <summary>Die eine Schranke des Prozesses (die Dienste sind scoped).</summary>
    public static RepertoireGraphGate Shared { get; } = new(DefaultPerAccount);

    private readonly ConcurrentDictionary<int, SemaphoreSlim> _slots = new();

    /// <summary>Einen Platz des Kontos nehmen; <c>Dispose</c> gibt ihn zurück.</summary>
    /// <exception cref="OperationCanceledException">Der Aufrufer hat beim Warten getrennt.</exception>
    public async Task<IDisposable> EnterAsync(int userId, CancellationToken ct)
    {
        var slots = _slots.GetOrAdd(userId, _ => new SemaphoreSlim(perAccount, perAccount));
        await slots.WaitAsync(ct);
        return new Slot(slots);
    }

    private sealed class Slot(SemaphoreSlim slots) : IDisposable
    {
        private SemaphoreSlim? _slots = slots;
        public void Dispose() => Interlocked.Exchange(ref _slots, null)?.Release();
    }
}
