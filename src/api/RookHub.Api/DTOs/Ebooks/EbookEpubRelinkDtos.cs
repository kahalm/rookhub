namespace RookHub.Api.DTOs.Ebooks;

/// <summary>Ergebnis EINES Buchs beim Nachverknüpfen PDF-Diagramme ↔ EPUB-Bilder (1.073.0,
/// <c>POST /api/admin/ebooks/relink-epub</c>). Gezählt werden die lesbaren Diagramme aus dem PDF (Lage im PDF, <c>W &gt; 0</c>).</summary>
public class EbookEpubRelinkBookDto
{
    public int EbookId { get; set; }
    public string Title { get; set; } = string.Empty;
    /// <summary><c>linked</c> (geschrieben), <c>dry-run</c> (nur gerechnet), <c>unchanged</c> (nichts Neues), <c>no-epub</c>,
    /// <c>no-diagrams</c>, <c>recognition-pending</c> (die Erkennung läuft ohnehin und verknüpft selbst), <c>file-missing</c>,
    /// <c>not-found</c>, <c>error</c>.</summary>
    public string Status { get; set; } = string.Empty;
    /// <summary>Lesbare PDF-Diagramme des Buchs.</summary>
    public int Diagrams { get; set; }
    /// <summary>Davon vorher schon mit einem EPUB-Bild verknüpft.</summary>
    public int LinkedBefore { get; set; }
    /// <summary>Danach verknüpft (bei <c>dryRun</c>: wäre verknüpft).</summary>
    public int LinkedAfter { get; set; }
    /// <summary>Ohne passendes EPUB-Bild (<see cref="Diagrams"/> − <see cref="LinkedAfter"/>).</summary>
    public int Unmatched { get; set; }
    /// <summary>Hand-korrigierte Diagramme (<c>EbookDiagramCorrections</c>), für die ein Bild gefunden wurde — bleiben unangetastet.</summary>
    public int SkippedCorrected { get; set; }
    /// <summary>Lesbare Brettbilder im EPUB.</summary>
    public int EpubImages { get; set; }
    public double Seconds { get; set; }
    public string? Error { get; set; }
}

/// <summary>Stand des (letzten) Nachverknüpfungs-Laufs, <c>GET /api/admin/ebooks/relink-epub</c>.</summary>
public class EbookEpubRelinkJobDto
{
    /// <summary><c>false</c>: es lief seit dem Start der API noch kein Lauf (dann sind die anderen Felder leer).</summary>
    public bool Exists { get; set; }
    public Guid JobId { get; set; }
    public bool DryRun { get; set; }
    /// <summary>Ein Buch (<c>?id=</c>) oder <c>null</c> = alle betroffenen.</summary>
    public int? EbookId { get; set; }
    public bool Running { get; set; }
    public bool Cancelled { get; set; }
    public DateTime StartedAt { get; set; }
    public DateTime? FinishedAt { get; set; }
    public int Total { get; set; }
    public int Done { get; set; }
    /// <summary>Summen über die fertigen Bücher.</summary>
    public int Diagrams { get; set; }
    public int LinkedBefore { get; set; }
    public int LinkedAfter { get; set; }
    public int Unmatched { get; set; }
    /// <summary>Ergebnis je Buch in Bearbeitungsreihenfolge.</summary>
    public List<EbookEpubRelinkBookDto> Books { get; set; } = new();
}
