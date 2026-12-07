using System.ComponentModel.DataAnnotations;

namespace RookHub.Api.Models;

/// <summary>
/// „Ab hier gelöst“ (1.114.0): eigene Angabe eines Nutzers, nach wie vielen Halbzügen eine Aufgabe im Woodpecker als
/// gelöst gilt — vor der „✔“-Marke des Buchs. Je Nutzer und Aufgabe eine Zeile, gilt für alle seine Pläne und Zyklen;
/// der normale Buch-/Kurs-Löser liest sie nicht.
/// </summary>
public class WoodpeckerSolvePoint
{
    public int Id { get; set; }
    public int UserId { get; set; }
    public AppUser? User { get; set; }
    /// <summary>Denormalisiert, damit das Löschen eines Kurses die Zeile mitnimmt (wie <see cref="WoodpeckerSetItem"/>).</summary>
    public int BookId { get; set; }
    public Book? Book { get; set; }
    public int BookPuzzleId { get; set; }
    public BookPuzzle? BookPuzzle { get; set; }
    /// <summary>Halbzüge ab Linienbeginn; gleich der Linienlänge = ganze Linie (überstimmt auch ein „✔“).</summary>
    public int MoveCount { get; set; }
    /// <summary>Fingerabdruck der Linie beim Setzen: hat sich die Linie seither geändert, wird die Angabe ignoriert.</summary>
    [Required, MaxLength(64)]
    public string LineKey { get; set; } = "";
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}
