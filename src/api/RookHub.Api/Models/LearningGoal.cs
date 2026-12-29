namespace RookHub.Api.Models;

/// <summary>
/// Lernziel (#88): ein oder mehrere Repertoires bis zu einem Tag (<see cref="DueDay"/>) ODER im eigenen Tempo
/// (<see cref="LinesPerDay"/>). Pensum, Verlauf und Vorhersage rechnet die Oberfläche aus dem Lernstand der Linien.
/// </summary>
public class LearningGoal
{
    public int Id { get; set; }

    public int UserId { get; set; }
    public AppUser? User { get; set; }

    /// <summary>Erster Tag des Plans, Kalendertag des Nutzers.</summary>
    public DateOnly StartDay { get; set; }
    public DateOnly? DueDay { get; set; }
    public int? LinesPerDay { get; set; }

    /// <summary>Lerntage als Bits, 1 = Montag … 64 = Sonntag.</summary>
    public int Weekdays { get; set; } = 127;

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    public List<LearningGoalRepertoire> Repertoires { get; set; } = new();
}

/// <summary>Ein Repertoire eines Ziels; je Nutzer gehört es höchstens zu einem.</summary>
public class LearningGoalRepertoire
{
    public int Id { get; set; }

    public int GoalId { get; set; }
    public LearningGoal? Goal { get; set; }

    public int UserId { get; set; }

    public int RepertoireId { get; set; }
    public Repertoire? Repertoire { get; set; }
}
