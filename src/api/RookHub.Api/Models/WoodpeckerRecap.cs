namespace RookHub.Api.Models;

/// <summary>
/// Recap: ein fertiges Training noch einmal durchspielen (R1 … R100), ohne dass es als Zyklus zählt. Eigene Tabellen, damit
/// Zyklen, Statistik und „fertig“ unberührt bleiben. Höchstens eine offene Runde je Training (immer die letzte).
/// </summary>
public class WoodpeckerRecap
{
    public int Id { get; set; }
    public int PlanId { get; set; }
    public WoodpeckerPlan? Plan { get; set; }
    /// <summary>1 … <see cref="Services.Courses.WoodpeckerRules.MaxRecaps"/>.</summary>
    public int Number { get; set; }
    public DateTime StartedAt { get; set; }
    /// <summary>Alles bearbeitet oder vorzeitig beendet („x von y“ bleibt stehen).</summary>
    public DateTime? FinishedAt { get; set; }
    public List<WoodpeckerRecapAttempt> Attempts { get; set; } = new();
}

/// <summary>Erster Versuch an einer Aufgabe in einer Runde.</summary>
public class WoodpeckerRecapAttempt
{
    public int Id { get; set; }
    public int RecapId { get; set; }
    public WoodpeckerRecap? Recap { get; set; }
    public int BookId { get; set; }
    public Book? Book { get; set; }
    public int BookPuzzleId { get; set; }
    public BookPuzzle? BookPuzzle { get; set; }
    public bool Solved { get; set; }
    public int TimeSeconds { get; set; }
    public int HintsUsed { get; set; }
    public DateTime AttemptedAt { get; set; }
}
