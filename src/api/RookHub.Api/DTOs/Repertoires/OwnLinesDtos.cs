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

    /// <summary>„Ergänzung“: in die eigene Datei genau dieses Repertoires, auch wenn es nicht das Schreibziel ist. Steht die Linie
    /// schon im Kurs, bleibt alles, wie es ist.</summary>
    public bool Supplement { get; set; }
}

/// <summary>Eingabe von <c>POST /api/repertoires/{id}/own-lines</c>.</summary>
public class SaveOwnLineDto : OwnLineDto
{
    [MaxLength(120)]
    public string? Chapter { get; set; }

    /// <summary>Zeichen und Kommentare an Zügen dieser Linie. Sie ersetzen, was dort schon steht; andere Züge behalten ihre.</summary>
    [MaxLength(200)]
    public List<OwnLineNoteAtDto>? Notes { get; set; }

    /// <summary>Mit <see cref="OwnLineDto.Supplement"/>: statt in die eigene Datei direkt in die hochgeladene, als weitere Partie. Gilt nur, wenn
    /// <see cref="RepertoireDetailDto.DirectAllowed"/>; sonst bleibt es bei der Ergänzung.</summary>
    public bool Direct { get; set; }
}

/// <summary>Zeichen und Kommentar an einem eigenen Zug; alles leer = keine Notiz.</summary>
public class OwnLineNoteDto
{
    /// <summary>„!“, „?“, „!!“, „??“, „!?“ oder „?!“.</summary>
    [MaxLength(2)]
    public string? Sign { get; set; }
    /// <summary>„=“, „∞“, „⩲“, „⩱“, „±“, „∓“, „+−“ oder „−+“, wie in <see cref="PositionMarkDto.Evaluation"/>.</summary>
    [MaxLength(2)]
    public string? Evaluation { get; set; }
    /// <summary>Eine Zeile; Umbrüche werden zu Leerzeichen, eckige und geschweifte Klammern zu runden.</summary>
    [MaxLength(2000)]
    public string? Comment { get; set; }
}

/// <summary>Notiz an einem Zug einer Linie.</summary>
public class OwnLineNoteAtDto : OwnLineNoteDto
{
    /// <summary>Der wievielte Halbzug der Linie, ab 1.</summary>
    public int Ply { get; set; }
}

/// <summary>Antwort von <c>GET</c>/<c>PUT …/own-lines/note</c>: die Notiz am letzten Zug, dazu alle auf dem Weg dorthin.</summary>
public class OwnLineNoteResultDto : OwnLineNoteDto
{
    /// <summary>Nur beim Lesen: Notizen an den Zügen von <c>moves</c>, der letzte eingeschlossen.</summary>
    public List<OwnLineNoteAtDto> Path { get; set; } = [];
}

/// <summary>Eingabe von <c>PUT /api/repertoires/{id}/own-lines/note</c>: Notiz am letzten Zug von <c>moves</c>.</summary>
public class SetOwnLineNoteDto : OwnLineDto
{
    [Required]
    public OwnLineNoteDto Note { get; set; } = new();
}

/// <param name="Result"><c>added</c>, <c>extended</c> oder <c>unchanged</c>.</param>
/// <param name="LineKey">Linien-Schlüssel wie im Trainer; bei <c>unchanged</c> der der Linie, die die Züge schon enthält.</param>
public record OwnLineResultDto(string Result, string LineKey);

/// <param name="RemovedLines">Zahl der eigenen Linien, die den Zug enthalten.</param>
/// <param name="Undo">Für <c>POST …/own-lines/restore</c>; <c>null</c> beim Probelauf und für direkt Geschriebenes.</param>
public record OwnLineRemovalDto(int RemovedLines, OwnLinesUndoDto? Undo);

/// <summary>Stand der eigenen Datei vor dem Entfernen; kommt unverändert als Eingabe zurück.</summary>
/// <param name="Pgn">Text der eigenen Datei vorher.</param>
/// <param name="UpdatedAt"><c>Repertoire.UpdatedAt</c> NACH dem Entfernen.</param>
/// <param name="Supplement">Wie <see cref="OwnLineDto.Supplement"/> beim Entfernen.</param>
public record OwnLinesUndoDto(string Pgn, DateTime UpdatedAt, bool Supplement = false);
