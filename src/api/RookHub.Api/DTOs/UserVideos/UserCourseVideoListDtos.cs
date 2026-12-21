using System.Text.Json.Serialization;

namespace RookHub.Api.DTOs.UserVideos;

/// <summary>Kapitel eines Kurses in der Video-Liste. <c>Seen</c> = seine Videos sind bekannt (auch: es hat keine).</summary>
public sealed class CourseVideoChapterDto
{
    [JsonConverter(typeof(StringOrNumberConverter))]
    public string? ChapterId { get; set; }
    public string? ChapterTitle { get; set; }
    public int? ChapterNo { get; set; }
    public bool Seen { get; set; }
}

/// <summary>Ein Video der Liste, Felder wie beim Upload. Ohne <c>VimeoId</c> = Lektion hat ein Video, Kennung noch unbekannt.</summary>
public sealed class CourseVideoItemDto
{
    [JsonConverter(typeof(StringOrNumberConverter))]
    public string? VimeoId { get; set; }
    public string? Title { get; set; }
    [JsonConverter(typeof(StringOrNumberConverter))]
    public string? ChapterId { get; set; }
    public string? ChapterTitle { get; set; }
    public int? ChapterNo { get; set; }
    [JsonConverter(typeof(StringOrNumberConverter))]
    public string? LessonId { get; set; }
    public string? LessonTitle { get; set; }
    public int? LessonNo { get; set; }
    public double? DurationSec { get; set; }
    public List<UserVideoMarkerDto>? Markers { get; set; }
}

/// <summary>
/// Rumpf von <c>PUT /api/extension/videos/course-list</c> (1.190.0). <c>Chapters</c> = IMMER alle Kapitel des Kurses; <c>Items</c>
/// ersetzt die Videos der Kapitel mit <c>seen</c>, die übrigen Kapitel behalten ihren gespeicherten Stand.
/// </summary>
public sealed class CourseVideoListInputDto
{
    public string? Source { get; set; }
    [JsonConverter(typeof(StringOrNumberConverter))]
    public string? CourseId { get; set; }
    public string? CourseTitle { get; set; }
    public List<CourseVideoChapterDto>? Chapters { get; set; }
    public List<CourseVideoItemDto>? Items { get; set; }
}

/// <summary>Gespeicherte Video-Liste des EIGENEN Kontos; <c>Found</c> = false: keine da.</summary>
public sealed record CourseVideoListDto(bool Found, bool Complete, int VideoCount, string? CourseTitle, DateTime? UpdatedAt,
    List<CourseVideoChapterDto> Chapters, List<CourseVideoItemDto> Items);

public sealed record CourseVideoListSavedDto(bool Complete, int VideoCount, DateTime UpdatedAt);
