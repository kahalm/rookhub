using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.UserVideos;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;

namespace RookHub.Api.Services.UserVideos;

/// <summary>
/// Lesen und Löschen gesicherter Videos. Wer ein Video sehen darf, entscheidet allein <see cref="UserVideoAccess"/>: das eigene Konto
/// und, wer den Kurs bzw. das Repertoire dazu geteilt bekommen hat; alles andere ist 404, auch für Admins. Löschen und Herunterladen
/// geht nur beim eigenen Video. Datei, Länge, Untertitel und Transkript kommen aus der gemeinsamen Datei (<see cref="VideoFile"/>);
/// Löschen entfernt nur die eigene Verknüpfung, die Datei erst, wenn niemand mehr verknüpft ist.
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

    /// <summary>Eigene Videos und die aus geteilten Kursen, optional nur einer Quelle bzw. eines Kurses.</summary>
    public async Task<List<UserVideoListItemDto>> ListAsync(int userId, string? source, string? courseId, CancellationToken ct)
    {
        var own = _db.UserVideos.AsNoTracking().Where(v => v.UserId == userId);
        var shared = await UserVideoAccess.SharedCoursesAsync(_db, userId, ct);
        if (!string.IsNullOrWhiteSpace(source))
        {
            var s = UserVideoSources.Normalize(source);
            if (s == null) return [];
            own = own.Where(v => v.Source == s);
            shared.RemoveWhere(k => k.Source != s);
        }
        if (!string.IsNullOrWhiteSpace(courseId))
        {
            own = own.Where(v => v.CourseId == courseId);
            shared.RemoveWhere(k => k.CourseId != courseId.ToLowerInvariant());
        }
        return await ItemsAsync(userId, await ItemsAsync(own, shared: false, ct), shared, ct);
    }

    /// <summary>
    /// Videos zu einem RookHub-Kurs (Buch): persönliche Kurse aus RepCheck heißen <c>&lt;quelle&gt;-u&lt;konto&gt;-&lt;kurs&gt;.pgn</c>
    /// (chessly-Nicht-Eröffnungskurse, Chessable-Kursbücher <c>chessable-u&lt;konto&gt;-&lt;bid&gt;.pgn</c>). Die eigenen und, wenn der Kurs
    /// geteilt ist, die seines Besitzers; ein anderes Buch (oder fremdes Konto im Namen) → leer.
    /// </summary>
    public async Task<List<UserVideoListItemDto>> ForBookAsync(int userId, int bookId, CancellationToken ct)
    {
        var name = await _db.Books.Where(b => b.Id == bookId).Select(b => b.FileName).FirstOrDefaultAsync(ct);
        return await ForCoursesAsync(userId, [name], await UserVideoAccess.SharedCoursesAsync(_db, userId, ct, bookId: bookId), ct);
    }

    /// <summary>
    /// Videos zu einem eigenen oder geteilten Repertoire: dessen Dateien <c>&lt;quelle&gt;-&lt;kurs&gt;.pgn</c> (chessly-Eröffnungskurse).
    /// </summary>
    public async Task<List<UserVideoListItemDto>> ForRepertoireAsync(int userId, int repertoireId, CancellationToken ct)
    {
        var names = await _db.RepertoireFiles.Where(f => f.RepertoireId == repertoireId && f.Repertoire.UserId == userId)
            .Select(f => f.FileName).ToListAsync(ct);
        return await ForCoursesAsync(userId, names, await UserVideoAccess.SharedCoursesAsync(_db, userId, ct, repertoireId: repertoireId), ct);
    }

    private async Task<List<UserVideoListItemDto>> ForCoursesAsync(int userId, IEnumerable<string?> ownFileNames, HashSet<UserVideoCourseKey> shared, CancellationToken ct)
    {
        var courses = ownFileNames.Select(n => CourseKeyFromFileName(n, userId)).Where(k => k != null).Select(k => k!.Value)
            .Concat(shared.Select(k => (k.Source, k.CourseId))).Distinct();
        var own = new Dictionary<int, UserVideoListItemDto>();
        foreach (var (source, courseId) in courses)
            foreach (var v in await ItemsAsync(_db.UserVideos.AsNoTracking().Where(v => v.UserId == userId && v.Source == source && v.CourseId == courseId), shared: false, ct))
                own[v.Id] = v;
        return own.Count == 0 && shared.Count == 0 ? [] : await ItemsAsync(userId, [.. own.Values], shared, ct);
    }

    /// <summary>Eigene Zeilen + Videos der geteilten Kurse (ein selbst gesichertes Video steht nur einmal da), mit eigenem Stand, sortiert.</summary>
    private async Task<List<UserVideoListItemDto>> ItemsAsync(int userId, List<UserVideoListItemDto> own, HashSet<UserVideoCourseKey> shared, CancellationToken ct)
    {
        var rows = new List<UserVideoListItemDto>(own);
        var ids = await UserVideoAccess.VideoIdsAsync(_db, shared, ct);
        if (ids.Count > 0)
        {
            var seen = own.Select(v => (v.Source, v.VimeoId)).ToHashSet();
            rows.AddRange((await ItemsAsync(_db.UserVideos.AsNoTracking().Where(v => ids.Contains(v.Id)), shared: true, ct))
                .OrderBy(v => v.Id).Where(v => seen.Add((v.Source, v.VimeoId))));
        }
        if (rows.Count == 0) return rows;
        var progress = await UserVideoProgressService.StatesAsync(_db, userId, ct);
        return rows
            .OrderBy(r => r.CourseTitle == null)
            .ThenBy(r => r.CourseTitle, StringComparer.OrdinalIgnoreCase)
            .ThenBy(r => r.ChapterNo ?? int.MaxValue)
            .ThenBy(r => r.LessonNo ?? int.MaxValue)
            .ThenBy(r => r.Title, StringComparer.OrdinalIgnoreCase)
            .Select(r => r with { Progress = progress.GetValueOrDefault(r.Id) })
            .ToList();
    }

    private static async Task<List<UserVideoListItemDto>> ItemsAsync(IQueryable<UserVideo> query, bool shared, CancellationToken ct)
    {
        var rows = await query.Select(v => new
        {
            v.Id, v.Source, v.VimeoId, v.Title, v.CourseId, v.CourseTitle, v.ChapterId, v.ChapterTitle, v.ChapterNo,
            v.LessonId, v.LessonTitle, v.LessonNo, v.File!.DurationSec, v.File.Height, v.File.SizeBytes, v.File.SubtitleLangs, v.CreatedAt,
        }).ToListAsync(ct);
        return rows.Select(r => new UserVideoListItemDto(r.Id, r.Source, r.VimeoId, r.Title, r.CourseId, r.CourseTitle, r.ChapterId,
            r.ChapterTitle, r.ChapterNo, r.LessonId, r.LessonTitle, r.LessonNo, r.DurationSec, r.Height, r.SizeBytes,
            Langs(r.SubtitleLangs), shared ? null : r.CreatedAt, Shared: shared)).ToList();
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
        var ids = await UserVideoAccess.VideoIdsAsync(_db, await UserVideoAccess.SharedCoursesAsync(_db, userId, ct), ct);
        var shared = ids.Count == 0 ? 0 : await _db.UserVideos
            .Where(v => ids.Contains(v.Id) && !q.Any(o => o.Source == v.Source && o.VimeoId == v.VimeoId))
            .Select(v => new { v.Source, v.VimeoId }).Distinct().CountAsync(ct);
        return new UserVideoSummaryDto(await q.CountAsync(ct), await q.SumAsync(v => (long?)v.File!.SizeBytes, ct) ?? 0, shared);
    }

    public async Task<UserVideoDetailDto> GetAsync(int userId, int id, CancellationToken ct)
    {
        var grant = await UserVideoAccess.RequireAsync(_db, userId, id, ct);
        var v = await Granted(grant).Include(x => x.File).AsNoTracking().FirstOrDefaultAsync(ct)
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
        var item = ToItem(v) with { Progress = await UserVideoProgressService.StateAsync(_db, userId, grant, ct) };
        return new UserVideoDetailDto(grant.Shared ? item with { Shared = true, CreatedAt = null } : item, v.File?.Transcript, markers);
    }

    /// <summary>Pfad der mp4 eines Videos, das das Konto sehen darf.</summary>
    public async Task<string> ResolveVideoAsync(int userId, int id, CancellationToken ct)
    {
        var file = await Granted(await UserVideoAccess.RequireAsync(_db, userId, id, ct)).Select(v => v.File!.FileName).FirstOrDefaultAsync(ct);
        var path = _paths.Resolve(file);
        if (path == null || !File.Exists(path)) throw new NotFoundException("Video nicht gefunden.");
        return path;
    }

    /// <summary>Pfad der VTT-Datei einer Sprache (leer = Hauptspur) eines Videos, das das Konto sehen darf.</summary>
    public async Task<string> ResolveSubtitlesAsync(int userId, int id, string? lang, CancellationToken ct)
    {
        var row = await Granted(await UserVideoAccess.RequireAsync(_db, userId, id, ct)).Select(v => new { v.File!.FileName, v.File.SubtitleLangs }).FirstOrDefaultAsync(ct)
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
    /// Dateiname (ohne Endung) zum Herunterladen — NUR beim eigenen Video, sonst 404 (Videos aus geteilten Kursen sind zum Ansehen da): „Kurs – Kapitel – Lektion“ aus den Angaben des Kontos,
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

    /// <summary>Transkript (Klartext) eines Videos, das das Konto sehen darf; keins → 404.</summary>
    public async Task<string> TranscriptAsync(int userId, int id, CancellationToken ct)
    {
        var row = await Granted(await UserVideoAccess.RequireAsync(_db, userId, id, ct)).Select(v => new { v.File!.Transcript }).FirstOrDefaultAsync(ct)
            ?? throw new NotFoundException("Video nicht gefunden.");
        return string.IsNullOrWhiteSpace(row.Transcript) ? throw new NotFoundException("Kein Transkript.") : row.Transcript;
    }

    public async Task DeleteAsync(int userId, int id, CancellationToken ct)
    {
        var v = await Own(userId, id).FirstOrDefaultAsync(ct) ?? throw new NotFoundException("Video nicht gefunden.");
        var fileId = v.VideoFileId;
        _db.UserVideoProgress.RemoveRange(await _db.UserVideoProgress.Where(p => p.UserVideoId == v.Id).ToListAsync(ct));   // InMemory cascaded nicht
        _db.UserVideoSharedProgress.RemoveRange(await _db.UserVideoSharedProgress.Where(p => p.UserVideoId == v.Id).ToListAsync(ct));
        _db.UserVideos.Remove(v);
        await _db.SaveChangesAsync(ct);
        await UserVideoFileStore.ReleaseAsync(_db, _paths, fileId, ct);
    }

    /// <summary>Nur das eigene Video (Löschen, Herunterladen).</summary>
    private IQueryable<UserVideo> Own(int userId, int id) => _db.UserVideos.Where(v => v.Id == id && v.UserId == userId);

    private IQueryable<UserVideo> Granted(UserVideoGrant grant) => _db.UserVideos.Where(v => v.Id == grant.VideoId);

    internal static List<string> Langs(string? csv) =>
        string.IsNullOrWhiteSpace(csv) ? [] : csv.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).ToList();

    private static UserVideoListItemDto ToItem(UserVideo v) => new(v.Id, v.Source, v.VimeoId, v.Title, v.CourseId, v.CourseTitle,
        v.ChapterId, v.ChapterTitle, v.ChapterNo, v.LessonId, v.LessonTitle, v.LessonNo, v.File?.DurationSec ?? 0, v.File?.Height,
        v.File?.SizeBytes ?? 0, Langs(v.File?.SubtitleLangs), v.CreatedAt);
}
