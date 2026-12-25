using System.ComponentModel.DataAnnotations;

namespace RookHub.Api.DTOs.Ebooks;

/// <summary>Einzelne fehlende Diagramme eines Buchs anlegen (<c>POST /api/admin/ebooks/{id}/diagrams</c>). Unbekannte Felder
/// (Arbeitsnotizen wie <c>bezeichnung</c>, <c>beleg</c>) werden überlesen.</summary>
public class EbookAddDiagramsDto
{
    public const int MaxItems = 500;
    /// <summary>Gegenprobe: gesetzt und ungleich dem Buch in der Adresse → 400.</summary>
    public int? EbookId { get; set; }
    [Required, MaxLength(MaxItems)] public List<EbookAddDiagramItemDto> Items { get; set; } = new();
    /// <summary>Wofür die <c>gameKey</c> stehen: die Partien aus dem Import des Buchs (<see cref="EbookGamesImportDto.Games"/>).
    /// Angelegt wird keine — gesucht wird die gespeicherte Partie mit denselben Zügen.</summary>
    [MaxLength(5000)] public List<EbookGameImportItem>? Games { get; set; }
    /// <summary>Nur prüfen, nichts speichern.</summary>
    public bool DryRun { get; set; }
}

public class EbookAddDiagramItemDto
{
    /// <summary>Frei gewählte Nummer, kommt in der Antwort zurück.</summary>
    public int? Nr { get; set; }
    /// <summary>PDF-Seite, 1-basiert.</summary>
    public int Page { get; set; }
    /// <summary>Lage als Seitenanteil (0–1), Ursprung links oben.</summary>
    public double X { get; set; }
    public double Y { get; set; }
    public double W { get; set; }
    public double H { get; set; }
    public string? Fen { get; set; }
    public bool SideKnown { get; set; }
    public string? Label { get; set; }
    public string? Caption { get; set; }
    /// <summary>Dasselbe Diagramm im EPUB des Buchs (Bildpfad + Spine-Kapitel), wenn bekannt.</summary>
    public string? ImageRef { get; set; }
    public int? EpubChapter { get; set; }
    /// <summary>Partie, in der die Stellung nach <see cref="GamePly"/> Halbzügen steht.</summary>
    public string? GameKey { get; set; }
    public int? GamePly { get; set; }
    /// <summary>Gedruckte Lösung; ohne sie sucht Stockfish wie bei jedem neuen Diagramm.</summary>
    public EbookAddDiagramSolutionDto? Solution { get; set; }
}

public class EbookAddDiagramSolutionDto
{
    /// <summary>Hauptlinie ab der Diagrammstellung, UCI mit Leerzeichen; jeder Zug muss spielbar sein.</summary>
    public string? Uci { get; set; }
    public string? Text { get; set; }
    public int? Page { get; set; }
}

public class EbookAddDiagramsResultDto
{
    public int EbookId { get; set; }
    public bool DryRun { get; set; }
    public int Ok { get; set; }
    /// <summary>Schon da (gleiche Stelle, gleiche Stellung) — ein zweiter Aufruf legt nichts doppelt an.</summary>
    public int Unchanged { get; set; }
    public int Conflict { get; set; }
    public int Invalid { get; set; }
    /// <summary>Angelegte Diagramme: alle mit <c>ok</c> oder keines (<c>dryRun</c>, <c>conflict</c>, <c>invalid</c>).</summary>
    public int Added { get; set; }
    /// <summary>Lesbare Diagramme des Buchs nach dem Aufruf.</summary>
    public int DiagramCount { get; set; }
    public List<EbookAddDiagramItemResultDto> Items { get; set; } = new();
}

public class EbookAddDiagramItemResultDto
{
    public int? Nr { get; set; }
    public int Page { get; set; }
    /// <summary><c>ok</c> | <c>unchanged</c> | <c>conflict</c> | <c>invalid</c>.</summary>
    public string Status { get; set; } = string.Empty;
    /// <summary>Das neue Diagramm bzw. bei <c>unchanged</c>/<c>conflict</c> das vorhandene.</summary>
    public int? DiagramId { get; set; }
    public string? Fen { get; set; }
    public int? GameId { get; set; }
    public string? SolutionSan { get; set; }
    /// <summary>Nur bei <c>unchanged</c>: mitgeschickte Angaben, die beim vorhandenen Diagramm anders sind und nicht übernommen wurden
    /// (<c>solution</c>, <c>game</c>, <c>label</c>, <c>sideKnown</c>); <c>null</c> = keine.</summary>
    public List<string>? Differs { get; set; }
    public string? Error { get; set; }
}
