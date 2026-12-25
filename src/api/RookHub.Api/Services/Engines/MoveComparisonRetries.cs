using System.Collections.Concurrent;

namespace RookHub.Api.Services.Engines;

/// <summary>
/// Fehlschläge, die (noch) nicht an der Zeile selbst stehen: der Nachtrag und der Abgleich der Vereinspartien
/// (<see cref="ClubMistakeComparisons"/>) sowie Vergleiche, deren Vermerk (<see cref="MoveComparisonAttempts"/>) sich nicht
/// speichern ließ. Der Eintrag pausiert, die übrigen laufen weiter; die Pause wächst mit jedem Fehlschlag. Nur Arbeitsspeicher:
/// nach einem Neustart gibt es höchstens dieselbe Zahl von Versuchen noch einmal.
/// </summary>
internal sealed class MoveComparisonRetries
{
    /// <summary>Wobei der Eintrag scheiterte — mit welcher Id, hängt daran (Analyse beim Nachtrag, sonst Vergleich).</summary>
    public enum Step { Backfill, Check, Start, Pump }

    /// <summary>Versuche, nach denen Nachtrag und Abgleich aufgeben.</summary>
    public const int Max = MoveComparisonAttempts.MaxPump;
    /// <summary>Die Pause wächst bis zu diesem Vielfachen von <see cref="MoveComparisonAttempts.Pause"/> (eine Stunde).</summary>
    private const int MaxPauseFactor = 30;

    private readonly ConcurrentDictionary<(Step, int), (int Count, DateTime NotBefore)> _failed = new();

    /// <summary>Uhr (Tests stellen sie vor).</summary>
    public Func<DateTime> UtcNow { get; set; } = () => DateTime.UtcNow;

    /// <summary>Einen Fehlschlag zählen. → Zahl der Fehlschläge in Folge.</summary>
    public int Failed(Step step, int id)
    {
        var now = UtcNow();
        // Gelöschtes und Liegengebliebenes sammelt sich nicht an.
        foreach (var (key, value) in _failed)
            if (value.NotBefore < now.AddDays(-1)) _failed.TryRemove(key, out _);
        return _failed.AddOrUpdate((step, id), _ => (1, now + MoveComparisonAttempts.Pause),
            (_, old) => (old.Count + 1, now + MoveComparisonAttempts.Pause * Math.Min(old.Count + 1, MaxPauseFactor))).Count;
    }

    /// <summary>Es ging weiter (oder ist erledigt): von vorn zählen.</summary>
    public void Done(Step step, int id) => _failed.TryRemove((step, id), out _);

    /// <summary>Was in diesem Takt noch pausiert.</summary>
    public List<int> Paused(Step step)
    {
        var now = UtcNow();
        return _failed.Where(f => f.Key.Item1 == step && f.Value.NotBefore > now).Select(f => f.Key.Item2).ToList();
    }
}
