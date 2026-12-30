using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.UserVideos;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;

namespace RookHub.Api.Services.UserVideos;

/// <summary>
/// Abspielstand (1.187.0): Stelle merken, „gesehen“ ab Ende bzw. 90 %, als ungesehen markieren. Für jedes Video, das das Konto sehen
/// darf (<see cref="UserVideoAccess"/>, sonst 404): beim eigenen in <c>UserVideoProgress</c>, bei einem geteilten je ansehendem Konto in
/// <c>UserVideoSharedProgress</c> — der Stand des Besitzers bleibt unberührt und unsichtbar. Gilt für Gastprofile genauso.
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
        var grant = await UserVideoAccess.RequireAsync(_db, userId, videoId, ct);
        var duration = input.DurationSec is > 0 ? input.DurationSec.Value
            : await _db.UserVideos.Where(v => v.Id == videoId).Select(v => v.File!.DurationSec).FirstOrDefaultAsync(ct);
        var position = duration > 0 ? Math.Min(input.PositionSec, duration) : input.PositionSec;
        if (input.Ended && duration > 0) position = duration;
        var watched = input.Ended || (duration > 0 && position >= WatchedFraction * duration);
        var now = DateTime.UtcNow;

        var row = await RowAsync(_db, userId, grant, ct);
        if (row == null)
        {
            row = grant.Shared
                ? new UserVideoSharedProgress { UserId = userId, UserVideoId = videoId }
                : new UserVideoProgress { UserVideoId = videoId };
            _db.Add(row);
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
        var row = await RowAsync(_db, userId, await UserVideoAccess.RequireAsync(_db, userId, videoId, ct), ct);
        if (row == null) return;
        _db.Remove(row);
        await _db.SaveChangesAsync(ct);
    }

    /// <summary>Alle Stände des Kontos nach Video (für Listen): eigene Videos und solche aus geteilten Kursen.</summary>
    internal static async Task<Dictionary<int, UserVideoProgressDto>> StatesAsync(AppDbContext db, int userId, CancellationToken ct)
    {
        var states = await db.UserVideoSharedProgress.AsNoTracking().Where(p => p.UserId == userId)
            .ToDictionaryAsync(p => p.UserVideoId, ToDto, ct);
        foreach (var p in await db.UserVideoProgress.AsNoTracking().Where(p => p.UserVideo!.UserId == userId).ToListAsync(ct))
            states[p.UserVideoId] = ToDto(p);
        return states;
    }

    /// <summary>Der Stand des Kontos in EINEM Video, das es sehen darf.</summary>
    internal static async Task<UserVideoProgressDto?> StateAsync(AppDbContext db, int userId, UserVideoGrant grant, CancellationToken ct) =>
        await RowAsync(db, userId, grant, ct) is { } row ? ToDto(row) : null;

    private static async Task<IUserVideoPlaybackState?> RowAsync(AppDbContext db, int userId, UserVideoGrant grant, CancellationToken ct) => grant.Shared
        ? await db.UserVideoSharedProgress.FirstOrDefaultAsync(p => p.UserId == userId && p.UserVideoId == grant.VideoId, ct)
        : await db.UserVideoProgress.FirstOrDefaultAsync(p => p.UserVideoId == grant.VideoId, ct);

    internal static UserVideoProgressDto ToDto(IUserVideoPlaybackState p) =>
        new(p.PositionSec, p.DurationSec, p.WatchedAt != null, p.WatchedAt, p.UpdatedAt);
}
