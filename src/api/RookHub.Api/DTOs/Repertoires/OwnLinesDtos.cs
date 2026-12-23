using System.ComponentModel.DataAnnotations;

namespace RookHub.Api.DTOs.Repertoires;

/// <summary>Eingabe von <c>POST /api/repertoires/{id}/own-lines</c>.</summary>
public class SaveOwnLineDto
{
    /// <summary>SAN ab der Grundstellung. Bewusst ohne Prüfattribute: Anzahl und Legalität prüft der Dienst NACH
    /// Besitz, Sperre und Schreibziel (400 <c>invalid_moves</c>).</summary>
    public List<string>? Moves { get; set; }

    /// <summary>Trainingsfarbe der Linie: <c>w</c> oder <c>b</c>.</summary>
    [Required, RegularExpression("^[wb]$")]
    public string Color { get; set; } = string.Empty;

    [MaxLength(120)]
    public string? Chapter { get; set; }
}

/// <param name="Result"><c>added</c>, <c>extended</c> oder <c>unchanged</c>.</param>
/// <param name="LineKey">Linien-Schlüssel wie im Trainer; bei <c>unchanged</c> der der Linie, die die Züge schon enthält.</param>
public record OwnLineResultDto(string Result, string LineKey);
