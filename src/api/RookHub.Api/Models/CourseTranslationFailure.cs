using System.ComponentModel.DataAnnotations;

namespace RookHub.Api.Models;

/// <summary>
/// Wie oft die Uebersetzung EINER Kurs-Linie in EINE Sprache am Modell gescheitert ist (verworfen: zu kurz, falsche
/// Sprache, offenes Zitat, unvollstaendig) — fuer genau diesen Stand der Vorlage (<see cref="SourceHash"/>).
///
/// <para><b>Warum:</b> Manche Linien scheitern immer gleich (E-Book-Kauderwelsch, Literaturlisten, Spielerverzeichnisse
/// mit 35 000 Zeichen). Ohne Vermerk holte die Automatik ihren Kurs alle sieben Tage wieder und rechnete sie erneut. Ab
/// <c>CourseTranslationFailures.GiveUpAfter</c> Fehlschlaegen gilt die Linie als „nicht
/// uebersetzbar": Lauf, Linie und Vorauswahl der Automatik lassen sie aus, der Leser sieht den Originaltext (es gibt
/// keinen Satz). Bewusst ein eigener Vermerk und KEIN Satz mit dem Quelltext: der wuerde per Fingerabdruck in andere
/// Linien kopiert und sich als Uebersetzung ausgeben.</para>
///
/// <para>Aendert sich die Vorlage, passt <see cref="SourceHash"/> nicht mehr — die Linie ist wieder offen, der naechste
/// Fehlschlag zaehlt von vorn. Eine gelungene Uebersetzung loescht den Vermerk.</para>
/// </summary>
public class CourseTranslationFailure
{
    public int Id { get; set; }

    public int BookPuzzleId { get; set; }
    public BookPuzzle? BookPuzzle { get; set; }

    /// <summary>Zielsprache (ISO-Kuerzel wie <see cref="CommentSet.Language"/>).</summary>
    [Required, MaxLength(8)]
    public string Language { get; set; } = string.Empty;

    /// <summary>Fingerabdruck der GANZEN Linie (alle Stellen) beim letzten Fehlschlag —
    /// <c>CourseTranslationFailures.LineHash</c>.</summary>
    [Required, MaxLength(16)]
    public string SourceHash { get; set; } = string.Empty;

    public int Failures { get; set; }

    public DateTime LastFailedAt { get; set; } = DateTime.UtcNow;
}
