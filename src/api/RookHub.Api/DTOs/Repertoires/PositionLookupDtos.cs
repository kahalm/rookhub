using System.ComponentModel.DataAnnotations;

namespace RookHub.Api.DTOs.Repertoires;

/// <summary>Anfrage: „In welchen Repertoire-Linien kommt diese Stellung vor?" — FEN der Stellung.</summary>
public class PositionLookupRequestDto
{
    /// <summary>Obergrenze für das FEN-Feld der Stellungs-Endpunkte (Lookup, Baum, Ähnlichkeit). Eine
    /// legale FEN hat unter 100 Zeichen; ohne Deckel zerlegte der Dienst einen 15-MB-Rumpf per
    /// <c>Split(' ')</c> und allozierte dabei Hunderte MiB je Anfrage — [ApiController] lehnt jetzt mit 400 ab.</summary>
    public const int MaxFenLength = 120;

    [MaxLength(MaxFenLength)]
    public string Fen { get; set; } = string.Empty;

    /// <summary>Optional: nur dieses Repertoire, seine Linien seitenweise (<see cref="Skip"/>/<see cref="Take"/>). Ohne
    /// kommt die Übersicht über alle Repertoires mit höchstens 20 Linien je Repertoire und der Gesamtzahl.</summary>
    public int? RepertoireId { get; set; }
    public int Skip { get; set; }
    /// <summary>Seitengröße bei <see cref="RepertoireId"/> (höchstens 500); 0 = alle Linien des Repertoires.</summary>
    public int Take { get; set; }

    /// <summary>Optional: nur Linien dieser Trainingsfarbe (<c>w</c>/<c>b</c>), Regel wie im Gesamtbaum.</summary>
    public string? Color { get; set; }
    /// <summary>Optional: nur die Auswahl des Gesamtbaums durchsuchen (<see cref="MergedTreeRequestDto.Include"/>). Gilt, sobald
    /// <see cref="Include"/>, <see cref="Exclude"/> oder <see cref="Only"/> gesetzt ist, auch als leere Liste; ohne sie zählen alle lesbaren.</summary>
    [MaxLength(MergedTreeRequestDto.MaxRepertoireIds)]
    public List<int>? Include { get; set; }
    /// <inheritdoc cref="Include"/>
    [MaxLength(MergedTreeRequestDto.MaxRepertoireIds)]
    public List<int>? Exclude { get; set; }
    /// <inheritdoc cref="MergedTreeRequestDto.Only"/>
    [MaxLength(MergedTreeRequestDto.MaxRepertoireIds)]
    public List<int>? Only { get; set; }
}

/// <summary>Antwort: Treffer gruppiert nach Repertoire → Linie (Kapitel/Linienname).</summary>
public class PositionLookupResultDto
{
    public List<RepertoirePositionMatchDto> Repertoires { get; set; } = new();
    /// <summary>Lesbare Repertoires, deren Stellungsindex noch aufgebaut wird (neu, geändert, Nachfüll-Lauf nach dem
    /// Deploy) — sie sind in <see cref="Repertoires"/> noch nicht durchsucht. 0 = Ergebnis vollständig.</summary>
    public int PendingRepertoires { get; set; }
    /// <summary>So viele Repertoires darf der User lesen (mit Index oder ausstehend) — für „in allen N Repertoires". Mit
    /// <c>include</c>/<c>exclude</c> nur die gewählten.</summary>
    public int ReadableRepertoires { get; set; }
    /// <summary>Summe der <see cref="RepertoirePositionMatchDto.LineCount"/> (alle Fundstellen, nicht nur die gelieferten).</summary>
    public int TotalLines { get; set; }
}

public class RepertoirePositionMatchDto
{
    public int RepertoireId { get; set; }
    public string RepertoireName { get; set; } = string.Empty;
    /// <summary>Enum-Name des <see cref="Models.RepertoireKind"/> (None/Opening/Middlegame/Endgame).</summary>
    public string Kind { get; set; } = string.Empty;
    /// <summary><c>true</c>, wenn dieses Repertoire mit dem User geteilt wurde (nicht sein eigenes).</summary>
    public bool Shared { get; set; }
    /// <summary>Alle Linien dieses Repertoires mit der Stellung. <see cref="Lines"/> trägt davon nur eine Scheibe
    /// (Übersicht: die ersten 20; sonst die angefragte Seite).</summary>
    public int LineCount { get; set; }
    public List<RepertoireLineMatchDto> Lines { get; set; } = new();
}

