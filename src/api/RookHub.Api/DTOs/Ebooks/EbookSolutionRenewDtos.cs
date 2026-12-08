using System.ComponentModel.DataAnnotations;

namespace RookHub.Api.DTOs.Ebooks;

/// <summary>Nicht mehr zur Stellung passende Stockfish-Linien ersetzen oder entfernen (<c>POST /api/admin/ebooks/diagrams/solutions/renew</c>).
/// Zurücknehmen mit <see cref="EbookRestoreSolutionsDto"/>, Ergebnis wie beim Kürzen (<see cref="EbookShortenSolutionsResultDto"/>).</summary>
public class EbookRenewSolutionsDto
{
    [Required, MaxLength(EbookShortenSolutionsDto.MaxItems)] public List<EbookRenewSolutionItemDto> Items { get; set; } = new();
    /// <summary>Nur prüfen, nichts speichern.</summary>
    public bool DryRun { get; set; }
}

public class EbookRenewSolutionItemDto
{
    public int DiagramId { get; set; }
    /// <summary>Die Stellung, für die gerechnet wurde — steht inzwischen eine andere da → <c>invalid</c>.</summary>
    public string? Fen { get; set; }
    /// <summary>Die gespeicherte, unpassende Linie (UCI) — steht inzwischen eine andere da → <c>invalid</c>.</summary>
    public string? Uci { get; set; }
    /// <summary>Die neu gerechnete Linie (UCI); leer = alte Linie nur entfernen.</summary>
    public string? NewUci { get; set; }
    /// <summary>Neue Bewertung für die Seite am Zug; Pflicht bei zulässiger Stellung, leer bei unzulässiger.</summary>
    public int? EngineEval { get; set; }
}
