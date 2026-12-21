using System.Collections.Concurrent;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.UserVideos;
using RookHub.Api.Exceptions;

namespace RookHub.Api.Services.UserVideos;

/// <summary>Ausgang eines Spur-Stücks: angenommen, Versatz passt nicht oder Spur zu groß.</summary>
public enum UserVideoChunkOutcome { Ok, OffsetMismatch, TooLarge }

public sealed record UserVideoChunkResult(UserVideoChunkOutcome Outcome, long Received);

/// <summary>
/// Upload-Protokoll des Video-Archivs (RepCheck lädt im Browser, schickt hierher): Upload anlegen bzw. fortsetzen, Spuren
/// in Stücken anhängen (fortsetzbar über den Versatz), Untertitel ablegen, abschließen → <see cref="UserVideoProcessingQueue"/>
/// muxt im Hintergrund. Je Upload ist genau ein Schreiber zur Zeit unterwegs (Semaphore je Upload-Id).
/// </summary>
public sealed partial class UserVideoUploadService
{
    private static readonly ConcurrentDictionary<string, SemaphoreSlim> Locks = new();
    private static readonly string[] KnownTracks = ["video", "audio"];

    private readonly AppDbContext _db;
    private readonly UserVideoPaths _paths;
    private readonly UserVideoProcessingQueue _queue;
    private readonly ILogger<UserVideoUploadService> _logger;

    public UserVideoUploadService(AppDbContext db, UserVideoPaths paths, UserVideoProcessingQueue queue, ILogger<UserVideoUploadService> logger)
    {
        _db = db;
        _paths = paths;
        _queue = queue;
        _logger = logger;
    }

    [GeneratedRegex("^[0-9]{1,20}$")]
    private static partial Regex VimeoIdRe();

    [GeneratedRegex("^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$")]
    private static partial Regex LangRe();

    public static SemaphoreSlim LockFor(string uploadId) => Locks.GetOrAdd(uploadId, _ => new SemaphoreSlim(1, 1));

    /// <summary>Welche der Vimeo-Kennungen liegen für das Konto schon fertig vor?</summary>
    /// <summary>Alle eigenen Videos eines Kurses (Quelle + Kurs-Kennung wie beim Upload) — RepCheck markiert damit die Kursseite.</summary>
    public async Task<List<UserVideoCourseItemDto>> CourseAsync(int userId, string? source, string? courseId, CancellationToken ct)
    {
        var s = UserVideoSources.Normalize(source) ?? throw new DomainValidationException("Unbekannte Quelle.") { Code = "video_bad_source" };
        var c = courseId?.Trim();
        if (string.IsNullOrEmpty(c) || c.Length > 100) throw new DomainValidationException("Ungültige Kurs-Kennung.");
        return await _db.UserVideos.Where(v => v.UserId == userId && v.Source == s && v.CourseId == c)
            .OrderBy(v => v.Id)
            .Select(v => new UserVideoCourseItemDto(v.VimeoId, v.ChapterId, v.LessonId))
            .Take(5000)
            .ToListAsync(ct);
    }

    /// <summary>Zahl der eigenen Videos je Kurs einer Quelle in EINER Abfrage — RepCheck beschriftet damit die Kacheln der Startseite.</summary>
    public async Task<List<UserVideoCourseCountDto>> CourseCountsAsync(int userId, string? source, CancellationToken ct)
    {
        var s = UserVideoSources.Normalize(source) ?? throw new DomainValidationException("Unbekannte Quelle.") { Code = "video_bad_source" };
        return await _db.UserVideos.Where(v => v.UserId == userId && v.Source == s && v.CourseId != null)
            .GroupBy(v => v.CourseId!)
            .OrderBy(g => g.Key)
            .Select(g => new UserVideoCourseCountDto(g.Key, g.Count(), null))
            .Take(5000)
            .ToListAsync(ct);
    }

