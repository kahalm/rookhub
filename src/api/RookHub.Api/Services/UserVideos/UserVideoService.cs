using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.UserVideos;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;

namespace RookHub.Api.Services.UserVideos;

/// <summary>
/// Lesen und Löschen der eigenen Videos. Es gibt bewusst KEINEN Admin-Pfad: jede Abfrage filtert auf das Konto des
/// Aufrufers, ein fremdes Video ist 404 (Wunsch: privat, nur verknüpfte Konten). Datei, Länge, Untertitel und Transkript
/// kommen aus der gemeinsamen Datei (<see cref="VideoFile"/>); Löschen entfernt nur die eigene Verknüpfung, die Datei
/// erst, wenn niemand mehr verknüpft ist.
/// </summary>
public sealed class UserVideoService
{
    private readonly AppDbContext _db;
    private readonly UserVideoPaths _paths;

    public UserVideoService(AppDbContext db, UserVideoPaths paths)
    {
        _db = db;
        _paths = paths;
    }

    public async Task<List<UserVideoListItemDto>> ListAsync(int userId, string? source, string? courseId, CancellationToken ct)
    {
        var q = _db.UserVideos.AsNoTracking().Where(v => v.UserId == userId);
        if (!string.IsNullOrWhiteSpace(source))
        {
            var s = UserVideoSources.Normalize(source);
            if (s == null) return [];
            q = q.Where(v => v.Source == s);
        }
        if (!string.IsNullOrWhiteSpace(courseId)) q = q.Where(v => v.CourseId == courseId);
        var rows = await q.Select(v => new
        {
            v.Id, v.Source, v.VimeoId, v.Title, v.CourseId, v.CourseTitle, v.ChapterId, v.ChapterTitle, v.ChapterNo,
            v.LessonId, v.LessonTitle, v.LessonNo, v.File!.DurationSec, v.File.Height, v.File.SizeBytes, v.File.SubtitleLangs, v.CreatedAt,
        }).ToListAsync(ct);
        var progress = await _db.UserVideoProgress.AsNoTracking().Where(p => p.UserVideo!.UserId == userId)
            .ToDictionaryAsync(p => p.UserVideoId, UserVideoProgressService.ToDto, ct);
        return rows
            .OrderBy(r => r.CourseTitle == null)
            .ThenBy(r => r.CourseTitle, StringComparer.OrdinalIgnoreCase)
            .ThenBy(r => r.ChapterNo ?? int.MaxValue)
            .ThenBy(r => r.LessonNo ?? int.MaxValue)
            .ThenBy(r => r.Title, StringComparer.OrdinalIgnoreCase)
            .Select(r => new UserVideoListItemDto(r.Id, r.Source, r.VimeoId, r.Title, r.CourseId, r.CourseTitle, r.ChapterId,
                r.ChapterTitle, r.ChapterNo, r.LessonId, r.LessonTitle, r.LessonNo, r.DurationSec, r.Height, r.SizeBytes,
                Langs(r.SubtitleLangs), r.CreatedAt, progress.GetValueOrDefault(r.Id)))
            .ToList();
    }

    /// <summary>
    /// Videos zu einem RookHub-Kurs (Buch): persönliche Kurse aus RepCheck heißen <c>&lt;quelle&gt;-u&lt;konto&gt;-&lt;kurs&gt;.pgn</c>
    /// (chessly-Nicht-Eröffnungskurse, Chessable-Kursbücher <c>chessable-u&lt;konto&gt;-&lt;bid&gt;.pgn</c>). Nur eigene Videos;
    /// ein anderes Buch (oder fremdes Konto im Namen) → leer.
    /// </summary>
    public async Task<List<UserVideoListItemDto>> ForBookAsync(int userId, int bookId, CancellationToken ct)
    {
        var name = await _db.Books.Where(b => b.Id == bookId).Select(b => b.FileName).FirstOrDefaultAsync(ct);
        var key = CourseKeyFromFileName(name, userId);
        return key == null ? [] : await ListAsync(userId, key.Value.Source, key.Value.CourseId, ct);
    }

