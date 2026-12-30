namespace RookHub.Api.Models;

/// <summary>
/// „Partien prüfen“: eine Abweichung, die Absicht war und nicht mehr in der Liste stehen soll. Gemerkt wird die Stellung samt
/// gespieltem Zug, nicht die Partie: derselbe Zug zählt auch in späteren Partien nicht mehr, ein anderer Zug an derselben Stelle
/// schon.
/// </summary>
public class RepertoireGameCheckHide
{
    public int Id { get; set; }
    public int UserId { get; set; }
    public AppUser? User { get; set; }
    /// <summary>Eigene Farbe in der Partie, <c>w</c> oder <c>b</c>.</summary>
    public string Color { get; set; } = string.Empty;
    /// <summary>Stellung vor dem Zug, Schlüssel wie im Stellungsindex (<c>RepertoirePositionIndexer.HashFen</c>).</summary>
    public long KeyHash { get; set; }
    public string Uci { get; set; } = string.Empty;
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}
