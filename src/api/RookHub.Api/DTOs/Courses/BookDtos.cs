using System.ComponentModel.DataAnnotations;
using RookHub.Api.Models;

namespace RookHub.Api.DTOs.Courses;

/// <summary>Buch inkl. Pool-Flags und Puzzle-Anzahl (für die Admin-Bücher-Liste).</summary>
public class BookDto
{
    public int Id { get; set; }
    public string FileName { get; set; } = string.Empty;
    public string DisplayName { get; set; } = string.Empty;
    public string? Difficulty { get; set; }
    public int? Rating { get; set; }
    public int? MinElo { get; set; }
    public int? MaxElo { get; set; }
    public string? Tags { get; set; }
    public string? Description { get; set; }
    public bool ForDaily { get; set; }
    public bool ForRandom { get; set; }
    public bool ForBlind { get; set; }
    /// <summary>Auf der Kinderseite als Kurs angeboten (öffnet die Aufgaben dort ohne Anmeldung).</summary>
    public bool ForKids { get; set; }
    /// <summary>Eigene Titel auf KidHub je Sprache (de/en/hr/hu); leer = der Buchname.</summary>
    public Dictionary<string, string> KidsTitles { get; set; } = new();
    /// <summary>Öffentlich = ohne Registrierung als Kurs über den Direkt-Link nutzbar.</summary>
    public bool IsPublic { get; set; }
    /// <summary>Optionaler Kurz-Alias eines öffentlichen Kurses (Kurz-URL /{slug}); null = keiner.</summary>
    public string? PublicSlug { get; set; }
    /// <summary>Art des Buchs (Puzzle/Study) fürs Trainingsziel-Routing.</summary>
    public BookKind Kind { get; set; }
    public int PuzzleCount { get; set; }
    /// <summary>Besitzer eines privaten Buchs (Nutzer-Import/-Upload); <c>null</c> = globales Buch (N9-010).</summary>
    public int? OwnerUserId { get; set; }
    /// <summary>Benutzername des Besitzers, damit die Admin-Liste gleichnamige Kopien unterscheidet.</summary>
    public string? OwnerName { get; set; }
    /// <summary>Gruppen-Ids, die dieses Buch als Kurs sehen dürfen (für die Admin-Zuweisung).</summary>
    public List<int> AccessGroupIds { get; set; } = new();
    public DateTime CreatedAt { get; set; }
    public DateTime UpdatedAt { get; set; }
}

/// <summary>Setzt die vollständige Liste der Gruppen, die ein Buch als Kurs sehen dürfen.</summary>
public class SetBookGroupsDto
{
    public List<int> GroupIds { get; set; } = new();
}

/// <summary>Editierbare Felder eines Buchs (Pool-Flags + Metadaten).</summary>
public class UpdateBookDto
{
    [MaxLength(200)]
    public string? DisplayName { get; set; }
    [MaxLength(50)]
    public string? Difficulty { get; set; }
    [Range(1, 10)]
    public int? Rating { get; set; }
    /// <summary>Untere Elo-Grenze; <c>null</c> = unverändert, <c>0</c> = Grenze entfernen.</summary>
    [Range(0, 3500)]
    public int? MinElo { get; set; }
    /// <summary>Obere Elo-Grenze; <c>null</c> = unverändert, <c>0</c> = Grenze entfernen.</summary>
    [Range(0, 3500)]
    public int? MaxElo { get; set; }
    [MaxLength(200)]
    public string? Tags { get; set; }
    [MaxLength(2000)]
    public string? Description { get; set; }
    public bool? ForDaily { get; set; }
    public bool? ForRandom { get; set; }
    public bool? ForBlind { get; set; }
    /// <summary>Auf der Kinderseite als Kurs anbieten.</summary>
    public bool? ForKids { get; set; }
    /// <summary>Eigene Titel auf KidHub je Sprache (de/en/hr/hu) — ersetzt alle; leerer Wert = keiner in
    /// dieser Sprache; <c>null</c> = unverändert.</summary>
    public Dictionary<string, string?>? KidsTitles { get; set; }
    // Kein IsCalculation: der Kalkulations-Modus wird auf der KURS-Detailseite vom Besitzer (bzw.
    // einem Admin) geschaltet — siehe PUT /api/courses/{bookId}/calculation.
    /// <summary>Öffentlich = ohne Registrierung als Kurs über den Direkt-Link nutzbar.</summary>
    public bool? IsPublic { get; set; }
    /// <summary>Kurz-Alias eines öffentlichen Kurses (Kurz-URL /{slug}). Leerstring = Alias entfernen;
    /// null = unverändert lassen. Wird serverseitig normalisiert/validiert (a-z0-9-, eindeutig, reserviert).</summary>
    [MaxLength(40)]
    public string? PublicSlug { get; set; }
    /// <summary>Art des Buchs (Puzzle/Study); fürs Trainingsziel-Routing der Kurszeit.</summary>
    public BookKind? Kind { get; set; }
}

/// <summary>Ergebnis eines PGN-Buch-Imports.</summary>
public class BookImportResultDto
{
    public List<BookImportItemDto> Books { get; set; } = new();
    public int TotalImported { get; set; }
    public int TotalSkipped { get; set; }
    /// <summary>Spiele, die der Parser verworfen hat (kein FEN/Round, keine Mainline, Grundstellung ohne [%tqu]).</summary>
    public int TotalInvalid { get; set; }
}

public class BookImportItemDto
{
    public int BookId { get; set; }
    public string FileName { get; set; } = string.Empty;
    public int Imported { get; set; }
    /// <summary>Duplikate (LineId schon in DB oder im selben Batch doppelt).</summary>
    public int Skipped { get; set; }
    /// <summary>Bestehende Linien, die beim Neu-Aufbereiten (veraltetes Buch) in-place aktualisiert wurden.</summary>
    public int Updated { get; set; }
    /// <summary>Spiele, die der Parser verworfen hat (kein FEN/Round, keine Mainline, Grundstellung ohne [%tqu]).</summary>
    public int Invalid { get; set; }
    /// <summary>Vorhandene Linien, zu denen im neuen Text nichts kam: sie bleiben unverändert (nur bei Kursen, deren
    /// Linien über Lektion und Inhalt erkannt werden, <c>CourseLineIdentity</c>; sonst 0).</summary>
    public int Kept { get; set; }
}