    /// <summary>Videos zu einem EIGENEN Repertoire: dessen Dateien <c>&lt;quelle&gt;-&lt;kurs&gt;.pgn</c> (chessly-Eröffnungskurse).</summary>
    public async Task<List<UserVideoListItemDto>> ForRepertoireAsync(int userId, int repertoireId, CancellationToken ct)
    {
        var names = await _db.RepertoireFiles.Where(f => f.RepertoireId == repertoireId && f.Repertoire.UserId == userId)
            .Select(f => f.FileName).ToListAsync(ct);
        var result = new List<UserVideoListItemDto>();
        foreach (var key in names.Select(n => CourseKeyFromFileName(n, userId)).Where(k => k != null).Distinct())
            result.AddRange(await ListAsync(userId, key!.Value.Source, key.Value.CourseId, ct));
        return result;
    }

    /// <summary><c>chessly-u5-&lt;id&gt;.pgn</c> / <c>chessly-&lt;id&gt;.pgn</c> / <c>chessable-u5-&lt;bid&gt;.pgn</c> → (Quelle, Kurs).</summary>
    public static (string Source, string CourseId)? CourseKeyFromFileName(string? fileName, int userId)
    {
        if (string.IsNullOrWhiteSpace(fileName) || !fileName.EndsWith(".pgn", StringComparison.OrdinalIgnoreCase)) return null;
        var stem = fileName[..^4];
        foreach (var source in UserVideoSources.All)
        {
            if (!stem.StartsWith(source + "-", StringComparison.Ordinal)) continue;
            var rest = stem[(source.Length + 1)..];
            var own = "u" + userId.ToString(System.Globalization.CultureInfo.InvariantCulture) + "-";
            if (rest.StartsWith(own, StringComparison.Ordinal)) rest = rest[own.Length..];
            else if (System.Text.RegularExpressions.Regex.IsMatch(rest, "^u[0-9]+-")) return null;   // fremdes Konto
            return rest.Length is > 0 and <= 100 ? (source, rest) : null;
        }
        return null;
    }

    public async Task<UserVideoSummaryDto> SummaryAsync(int userId, CancellationToken ct)
    {
        var q = _db.UserVideos.Where(v => v.UserId == userId);
        return new UserVideoSummaryDto(await q.CountAsync(ct), await q.SumAsync(v => (long?)v.File!.SizeBytes, ct) ?? 0);
    }

    public async Task<UserVideoDetailDto> GetAsync(int userId, int id, CancellationToken ct)
    {
        var v = await Own(userId, id).Include(x => x.File).AsNoTracking().FirstOrDefaultAsync(ct)
            ?? throw new NotFoundException("Video nicht gefunden.");
        List<UserVideoMarkerDto> markers = [];
        if (!string.IsNullOrEmpty(v.MarkersJson))
        {
            try
            {
                markers = UserVideoMarkers.Untimed(JsonSerializer.Deserialize<List<UserVideoMarkerDto>>(v.MarkersJson, new JsonSerializerOptions(JsonSerializerDefaults.Web))) ?? [];
            }
            catch (JsonException) { /* kaputte Marken: ohne */ }
        }
        var progress = await _db.UserVideoProgress.AsNoTracking().Where(p => p.UserVideoId == v.Id).FirstOrDefaultAsync(ct);
        return new UserVideoDetailDto(ToItem(v) with { Progress = progress == null ? null : UserVideoProgressService.ToDto(progress) },
            v.File?.Transcript, markers);
    }

    /// <summary>Pfad der mp4 eines EIGENEN Videos.</summary>
    public async Task<string> ResolveVideoAsync(int userId, int id, CancellationToken ct)
    {
        var file = await Own(userId, id).Select(v => v.File!.FileName).FirstOrDefaultAsync(ct);
        var path = _paths.Resolve(file);
        if (path == null || !File.Exists(path)) throw new NotFoundException("Video nicht gefunden.");
        return path;
    }

    /// <summary>Pfad der VTT-Datei einer Sprache (leer = Hauptspur) eines EIGENEN Videos.</summary>
    public async Task<string> ResolveSubtitlesAsync(int userId, int id, string? lang, CancellationToken ct)
    {
        var row = await Own(userId, id).Select(v => new { v.File!.FileName, v.File.SubtitleLangs }).FirstOrDefaultAsync(ct)
            ?? throw new NotFoundException("Video nicht gefunden.");
        var langs = Langs(row.SubtitleLangs);
        var pick = string.IsNullOrWhiteSpace(lang) ? langs.FirstOrDefault() : langs.FirstOrDefault(l => l == lang);
        if (pick == null) throw new NotFoundException("Keine Untertitel.");
        var stem = Path.ChangeExtension(row.FileName, null);
        var path = _paths.Resolve(stem + "." + pick + ".vtt");
        if (path == null || !File.Exists(path)) throw new NotFoundException("Keine Untertitel.");
        return path;
    }

