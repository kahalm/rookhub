using System.ComponentModel.DataAnnotations;

namespace RookHub.Api.DTOs.Repertoires;

/// <summary>Eingabe von <c>DELETE /api/repertoires/{id}/own-lines</c>: Zugpfad und Farbe.</summary>
public class OwnLineDto
{
    /// <summary>SAN ab der Grundstellung. Bewusst ohne Prüfattribute: Anzahl und Legalität prüft der Dienst NACH
    /// Besitz, Sperre und Schreibziel (400 <c>invalid_moves</c>).</summary>
    public List<string>? Moves { get; set; }

    /// <summary>Trainingsfarbe der Linie: <c>w</c> oder <c>b</c>.</summary>
    [Required, RegularExpression("^[wb]$")]
    public string Color { get; set; } = string.Empty;
}

/// <summary>Eingabe von <c>POST /api/repertoires/{id}/own-lines</c>.</summary>
public class SaveOwnLineDto : OwnLineDto
{
    [MaxLength(120)]
    public string? Chapter { get; set; }
}

/// <param name="Result"><c>added</c>, <c>extended</c> oder <c>unchanged</c>.</param>
/// <param name="LineKey">Linien-Schlüssel wie im Trainer; bei <c>unchanged</c> der der Linie, die die Züge schon enthält.</param>
public record OwnLineResultDto(string Result, string LineKey);

/// <param name="RemovedLines">Zahl der eigenen Linien, die den Zug enthalten.</param>
/// <param name="Undo">Für <c>POST …/own-lines/restore</c>; <c>null</c> beim Probelauf.</param>
public record OwnLineRemovalDto(int RemovedLines, OwnLinesUndoDto? Undo);

/// <summary>Stand der eigenen Datei vor dem Entfernen; kommt unverändert als Eingabe zurück.</summary>
/// <param name="Pgn">Text der eigenen Datei vorher.</param>
/// <param name="UpdatedAt"><c>Repertoire.UpdatedAt</c> NACH dem Entfernen.</param>
public record OwnLinesUndoDto(string Pgn, DateTime UpdatedAt);
