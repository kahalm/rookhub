using System.Text.Json.Serialization;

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
    /// <summary>Geheimes Teilnehmer-Token des Browsers (Phase 3): die Kennung gehört ab jetzt diesem Token.</summary>
    public string? ParticipantSecret { get; set; }
    public string? Name { get; set; }
    /// <summary>Name des Raums (1.103.0), vom Einstieg vorgeschlagen; leer = ohne Namen.</summary>
    public string? Title { get; set; }
    /// <summary>Regeln, Modus und Engine-Stufe von Anfang an; ohne = wie Räume vor den Regeln.</summary>
    public AnalysisRoomRulesDto? Rules { get; set; }
    public string? Mode { get; set; }
    public string? Engine { get; set; }
    /// <summary>Kommt der Raum von einer Seite mit eigener Analyse (<c>api/line-studies</c>)? Dann merkt er sich die Hauptlinie.</summary>
    public bool Study { get; set; }
}

/// <summary>Regeln des Raums: <c>Lead</c> = take|give|fixed, <c>Follow</c> = free|loose|fixed, <c>Write</c> = leader|link|all
/// (<c>RoomRules</c>). In Anfragen bleibt, was fehlt.</summary>
public class AnalysisRoomRulesDto
{
    public string? Lead { get; set; }
    public string? Follow { get; set; }
    public string? Write { get; set; }
}

/// <summary>Raum umbenennen (1.103.0, nur Besitzer-Konto); leer = Name entfernen.</summary>
public class RenameAnalysisRoomRequest
{
    public string? Title { get; set; }
}

/// <summary>Ein Eintrag in „Meine Analyseräume“ (1.103.0): eigene Räume und solche, denen das Konto beigetreten ist.
/// <c>Participants</c> = alle, die mit Bearbeitungsrecht dabei waren (mindestens die gerade Anwesenden), <c>Online</c> = gerade im Raum.</summary>
public record AnalysisRoomListItemDto(string Token, string? Title, string StartFen, IReadOnlyList<string> Pos, DateTime CreatedAt,
    DateTime LastActivityAt, int Participants, int Online, bool IsOwner, int Moves);

/// <summary>
/// Eine Operation am Raum. <c>Op</c>: <c>addMove</c> (<c>Path</c> = Elternknoten, <c>Uci</c>), <c>remove</c>, <c>promote</c>,
/// <c>mainline</c>, <c>goto</c> (je <c>Path</c> = Knoten), <c>mode</c> (<c>Mode</c> = free|shared), <c>lead</c> (Brett
/// übernehmen), <c>cursor</c> (eigene Stelle im freien Modus, nur im Speicher; 1.104.0 optional <c>Private</c> = „Privat ausprobieren“). Phase 2 (1.084.0): <c>glyph</c> (<c>Path</c>,
/// <c>Glyph</c> — leer löscht), <c>comment</c> (<c>Path</c>, <c>Text</c>), <c>editComment</c> / <c>deleteComment</c>
/// (<c>CommentId</c>, <c>Text</c>), <c>shapes</c> (<c>Path</c>, <c>Shapes</c> = die EIGENEN Formen an diesem Knoten, leer
/// löscht sie), <c>clearShapes</c> (<c>Path</c>, alle Formen dort — Leiter/Besitzer). <c>ClientOpId</c> kommt im Ereignis
/// zurück — daran erkennt der Browser seine eigene Bestätigung. Phase 3 (1.085.0): <c>engine</c> (<c>Engine</c> =
/// free|eval|off, Leiter/Besitzer), <c>lines</c> (<c>Lines</c> = geteilte Engine-Ausgabe des Leiters, ohne = Teilen aus;
/// nur im Speicher) und <c>join</c> (Teilnehmer-Token anmelden, Antwort = Nachweis für den Strom). Jede Operation trägt das
/// geheime Teilnehmer-Token im Header <c>X-Analysis-Room-Participant</c>.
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
    public string? Glyph { get; set; }
    public string? Text { get; set; }
    public string? CommentId { get; set; }
    public List<RoomShapeDto>? Shapes { get; set; }
    public string? Engine { get; set; }
    public SharedEngineLinesDto? Lines { get; set; }
    /// <summary>Nur bei <c>rules</c> (dort auch <c>Mode</c> und <c>Engine</c>).</summary>
    public AnalysisRoomRulesDto? Rules { get; set; }
    /// <summary>Nur bei <c>giveLead</c>: Kennung, die die Leitung bekommt.</summary>
    public string? To { get; set; }
    /// <summary>Nur bei <c>cursor</c> (1.104.0): „Privat ausprobieren“ an/aus; ohne = unverändert.</summary>
    public bool? Private { get; set; }
}

