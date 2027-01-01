namespace RookHub.Api.Models;

/// <summary>
/// Eine Zeile des dauerhaften Stellungsindex der Repertoires (1.106.0): „Stellung <see cref="KeyHash"/> kommt in Linie
/// <see cref="GameIndex"/> von Repertoire <see cref="RepertoireId"/> vor". Je (Stellung, Linie) genau eine Zeile.
/// Bewusst ohne Fremdschlüssel: ein Repertoire mit Hunderttausenden Zeilen soll beim Löschen nicht in der Anfrage
/// kaskadieren — die Reste räumt <c>RepertoirePositionIndexWorker</c> in Portionen ab, und gelesen werden nur Zeilen
/// von Repertoires mit gültigem <see cref="RepertoireIndexState"/>.
/// </summary>
public class RepertoireIndexPosition
{
    /// <summary>64-Bit-Hash des Stellungs-Schlüssels <c>RepertoireReach.Key</c> (Brett + Zugrecht + Rochade).</summary>
    public long KeyHash { get; set; }
    public int RepertoireId { get; set; }
    /// <summary>Linie innerhalb des Repertoires — dieselbe Zählung wie Client-Parser und <c>RepertoireLineSource</c>.</summary>
    public int GameIndex { get; set; }
    /// <summary>Frühester Halbzug der Hauptlinie, an dem die Stellung steht; <c>-1</c> = nur in einer Variante.</summary>
    public int Ply { get; set; }
}

/// <summary>Kapitel, Name und Farbe je Linie eines indizierten Repertoires — für Trefferliste und Gesamtbaum, ohne das PGN zu
/// lesen.</summary>
public class RepertoireIndexLine
{
    public int RepertoireId { get; set; }
    public int GameIndex { get; set; }
    public string Chapter { get; set; } = string.Empty;
    public string LineName { get; set; } = string.Empty;
    /// <summary>ERKANNTE Trainingsfarbe des Kapitels (<c>"w"</c>/<c>"b"</c>, Regel: <c>RepertoireChapterColors</c>), ohne die
    /// eigenen Festlegungen: die gelten je Nutzer und kommen beim Lesen dazu. Ein Kapitel nur aus
    /// Info-Linien trägt die Farbe der übrigen Kapitel als GROSSBUCHSTABE (<c>"W"</c>/<c>"B"</c> = geerbt: legt der Nutzer die
    /// übrigen anders fest, erbt es deren neue Farbe); <c>null</c> = die sind uneins oder es gibt keine, dann zählt es für
    /// beide Farben. Gelesen wird das nur über <c>RepertoireColorFilter</c>.</summary>
    public string? Color { get; set; }
    /// <summary>Linie aus der eigenen Datei (<see cref="RepertoireFile.IsOwnLines"/>). Ältere Zeilen stehen zu Recht auf
    /// <c>false</c>: eine eigene Datei entsteht erst seit der Spalte, und ihr Schreiben setzt <c>UpdatedAt</c>.</summary>
    public bool IsOwn { get; set; }
    /// <summary>Schlüssel der Linie im Lernstand (<see cref="RepertoireCardState.CardKey"/>), <c>null</c> = Info-Linie oder noch nicht
    /// nachgetragen; gültig mit der Fassung der Zeichen (<see cref="RepertoireIndexState.MarksVersion"/>).</summary>
    public string? LineKey { get; set; }
}

/// <summary>Ein Zeichen an einem Zug: „in Linie <see cref="GameIndex"/> steht am Zug <see cref="Uci"/> aus Stellung <see cref="KeyHash"/>
/// ein ‚!‘“. Nur Züge mit Zeichen stehen hier. Ohne Fremdschlüssel wie <see cref="RepertoireIndexPosition"/>.</summary>
public class RepertoireIndexMark
{
    /// <summary>Stellung VOR dem Zug, Hash wie in <see cref="RepertoireIndexPosition"/>.</summary>
    public long KeyHash { get; set; }
    public int RepertoireId { get; set; }
    public int GameIndex { get; set; }
    public string Uci { get; set; } = string.Empty;
    /// <summary>Zugzeichen als NAG (1–6), 0 = keins.</summary>
    public byte Sign { get; set; }
    /// <summary>Bewertung als NAG (10, 13–19), 0 = keine.</summary>
    public byte Evaluation { get; set; }
}

/// <summary>
/// Stand des Stellungsindex eines Repertoires. Gültig, wenn <see cref="Complete"/>, <see cref="Version"/> gleich der
/// aktuellen Indexfassung und <see cref="SourceUpdatedAt"/> gleich <c>Repertoire.UpdatedAt</c> ist — alle Schreiber des
/// Repertoire-PGN setzen <c>UpdatedAt</c>, ein geändertes Repertoire fällt so ohne eigene Pflege je Schreibstelle auf.
/// </summary>
public class RepertoireIndexState
{
    public int RepertoireId { get; set; }
    /// <summary><c>Repertoire.UpdatedAt</c> beim Laden des PGN für diesen Index.</summary>
    public DateTime SourceUpdatedAt { get; set; }
    public int Version { get; set; }
    /// <summary><c>false</c> während des Aufbaus: die Zeilen sind unvollständig und werden nicht gelesen.</summary>
    public bool Complete { get; set; }
    /// <summary>Fassung der Zeichen (<see cref="RepertoireIndexMark"/>), getrennt von <see cref="Version"/>: fehlen nur sie, bleibt der
    /// Index gültig und der Hintergrunddienst trägt sie nach. Gelesen werden nur Zeichen der aktuellen Fassung.</summary>
    public int MarksVersion { get; set; }
    public int Lines { get; set; }
    public int Positions { get; set; }
    /// <summary>Deckel <c>MaxPositionsPerLine</c>/<c>MaxPositionsPerRepertoire</c> erreicht.</summary>
    public bool Truncated { get; set; }
    public DateTime IndexedAt { get; set; }
    /// <summary>Dauer des letzten Aufbaus (Laden, Nachspielen, Schreiben) in Millisekunden.</summary>
    public int BuildMs { get; set; }
}
