using System.ComponentModel.DataAnnotations;

namespace RookHub.Api.DTOs.Ebooks;

/// <summary>Gespeicherte Stockfish-Linien hinten kürzen (<c>POST /api/admin/ebooks/diagrams/solutions/shorten</c>).</summary>
public class EbookShortenSolutionsDto
{
    public const int MaxItems = 2000;
    [Required, MaxLength(MaxItems)] public List<EbookShortenSolutionItemDto> Items { get; set; } = new();
    /// <summary>Nur prüfen, nichts speichern.</summary>
    public bool DryRun { get; set; }
}

public class EbookShortenSolutionItemDto
{
    public int DiagramId { get; set; }
    /// <summary>Die ganze gespeicherte Linie (UCI), für die gerechnet wurde — steht inzwischen eine andere da → <c>invalid</c>.</summary>
    public string? Uci { get; set; }
    /// <summary>So viele Halbzüge bleiben (ungerade, kürzer als die Linie).</summary>
    public int Plies { get; set; }
}

/// <summary>Kürzungen zurücknehmen (<c>POST /api/admin/ebooks/diagrams/solutions/shorten/restore</c>).</summary>
public class EbookRestoreSolutionsDto
{
    [Required, MaxLength(EbookShortenSolutionsDto.MaxItems)] public List<int> DiagramIds { get; set; } = new();
    /// <summary>Nur prüfen, nichts speichern.</summary>
    public bool DryRun { get; set; }
}

public class EbookShortenSolutionsResultDto
{
    public bool DryRun { get; set; }
    public int Ok { get; set; }
    public int Invalid { get; set; }
    public int NotFound { get; set; }
    /// <summary>Schon gekürzt (fortgesetzter Lauf).</summary>
    public int Unchanged { get; set; }
    public List<EbookShortenSolutionItemResultDto> Items { get; set; } = new();
}

public class EbookShortenSolutionItemResultDto
{
    public int DiagramId { get; set; }
    /// <summary><c>ok</c> | <c>invalid</c> | <c>notfound</c> | <c>unchanged</c>.</summary>
    public string Status { get; set; } = string.Empty;
    public string? NewSan { get; set; }
    public string? Error { get; set; }
}
