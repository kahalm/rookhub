using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.UserVideos;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;

namespace RookHub.Api.Services.UserVideos;

/// <summary>
/// Vorhandene Videos sofort für weitere Konten (1.181.0, Wunsch 20.12.2026 „wie bei den Repertoires“): liegt ein Video
/// (Quelle + Vimeo-Kennung) schon in RookHub, verknüpft <see cref="ClaimAsync"/> es mit dem Konto — ohne Upload. Dafür muss
/// das Konto zeigen, dass es selbst Zugriff hat: SHA-256 des ersten Mediensegments der Spur (Bytes, die nur mit Zugriff auf
/// die Vimeo-Konfiguration ladbar sind) + Länge. Falscher oder fehlender Nachweis und „gibt es nicht“ sind dasselbe 403.
/// Nie preisgegeben: wer hochgeladen hat, fremde Kurs-/Lektionsangaben.
/// </summary>
public sealed class UserVideoSharingService
{
    private readonly AppDbContext _db;
    private readonly UserVideoPaths _paths;
    private readonly ILogger<UserVideoSharingService> _logger;

    public UserVideoSharingService(AppDbContext db, UserVideoPaths paths, ILogger<UserVideoSharingService> logger)
    {
        _db = db;
        _paths = paths;
        _logger = logger;
    }

    /// <summary>
    /// Ist das Video schon da? <c>available</c> nur, wenn es eine teilbare Datei (Spur-Anfang oder fester Nachweis
    /// gespeichert) gibt oder es schon dem Konto gehört; dazu nur Länge + Höhe der Spur, deren erstes Segment der Nachweis braucht.
    /// </summary>
    public async Task<UserVideoLookupDto> LookupAsync(int userId, string? source, string? vimeoId, CancellationToken ct)
    {
        var (s, v) = Key(source, vimeoId);
        var mine = await _db.UserVideos.Where(x => x.UserId == userId && x.Source == s && x.VimeoId == v)
            .Select(x => new { x.Id, x.File!.DurationSec, x.File.Height }).FirstOrDefaultAsync(ct);
        if (mine != null) return new UserVideoLookupDto(true, true, mine.DurationSec, mine.Height, false, mine.Id);
        var best = await _db.VideoFiles.Where(f => f.Source == s && f.VimeoId == v && (f.HeadBytes > 0 || f.ProofSha256 != null))
            .OrderByDescending(f => f.Height).ThenByDescending(f => f.Id)
            .Select(f => new { f.DurationSec, f.Height }).FirstOrDefaultAsync(ct);
        return best == null
            ? new UserVideoLookupDto(false, false, null, null, false, null)
            : new UserVideoLookupDto(true, false, best.DurationSec, best.Height, true, null);
    }

