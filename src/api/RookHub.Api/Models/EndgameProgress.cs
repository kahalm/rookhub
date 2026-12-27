namespace RookHub.Api.Models;

/// <summary>
/// Zähler EINES Geräts für eine Übung des Endspieltrainers. Je Gerät eine Zeile, damit dasselbe Hochladen beliebig oft
/// wiederholt werden darf, ohne doppelt zu zählen; der Stand des Kontos ist die Summe über die Geräte.
/// </summary>
public class EndgameProgress
{
    public int Id { get; set; }
    public int UserId { get; set; }
    public AppUser User { get; set; } = null!;
    /// <summary>Zufallskennung, die das Gerät je Konto vergibt.</summary>
    public string DeviceId { get; set; } = null!;
    /// <summary>Übung, z. B. <c>queen</c> oder <c>queen-rook-strong-philidor</c>. Vergibt die Oberfläche.</summary>
    public string Key { get; set; } = null!;
    public int Solved { get; set; }
    /// <summary>Kleinster Abstand zum besten Ergebnis in Zügen; <c>null</c> = noch keine gewertete Partie.</summary>
    public int? Best { get; set; }
    public DateTime UpdatedAt { get; set; }
}

/// <summary>
/// Was das Konto von den Einstellungen eines Geräts schon übernommen hat. Ein Gerät, dem die Antwort verloren ging, schickt
/// dieselbe Änderung später noch einmal; ohne die Nummer überschriebe sie die neuere eines anderen Geräts.
/// </summary>
public class EndgameDevice
{
    public int Id { get; set; }
    public int UserId { get; set; }
    public AppUser User { get; set; } = null!;
    public string DeviceId { get; set; } = null!;
    /// <summary>Höchste übernommene Änderungsnummer; das Gerät zählt sie bei jeder Änderung hoch.</summary>
    public int Seq { get; set; }
    public DateTime UpdatedAt { get; set; }
}

/// <summary>Schalter oder Auswahl im Endspieltrainer, gilt für alle Geräte des Kontos.</summary>
public class EndgameSetting
{
    public int Id { get; set; }
    public int UserId { get; set; }
    public AppUser User { get; set; } = null!;
    public string Key { get; set; } = null!;
    public string Value { get; set; } = null!;
    public DateTime UpdatedAt { get; set; }
}
