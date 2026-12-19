namespace RookHub.Api.DTOs.Repertoires;

/// <summary>
/// Kurs einer anderen Lernseite als fertiges PGN (RepCheck, „Kurs holen" auf chessiverse.com) — wird als Repertoire
/// abgelegt. <see cref="Source"/> ist eine feste Liste (<c>chessiverse</c>), <see cref="CourseId"/> die Kennung des Kurses auf
/// der Quellseite (dort der shortName aus der URL); beide zusammen bestimmen die Datei, die ein erneutes Holen ersetzt.
/// </summary>
public class ExternalCourseImportInputDto
{
    public string Source { get; set; } = string.Empty;
    public string CourseId { get; set; } = string.Empty;
    public string? CourseName { get; set; }
    public string Pgn { get; set; } = string.Empty;
}

/// <summary>Ergebnis: in welchem Repertoire der Kurs liegt, ob es neu ist und ob sich etwas geändert hat.</summary>
public class ExternalCourseImportResultDto
{
    public int RepertoireId { get; set; }
    public string Name { get; set; } = string.Empty;
    /// <summary>Repertoire wurde neu angelegt (erstes Holen dieses Kurses).</summary>
    public bool Created { get; set; }
    /// <summary>Inhalt gleich dem gespeicherten — nichts geschrieben.</summary>
    public bool Unchanged { get; set; }
    /// <summary>Partien (Kapitel) im gesendeten PGN.</summary>
    public int Games { get; set; }
}