    public async Task<List<string>> KnownAsync(int userId, UserVideoKnownRequestDto dto, CancellationToken ct)
    {
        var source = UserVideoSources.Normalize(dto.Source) ?? throw new DomainValidationException("Unbekannte Quelle.") { Code = "video_bad_source" };
        var ids = (dto.VimeoIds ?? [])
            .Select(e => e.ValueKind == JsonValueKind.Number ? e.GetRawText() : e.ValueKind == JsonValueKind.String ? e.GetString() : null)
            .Where(s => s != null && VimeoIdRe().IsMatch(s))
            .Select(s => s!)
            .Distinct()
            .ToList();
        if (ids.Count > UserVideoLimits.MaxKnownIds)
            throw new DomainValidationException("Höchstens " + UserVideoLimits.MaxKnownIds + " Kennungen je Anfrage.");
        if (ids.Count == 0) return [];
        return await _db.UserVideos.Where(v => v.UserId == userId && v.Source == source && ids.Contains(v.VimeoId))
            .Select(v => v.VimeoId).ToListAsync(ct);
    }

    /// <summary>Upload anlegen — oder den offenen für dieselbe Quelle + Vimeo-Kennung fortsetzen, oder „schon da“ melden.</summary>
    public async Task<UserVideoUploadStatusDto> CreateAsync(int userId, UserVideoUploadCreateDto dto, CancellationToken ct)
    {
        var req = Validate(dto);
        var existing = await _db.UserVideos.Where(v => v.UserId == userId && v.Source == req.Source && v.VimeoId == req.VimeoId)
            .Select(v => (int?)v.Id).FirstOrDefaultAsync(ct);
        if (existing != null)
            return new UserVideoUploadStatusDto("", UserVideoUploadMeta.Done, [], [], existing, true, null);

        CleanupStale(userId);
        var open = FindOpen(userId, req.Source!, req.VimeoId!);
        if (open != null)
        {
            var dir = _paths.UploadDir(userId, open.UploadId);
            // Neuere Metadaten (Titel, Marken) übernehmen, solange noch hochgeladen wird; die Spuren bleiben.
            if (open.State == UserVideoUploadMeta.Uploading)
            {
                req.Tracks = open.Tracks;
                open.Request = req;
                open.UpdatedAt = DateTime.UtcNow;
                open.Save(dir);
            }
            return Status(open, dir);
        }

        var id = Guid.NewGuid().ToString("N");
        var meta = new UserVideoUploadMeta
        {
            UploadId = id,
            UserId = userId,
            CreatedAt = DateTime.UtcNow,
            UpdatedAt = DateTime.UtcNow,
            Tracks = req.Tracks!,
            Request = req,
        };
        var newDir = _paths.UploadDir(userId, id);
        meta.Save(newDir);
        _logger.LogInformation("Video-Upload {UploadId} angelegt: Konto {UserId}, {Source} {VimeoId}", id, userId, req.Source, req.VimeoId);
        return Status(meta, newDir);
    }

    public Task<UserVideoUploadStatusDto> StatusAsync(int userId, string uploadId)
    {
        var (meta, dir) = Load(userId, uploadId);
        if (meta.State == UserVideoUploadMeta.Processing && !_queue.IsActive(uploadId))
            _queue.Enqueue(userId, uploadId);   // nach einem Neustart: wieder einreihen
        return Task.FromResult(Status(meta, dir));
    }

