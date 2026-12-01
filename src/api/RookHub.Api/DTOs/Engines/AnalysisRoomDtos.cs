namespace RookHub.Api.DTOs.Engines;

/// <summary>Raum anlegen (auch ohne Konto): Ausgangsstellung und Baum des Analysebretts, die Stelle, an der man stand, und
/// die Teilnehmer-Kennung des Browsers (wird Leiter).</summary>
public class CreateAnalysisRoomRequest
{
    public string? StartFen { get; set; }
    public AnalysisTreeDto? Tree { get; set; }
    /// <summary>Weg (UCI) zur Stellung, an der man stand.</summary>
    public List<string>? Current { get; set; }
    public string? ParticipantId { get; set; }
    public string? Name { get; set; }
}

/// <summary>
/// Eine Operation am Raum. <c>Op</c>: <c>addMove</c> (<c>Path</c> = Elternknoten, <c>Uci</c>), <c>remove</c>, <c>promote</c>,
/// <c>mainline</c>, <c>goto</c> (je <c>Path</c> = Knoten), <c>mode</c> (<c>Mode</c> = free|shared), <c>lead</c> (Brett
/// übernehmen), <c>cursor</c> (eigene Stelle im freien Modus, nur im Speicher). <c>ClientOpId</c> kommt im Ereignis zurück —
/// daran erkennt der Browser seine eigene Bestätigung.
/// </summary>
public class AnalysisRoomOpRequest
{
    public string? Op { get; set; }
    public List<string>? Path { get; set; }
    public string? Uci { get; set; }
    public string? Mode { get; set; }
    public string? ParticipantId { get; set; }
    public string? Name { get; set; }
    public string? ClientOpId { get; set; }
}

/// <summary>Stand eines Raums. <c>CanEdit</c>/<c>IsOwner</c> gelten für DIESEN Aufrufer; <c>EditKey</c> nur einmal beim Anlegen.</summary>
public record AnalysisRoomDto(string Token, string StartFen, AnalysisTreeDto Tree, int Version, string Mode, string? Leader,
    IReadOnlyList<string> Pos, string? LastMoveBy, bool CanEdit, bool IsOwner, string? EditKey = null);

/// <summary>Ereignis einer Operation (SSE <c>op</c>, Id = <c>V</c>; auch die Antwort auf das POST). Jedes Ereignis trägt den
/// ganzen Raumzustand außerhalb des Baums (Modus, Leiter, Stellung), damit ein Browser nie auseinanderläuft.</summary>
public record AnalysisRoomOpEvent(int V, string Kind, IReadOnlyList<string> Path, string? Uci, string Mode, string? Leader,
    IReadOnlyList<string> Pos, string? By, string? ById, string? ClientOpId, string? LastMoveBy);

/// <summary>Ein Teilnehmer, der gerade im Raum ist (nur im Speicher): Name, angemeldet oder Gast, und seine Stelle.</summary>
public record AnalysisRoomParticipantDto(string Id, string Name, bool User, IReadOnlyList<string> Cursor);
