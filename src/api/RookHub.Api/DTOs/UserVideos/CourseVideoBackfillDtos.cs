namespace RookHub.Api.DTOs.UserVideos;

/// <summary>
/// Stand des Fülllaufs der gemeinsamen Kursvideo-Ablage (1.196.0). Nur Zahlen und Kursnummern, nie Vimeo-Kennungen oder Konten.
/// <c>State</c>: <c>idle</c> (nie gestartet), <c>running</c>, <c>stopped</c> (fortsetzbar), <c>done</c>. Eine Stelle mit derselben Kennung
/// für alle zählt in <c>Full</c> UND <c>Preview</c>. <c>Total</c> ist null, bis die Kursliste gelesen ist.
/// </summary>
public sealed record CourseVideoBackfillDto
{
    public string State { get; init; } = "idle";
    public bool DryRun { get; init; }
    public DateTime? StartedAt { get; init; }
    public DateTime? UpdatedAt { get; init; }
    public DateTime? FinishedAt { get; init; }
    public int? Total { get; init; }
    public int Checked { get; init; }
    public int WithVideos { get; init; }
    /// <summary>Im Cache nicht (mehr) vorhanden oder dort nicht lesbar.</summary>
    public int Unreadable { get; init; }
    public int Slots { get; init; }
    public int Full { get; init; }
    public int Preview { get; init; }
    public int Unresolved { get; init; }
    public int Errors { get; init; }
    /// <summary>Kursnummern mit Fehler, höchstens 20.</summary>
    public List<string> FailedCourses { get; init; } = [];
    /// <summary><c>cancelled</c>, <c>cache_unreachable</c> oder <c>cache_outdated</c> (piratechess ohne den Endpunkt).</summary>
    public string? StopReason { get; init; }
}