    /// <summary>Ein Stück an eine Spur hängen. <paramref name="offset"/> = Position des ersten Bytes in der Spur.</summary>
    public async Task<UserVideoChunkResult> AppendAsync(int userId, string uploadId, string track, long offset, Stream body, CancellationToken ct)
    {
        var (meta, dir) = Load(userId, uploadId);
        if (!meta.Tracks.Contains(track)) throw new NotFoundException("Unbekannte Spur.") { Code = "video_bad_track" };
        if (offset < 0) throw new DomainValidationException("Ungültiger Versatz.");

        // Erst lesen (≤ 8 MiB), dann unter der Sperre schreiben — eine langsame Leitung hält die Sperre nicht fest.
        var data = await ReadLimitedAsync(body, UserVideoLimits.MaxChunkBytes, ct)
            ?? throw new DomainValidationException("Ein Stück darf höchstens 8 MiB groß sein.") { Code = "video_chunk_too_large" };

        var gate = LockFor(uploadId);
        await gate.WaitAsync(ct);
        try
        {
            meta = UserVideoUploadMeta.Load(dir) ?? throw new NotFoundException("Upload nicht gefunden.");
            if (meta.State != UserVideoUploadMeta.Uploading)
                throw new ConflictException("Der Upload ist schon abgeschlossen.") { Code = "video_upload_closed" };
            var path = UserVideoUploadMeta.TrackFile(dir, track);
            var have = File.Exists(path) ? new FileInfo(path).Length : 0;
            if (offset > have) return new UserVideoChunkResult(UserVideoChunkOutcome.OffsetMismatch, have);
            var skip = (int)Math.Min(have - offset, data.Length);
            var rest = data.Length - skip;
            if (rest == 0) return new UserVideoChunkResult(UserVideoChunkOutcome.Ok, have);
            if (have + rest > _paths.Options.MaxTrackBytes) return new UserVideoChunkResult(UserVideoChunkOutcome.TooLarge, have);
            EnsureFreeSpace(dir);
            await using (var fs = new FileStream(path, FileMode.Append, FileAccess.Write, FileShare.None))
                await fs.WriteAsync(data.AsMemory(skip, rest), ct);
            meta.UpdatedAt = DateTime.UtcNow;
            meta.Save(dir);
            return new UserVideoChunkResult(UserVideoChunkOutcome.Ok, have + rest);
        }
        finally
        {
            gate.Release();
        }
    }

    /// <summary>Untertitel (WebVTT) einer Sprache ablegen; gleiche Sprache = ersetzen.</summary>
    public async Task PutSubtitlesAsync(int userId, string uploadId, string? lang, Stream body, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(lang) || !LangRe().IsMatch(lang))
            throw new DomainValidationException("Ungültige Sprache.") { Code = "video_bad_lang" };
        var (_, dir) = Load(userId, uploadId);
        var data = await ReadLimitedAsync(body, UserVideoLimits.MaxSubtitleBytes, ct)
            ?? throw new DomainValidationException("Untertitel dürfen höchstens 2 MB groß sein.");
        var text = Encoding.UTF8.GetString(data);
        if (!UserVideoVtt.LooksLikeVtt(text)) throw new DomainValidationException("Kein WebVTT.") { Code = "video_bad_subtitles" };

