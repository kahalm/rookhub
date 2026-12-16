using System.ComponentModel.DataAnnotations;

namespace RookHub.Api.Models;

/// <summary>Kategorie der Spielzeit. Werte stehen in der Datenbank (<see cref="OnlineGameTime.Speed"/>).</summary>
public enum GameSpeed
{
    /// <summary>Blitz, dazu Bullet und UltraBullet.</summary>
    Blitz = 0,
    Rapid = 1,
    Classical = 2,
}

/// <summary>
/// Gespielte Zeit (Partiebeginn bis Partieende) auf Lichess/chess.com je UTC-Tag und Kategorie. Anders als die Partienzahl
/// (<see cref="PlayTimeDaily"/>) wird hier nie addiert: jeder Abruf schreibt die Summen seiner <see cref="Batch"/>-Einheit neu,
/// eine Wiederholung zählt also nichts doppelt.
/// </summary>
public class OnlineGameTime
{
    public int Id { get; set; }

    public int UserId { get; set; }
    public AppUser? User { get; set; }

    /// <summary>"lichess" | "chesscom".</summary>
    [MaxLength(16)]
    public string Platform { get; set; } = string.Empty;

    /// <summary>Abruf-Einheit, aus der die Zeile stammt: bei chess.com der Erste des Monatsarchivs, bei Lichess der Tag selbst. Eine
    /// Partie über den Monatswechsel steht im Archiv des ENDES, zählt aber am Tag des Beginns — ohne diese Spalte
    /// überschrieben sich zwei Archive denselben Tag.</summary>
    public DateOnly Batch { get; set; }

    /// <summary>UTC-Tag des Partiebeginns.</summary>
    public DateOnly Day { get; set; }

    public GameSpeed Speed { get; set; }
    public int Seconds { get; set; }
    public int Games { get; set; }
}
