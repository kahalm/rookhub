namespace RookHub.Api.Models;

/// <summary>
/// Abspielstand eines Kontos in einem seiner gesicherten Videos (Video-Archiv, 1.187.0, Wunsch 20.12.2026: „wenn ich ein
/// video ansehe soll er sich den progress merken und an der stelle weiterspielen/anzeigen dass ich es gesehen habe“).
/// Eine Zeile je Verknüpfung (<see cref="UserVideo"/> ist schon je Konto) — der Besitz folgt der Verknüpfung, auch beim
/// Übernehmen eines Gastprofils. Fehlt die Zeile, ist das Video unangesehen.
/// </summary>
public class UserVideoProgress : IUserVideoPlaybackState
{
    /// <summary>Primärschlüssel und FK auf die Verknüpfung (Cascade).</summary>
    public int UserVideoId { get; set; }
    public UserVideo? UserVideo { get; set; }

    /// <summary>Zuletzt gemeldete Abspielstelle in Sekunden.</summary>
    public double PositionSec { get; set; }

    /// <summary>Länge des Videos laut Player (sonst die der Datei).</summary>
    public double DurationSec { get; set; }

    /// <summary>Erstmals zu Ende bzw. zu mindestens 90 % angesehen; bleibt beim erneuten Ansehen stehen.</summary>
    public DateTime? WatchedAt { get; set; }

    public DateTime UpdatedAt { get; set; }
}
