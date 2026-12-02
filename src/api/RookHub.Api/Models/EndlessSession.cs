using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace RookHub.Api.Models;

public class EndlessSession
{
    public int Id { get; set; }

    public int? UserId { get; set; }
    public AppUser? User { get; set; }

    [MaxLength(36)]
    public string? AnonymousSessionId { get; set; }

    public long Timestamp { get; set; }
    public int TotalSolved { get; set; }
    public int MaxRating { get; set; }
    public int DurationSeconds { get; set; }

    [Column(TypeName = "TEXT")]
    public string ConfigJson { get; set; } = string.Empty;

    [MaxLength(100)]
    public string MistakeAtRatings { get; set; } = string.Empty;

    /// <summary>Eindeutiger Seed des Gauntlet-Laufs (z.B. crypto.randomUUID) — identifiziert die Kette (Replay).</summary>
    [MaxLength(64)]
    public string? Seed { get; set; }

    /// <summary>Geordnete Puzzle-IDs der gespielten Kette (CSV). Puzzles sind über die ID unveränderlich → exaktes Replay.</summary>
    [Column(TypeName = "TEXT")]
    public string? ChainPuzzleIds { get; set; }

    /// <summary>JSON-Liste der einzelnen Puzzle-Versuche (puzzleId, lichessId, rating, solved) — für die
    /// Detail-/Zusammenfassungs-Ansicht eines Laufs in der History. Null bei Altläufen vor Einführung.</summary>
    [Column(TypeName = "TEXT")]
    public string? PuzzleAttemptsJson { get; set; }

    /// <summary>
    /// Spielweise des GANZEN Laufs: <see cref="SolveMode.Training"/> (Brett eingefroren bzw. höhere
    /// Visualisierungsstufe — Default für Altbestand) oder <see cref="SolveMode.Easy"/> (Figuren
    /// normal ziehbar). Ein Lauf hat genau einen Modus (im Gegensatz zu den Einzel-Versuchen der
    /// übrigen Bereiche).
    /// </summary>
    [Required, MaxLength(10)]
    public string Mode { get; set; } = SolveMode.Training;

    /// <summary>
    /// Zeitlimit des Laufs in Sekunden („Endlos auf Zeit“, 1.049.0): <c>null</c> = klassischer Endlos-Lauf
    /// (adaptive Kurve, ohne Uhr). Gesetzt = Lauf gegen die Uhr mit linear steigender Kette. Läufe auf Zeit
    /// fließen NICHT in die klassische Endlos-Historie der Kurve (<c>GET /api/endless/progress</c> → <c>sessions</c>)
    /// und nicht in den Highscore; ihre Bestwerte stehen je Zeitlimit getrennt in <c>timedBests</c>.
    /// </summary>
    public int? TimeLimitSeconds { get; set; }

    /// <summary>
    /// Zeitgutschrift je GELÖSTEM Puzzle in Sekunden („Inkrement“, 1.065.0) eines Laufs auf Zeit; 0 = ohne
    /// (Altläufe vor 1.065.0 und klassische Läufe). Läufe mit unterschiedlichem Inkrement sind nicht vergleichbar:
    /// die Bestwerte in <c>timedBests</c> stehen je (Zeitlimit, Inkrement).
    /// </summary>
    public int TimeIncrementSeconds { get; set; }

    /// <summary>
    /// Art der Zeitgutschrift (1.092.0): <see cref="Models.TimeIncrementMode.Bonus"/> (fest je gelöstem Puzzle, Standard
    /// und Altbestand) oder <see cref="Models.TimeIncrementMode.Delay"/> (Bronstein: verbrauchte Zeit zurück, höchstens die
    /// Gutschrift). Bestwerte in <c>timedBests</c> stehen je (Zeitlimit, Inkrement, Art).
    /// </summary>
    [Required, MaxLength(10)]
    public string TimeIncrementMode { get; set; } = Models.TimeIncrementMode.Bonus;

    /// <summary>
    /// Puzzle, das beim Ende des Laufs auf dem Brett stand, aber weder gelöst noch verfehlt war (1.086.0): die Uhr
    /// eines Laufs auf Zeit lief mitten darin ab, oder ein offener Lauf wurde mitten darin archiviert. Es zählt nicht
    /// als Versuch (steht NICHT in <see cref="PuzzleAttemptsJson"/>), kommt aber bei „Fehler nachspielen“ ans Ende
    /// der Übungsrunde. <c>null</c> = keins bzw. Altlauf.
    /// </summary>
    public int? UnfinishedPuzzleId { get; set; }

    public bool IsArchived { get; set; }

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}
