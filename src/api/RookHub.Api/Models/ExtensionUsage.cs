using System.ComponentModel.DataAnnotations;

namespace RookHub.Api.Models;

/// <summary>
/// Nutzungstrichter der RepCheck-Erweiterung (1.180.0): je Konto bzw. Gastprofil EINE Zeile mit dem ersten Zeitpunkt je
/// Meilenstein. Gesetzt beim Ereignis (Token angelegt, Extension-Aufruf über <c>ExtensionUsageFilter</c>), beim Start aus dem
/// Bestand vorbelegt (Migration <c>RepCheckFunnel</c>); was sich aus vorhandenen Tabellen ableiten lässt (Kurs-Importe,
/// gespeicherte Partien, Trainingszeit, markierte Repertoires), ergänzt die Admin-Auswertung zur Laufzeit. Keine Inhalte,
/// keine IP. Gast-Übernahme: früherer Zeitpunkt gewinnt.
/// </summary>
public class ExtensionMilestone
{
    public int UserId { get; set; }
    public AppUser? User { get; set; }

    /// <summary>Browser aus dem Token-Namen („RepCheck (Chrome)“, „RepCheck-Gast (Firefox)“): chrome/firefox/edge/other.</summary>
    [MaxLength(20)]
    public string? Browser { get; set; }

    /// <summary>Erster RepCheck-Token (Ein-Klick-Verbindung, Token von Hand) bzw. Gastprofil angelegt.</summary>
    public DateTime? ConnectedAt { get; set; }
    /// <summary>Erstes Repertoire für die Prüfung markiert (über RepCheck; ältere Fälle leitet die Auswertung ab).</summary>
    public DateTime? MarkedAt { get; set; }
    /// <summary>Erster Aufruf von analyze-game überhaupt (auch ohne Repertoire).</summary>
    public DateTime? AnalyzeAttemptAt { get; set; }
    /// <summary>Erste Prüfung gegen ein markiertes Repertoire.</summary>
    public DateTime? AnalyzeAt { get; set; }
    public DateTime? CourseImportAt { get; set; }
    public DateTime? SavedGameAt { get; set; }
    public DateTime? TrainingAt { get; set; }
}

/// <summary>Ein Tag mit mindestens einem Extension-Aufruf eines Kontos (nur das Datum, je Konto und Tag eine Zeile).</summary>
public class ExtensionActivityDay
{
    public int UserId { get; set; }
    public DateOnly Day { get; set; }
}

/// <summary>
/// Anonyme Installations-Kennung von RepCheck (zufällige UUID, in der Erweiterung erzeugt) und das Konto, mit dem sie zuletzt
/// verbunden wurde — damit die Abschiedsseite nach der Deinstallation einem Konto zugeordnet werden kann.
/// </summary>
public class ExtensionInstall
{
    public int Id { get; set; }
    [MaxLength(36)]
    public string InstallId { get; set; } = string.Empty;
    public int? UserId { get; set; }
    [MaxLength(20)]
    public string? Browser { get; set; }
    [MaxLength(20)]
    public string? Version { get; set; }
    public DateTime FirstSeenAt { get; set; } = DateTime.UtcNow;
    public DateTime LastSeenAt { get; set; } = DateTime.UtcNow;
    public DateTime? UninstalledAt { get; set; }
}

/// <summary>Rückmeldung der Abschiedsseite <c>/repcheck/bye</c> (anonym, ohne IP): Grund und Freitext freiwillig.</summary>
public class ExtensionUninstallFeedback
{
    public int Id { get; set; }
    [MaxLength(36)]
    public string? InstallId { get; set; }
    [MaxLength(20)]
    public string? Reason { get; set; }
    [MaxLength(500)]
    public string? Text { get; set; }
    [MaxLength(20)]
    public string? Version { get; set; }
    [MaxLength(20)]
    public string? Browser { get; set; }
    [MaxLength(8)]
    public string? Lang { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}
