using System.ComponentModel.DataAnnotations;
using System.Text.Json.Serialization;

namespace RookHub.Api.DTOs.Courses;

/// <summary>Pfeil (<c>o</c> → <c>d</c>) oder Feld (ohne <c>d</c>), Farbe green/red/blue/yellow; gespeichert in <see cref="Models.BookPuzzle.MoveShapes"/>.</summary>
public record CourseLineShapeDto(
    [property: JsonPropertyName("o")] string O,
    [property: JsonPropertyName("d")] string? D,
    [property: JsonPropertyName("b")] string B);

/// <summary>Eine Kurs-Linie, wie der Linien-Editor sie liest und schreibt. Halbzug-Schlüssel zählen ab 0 wie in
/// <see cref="Models.BookPuzzle.MoveComments"/>; bei Kommentaren und Pfeilen steht <c>-1</c> für die Stellung vor dem ersten Zug.</summary>
public class CourseLineContentDto
{
    [MaxLength(300)]
    public string? Title { get; set; }
    [MaxLength(200)]
    public string? Chapter { get; set; }
    [Required, MaxLength(120)]
    public string Fen { get; set; } = string.Empty;
    /// <summary>Hauptlinie in UCI.</summary>
    public List<string> Moves { get; set; } = new();
    /// <summary>Letzter vorgespielter Halbzug; <c>-1</c> = ab dem ersten Zug lösen.</summary>
    public int StartPly { get; set; } = -1;
    /// <summary>Nur zeigen, nicht abfragen.</summary>
    public bool IsInfoOnly { get; set; }
    public Dictionary<int, string> Comments { get; set; } = new();
    public Dictionary<int, List<CourseLineShapeDto>> Shapes { get; set; } = new();
    /// <summary>Auch richtige Züge (UCI) an Stelle des Hauptzugs mit diesem Index.</summary>
    public Dictionary<int, List<string>> AltMoves { get; set; } = new();
}

public class SaveCourseLineDto : CourseLineContentDto
{
    /// <summary>Beim Ändern: der gelesene Stand (<see cref="CourseLineEditDto.Version"/>); passt er nicht mehr → 409.</summary>
    [MaxLength(64)]
    public string? Version { get; set; }
}

public class CourseLineEditDto : CourseLineContentDto
{
    public int Id { get; set; }
    public string Round { get; set; } = string.Empty;
    public string Version { get; set; } = string.Empty;
    /// <summary>Hat der Aufrufer diese Linie gelöst? Ändert er die Lösung, bietet die Oberfläche das Zurücksetzen an.</summary>
    public bool Solved { get; set; }
}

/// <summary>Ein Kurs, in den der Aufrufer Linien schreiben kann, samt Kapiteln.</summary>
public class EditableCourseDto
{
    public int BookId { get; set; }
    public string Name { get; set; } = string.Empty;
    public List<string> Chapters { get; set; } = new();
}

/// <summary>Linien einem Kapitel zuordnen; <c>null</c>/leer = „ohne Kapitel“.</summary>
public class MoveCourseLinesDto
{
    [Required, MinLength(1), MaxLength(20000)]
    public List<int> LineIds { get; set; } = new();
    [MaxLength(200)]
    public string? Chapter { get; set; }
}

public class CopyCourseDto
{
    [Required, MaxLength(200)]
    public string Name { get; set; } = string.Empty;
    /// <summary>Gelöste Linien auch in der Kopie als gelöst führen.</summary>
    public bool WithProgress { get; set; } = true;
}

/// <summary>Eigenen Fortschritt von Hand setzen: genannte Linien ODER ein ganzes Kapitel.</summary>
public class SetCourseSolvedDto
{
    public bool Solved { get; set; }
    public List<int>? LineIds { get; set; }
    /// <summary>Gilt nur ohne <see cref="LineIds"/>; <c>null</c>/leer = „ohne Kapitel“.</summary>
    [MaxLength(200)]
    public string? Chapter { get; set; }
}

public class CourseSolvedChangeDto
{
    /// <summary>Aufgaben, deren Stand sich geändert hat (Erklärlinien zählen nicht mit).</summary>
    public int Changed { get; set; }
    /// <summary>Für „Rückgängig“, 15 Minuten gültig; <c>null</c> = nichts geändert.</summary>
    public string? UndoToken { get; set; }
}
