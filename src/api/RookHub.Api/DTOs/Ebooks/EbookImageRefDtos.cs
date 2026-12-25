using System.ComponentModel.DataAnnotations;

namespace RookHub.Api.DTOs.Ebooks;

/// <summary>Bildzuordnung vorhandener Diagramme berichtigen (<c>POST /api/admin/ebooks/diagrams/image-refs</c>).</summary>
public class EbookBulkImageRefsDto
{
    public const int MaxItems = 2000;
    [Required, MaxLength(MaxItems)] public List<EbookBulkImageRefItemDto> Items { get; set; } = new();
    /// <summary>Kennung in der Protokollzeile (≤ 40); leer → <c>bulk</c>.</summary>
    [MaxLength(40)] public string? Reason { get; set; }
    /// <summary>Nur prüfen, nichts speichern.</summary>
    public bool DryRun { get; set; }
}

public class EbookBulkImageRefItemDto
{
    public int DiagramId { get; set; }
    /// <summary>Gespeicherter Bildpfad laut Vorbereitung (<c>null</c> = leer); weicht er ab → <c>conflict</c>.</summary>
    public string? OldImageRef { get; set; }
    /// <summary>Neuer Bildpfad im EPUB (≤ 300); <c>null</c> leert Bildpfad und Kapitel.</summary>
    public string? ImageRef { get; set; }
    /// <summary>Spine-Kapitel (1-basiert), in dem das Bild vorkommt.</summary>
    public int? EpubChapter { get; set; }
}

public class EbookBulkImageRefsResultDto
{
    public bool DryRun { get; set; }
    public string Reason { get; set; } = string.Empty;
    public int Ok { get; set; }
    public int Unchanged { get; set; }
    public int Conflict { get; set; }
    public int Invalid { get; set; }
    public int NotFound { get; set; }
    /// <summary>Geschriebene Diagramme (bei <c>dryRun</c> 0).</summary>
    public int Saved { get; set; }
    /// <summary>Bücher, von denen wegen eines Fehlers NICHTS geschrieben wird — auch nicht ihre Einträge mit <c>ok</c>.</summary>
    public List<EbookImageRefBlockedBookDto> BlockedBooks { get; set; } = new();
    public List<EbookBulkImageRefItemResultDto> Items { get; set; } = new();
}

public class EbookImageRefBlockedBookDto
{
    public int EbookId { get; set; }
    public string Error { get; set; } = string.Empty;
}

public class EbookBulkImageRefItemResultDto
{
    public int DiagramId { get; set; }
    public int? EbookId { get; set; }
    /// <summary><c>ok</c> | <c>unchanged</c> | <c>conflict</c> | <c>invalid</c> | <c>notfound</c>.</summary>
    public string Status { get; set; } = string.Empty;
    /// <summary>Wirklich geschrieben? <c>false</c> bei <c>dryRun</c> und in gesperrten Büchern.</summary>
    public bool Saved { get; set; }
    /// <summary>Gespeicherter Wert vor dem Aufruf.</summary>
    public string? OldImageRef { get; set; }
    public int? OldEpubChapter { get; set; }
    public string? ImageRef { get; set; }
    public int? EpubChapter { get; set; }
    public string? Error { get; set; }
}