/// <summary>Geteilte Engine-Ausgabe (Phase 3): Stellung als Weg, Tiefe, bis zu fünf Linien. Nur im Speicher, nie in der DB.</summary>
public class SharedEngineLinesDto
{
    public List<string>? Path { get; set; }
    public int Depth { get; set; }
    public List<SharedEngineLineDto>? Lines { get; set; }
}

/// <summary>Eine Linie: Bewertung aus Sicht von Weiß (<c>Cp</c> ODER <c>Mate</c>) und Hauptvariante in UCI.</summary>
public class SharedEngineLineDto
{
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? Cp { get; set; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? Mate { get; set; }
    public List<string> Pv { get; set; } = [];
}

/// <summary>Eine gezeichnete Form: Pfeil <c>O</c>→<c>D</c> bzw. Kreis auf <c>O</c> (ohne <c>D</c>). Die Farbe ist die des Zeichners.</summary>
public class RoomShapeDto
{
    public string O { get; set; } = string.Empty;
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? D { get; set; }
}

/// <summary>Kommentar an einem Knoten (<c>By</c> = Teilnehmer-Kennung des Autors, <c>Name</c> beim Schreiben).</summary>
public record RoomCommentDto(string Id, IReadOnlyList<string> Path, string Text, string By, string Name, DateTime At, DateTime? Edited,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] bool Seed = false);

/// <summary>Die Formen eines Teilnehmers an einem Knoten samt seiner Farbe (Index in die Palette des Browsers).</summary>
public record RoomShapeSetDto(IReadOnlyList<string> Path, string By, int Color, IReadOnlyList<RoomShapeDto> Shapes);

/// <summary>Anmerkungen eines Raums: Kommentare, Formen, feste Farbe je Teilnehmer.</summary>
public record RoomNotesDto(IReadOnlyList<RoomCommentDto> Comments, IReadOnlyList<RoomShapeSetDto> Shapes,
    IReadOnlyDictionary<string, int> Colors);

/// <summary>Stand eines Raums. <c>Owned</c> = gehört einem Konto, <c>SourceLine</c> nur für dieses. <c>CanEdit</c>/<c>IsOwner</c> gelten für DIESEN Aufrufer; <c>EditKey</c> nur einmal beim Anlegen.</summary>
public record AnalysisRoomDto(string Token, string StartFen, AnalysisTreeDto Tree, int Version, string Mode, string? Leader,
    IReadOnlyList<string> Pos, string? LastMoveBy, bool CanEdit, bool IsOwner, string? EditKey = null, RoomNotesDto? Notes = null,
    string Engine = "free", string? Title = null, AnalysisRoomRulesDto? Rules = null, IReadOnlyList<string>? SourceLine = null, bool Owned = false);

/// <summary>Ereignis einer Operation (SSE <c>op</c>, Id = <c>V</c>; auch die Antwort auf das POST). Jedes Ereignis trägt den
/// ganzen Raumzustand außerhalb des Baums (Modus, Leiter, Stellung), damit ein Browser nie auseinanderläuft.</summary>
public record AnalysisRoomOpEvent(int V, string Kind, IReadOnlyList<string> Path, string? Uci, string Mode, string? Leader,
    IReadOnlyList<string> Pos, string? By, string? ById, string? ClientOpId, string? LastMoveBy)
{
    /// <summary><c>glyph</c>: neues Symbol (<c>null</c> = gelöscht).</summary>
    public string? Glyph { get; init; }
    /// <summary><c>comment</c>/<c>editComment</c>: der Kommentar.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public RoomCommentDto? Comment { get; init; }
    /// <summary><c>deleteComment</c>: welcher.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? CommentId { get; init; }
    /// <summary><c>shapes</c>: die Formen von <c>ById</c> an <c>Path</c> (leer = gelöscht).</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<RoomShapeDto>? Shapes { get; init; }
    /// <summary>Farbe von <c>ById</c> (Palette).</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? Color { get; init; }
    /// <summary><c>title</c> (1.103.0): neuer Name des Raums (leer = ohne Namen).</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Title { get; init; }
    /// <summary>Engine-Stufe des Raums (Phase 3): free | eval | off — trägt jedes Ereignis wie <c>Mode</c>.</summary>
    public string Engine { get; init; } = "free";
    /// <summary>Regeln des Raums — trägt jedes Ereignis wie <c>Mode</c>.</summary>
    public AnalysisRoomRulesDto? Rules { get; init; }
}

/// <summary>Ein Teilnehmer, der gerade im Raum ist (nur im Speicher): Name, angemeldet oder Gast, und seine Stelle.</summary>
public record AnalysisRoomParticipantDto(string Id, string Name, bool User, IReadOnlyList<string> Cursor, int Color = 0,
    bool Private = false, bool Editor = false);
