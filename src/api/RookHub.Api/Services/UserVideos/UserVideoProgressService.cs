using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.UserVideos;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;

namespace RookHub.Api.Services.UserVideos;

/// <summary>
/// Abspielstand der eigenen Videos (1.187.0): Stelle merken, „gesehen“ ab Ende bzw. 90 %, als ungesehen markieren. Nur
/// eigene Verknüpfungen (fremd → 404). Gilt für Gastprofile genauso (kein eigenes Recht).
/// </summary>
public sealed class UserVideoProgressService
{
    /// <summary>Ab diesem Anteil gilt ein Video als gesehen.</summary>
    public const double WatchedFraction = 0.9;

    private readonly AppDbContext _db;

    public UserVideoProgressService(AppDbContext db) => _db = db;

    public Task<UserVideoProgressDto> SaveAsync(int userId, int videoId, UserVideoProgressInputDto input, CancellationToken ct)
        => SaveAsync(userId, videoId, input, retry: true, ct);

    private async Task<UserVideoProgressDto> SaveAsync(int userId, int videoId, UserVideoProgressInputDto input, bool retry, CancellationToken ct)
    {
        if (!double.IsFinite(input.PositionSec) || input.PositionSec < 0
            || (input.DurationSec is { } d && (!double.IsFinite(d) || d < 0)))
            throw new DomainValidationException("Ungültige Abspielstelle.") { Code = "video_progress_invalid" };
        var link = await _db.UserVideos.Where(v => v.Id == videoId && v.UserId == userId)
            .Select(v => new { v.Id, FileDuration = v.File!.DurationSec }).FirstOrDefaultAsync(ct)
            ?? throw new NotFoundException("Video nicht gefunden.");

        var duration = input.DurationSec is > 0 ? input.DurationSec.Value : link.FileDuration;
        var position = duration > 0 ? Math.Min(input.PositionSec, duration) : input.PositionSec;
        if (input.Ended && duration > 0) position = duration;
        var watched = input.Ended || (duration > 0 && position >= WatchedFraction * duration);
        var now = DateTime.UtcNow;

        var row = await _db.UserVideoProgress.FirstOrDefaultAsync(p => p.UserVideoId == link.Id, ct);
        if (row == null)
        {
            row = new UserVideoProgress { UserVideoId = link.Id };
            _db.UserVideoProgress.Add(row);
        }
        row.PositionSec = Math.Round(position, 1);
        row.DurationSec = Math.Round(duration, 1);
        if (watched && row.WatchedAt == null) row.WatchedAt = now;
        row.UpdatedAt = now;
        if (!await _db.SaveIgnoringUniqueRaceAsync(ct: ct))
        {
            // Zwei Meldungen gleichzeitig (Takt + pagehide): die andere hat die Zeile angelegt — einmal erneut als Änderung.
            if (retry) return await SaveAsync(userId, videoId, input, retry: false, ct);
            throw new ConflictException("Abspielstand gleichzeitig geändert.") { Code = "video_progress_conflict" };
        }
        return ToDto(row);
    }

    /// <summary>Als ungesehen markieren: Stand und Häkchen weg (idempotent).</summary>
    public async Task ClearAsync(int userId, int videoId, CancellationToken ct)
    {
        if (!await _db.UserVideos.AnyAsync(v => v.Id == videoId && v.UserId == userId, ct))
            throw new NotFoundException("Video nicht gefunden.");
        var row = await _db.UserVideoProgress.FirstOrDefaultAsync(p => p.UserVideoId == videoId, ct);
        if (row == null) return;
        _db.UserVideoProgress.Remove(row);
        await _db.SaveChangesAsync(ct);
    }

    /// <summary>Stände der genannten eigenen Videos (für Listen).</summary>
    public async Task<Dictionary<int, UserVideoProgressDto>> ForVideosAsync(int userId, IReadOnlyCollection<int> videoIds, CancellationToken ct)
    {
        if (videoIds.Count == 0) return [];
        var rows = await _db.UserVideoProgress.AsNoTracking()
            .Where(p => videoIds.Contains(p.UserVideoId) && p.UserVideo!.UserId == userId)
            .ToListAsync(ct);
        return rows.ToDictionary(p => p.UserVideoId, ToDto);
    }

    internal static UserVideoProgressDto ToDto(UserVideoProgress p) =>
        new(p.PositionSec, p.DurationSec, p.WatchedAt != null, p.WatchedAt, p.UpdatedAt);
}
