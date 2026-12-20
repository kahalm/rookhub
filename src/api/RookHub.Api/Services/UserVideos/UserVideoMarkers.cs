using RookHub.Api.DTOs.UserVideos;

namespace RookHub.Api.Services.UserVideos;

/// <summary>
/// Sprungmarken ohne echte Zeit (1.182.2): Chessable liefert für die Varianten eines Kapitelvideos oft keine Zeitmarke —
/// ältere RepCheck-Versionen schickten dann für ALLE Abschnitte 0. Mehrere Abschnitte mit derselben Startzeit 0 gelten
/// deshalb als „ohne Zeit“ (StartSec null): die Anzeige setzt sie nicht alle auf 0:00. Gilt beim Speichern und beim Lesen
/// (repariert schon gespeicherte Videos ohne erneutes Hochladen).
/// </summary>
public static class UserVideoMarkers
{
    public static List<UserVideoMarkerDto>? Untimed(List<UserVideoMarkerDto>? markers)
    {
        if (markers is not { Count: > 1 } || !markers.All(m => m.StartSec is 0)) return markers;
        foreach (var m in markers) { m.StartSec = null; m.EndSec = null; }
        return markers;
    }
}
