namespace RookHub.Api.Models;

/// <summary>
/// Eine Lesung „Stellung aus Bild“ — nur fürs Zählen (Tagesgrenze je Konto) und Abrechnen. Das BILD steht bewusst nicht
/// hier: der Ausschnitt lebt nur während der Anfrage im Speicher. Eine Zeile entsteht VOR dem Aufruf mit der Reserve als
/// Kosten und bekommt danach den wirklichen Betrag.
/// </summary>
public class BoardPhotoRead
{
    public int Id { get; set; }
    /// <summary>Wer gelesen hat; <c>null</c>, wenn das Konto gelöscht wurde.</summary>
    public int? UserId { get; set; }
    public AppUser? User { get; set; }
    public DateTime CreatedAt { get; set; }
    public long CostMicroUsd { get; set; }
    public int InputTokens { get; set; }
    public int OutputTokens { get; set; }
    public string Model { get; set; } = "";
    /// <summary><c>null</c> = gelesen; sonst Grund-Code. <c>running</c> = reserviert, noch nicht abgerechnet.</summary>
    public string? Error { get; set; }
}

/// <summary>
/// Verbrauch von „Stellung aus Bild“ je Kalendermonat (UTC) über ALLE Konten. Eigene Zeile statt einer Summe über
/// <see cref="BoardPhotoRead"/>: sie ist zugleich die Sperre, hinter der sich gleichzeitige Reservierungen anstellen.
/// </summary>
public class BoardPhotoMonth
{
    /// <summary>Jahr × 100 + Monat, z. B. 202612.</summary>
    public int Month { get; set; }
    public long SpentMicroUsd { get; set; }
}
