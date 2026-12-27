using System.ComponentModel.DataAnnotations;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace RookHub.Api.DTOs.Repertoires;

/// <summary>Anfrage „Kommentare zur Stellung“; Farbe und Auswahl wie im Gesamtbaum (<see cref="MergedTreeRequestDto"/>).</summary>
public class PositionCommentsRequestDto
{
    [MaxLength(PositionLookupRequestDto.MaxFenLength)]
    public string Fen { get; set; } = string.Empty;
    /// <summary>Trainierte Seite, <c>w</c> oder <c>b</c>.</summary>
    public string Color { get; set; } = string.Empty;
    [MaxLength(MergedTreeRequestDto.MaxRepertoireIds)]
    public List<int>? Include { get; set; }
    [MaxLength(MergedTreeRequestDto.MaxRepertoireIds)]
    public List<int>? Exclude { get; set; }
    [MaxLength(MergedTreeRequestDto.MaxRepertoireIds)]
    public List<int>? Only { get; set; }
}

public class PositionCommentsResultDto
{
    /// <summary>Gewählte Repertoires, deren Stellungsindex noch aufgebaut wird; ihre Kommentare fehlen noch.</summary>
    public int PendingRepertoires { get; set; }
    /// <summary>Nicht alle Linien gelesen (Zahl der Linien oder Zeit).</summary>
    public bool Truncated { get; set; }
    public List<PositionCommentDto> Comments { get; set; } = [];
    /// <summary>Zeichen an den Zügen aus dieser Stellung, je Zug und Urteil ein Eintrag.</summary>
    public List<PositionMarkDto> Marks { get; set; } = [];
}

/// <summary>Ein Urteil über einen Zug und die Repertoires, die es so schreiben.</summary>
public class PositionMarkDto
{
    /// <summary>Zug aus der Stellung, englisch, ohne Zeichen und ohne Schach.</summary>
    public string San { get; set; } = string.Empty;
    /// <summary>„!“, „?“, „!!“, „??“, „!?“ oder „?!“; sonst <c>null</c>.</summary>
    public string? Sign { get; set; }
    /// <summary>„=“, „∞“, „⩲“, „⩱“, „±“, „∓“, „+−“ oder „−+“; sonst <c>null</c>.</summary>
    public string? Evaluation { get; set; }
    public List<string> Repertoires { get; set; } = [];
}

/// <summary>Woher ein Kommentar stammt; die Reihenfolge ist die der Anzeige.</summary>
[JsonConverter(typeof(PositionCommentKindConverter))]
public enum PositionCommentKind { Chapter, Info, Variation }

/// <summary>Kleingeschrieben im JSON.</summary>
public sealed class PositionCommentKindConverter() : JsonStringEnumConverter<PositionCommentKind>(JsonNamingPolicy.CamelCase);

public class PositionCommentDto
{
    /// <summary>Reiner Text, ohne <c>[%…]</c>-Befehle. Er stammt aus dem PGN und ist nie als HTML zu lesen.</summary>
    public string Text { get; set; } = string.Empty;
    /// <summary>Zug vor einem Text, der mitten im Satz beginnt, englisch mit Nummer („4.g3“); sonst <c>null</c>.</summary>
    public string? MoveBefore { get; set; }
    /// <summary>Zug nach einem Text, der mitten im Satz endet („4...d5“); sonst <c>null</c>.</summary>
    public string? MoveAfter { get; set; }
    /// <summary>Die beste Art seiner Fundstellen.</summary>
    public PositionCommentKind Kind { get; set; }
    public List<PositionCommentPlaceDto> Places { get; set; } = [];
}

public class PositionCommentPlaceDto
{
    public int RepertoireId { get; set; }
    public string RepertoireName { get; set; } = string.Empty;
    public bool Shared { get; set; }
    public string Chapter { get; set; } = string.Empty;
    /// <summary>Die erste Linie des Kapitels mit diesem Text, unter ihnen eine der besten Art.</summary>
    public string LineName { get; set; } = string.Empty;
    public int GameIndex { get; set; }
    /// <summary>Halbzüge ihrer Hauptlinie bis zum Kommentar; bei einer Nebenvariante bis zu dem Zug, unter dem sie steht.</summary>
    public int Ply { get; set; }
    /// <summary>So viele Linien des Kapitels tragen den Text zu dieser Stellung.</summary>
    public int LineCount { get; set; }
    public PositionCommentKind Kind { get; set; }
}
