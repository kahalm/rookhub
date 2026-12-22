using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.UserVideos;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;

namespace RookHub.Api.Services.UserVideos;

/// <summary>
/// Video-Listen der Kurse (<see cref="UserCourseVideoList"/>, 1.190.0). Jeder Zugriff ist an das aufrufende Konto gebunden; Inhalte
/// (Vimeo-Kennungen) werden nie geloggt und nirgends sonst ausgegeben. Gesicherte Videos und Abspielstände bleiben unberührt.
/// </summary>
public sealed class UserCourseVideoListService(AppDbContext db, CourseVideoNumberStore numbers)
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
        Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    public async Task<CourseVideoListDto> GetAsync(int userId, string? source, string? courseId, CancellationToken ct)
    {
        var (s, c) = Key(source, courseId);
        var row = await db.UserCourseVideoLists.AsNoTracking()
            .FirstOrDefaultAsync(l => l.UserId == userId && l.Source == s && l.CourseId == c, ct);
        return row is null
            ? new CourseVideoListDto(false, false, 0, null, null, [], [])
            : new CourseVideoListDto(true, row.Complete, row.VideoCount, row.CourseTitle, row.UpdatedAt,
                Read<CourseVideoChapterDto>(row.ChaptersJson), Read<CourseVideoItemDto>(row.ItemsJson));
    }

    /// <summary>
    /// Stand übernehmen: Kapitel, die nicht mehr im Kurs sind, verschwinden samt Videos; Kapitel mit <c>seen</c> bekommen genau die
    /// gesendeten Videos; noch nicht gesehene behalten den gespeicherten Stand. Eine ohne Vimeo-Kennung gesendete Lektion behält
    /// eine schon bekannte Kennung.
    /// </summary>
    public async Task<CourseVideoListSavedDto> SaveAsync(int userId, CourseVideoListInputDto dto, CancellationToken ct)
    {
        var (s, c) = Key(dto.Source, dto.CourseId);
        var chapters = CleanChapters(dto.Chapters);
        var items = CleanItems(dto.Items);
        var reported = items.Select(CourseVideoNumberStore.ToItem).ToList();   // vor Apply: das ergänzt ältere Kennungen des Kontos
        for (var attempt = 0; ; attempt++)
        {
            var row = await db.UserCourseVideoLists.FirstOrDefaultAsync(l => l.UserId == userId && l.Source == s && l.CourseId == c, ct);
            if (row is null)
                db.UserCourseVideoLists.Add(row = new UserCourseVideoList { UserId = userId, Source = s, CourseId = c });
            Apply(row, chapters, items);
            row.CourseTitle = UserVideoUploadService.Trim(dto.CourseTitle, 300) ?? row.CourseTitle;
            row.UpdatedAt = DateTime.UtcNow;
            try
            {
                await db.SaveChangesAsync(ct);
            }
            catch (DbUpdateException) when (attempt == 0 && db.Entry(row).State == EntityState.Added)
            {
                db.Entry(row).State = EntityState.Detached;   // zwei Tabs zugleich: die andere Anfrage hat die Zeile angelegt
                continue;
            }
            await ShareAsync(userId, row, chapters, reported, ct);
            return new CourseVideoListSavedDto(row.Complete, row.VideoCount, row.UpdatedAt);
        }
    }

    /// <summary>
    /// Gemeldete Kennungen in die gemeinsame Ablage (1.196.0, <see cref="CourseVideoNumberStore"/>) — nur hinein, nie heraus. Konten mit
    /// ungewöhnlich vielen Listen tragen nichts mehr bei (Schutz vor Auffüllen mit erfundenen Kursen).
    /// </summary>
    private async Task ShareAsync(int userId, UserCourseVideoList row, List<CourseVideoChapterDto> chapters, List<CourseVideoNumberRules.Item> items,
        CancellationToken ct)
    {
        if (await db.UserCourseVideoLists.CountAsync(l => l.UserId == userId, ct) > CourseVideoNumberStore.MaxListsPerAccount) return;
        var guest = await db.AppUsers.Where(u => u.Id == userId).Select(u => u.IsGuest).FirstOrDefaultAsync(ct);
        await numbers.RecordListAsync(row.Id, guest, row.Source, row.CourseId, chapters, items, ct);
    }

    /// <summary>Fülllauf der gemeinsamen Ablage: alle Kurse, zu denen es gespeicherte Listen gibt (ohne Kontobezug).</summary>
    internal async Task<List<(string Source, string CourseId)>> StoredCoursesAsync(CancellationToken ct)
        => (await db.UserCourseVideoLists.Select(l => new { l.Source, l.CourseId }).Distinct().ToListAsync(ct))
            .Select(l => (l.Source, l.CourseId)).ToList();

    /// <summary>Fülllauf: gespeicherte Listen EINES Kurses nachtragen, je Konto höchstens einmal gezählt. Nur hinein, nie heraus.</summary>
    internal async Task ShareStoredAsync(string source, string courseId, bool save, CancellationToken ct)
    {
        var lists = await db.UserCourseVideoLists.Where(l => l.Source == source && l.CourseId == courseId)
            .OrderBy(l => l.Id).Select(l => new { l.Id, l.UserId, l.User!.IsGuest }).ToListAsync(ct);
        foreach (var l in lists)
        {
            if (await db.UserCourseVideoLists.CountAsync(x => x.UserId == l.UserId, ct) > CourseVideoNumberStore.MaxListsPerAccount) continue;
            var json = await db.UserCourseVideoLists.Where(x => x.Id == l.Id).Select(x => new { x.ChaptersJson, x.ItemsJson }).FirstOrDefaultAsync(ct);
            if (json is null) continue;
            await numbers.BackfillListAsync(l.Id, l.IsGuest, source, courseId, Read<CourseVideoChapterDto>(json.ChaptersJson),
                Read<CourseVideoItemDto>(json.ItemsJson).Select(CourseVideoNumberStore.ToItem).ToList(), save, ct);
        }
    }

    /// <summary>
    /// Teilbestand aus dem Kurs-Cache ergänzen: nur Kapitel, von denen noch nichts bekannt ist; kein Kapitel gilt danach als
    /// gesehen. Der Kapitelstand einer vorhandenen Liste geht vor. Falsch = es gab nichts zu ergänzen.
    /// </summary>
    internal async Task<bool> AddPartialAsync(int userId, string source, string courseId, string? title, List<CourseVideoChapterDto> chapters,
        List<CourseVideoItemDto> items, CancellationToken ct)
    {
        if (chapters.Count == 0 || items.Count == 0) return false;
        chapters = CleanChapters(chapters);
        items = CleanItems(items);
        var row = await db.UserCourseVideoLists.FirstOrDefaultAsync(l => l.UserId == userId && l.Source == source && l.CourseId == courseId, ct);
        if (row is null)
        {
            db.UserCourseVideoLists.Add(row = new UserCourseVideoList { UserId = userId, Source = source, CourseId = courseId });
            Store(row, chapters.Select(c => { c.Seen = false; return c; }).ToList(), items);
        }
        else
        {
            var known = Read<CourseVideoChapterDto>(row.ChaptersJson);
            var old = Read<CourseVideoItemDto>(row.ItemsJson).ToLookup(i => i.ChapterId);
            var add = items.ToLookup(i => i.ChapterId);
            if (!known.Any(c => !c.Seen && !old[c.ChapterId].Any() && add[c.ChapterId].Any())) return false;
            Store(row, known, known.SelectMany(c => c.Seen || old[c.ChapterId].Any() ? old[c.ChapterId] : add[c.ChapterId]).ToList());
        }
        row.CourseTitle ??= UserVideoUploadService.Trim(title, 300);
        row.UpdatedAt = DateTime.UtcNow;
        try { await db.SaveChangesAsync(ct); return true; }
        catch (DbUpdateException) when (db.Entry(row).State == EntityState.Added)
        {
            db.Entry(row).State = EntityState.Detached;   // eine gleichzeitige Anfrage hat die Liste schon angelegt
            return true;
        }
    }

    /// <summary>Ergänzt die Zahl der gesicherten Videos um die Gesamtzahl aus vollständigen Listen (auch Kurse ohne gesichertes Video).</summary>
    public async Task<List<UserVideoCourseCountDto>> WithTotalsAsync(int userId, string? source, List<UserVideoCourseCountDto> counts, CancellationToken ct)
    {
        var s = UserVideoSources.Normalize(source);
        var totals = (await db.UserCourseVideoLists.Where(l => l.UserId == userId && l.Source == s && l.Complete)
                .Select(l => new { l.CourseId, l.VideoCount }).Take(5000).ToListAsync(ct))
            .ToDictionary(l => l.CourseId, l => l.VideoCount, StringComparer.Ordinal);
        var result = counts.Select(c => totals.Remove(c.CourseId, out var t) ? c with { Total = t } : c).ToList();
        result.AddRange(totals.OrderBy(t => t.Key, StringComparer.Ordinal).Select(t => new UserVideoCourseCountDto(t.Key, 0, t.Value)));
        return result;
    }

    /// <summary>
    /// Übernahme eines Gastprofils: seine Listen ziehen ins Konto. Hat das Konto denselben Kurs, gewinnt die vollständige, sonst die
    /// neuere; die andere entfällt (eindeutiger Schlüssel). Speichern macht der Aufrufer.
    /// </summary>
    internal static async Task<int> MoveGuestListsAsync(AppDbContext db, int guestId, int targetId, CancellationToken ct)
    {
        var own = (await db.UserCourseVideoLists.Where(l => l.UserId == targetId).ToListAsync(ct))
            .ToDictionary(l => l.Source + "|" + l.CourseId, StringComparer.Ordinal);
        var moved = 0;
        foreach (var g in await db.UserCourseVideoLists.Where(l => l.UserId == guestId).ToListAsync(ct))
        {
            if (!own.TryGetValue(g.Source + "|" + g.CourseId, out var mine)) { g.UserId = targetId; moved++; continue; }
            if (g.Complete != mine.Complete ? g.Complete : g.UpdatedAt > mine.UpdatedAt)
            {
                (mine.CourseTitle, mine.ChaptersJson, mine.ItemsJson) = (g.CourseTitle ?? mine.CourseTitle, g.ChaptersJson, g.ItemsJson);
                (mine.VideoCount, mine.Complete, mine.UpdatedAt) = (g.VideoCount, g.Complete, g.UpdatedAt);
                moved++;
            }
            db.UserCourseVideoLists.Remove(g);
        }
        return moved;
    }

    // ---------------------------------------------------------------- Hilfen

    private static (string Source, string CourseId) Key(string? source, string? courseId)
    {
        var s = UserVideoSources.Normalize(source) ?? throw new DomainValidationException("Unbekannte Quelle.") { Code = "video_bad_source" };
        var c = courseId?.Trim();
        if (string.IsNullOrEmpty(c) || c.Length > 100) throw new DomainValidationException("Ungültige Kurs-Kennung.");
        return (s, c);
    }

    private static void Apply(UserCourseVideoList row, List<CourseVideoChapterDto> sent, List<CourseVideoItemDto> items)
    {
        var oldItems = Read<CourseVideoItemDto>(row.ItemsJson);
        var oldSeen = Read<CourseVideoChapterDto>(row.ChaptersJson).Where(c => c.Seen).Select(c => c.ChapterId!).ToHashSet(StringComparer.Ordinal);
        var oldByLesson = oldItems.Where(i => i.LessonId != null && i.VimeoId != null)
            .GroupBy(i => i.LessonId!, StringComparer.Ordinal).ToDictionary(g => g.Key, g => g.First(), StringComparer.Ordinal);

        var chapters = sent.Select(c => new CourseVideoChapterDto
        {
            ChapterId = c.ChapterId, ChapterTitle = c.ChapterTitle, ChapterNo = c.ChapterNo, Seen = c.Seen || oldSeen.Contains(c.ChapterId!),
        }).ToList();
        var result = new List<CourseVideoItemDto>();
        foreach (var c in sent)
        {
            if (!c.Seen) { result.AddRange(oldItems.Where(i => i.ChapterId == c.ChapterId)); continue; }
            foreach (var i in items.Where(i => i.ChapterId == c.ChapterId))
            {
                if (i.VimeoId is null && i.LessonId is not null && oldByLesson.TryGetValue(i.LessonId, out var known))
                    (i.VimeoId, i.DurationSec, i.Markers) = (known.VimeoId, i.DurationSec ?? known.DurationSec, i.Markers ?? known.Markers);
                result.Add(i);
            }
        }
        Store(row, chapters, result);
    }

    private static void Store(UserCourseVideoList row, List<CourseVideoChapterDto> chapters, List<CourseVideoItemDto> items)
    {
        row.ChaptersJson = JsonSerializer.Serialize(chapters, Json);
        row.ItemsJson = JsonSerializer.Serialize(items, Json);
        row.VideoCount = items.Where(i => i.VimeoId != null).Select(i => i.VimeoId).Distinct(StringComparer.Ordinal).Count();
        row.Complete = chapters.All(c => c.Seen) && items.All(i => i.VimeoId != null);
    }

    private static List<CourseVideoChapterDto> CleanChapters(List<CourseVideoChapterDto>? input)
    {
        if (input is not { Count: > 0 }) throw new DomainValidationException("Kapitel fehlen.") { Code = "video_list_chapters" };
        if (input.Count > UserVideoLimits.MaxListChapters) throw new DomainValidationException("Zu viele Kapitel.") { Code = "video_list_too_large" };
        var result = input.Select(c => new CourseVideoChapterDto
        {
            ChapterId = UserVideoUploadService.Trim(c.ChapterId, 100), ChapterTitle = UserVideoUploadService.Trim(c.ChapterTitle, 300),
            ChapterNo = c.ChapterNo, Seen = c.Seen,
        }).ToList();
        if (result.Any(c => c.ChapterId is null) || result.Select(c => c.ChapterId).Distinct(StringComparer.Ordinal).Count() != result.Count)
            throw new DomainValidationException("Kapitel brauchen eindeutige Kennungen.") { Code = "video_list_chapters" };
        return result;
    }

    private static List<CourseVideoItemDto> CleanItems(List<CourseVideoItemDto>? input)
    {
        if (input is { Count: > UserVideoLimits.MaxListItems }) throw new DomainValidationException("Zu viele Videos.") { Code = "video_list_too_large" };
        return (input ?? []).Select(i =>
        {
            var vimeo = UserVideoUploadService.Trim(i.VimeoId, 100);
            if (vimeo != null && !UserVideoUploadService.IsVimeoId(vimeo))
                throw new DomainValidationException("Ungültige Vimeo-Kennung.") { Code = "video_bad_id" };
            return new CourseVideoItemDto
            {
                VimeoId = vimeo,
                Title = UserVideoUploadService.Trim(i.Title, 300),
                ChapterId = UserVideoUploadService.Trim(i.ChapterId, 100),
                ChapterTitle = UserVideoUploadService.Trim(i.ChapterTitle, 300),
                ChapterNo = i.ChapterNo,
                LessonId = UserVideoUploadService.Trim(i.LessonId, 100),
                LessonTitle = UserVideoUploadService.Trim(i.LessonTitle, 300),
                LessonNo = i.LessonNo,
                DurationSec = i.DurationSec is > 0 and < 100_000 ? i.DurationSec : null,
                Markers = UserVideoUploadService.CleanMarkers(i.Markers),
            };
        }).Where(i => i.VimeoId != null || i.LessonId != null).ToList();
    }

    private static List<T> Read<T>(string json) => JsonSerializer.Deserialize<List<T>>(json, Json) ?? [];
}
