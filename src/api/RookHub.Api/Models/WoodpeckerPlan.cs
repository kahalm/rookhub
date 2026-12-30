using System.ComponentModel.DataAnnotations;

namespace RookHub.Api.Models;

/// <summary>
/// Ein Woodpecker-Training (Smith/Tikkanen, „The Woodpecker Method") über einen oder mehrere Kurse:
/// Zyklus 1 löst in vier Wochen so viele Aufgaben wie möglich (das ist der SATZ, <see cref="WoodpeckerSetItem"/>),
/// jeder weitere Zyklus löst denselben Satz in zufälliger Reihenfolge in der halben Zeit. Die Regeln stehen fest in
/// <c>Services/Courses/WoodpeckerRules.cs</c> — der Nutzer stellt nichts ein außer Kursen und (rückdatierbarem) Start.
/// </summary>
public class WoodpeckerPlan
{
    public int Id { get; set; }

    public int UserId { get; set; }
    public AppUser? User { get; set; }

    [Required, MaxLength(200)]
    public string Name { get; set; } = "";

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    /// <summary>Methode abgeschlossen: ein Zyklus ab 2 an einem Tag geschafft, oder der 7. Zyklus beendet.</summary>
    public DateTime? CompletedAt { get; set; }

    /// <summary>Archiviert (0.958.0): nur noch lesbar, keine Zustandswechsel und kein Kurs-Import mehr. <c>null</c> =
    /// aktiv. Je Nutzer höchstens EIN nicht archiviertes Training (Regel im <c>WoodpeckerService</c>).</summary>
    public DateTime? ArchivedAt { get; set; }

    /// <summary>„Fester Satz“: so viele Aufgaben hatte der Satz beim Anlegen (er steht dann schon ganz in
    /// <see cref="WoodpeckerSetItem"/>; Zyklus 1 ohne Frist). <c>null</c> = „4 Wochen sammeln“, der Satz wächst in Zyklus 1.</summary>
    public int? FixedSetSize { get; set; }
    public bool IsFixedSet => FixedSetSize != null;

    /// <summary>Aufgabensammlung, aus der der feste Satz kopiert wurde (nur Herkunft — der Satz gehört dem Training).</summary>
    public int? CollectionId { get; set; }
    public WoodpeckerCollection? Collection { get; set; }

    /// <summary>Aus einer angenommenen Einladung: die Aufgaben sind auch ohne Kurszugang spielbar (<c>WoodpeckerLineAccess</c>).</summary>
    public bool IsShared { get; set; }

    /// <summary>Jeden zweiten Zyklus (2, 4, 6) mit vertauschten Farben vorschlagen — nur die Vorbelegung des Schalters beim
    /// Start, gespeichert wird die Wahl am Zyklus (<see cref="WoodpeckerCycle.ColorsSwapped"/>). Ab Werk aus.</summary>
    public bool SwapEverySecond { get; set; }

    public List<WoodpeckerPlanBook> Books { get; set; } = new();
    public List<WoodpeckerCycle> Cycles { get; set; } = new();
    public List<WoodpeckerSetItem> SetItems { get; set; } = new();
}

/// <summary>Ein Kurs (<see cref="Book"/>) des Plans; <see cref="Position"/> = Reihenfolge in Zyklus 1.</summary>
public class WoodpeckerPlanBook
{
    public int Id { get; set; }
    public int PlanId { get; set; }
    public WoodpeckerPlan? Plan { get; set; }
    public int BookId { get; set; }
    public Book? Book { get; set; }
    public int Position { get; set; }
}

/// <summary>Ein Zyklus (Nummer 1–7). Frist = <see cref="StartedAt"/> + Tage laut Buch (28, 14, 7, 4, 2, 1, 1) bzw. beim festen
/// Satz laut <c>WoodpeckerRules.FixedTargetDays</c> (Zyklus 1: keine), außer verlängert (<see cref="ExtendedUntil"/>).</summary>
public class WoodpeckerCycle
{
    public int Id { get; set; }
    public int PlanId { get; set; }
    public WoodpeckerPlan? Plan { get; set; }
    public int Number { get; set; }
    public DateTime StartedAt { get; set; }
    public DateTime? FinishedAt { get; set; }
    /// <summary>Verlängerte Frist (1.007.0): nach Ablauf fragt die App „verlängern oder abschließen?“; verlängert gilt
    /// diese Frist statt der aus dem Buch. <c>null</c> = nie verlängert.</summary>
    public DateTime? ExtendedUntil { get; set; }
    /// <summary>Im Archiv verbrachte Zeit (nur Zyklus 1 eines festen Satzes): zählt nicht zur Dauer, aus der sich die
    /// späteren Zyklen ableiten.</summary>
    public int PausedSeconds { get; set; }
    /// <summary>Aufgaben mit vertauschten Farben zeigen (Issue 36): beim Start gewählt, danach unveränderlich; Zyklus 1 nie.
    /// Gespiegelt wird im Löser, der Server liefert und wertet dieselbe Aufgabe wie sonst.</summary>
    public bool ColorsSwapped { get; set; }
}

/// <summary>Eine Aufgabe des Satzes — entsteht in Zyklus 1 mit dem ersten Versuch an ihr; beim festen Satz schon beim Anlegen
/// (endet Zyklus 1 vorzeitig, fallen die unbearbeiteten heraus).
/// <see cref="BookId"/> denormalisiert, damit das Löschen eines Kurses den Eintrag mitnimmt.</summary>
public class WoodpeckerSetItem
{
    public int Id { get; set; }
    public int PlanId { get; set; }
    public WoodpeckerPlan? Plan { get; set; }
    public int BookId { get; set; }
    public Book? Book { get; set; }
    public int BookPuzzleId { get; set; }
    public BookPuzzle? BookPuzzle { get; set; }
    /// <summary>Reihenfolge, in der die Aufgabe in den Satz kam.</summary>
    public int Position { get; set; }
}

/// <summary>Der (erste und einzige gewertete) Versuch an einer Aufgabe in einem Zyklus.</summary>
public class WoodpeckerAttempt
{
    public int Id { get; set; }
    public int PlanId { get; set; }
    public WoodpeckerPlan? Plan { get; set; }
    public int Cycle { get; set; }
    public int BookId { get; set; }
    public Book? Book { get; set; }
    public int BookPuzzleId { get; set; }
    public BookPuzzle? BookPuzzle { get; set; }
    public bool Solved { get; set; }
    public int TimeSeconds { get; set; }
    /// <summary>Höchste angesehene Tipp-Stufe (0 = keine, 1–3, wie <see cref="CourseAttempt.HintsUsed"/>; 0.956.0).
    /// Ein Versuch mit Tipp bleibt gelöst, wenn er gelöst wurde — die Statistik weist ihn nur getrennt aus
    /// („sauber gelöst“ = gelöst ohne Tipp). Versuche von vor 0.956 stehen auf 0.</summary>
    public int HintsUsed { get; set; }
    /// <summary>Ursprüngliche Zeit/Tipps eines GESCHEITERTEN Versuchs, der über „Ab hier gelöst“ nachträglich als gelöst
    /// zählt (1.114.0); beide <c>null</c> = nie umgewertet. Nur damit lässt sich ein Versuch zurückstellen.</summary>
    public int? FailedTimeSeconds { get; set; }
    public int? FailedHintsUsed { get; set; }
    public DateTime AttemptedAt { get; set; } = DateTime.UtcNow;
}
