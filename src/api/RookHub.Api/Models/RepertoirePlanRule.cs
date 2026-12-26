using System.ComponentModel.DataAnnotations;

namespace RookHub.Api.Models;

/// <summary>
/// Eine Merkregel der Seite „Pläne“, die EIN Nutzer für EIN Kapitel EINES Repertoires festgehalten hat: übernommen (auf
/// Wunsch mit eigenem Wortlaut und Notiz) oder verworfen. Gespeichert wird nur die Kennung der Regel — ihre Zahlen und
/// Belege rechnet die Seite bei jedem Aufruf neu aus der PGN (<c>RepertoirePlanAnalysis.Evaluate</c>), sie zeigen also
/// immer den heutigen Stand. Besitzer UND Freigabe-Empfänger haben je ihre eigenen Zeilen.
/// </summary>
public class RepertoirePlanRule
{
    public const int MaxChapter = 200;
    public const int MaxKey = 120;
    public const int MaxText = 300;
    public const int MaxNote = 2000;

    public int Id { get; set; }

    public int UserId { get; set; }
    public AppUser? User { get; set; }

    public int RepertoireId { get; set; }
    public Repertoire? Repertoire { get; set; }

    /// <summary>Kapitelname wie in der PGN (<c>[Black]</c>), beschnitten.</summary>
    [Required, MaxLength(MaxChapter)]
    public string Chapter { get; set; } = string.Empty;

    /// <summary>Kennung der Regel, z. B. <c>w|c7|c5|o:Bf4|+</c> (Aufbau: <c>docs/api/plaene.md</c>).</summary>
    [Required, MaxLength(MaxKey)]
    public string RuleKey { get; set; } = string.Empty;

    /// <summary>Verworfen: der Vorschlag soll nicht mehr erscheinen. Sonst übernommen.</summary>
    public bool Dismissed { get; set; }

    /// <summary>Eigener Wortlaut statt des vorgeschlagenen Satzes.</summary>
    [MaxLength(MaxText)]
    public string? Text { get; set; }

    [MaxLength(MaxNote)]
    public string? Note { get; set; }

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}
