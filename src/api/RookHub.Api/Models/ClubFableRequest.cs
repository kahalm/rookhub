using System.ComponentModel.DataAnnotations;

namespace RookHub.Api.Models;

/// <summary>Stand eines Fable-Auftrags von außen (<see cref="ClubFableRequest"/>).</summary>
public enum ClubFableRequestStatus
{
    /// <summary>Bereitgestellt, noch nicht abgeholt.</summary>
    Pending = 0,
    /// <summary>Vom Watcher abgeholt (<see cref="ClubFableRequest.LeaseUntil"/>); nach Ablauf der Frist wieder abholbar.</summary>
    Claimed = 1,
    /// <summary>Antwort geliefert, die API hat sie noch nicht geprüft.</summary>
    Answered = 2,
    /// <summary>Geprüft und übernommen (<see cref="ClubFableRequest.Result"/>).</summary>
    Accepted = 3,
    /// <summary>Geprüft und verworfen (fremder Zug, Deckung, Bauernstruktur, zu lang) — ein zweiter Versuch folgt oder lokal.</summary>
    Rejected = 4,
    /// <summary>Fehlschlag gemeldet, Frist verstrichen oder Tagesdeckel — das lokale Modell schreibt.</summary>
    Failed = 5,
}

/// <summary>
/// Eine Fable-Begründung eines Fehler-Vergleichs, die NICHT die API über den Anthropic-Schlüssel schreibt, sondern der
/// Formular-Watcher über das Abo (1.052.0, <c>ClubMistakeComparisons:FableVia=external</c>, Wunsch 2026-11-29: „Mach die
/// Fehler-Erklärungen der Vereinspartien über das Abo“ — das Guthaben des Schlüssels war leer). Je schwächerem Kandidaten
/// und Versuch eine Zeile; die Zeilen eines Vergleichs gehen weg, sobald er fertig ist. Ablauf:
/// <see cref="Services.Engines.ClubFableExplanations.ExternalAsync"/>, Endpunkte: <see cref="Services.Engines.ClubFableQueue"/>.
/// </summary>
public class ClubFableRequest
{
    public int Id { get; set; }

    public int MoveComparisonId { get; set; }
    public MoveComparison? Comparison { get; set; }

    /// <summary>Die Kandidatenzeile des schwächeren Zuges (<see cref="MoveComparisonLine.Id"/>), ohne Fremdschlüssel — sie geht
    /// mit dem Vergleich.</summary>
    public int MoveComparisonLineId { get; set; }

    /// <summary>1 = erste Anfrage, 2 = mit Hinweis nach einer verworfenen Antwort.</summary>
    public int Attempt { get; set; } = 1;

    public ClubFableRequestStatus Status { get; set; } = ClubFableRequestStatus.Pending;

    /// <summary>Der vollständige Nutzer-Prompt (Fakten, beim zweiten Versuch samt Hinweis); der System-Prompt kommt aus dem Code.</summary>
    [Required]
    public string UserPrompt { get; set; } = string.Empty;

    /// <summary>Die gelieferte Begründung, wie sie kam (deutsche Figurenbuchstaben).</summary>
    public string? Answer { get; set; }

    /// <summary>Die übernommene Begründung (englische SAN, Merksatz eingesetzt) — nur bei <see cref="ClubFableRequestStatus.Accepted"/>.</summary>
    public string? Result { get; set; }

    /// <summary>Grund bei <see cref="ClubFableRequestStatus.Failed"/>/<see cref="ClubFableRequestStatus.Rejected"/> (cap, timeout,
    /// foreignMove, board, tooLong oder die Meldung des Watchers).</summary>
    [MaxLength(200)]
    public string? Reason { get; set; }

    public DateTime CreatedAt { get; set; }
    public DateTime? ClaimedAt { get; set; }
    public DateTime? LeaseUntil { get; set; }
    public DateTime? AnsweredAt { get; set; }
    /// <summary>Wie oft abgeholt (nach verstrichener Ausleihe erneut).</summary>
    public int Claims { get; set; }

    /// <summary>Stand setzen, Grund auf die Spaltenbreite gekürzt.</summary>
    public void Apply(ClubFableRequestStatus status, string? reason)
    {
        Status = status;
        Reason = reason is { Length: > 200 } r ? r[..200] : reason;
    }
}
