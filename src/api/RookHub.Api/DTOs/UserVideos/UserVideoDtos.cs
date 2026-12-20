using System.Text.Json;
using System.Text.Json.Serialization;

namespace RookHub.Api.DTOs.UserVideos;

/// <summary>Liest eine Kennung als Text, auch wenn der Client eine Zahl schickt (Chessable-bid, Kapitelnummer).</summary>
public sealed class StringOrNumberConverter : JsonConverter<string?>
{
    public override string? Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options) => reader.TokenType switch
    {
        JsonTokenType.Null => null,
        JsonTokenType.String => reader.GetString(),
        JsonTokenType.Number => reader.TryGetInt64(out var l)
            ? l.ToString(System.Globalization.CultureInfo.InvariantCulture)
            : reader.GetDouble().ToString(System.Globalization.CultureInfo.InvariantCulture),
        _ => throw new JsonException("Kennung muss Text oder Zahl sein."),
    };

    public override void Write(Utf8JsonWriter writer, string? value, JsonSerializerOptions options)
    {
        if (value == null) writer.WriteNullValue(); else writer.WriteStringValue(value);
    }
}

public sealed class UserVideoMarkerDto
{
    [JsonConverter(typeof(StringOrNumberConverter))]
    public string? Id { get; set; }
    public string? Title { get; set; }
    /// <summary>Startzeit im Video; null = Abschnitt ohne bekannte Zeitmarke (Chessable liefert dann für alle Varianten 0).</summary>
    public double? StartSec { get; set; }
    public double? EndSec { get; set; }
}

/// <summary>Rumpf von <c>POST /api/extension/videos/uploads</c> (und Grundlage von <c>claim</c>).</summary>
public class UserVideoUploadCreateDto
{
    public string? Source { get; set; }
    [JsonConverter(typeof(StringOrNumberConverter))]
    public string? VimeoId { get; set; }
    public string? Title { get; set; }
    [JsonConverter(typeof(StringOrNumberConverter))]
    public string? CourseId { get; set; }
    public string? CourseTitle { get; set; }
    [JsonConverter(typeof(StringOrNumberConverter))]
    public string? ChapterId { get; set; }
    public string? ChapterTitle { get; set; }
    public int? ChapterNo { get; set; }
    [JsonConverter(typeof(StringOrNumberConverter))]
    public string? LessonId { get; set; }
    public string? LessonTitle { get; set; }
    public int? LessonNo { get; set; }
    public double? DurationSec { get; set; }
    public int? Height { get; set; }
    public List<string>? Tracks { get; set; }
    public List<UserVideoMarkerDto>? Markers { get; set; }

    /// <summary>
    /// Fertiger Nachweis (SHA-256 hex der ersten <see cref="FirstSegmentBytes"/> Bytes der Vimeo-Spur) — NUR für
    /// Admin-Konten (Import-Werkzeug: dort ist die Spur eine fertige mp4, den Anfang hat es selbst bei Vimeo geholt); bei
    /// anderen Konten ignoriert. Normale Uploads brauchen das nicht: der Server merkt sich den Spur-Anfang selbst.
    /// </summary>
    public string? FirstSegmentSha256 { get; set; }
    public long? FirstSegmentBytes { get; set; }
}

/// <summary>
/// Zugriffsnachweis für <c>claim</c>: SHA-256 der ersten <see cref="FirstSegmentBytes"/> Bytes der Video-Spur (= ihr erster
/// Teil: mit <c>#EXT-X-MAP</c> das Init-Segment, sonst das erste Segment) + Länge des Videos.
/// </summary>
public sealed class UserVideoProofDto
{
    public string? FirstSegmentSha256 { get; set; }
    public long? FirstSegmentBytes { get; set; }
    public double? DurationSec { get; set; }
}

/// <summary>Rumpf von <c>POST /api/extension/videos/claim</c>: Metadaten wie beim Upload + Nachweis.</summary>
public sealed class UserVideoClaimDto : UserVideoUploadCreateDto
{
    public UserVideoProofDto? Proof { get; set; }
}

/// <summary>
/// Antwort von <c>GET /api/extension/videos/lookup</c>. Nie: wer hochgeladen hat, fremde Metadaten. <c>height</c> nennt
/// die Spur, deren erstes Segment der Nachweis braucht.
/// </summary>
public sealed record UserVideoLookupDto(bool Available, bool Mine, double? DurationSec, int? Height, bool NeedsProof, int? VideoId);

public sealed class UserVideoKnownRequestDto
{
    public string? Source { get; set; }
    public List<JsonElement>? VimeoIds { get; set; }
}

public sealed record UserVideoKnownDto(List<string> Known);

/// <summary>Ein gesichertes Video eines Kurses (Kennungen wie beim Upload angegeben), für die Markierung der Kursseite (1.185.0).</summary>
public sealed record UserVideoCourseItemDto(string VimeoId, string? ChapterId, string? LessonId);

public sealed record UserVideoCourseDto(List<UserVideoCourseItemDto> Items);

/// <summary>Stand eines Uploads (alle Upload-Endpunkte).</summary>
public sealed record UserVideoUploadStatusDto(
    string UploadId,
    string State,
    Dictionary<string, long> Received,
    List<string> Subtitles,
    int? VideoId,
    bool AlreadyExists,
    string? Error);

public sealed record UserVideoChunkResultDto(long Received);

public sealed record UserVideoListItemDto(
    int Id,
    string Source,
    string VimeoId,
    string Title,
    string? CourseId,
    string? CourseTitle,
    string? ChapterId,
    string? ChapterTitle,
    int? ChapterNo,
    string? LessonId,
    string? LessonTitle,
    int? LessonNo,
    double DurationSec,
    int? Height,
    long SizeBytes,
    List<string> SubtitleLangs,
    DateTime CreatedAt);

public sealed record UserVideoDetailDto(UserVideoListItemDto Video, string? Transcript, List<UserVideoMarkerDto> Markers);

public sealed record UserVideoSummaryDto(int Count, long TotalBytes);

public sealed record UserVideoAccessTokenDto(string Token, DateTime ExpiresAt);

/// <summary>Abspiel-Links für die Erweiterung (auch Gastprofile, 1.182.0): relativ zur RookHub-Adresse, mit Ausweis <c>?t=</c>.</summary>
public sealed record UserVideoPlayLinkDto(string VideoUrl, string? SubtitlesUrl, string DownloadUrl, string? SubtitlesDownloadUrl,
    string? TranscriptUrl, DateTime ExpiresAt);
