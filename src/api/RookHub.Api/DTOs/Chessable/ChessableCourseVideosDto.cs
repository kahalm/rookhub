namespace RookHub.Api.DTOs.Chessable;

/// <summary>Antwort von piratechess <c>GET course/{bid}/videos</c>. Intern — geht nie so an einen Client.</summary>
public sealed class ChessableCourseVideosDto
{
    public bool Found { get; set; }
    public DateTime? CachedAt { get; set; }
    public string? CourseName { get; set; }
    public bool? Owned { get; set; }
    public List<ChessableCourseVideoChapterDto> Chapters { get; set; } = [];
}

public sealed class ChessableCourseVideoChapterDto
{
    public string ChapterId { get; set; } = string.Empty;
    public string? Title { get; set; }
    public int No { get; set; }
    public string? VimeoId { get; set; }
    /// <summary>Chessables <c>vTotal</c>, auf ganze Minuten gerundet.</summary>
    public double? DurationSec { get; set; }
    public List<ChessableCourseVideoMarkerDto> Markers { get; set; } = [];
}

public sealed class ChessableCourseVideoMarkerDto
{
    public string? Id { get; set; }
    public string? Title { get; set; }
    public double StartSec { get; set; }
    public double? EndSec { get; set; }
}