public class RepertoireLineMatchDto
{
    /// <summary>Kapitel = PGN-<c>[Black]</c>-Header (Chessable-Konvention). Kann leer sein.</summary>
    public string Chapter { get; set; } = string.Empty;
    /// <summary>Linienname = PGN-<c>[White]</c>-Header. Kann leer sein.</summary>
    public string LineName { get; set; } = string.Empty;
    /// <summary>0-basierter Index der Linie innerhalb des kombinierten Repertoire-PGN
    /// (gleiche Reihenfolge wie <c>GET /api/repertoires/{id}/pgn</c> → <c>parsePgnText</c>).</summary>
    public int GameIndex { get; set; }
    /// <summary>Anzahl Halbzüge bis zur Stellung auf der Hauptlinie (0 = Ausgangsstellung);
    /// <c>-1</c>, wenn die Stellung nur in einer Variante vorkommt.</summary>
    public int Ply { get; set; }
}

// ===== Baummodus: dieselben Treffer als zusammengeführter Zugbaum =====

/// <summary>Anfrage des Baummodus: FEN der Stellung + gewünschte Halbzug-Tiefe (0 = Server-Default).</summary>
public class PositionTreeRequestDto
{
    [MaxLength(PositionLookupRequestDto.MaxFenLength)]
    public string Fen { get; set; } = string.Empty;
    public int MaxDepth { get; set; }
}

/// <summary>Antwort des Baummodus: je Repertoire die ab der gesuchten Stellung möglichen
/// Fortsetzungen, über alle Linien/Varianten zusammengeführt.</summary>
public class PositionTreeResultDto
{
    public List<RepertoirePositionTreeDto> Repertoires { get; set; } = new();
    /// <summary><c>true</c>, wenn das Zeitbudget der Anfrage aufgebraucht war, bevor alle Linien durchsucht
    /// waren — das zuletzt gelieferte Repertoire ist dann womöglich nur zum Teil durchsucht, die übrigen fehlen.
    /// Das <c>truncated</c> je Repertoire meint davon unabhängig nur die Knoten-Obergrenze.</summary>
    public bool Truncated { get; set; }
    /// <summary>Wege in den Gesamtbaum: je Farbe, in der die Stellung vorkommt, die kürzeste Zugfolge aus der Grundstellung
    /// (Weiß zuerst). Leer, wenn sie nur in Linien mit eigener Ausgangsstellung steht.</summary>
    public List<PositionTreePathDto> Paths { get; set; } = new();
}

public class PositionTreePathDto
{
    /// <summary>Farbe des Gesamtbaums, <c>w</c> oder <c>b</c>.</summary>
    public string Color { get; set; } = string.Empty;
    public List<string> Moves { get; set; } = new();
}

public class RepertoirePositionTreeDto
{
    public int RepertoireId { get; set; }
    public string RepertoireName { get; set; } = string.Empty;
    /// <summary>Enum-Name des <see cref="Models.RepertoireKind"/> (None/Opening/Middlegame/Endgame).</summary>
    public string Kind { get; set; } = string.Empty;
    /// <summary><c>true</c>, wenn dieses Repertoire mit dem User geteilt wurde (nicht sein eigenes).</summary>
    public bool Shared { get; set; }
    /// <summary>Zugalternativen direkt ab der gesuchten Stellung (Wurzelebene des Baums).</summary>
    public List<PositionTreeNodeDto> Moves { get; set; } = new();
    /// <summary>Wie viele Linien-Vorkommen (Hauptlinie + Varianten) die Stellung enthalten.</summary>
    public int Occurrences { get; set; }
    /// <summary><c>true</c>, wenn der Baum an der Knoten-Obergrenze abgeschnitten wurde
    /// (Frontend zeigt dann einen Hinweis statt Vollständigkeit zu suggerieren).</summary>
    public bool Truncated { get; set; }
}

/// <summary>Ein Zug im Baum. <see cref="Children"/> sind die im Repertoire folgenden Antworten.</summary>
public class PositionTreeNodeDto
{
    /// <summary>SAN ohne Schach-/Bewertungszeichen (der PGN-Tokenizer strippt <c>+#!?</c>).</summary>
    public string San { get; set; } = string.Empty;
    /// <summary>Anzahl Linien-Pfade, die durch diesen Zug laufen (Verzweigungs-Gewicht).</summary>
    public int Count { get; set; }
    /// <summary><c>true</c>, wenn hier mindestens eine Linie endet.</summary>
    public bool IsEnd { get; set; }
    /// <summary>Kapitel/Linie/Index — nur gesetzt, wenn ab hier GENAU EINE Linie durchläuft
    /// (dann kann das Frontend „Trainieren"/„Ansehen" wie in der Listenansicht anbieten).</summary>
    public string? Chapter { get; set; }
    public string? LineName { get; set; }
    public int? GameIndex { get; set; }
    public List<PositionTreeNodeDto> Children { get; set; } = new();
}