    /// <summary>
    /// Dateiname (ohne Endung) zum Herunterladen eines EIGENEN Videos: „Kurs – Kapitel – Lektion“ aus den Angaben des Kontos,
    /// Lektions-/Kapitelnummer vorn (sortiert im Download-Ordner richtig), für alle Dateisysteme bereinigt.
    /// </summary>
    public async Task<string> DownloadNameAsync(int userId, int id, CancellationToken ct)
    {
        var v = await Own(userId, id).AsNoTracking().Select(x => new
        {
            x.VimeoId, x.Title, x.CourseTitle, x.ChapterTitle, x.ChapterNo, x.LessonTitle, x.LessonNo,
        }).FirstOrDefaultAsync(ct) ?? throw new NotFoundException("Video nicht gefunden.");
        return DownloadName(v.CourseTitle, v.ChapterNo, v.ChapterTitle, v.LessonNo, v.LessonTitle ?? v.Title, v.VimeoId);
    }

    internal static string DownloadName(string? course, int? chapterNo, string? chapter, int? lessonNo, string? lesson, string vimeoId)
    {
        static string? Part(int? no, string? text)
        {
            text = string.IsNullOrWhiteSpace(text) ? null : text.Trim();
            var num = no is > 0 ? no.Value.ToString("00", System.Globalization.CultureInfo.InvariantCulture) : null;
            return num != null && text != null ? num + " " + text : num ?? text;
        }
        var parts = new[] { string.IsNullOrWhiteSpace(course) ? null : course.Trim(), Part(chapterNo, chapter), Part(lessonNo, lesson) }
            .Where(p => p != null).ToList();
        var name = parts.Count > 0 ? string.Join(" – ", parts) : "Video " + vimeoId;
        var clean = new System.Text.StringBuilder(name.Length);
        foreach (var ch in name)
            clean.Append(char.IsControl(ch) || ch is '/' or '\\' or ':' or '*' or '?' or '"' or '<' or '>' or '|' ? ' ' : ch);
        var s = System.Text.RegularExpressions.Regex.Replace(clean.ToString(), @"\s+", " ").Trim().TrimEnd('.');
        if (s.Length > 150) s = s[..150].TrimEnd();
        return s.Length > 0 ? s : "Video " + vimeoId;
    }

    /// <summary>Transkript (Klartext) eines EIGENEN Videos; keins → 404.</summary>
    public async Task<string> TranscriptAsync(int userId, int id, CancellationToken ct)
    {
        var row = await Own(userId, id).Select(v => new { v.File!.Transcript }).FirstOrDefaultAsync(ct)
            ?? throw new NotFoundException("Video nicht gefunden.");
        return string.IsNullOrWhiteSpace(row.Transcript) ? throw new NotFoundException("Kein Transkript.") : row.Transcript;
    }

    public async Task DeleteAsync(int userId, int id, CancellationToken ct)
    {
        var v = await Own(userId, id).FirstOrDefaultAsync(ct) ?? throw new NotFoundException("Video nicht gefunden.");
        var fileId = v.VideoFileId;
        _db.UserVideoProgress.RemoveRange(await _db.UserVideoProgress.Where(p => p.UserVideoId == v.Id).ToListAsync(ct));   // InMemory cascaded nicht
        _db.UserVideos.Remove(v);
        await _db.SaveChangesAsync(ct);
        await UserVideoFileStore.ReleaseAsync(_db, _paths, fileId, ct);
    }

    private IQueryable<UserVideo> Own(int userId, int id) => _db.UserVideos.Where(v => v.Id == id && v.UserId == userId);

    internal static List<string> Langs(string? csv) =>
        string.IsNullOrWhiteSpace(csv) ? [] : csv.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).ToList();

    private static UserVideoListItemDto ToItem(UserVideo v) => new(v.Id, v.Source, v.VimeoId, v.Title, v.CourseId, v.CourseTitle,
        v.ChapterId, v.ChapterTitle, v.ChapterNo, v.LessonId, v.LessonTitle, v.LessonNo, v.File?.DurationSec ?? 0, v.File?.Height,
        v.File?.SizeBytes ?? 0, Langs(v.File?.SubtitleLangs), v.CreatedAt);
}