        var gate = LockFor(uploadId);
        await gate.WaitAsync(ct);
        try
        {
            var meta = UserVideoUploadMeta.Load(dir) ?? throw new NotFoundException("Upload nicht gefunden.");
            if (meta.State != UserVideoUploadMeta.Uploading)
                throw new ConflictException("Der Upload ist schon abgeschlossen.") { Code = "video_upload_closed" };
            if (!meta.Subtitles.Contains(lang))
            {
                if (meta.Subtitles.Count >= UserVideoLimits.MaxSubtitleTracks)
                    throw new DomainValidationException("Höchstens " + UserVideoLimits.MaxSubtitleTracks + " Untertitel-Spuren.");
                meta.Subtitles.Add(lang);
            }
            await File.WriteAllTextAsync(UserVideoUploadMeta.SubtitleFile(dir, lang), text, ct);
            meta.UpdatedAt = DateTime.UtcNow;
            meta.Save(dir);
        }
        finally
        {
            gate.Release();
        }
    }

    /// <summary>Abschließen: alle Spuren müssen Daten haben; das Zusammenfügen läuft im Hintergrund.</summary>
    public async Task<UserVideoUploadStatusDto> CompleteAsync(int userId, string uploadId, CancellationToken ct)
    {
        var (_, dir) = Load(userId, uploadId);
        var gate = LockFor(uploadId);
        await gate.WaitAsync(ct);
        try
        {
            var meta = UserVideoUploadMeta.Load(dir) ?? throw new NotFoundException("Upload nicht gefunden.");
            if (meta.State is UserVideoUploadMeta.Processing or UserVideoUploadMeta.Done) return Status(meta, dir);
            foreach (var t in meta.Tracks)
            {
                var p = UserVideoUploadMeta.TrackFile(dir, t);
                if (!File.Exists(p) || new FileInfo(p).Length == 0)
                    throw new DomainValidationException("Spur „" + t + "“ ist leer.") { Code = "video_track_empty" };
            }
            meta.State = UserVideoUploadMeta.Processing;
            meta.Error = null;
            meta.UpdatedAt = DateTime.UtcNow;
            meta.Save(dir);
            _queue.Enqueue(userId, uploadId);
            return Status(meta, dir);
        }
        finally
        {
            gate.Release();
        }
    }

    public async Task DeleteAsync(int userId, string uploadId, CancellationToken ct)
    {
        var (_, dir) = Load(userId, uploadId);
        var gate = LockFor(uploadId);
        await gate.WaitAsync(ct);
        try
        {
            var meta = UserVideoUploadMeta.Load(dir);
            if (meta?.State == UserVideoUploadMeta.Processing)
                throw new ConflictException("Das Video wird gerade zusammengefügt.") { Code = "video_processing" };
            TryDeleteDir(dir);
        }
        finally
        {
            gate.Release();
        }
    }

    // ---------------------------------------------------------------- Hilfen

    private (UserVideoUploadMeta Meta, string Dir) Load(int userId, string uploadId)
    {
        var dir = _paths.UploadDir(userId, uploadId);
        var meta = UserVideoUploadMeta.Load(dir);
        if (meta == null || meta.UserId != userId) throw new NotFoundException("Upload nicht gefunden.") { Code = "video_upload_unknown" };
        return (meta, dir);
    }

    private UserVideoUploadMeta? FindOpen(int userId, string source, string vimeoId)
    {
        var root = _paths.UserUploadsDir(userId);
        if (!Directory.Exists(root)) return null;
        return Directory.EnumerateDirectories(root)
            .Select(UserVideoUploadMeta.Load)
            .Where(m => m != null && m.UserId == userId && m.Request.Source == source && m.Request.VimeoId == vimeoId
                        && m.State != UserVideoUploadMeta.Done)
            .OrderByDescending(m => m!.UpdatedAt)
            .FirstOrDefault();
    }

    /// <summary>Verwaiste Uploads des Kontos (länger als <c>UploadTtlDays</c> ohne neues Stück) und erledigte wegräumen.</summary>
    private void CleanupStale(int userId)
    {
        var root = _paths.UserUploadsDir(userId);
        if (!Directory.Exists(root)) return;
        var cutoff = DateTime.UtcNow.AddDays(-Math.Max(1, _paths.Options.UploadTtlDays));
        foreach (var dir in Directory.EnumerateDirectories(root))
        {
            var m = UserVideoUploadMeta.Load(dir);
            if (m == null || (m.State != UserVideoUploadMeta.Processing && m.UpdatedAt < cutoff)
                || (m.State == UserVideoUploadMeta.Done && m.UpdatedAt < DateTime.UtcNow.AddDays(-1)))
                TryDeleteDir(dir);
        }
    }

    private void EnsureFreeSpace(string dir)
    {
        try
        {
            // Unter Linux misst DriveInfo per statfs genau den Datenträger, auf dem der Ordner liegt (den Mount, nicht /).
            var free = new DriveInfo(dir).AvailableFreeSpace;
            if (free < _paths.Options.MinFreeBytes)
                throw new ConflictException("Auf dem Server ist nicht genug Platz frei.") { Code = "video_disk_full" };
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or ArgumentException)
        {
            // Nicht messbar: annehmen.
        }
    }

    internal static void TryDeleteDir(string dir)
    {
        try
        {
            if (Directory.Exists(dir)) Directory.Delete(dir, recursive: true);
        }
        catch (IOException) { /* nächstes Mal */ }
        catch (UnauthorizedAccessException) { /* nächstes Mal */ }
    }

    /// <summary>Liest höchstens <paramref name="max"/> Bytes; mehr → <c>null</c>.</summary>
    internal static async Task<byte[]?> ReadLimitedAsync(Stream body, int max, CancellationToken ct)
    {
        using var ms = new MemoryStream();
        var buf = new byte[81920];
        int n;
        while ((n = await body.ReadAsync(buf, ct)) > 0)
        {
            if (ms.Length + n > max) return null;
            ms.Write(buf, 0, n);
        }
        return ms.ToArray();
    }

    private UserVideoUploadStatusDto Status(UserVideoUploadMeta meta, string dir)
    {
        var received = meta.Tracks.ToDictionary(t => t, t =>
        {
            var p = UserVideoUploadMeta.TrackFile(dir, t);
            return File.Exists(p) ? new FileInfo(p).Length : 0L;
        });
        return new UserVideoUploadStatusDto(meta.UploadId, meta.State, received, [.. meta.Subtitles], meta.VideoId, false, meta.Error);
    }

    internal static string? Trim(string? s, int max)
    {
        s = s?.Trim();
        if (string.IsNullOrEmpty(s)) return null;
        return s.Length > max ? s[..max] : s;
    }

    internal static bool IsVimeoId(string s) => VimeoIdRe().IsMatch(s);

    /// <summary>Sprungmarken prüfen, kürzen und ordnen; leer → <c>null</c>.</summary>
    internal static List<UserVideoMarkerDto>? CleanMarkers(List<UserVideoMarkerDto>? input)
    {
        if (input is { Count: > UserVideoLimits.MaxMarkers })
            throw new DomainValidationException("Zu viele Sprungmarken.");
        var markers = input?
            .Where(m => m.StartSec is null || (m.StartSec >= 0 && double.IsFinite(m.StartSec.Value)))
            .Select(m => new UserVideoMarkerDto
            {
                Id = Trim(m.Id, 40),
                Title = Trim(m.Title, 300),
                StartSec = m.StartSec is { } s ? Math.Round(s, 2) : null,
                EndSec = m.StartSec is { } s2 && m.EndSec is { } e && double.IsFinite(e) && e > s2 ? Math.Round(e, 2) : null,
            })
            .OrderBy(m => m.StartSec ?? double.MaxValue)   // stabil: Abschnitte ohne Zeit behalten ihre Reihenfolge
            .ToList();
        markers = UserVideoMarkers.Untimed(markers);
        return markers is { Count: > 0 } ? markers : null;
    }

    /// <summary>Prüft und kürzt die Metadaten (Upload und <c>claim</c>).</summary>
    internal static UserVideoUploadCreateDto Validate(UserVideoUploadCreateDto dto)
    {
        var source = UserVideoSources.Normalize(dto.Source) ?? throw new DomainValidationException("Unbekannte Quelle.") { Code = "video_bad_source" };
        var vimeo = dto.VimeoId?.Trim();
        if (vimeo == null || !VimeoIdRe().IsMatch(vimeo)) throw new DomainValidationException("Ungültige Vimeo-Kennung.") { Code = "video_bad_id" };
        var tracks = (dto.Tracks is { Count: > 0 } ? dto.Tracks : ["video"]).Select(t => t.Trim().ToLowerInvariant()).Distinct().ToList();
        if (!tracks.Contains("video") || tracks.Any(t => !KnownTracks.Contains(t)))
            throw new DomainValidationException("Spuren: video und optional audio.") { Code = "video_bad_track" };
        var title = Trim(dto.Title, 300) ?? Trim(dto.LessonTitle, 300) ?? Trim(dto.ChapterTitle, 300) ?? ("Vimeo " + vimeo);
        var markers = CleanMarkers(dto.Markers);
        return new UserVideoUploadCreateDto
        {
            Source = source,
            VimeoId = vimeo,
            Title = title,
            CourseId = Trim(dto.CourseId, 100),
            CourseTitle = Trim(dto.CourseTitle, 300),
            ChapterId = Trim(dto.ChapterId, 100),
            ChapterTitle = Trim(dto.ChapterTitle, 300),
            ChapterNo = dto.ChapterNo,
            LessonId = Trim(dto.LessonId, 100),
            LessonTitle = Trim(dto.LessonTitle, 300),
            LessonNo = dto.LessonNo,
            DurationSec = dto.DurationSec is > 0 and < 100_000 ? dto.DurationSec : null,
            Height = dto.Height is > 0 and < 10_000 ? dto.Height : null,
            Tracks = tracks,
            Markers = markers,
            FirstSegmentSha256 = dto.FirstSegmentBytes is > 0 and <= UserVideoFileStore.MaxHeadBytes
                ? UserVideoFileStore.NormalizeSha256(dto.FirstSegmentSha256) : null,
            FirstSegmentBytes = dto.FirstSegmentBytes is > 0 and <= UserVideoFileStore.MaxHeadBytes ? dto.FirstSegmentBytes : null,
        };
    }
}
