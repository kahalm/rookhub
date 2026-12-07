using System.ComponentModel.DataAnnotations;

namespace RookHub.Api.DTOs.Ebooks;

/// <summary>Gedruckte Buchlösungen setzen (<c>POST /api/admin/ebooks/diagrams/solutions</c>).</summary>
public class EbookBulkSolutionsDto
{
    public const int MaxItems = 2000;
    [Required, MaxLength(MaxItems)] public List<EbookBulkSolutionItemDto> Items { get; set; } = new();
    /// <summary>Kennung im Protokoll (<c>EbookSolutionCorrections.Reason</c>); leer → <c>bulk</c>.</summary>
    [MaxLength(40)] public string? Reason { get; set; }
    /// <summary>Nur berechnen, nichts speichern.</summary>
    public bool DryRun { get; set; }
}

public class EbookBulkSolutionItemDto
{
    public int DiagramId { get; set; }
    /// <summary>Hauptlinie ab der Diagrammstellung, UCI mit Leerzeichen; jeder Zug muss spielbar sein.</summary>
    public string? Uci { get; set; }
    /// <summary>Lösungstext des Buchs (≤ 3000) — daraus wird die Linie nach einer späteren Brettkorrektur neu gelesen.</summary>
    public string? Text { get; set; }
    /// <summary>Seite der Lösung im Buch.</summary>
    public int? Page { get; set; }
    /// <summary>Stellung, für die die Linie vorbereitet wurde; weicht Aufstellung oder Zugrecht ab → <c>invalid</c>.</summary>
    public string? Fen { get; set; }
}

public class EbookBulkSolutionsResultDto
{
    public bool DryRun { get; set; }
    public string Reason { get; set; } = string.Empty;
    public int Ok { get; set; }
    public int Invalid { get; set; }
    public int NotFound { get; set; }
    public int Unchanged { get; set; }
    /// <summary>Bücher, deren Lösungsprüfung neu eingereiht wurde (bzw. bei <c>dryRun</c> würde).</summary>
    public List<int> RequeuedBooks { get; set; } = new();
    public List<EbookBulkSolutionItemResultDto> Items { get; set; } = new();
}

public class EbookBulkSolutionItemResultDto
{
    public int DiagramId { get; set; }
    public int? EbookId { get; set; }
    /// <summary><c>ok</c> | <c>invalid</c> | <c>notfound</c> | <c>unchanged</c>.</summary>
    public string Status { get; set; } = string.Empty;
    public string? OldSan { get; set; }
    public string? OldSource { get; set; }
    public string? NewSan { get; set; }
    public string? Error { get; set; }
}
