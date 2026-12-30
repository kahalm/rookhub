using System.ComponentModel.DataAnnotations;

namespace RookHub.Api.DTOs.Puzzles;

/// <summary>Zähler einer Übung: so oft geschafft, kleinster Abstand zum besten Ergebnis.</summary>
public class EndgameCountDto
{
    public int Solved { get; set; }
    public int? Best { get; set; }
}

/// <summary>Geänderte Einstellung mit der fortlaufenden Nummer der Änderung am Gerät.</summary>
public class EndgameChangeDto
{
    public string Value { get; set; } = null!;
    public int Seq { get; set; }
}

/// <summary>Stand eines Geräts. Die Zähler sind Gesamtstände dieses Geräts, kein Zuwachs.</summary>
public class SaveEndgameProgressDto
{
    [Required, MaxLength(36), RegularExpression(ValidationConstants.SessionIdPattern)]
    public string DeviceId { get; set; } = null!;
    [Required]
    public Dictionary<string, EndgameCountDto> Progress { get; set; } = new();
    /// <summary>Am Gerät geändert: überschreibt den Wert im Konto, jede Nummer nur einmal.</summary>
    [Required]
    public Dictionary<string, EndgameChangeDto> Changed { get; set; } = new();
    /// <summary>Am Gerät vorhanden, aber nicht geändert: gilt nur, wenn das Konto noch keinen Wert hat.</summary>
    [Required]
    public Dictionary<string, string> Initial { get; set; } = new();
}

public class EndgameProgressDto
{
    /// <summary>Zähler des anfragenden Geräts.</summary>
    public Dictionary<string, EndgameCountDto> Own { get; set; } = new();
    /// <summary>Alle übrigen Geräte zusammen: Summe der Lösungen, kleinster Bestwert.</summary>
    public Dictionary<string, EndgameCountDto> Others { get; set; } = new();
    public Dictionary<string, string> Settings { get; set; } = new();
    /// <summary>Höchste übernommene Änderungsnummer des anfragenden Geräts.</summary>
    public int Seq { get; set; }
    /// <summary>Höchstzahl der Geräte erreicht: die Zähler dieses Geräts stehen nicht im Konto.</summary>
    public bool Full { get; set; }
}
