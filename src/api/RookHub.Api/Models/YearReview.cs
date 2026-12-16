using System.ComponentModel.DataAnnotations;

namespace RookHub.Api.Models;

/// <summary>
/// Jahresrückblick eines Kontos für EIN Kalenderjahr: Zeitzone, eigene Ergänzungen, öffentlicher Link und die von außen
/// geholten Werte (chess.com, Lichess, FIDE). Die Zählung selbst wird nicht gespeichert, sondern bei jedem Aufruf aus den
/// Trainingsdaten gerechnet. Ohne Zeile gelten die Vorgaben; angelegt wird sie beim ersten Abruf von außen oder beim
/// ersten Speichern.
/// </summary>
public class YearReview
{
    public int Id { get; set; }

    public int UserId { get; set; }
    public AppUser? User { get; set; }

    public int Year { get; set; }

    /// <summary>IANA-Zeitzone des Browsers, der die Seite zuletzt geöffnet hat; <c>null</c> = Europe/Vienna.</summary>
    [MaxLength(64)]
    public string? TimeZone { get; set; }

    /// <summary>Token des öffentlichen Links <c>/year/{token}</c>; <c>null</c> = nicht öffentlich.</summary>
    [MaxLength(32)]
    public string? ShareToken { get; set; }

    /// <summary>Name des Gegners beim besten Sieg weglassen (Link, Vorschau und Bilder).</summary>
    public bool HideOpponent { get; set; }

    /// <summary>Eigene Angabe: Minuten ohne Computer, ZUSÄTZLICH zu den eingetragenen Aktivitäten.</summary>
    public int? ExtraOfflineMinutes { get; set; }

    /// <summary>Eigene Angabe: Minuten auf Chessable im ganzen Jahr, ERSETZT die erfasste Chessable-Zeit.</summary>
    public int? ChessableMinutes { get; set; }

    /// <summary>Eigene Angabe: Züge auf Chessable im ganzen Jahr, ERSETZT die erfassten.</summary>
    public int? ChessableMoves { get; set; }

    /// <summary>Eigene Angabe: längste Serie auf Chessable (erster und letzter Tag). Es entstehen daraus keine Trainingstage.</summary>
    public DateOnly? ChessableStreakFrom { get; set; }
    public DateOnly? ChessableStreakTo { get; set; }

    /// <summary>Selbst gewählte Partie für „bester Sieg“ (<see cref="SavedGame"/>, kein Fremdschlüssel); <c>null</c> = automatisch.</summary>
    public int? BestWinGameId { get; set; }

    /// <summary>Selbst ergänzter Titel des Gegners (IM, GM …); <c>null</c> = der gefundene.</summary>
    [MaxLength(5)]
    public string? BestWinTitle { get; set; }

    /// <summary>Werte von chess.com, Lichess und FIDE (<c>YearReviewExternalData</c>).</summary>
    public string? ExternalJson { get; set; }

    /// <summary>Wann der letzte Abruf von außen zu Ende war (auch ein gescheiterter).</summary>
    public DateTime? ExternalFetchedAt { get; set; }

    /// <summary>Offene Anforderung an den <c>YearReviewExternalWorker</c>; <c>null</c> = nichts zu holen.</summary>
    public DateTime? ExternalRequestedAt { get; set; }

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}
