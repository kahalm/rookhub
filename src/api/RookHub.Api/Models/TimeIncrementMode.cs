namespace RookHub.Api.Models;

/// <summary>
/// Art der Zeitgutschrift eines Endlos-Laufs auf Zeit (1.092.0): <see cref="Bonus"/> = feste Gutschrift je gelöstem
/// Puzzle (wie ein Inkrement im Schach, Standard und Altbestand), <see cref="Delay"/> = Bronstein-Delay: je gelöstem
/// Puzzle kommt die dafür verbrauchte Zeit zurück, höchstens die Gutschrift — die Uhr steigt nie über den Stand vor dem
/// Puzzle. Läufe beider Arten sind nicht vergleichbar: Bestwerte stehen je (Zeitlimit, Gutschrift, Art).
/// </summary>
public static class TimeIncrementMode
{
    public const string Bonus = "bonus";
    public const string Delay = "delay";

    /// <summary>Unbekannt/fehlend → <see cref="Bonus"/> (ältere Clients). Ohne Gutschrift (0 s) gibt es nichts zu
    /// unterscheiden → ebenfalls <see cref="Bonus"/>, damit „3 min“ eine Bestwert-Gruppe bleibt.</summary>
    public static string Normalize(string? mode, int incrementSeconds) =>
        incrementSeconds > 0 && string.Equals(mode?.Trim(), Delay, StringComparison.OrdinalIgnoreCase) ? Delay : Bonus;
}