    /// <summary>Vorhandenes Video mit Nachweis verknüpfen; Ergebnis wie ein abgeschlossener Upload.</summary>
    public async Task<UserVideoUploadStatusDto> ClaimAsync(int userId, UserVideoClaimDto dto, CancellationToken ct)
    {
        var req = UserVideoUploadService.Validate(dto);
        var own = await OwnAsync(userId, req.Source!, req.VimeoId!, ct);
        if (own != null)
        {
            // Eigenes Video erneut gesichert (RepCheck ≥ 1.88.3 schickt dann nur die Metadaten): Titel, Kurs/Kapitel/Lektion und
            // Abschnitte auffrischen — so lassen sich z. B. falsch gelieferte Abschnitte per Klick reparieren (1.182.2).
            await RefreshOwnAsync(own.Value.Id, req, ct);
            return Done(own.Value.Id, own.Value.Langs, alreadyExists: true);
        }

        var hash = UserVideoFileStore.NormalizeSha256(dto.Proof?.FirstSegmentSha256);
        var bytes = dto.Proof?.FirstSegmentBytes ?? 0;
        var duration = dto.Proof?.DurationSec;
        if (hash == null || bytes is <= 0 or > UserVideoFileStore.MaxHeadBytes || duration is not > 0) throw Denied();
        VideoFile? file = null;
        var candidates = await _db.VideoFiles.AsNoTracking()
            .Where(f => f.Source == req.Source && f.VimeoId == req.VimeoId && (f.HeadBytes > 0 || f.ProofSha256 != null))
            .OrderByDescending(f => f.Height).ThenByDescending(f => f.Id).ToListAsync(ct);
        foreach (var c in candidates)
        {
            if (!UserVideoLimits.DurationMatches(c.DurationSec, duration)) continue;
            if (await UserVideoFileStore.ProofMatchesAsync(_paths, c, hash, bytes, ct)) { file = c; break; }
        }
        if (file == null) throw Denied();

        var row = UserVideoFinalizer.NewLink(userId, req, file.Id);
        _db.UserVideos.Add(row);
        try
        {
            await _db.SaveChangesAsync(ct);
        }
        catch (DbUpdateException)
        {
            // Gleichzeitig schon verknüpft (eindeutiger Index) — oder die Datei ist eben weggekommen (Fremdschlüssel).
            _db.ChangeTracker.Clear();
            own = await OwnAsync(userId, req.Source!, req.VimeoId!, ct);
            if (own != null) return Done(own.Value.Id, own.Value.Langs, alreadyExists: true);
            throw Denied();
        }
        _logger.LogInformation("Video {VideoId}: Konto {UserId} mit vorhandener Datei {FileId} verknüpft ({Source} {VimeoId})",
            row.Id, userId, file.Id, req.Source, req.VimeoId);
        return Done(row.Id, file.SubtitleLangs, alreadyExists: false);
    }

    private async Task RefreshOwnAsync(int videoId, UserVideoUploadCreateDto req, CancellationToken ct)
    {
        var row = await _db.UserVideos.FirstOrDefaultAsync(x => x.Id == videoId, ct);
        if (row == null) return;
        if (req.Title != null && req.Title != "Vimeo " + req.VimeoId) row.Title = req.Title;
        row.CourseId = req.CourseId ?? row.CourseId;
        row.CourseTitle = req.CourseTitle ?? row.CourseTitle;
        row.ChapterId = req.ChapterId ?? row.ChapterId;
        row.ChapterTitle = req.ChapterTitle ?? row.ChapterTitle;
        row.ChapterNo = req.ChapterNo ?? row.ChapterNo;
        row.LessonId = req.LessonId ?? row.LessonId;
        row.LessonTitle = req.LessonTitle ?? row.LessonTitle;
        row.LessonNo = req.LessonNo ?? row.LessonNo;
        if (req.Markers is { Count: > 0 })
            row.MarkersJson = JsonSerializer.Serialize(req.Markers, new JsonSerializerOptions(JsonSerializerDefaults.Web));
        await _db.SaveChangesAsync(ct);
        _logger.LogInformation("Video {VideoId}: Metadaten aufgefrischt ({Source} {VimeoId})", videoId, req.Source, req.VimeoId);
    }

    private async Task<(int Id, string? Langs)?> OwnAsync(int userId, string source, string vimeoId, CancellationToken ct)
    {
        var r = await _db.UserVideos.Where(x => x.UserId == userId && x.Source == source && x.VimeoId == vimeoId)
            .Select(x => new { x.Id, x.File!.SubtitleLangs }).FirstOrDefaultAsync(ct);
        return r == null ? null : (r.Id, r.SubtitleLangs);
    }

    private static UserVideoUploadStatusDto Done(int videoId, string? langs, bool alreadyExists) =>
        new("", UserVideoUploadMeta.Done, [], UserVideoService.Langs(langs), videoId, alreadyExists, null);

    private static ForbiddenException Denied() =>
        new("Nachweis passt nicht — das Video bitte hochladen.") { Code = "video_proof_mismatch" };

    private static (string Source, string VimeoId) Key(string? source, string? vimeoId)
    {
        var s = UserVideoSources.Normalize(source) ?? throw new DomainValidationException("Unbekannte Quelle.") { Code = "video_bad_source" };
        var v = vimeoId?.Trim();
        if (v == null || !UserVideoUploadService.IsVimeoId(v))
            throw new DomainValidationException("Ungültige Vimeo-Kennung.") { Code = "video_bad_id" };
        return (s, v);
    }
}
