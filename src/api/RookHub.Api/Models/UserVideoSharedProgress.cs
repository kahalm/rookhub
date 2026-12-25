namespace RookHub.Api.Models;

/// <summary>Abspielstelle und Häkchen — am eigenen Video (<see cref="UserVideoProgress"/>) wie an einem geteilten (<see cref="UserVideoSharedProgress"/>).</summary>
public interface IUserVideoPlaybackState
{
    double PositionSec { get; set; }
    double DurationSec { get; set; }
    DateTime? WatchedAt { get; set; }
    DateTime UpdatedAt { get; set; }
}

/// <summary>
/// Abspielstand eines Kontos in einem Video, das ihm NICHT gehört (Kurs oder Repertoire mit ihm geteilt). Je Konto und Video eine
/// Zeile; der Besitzer sieht sie nicht. Endet die Freigabe, bleibt die Zeile liegen, ohne dass sie jemand abrufen kann — nach
/// erneutem Teilen geht es an derselben Stelle weiter. Sie geht mit dem Konto oder mit dem Video.
/// </summary>
public class UserVideoSharedProgress : IUserVideoPlaybackState
{
    /// <summary>Das ansehende Konto (Teil des Schlüssels, Cascade).</summary>
    public int UserId { get; set; }
    public AppUser? User { get; set; }

    /// <summary>Das Video des Besitzers (Teil des Schlüssels, Cascade).</summary>
    public int UserVideoId { get; set; }
    public UserVideo? UserVideo { get; set; }

    public double PositionSec { get; set; }
    public double DurationSec { get; set; }
    public DateTime? WatchedAt { get; set; }
    public DateTime UpdatedAt { get; set; }
}
