namespace RookHub.Api.Models;

/// <summary>
/// Ein Konto, das einem fremden Analyseraum beigetreten ist (1.103.0, „Meine Analyseräume“): damit die Liste auch die Räume
/// zeigt, in denen man nur mitgemacht hat. Entsteht beim Beitritt (<c>join</c>) mit Anmeldung; der Besitzer steht nicht hier.
/// Geht mit dem Raum bzw. dem Konto (Kaskade, unter InMemory ausdrücklich).
/// </summary>
public class AnalysisRoomMember
{
    public int Id { get; set; }
    public int RoomId { get; set; }
    public int UserId { get; set; }
    public DateTime JoinedAt { get; set; } = DateTime.UtcNow;
}
