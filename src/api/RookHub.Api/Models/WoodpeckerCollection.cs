using System.ComponentModel.DataAnnotations;

namespace RookHub.Api.Models;

/// <summary>
/// Aufgabensammlung: ein benannter, wiederverwendbarer Aufgabensatz fürs Woodpecker-Training (nicht zu verwechseln mit
/// <see cref="EbookCollection"/>). Die Aufgabenliste steht mit dem Anlegen fest und wird nie geändert; ein Training kopiert
/// sie in seinen eigenen Satz — vorzeitiges Beenden verkleinert nur den. Nur gelöschte Linien/Kurse verschwinden auch hier.
/// </summary>
public class WoodpeckerCollection
{
    public int Id { get; set; }
    public int UserId { get; set; }
    public AppUser? User { get; set; }

    [Required, MaxLength(200)]
    public string Name { get; set; } = "";

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    /// <summary>Aus einer angenommenen Einladung: die Aufgaben sind auch ohne Kurszugang spielbar (<c>WoodpeckerLineAccess</c>).</summary>
    public bool IsShared { get; set; }

    public List<WoodpeckerCollectionItem> Items { get; set; } = new();
}

/// <summary>Eine Aufgabe der Sammlung; <see cref="BookId"/> denormalisiert (Kurs löschen nimmt den Eintrag mit).</summary>
public class WoodpeckerCollectionItem
{
    public int Id { get; set; }
    public int CollectionId { get; set; }
    public WoodpeckerCollection? Collection { get; set; }
    public int BookId { get; set; }
    public Book? Book { get; set; }
    public int BookPuzzleId { get; set; }
    public BookPuzzle? BookPuzzle { get; set; }
    public int Position { get; set; }
}
