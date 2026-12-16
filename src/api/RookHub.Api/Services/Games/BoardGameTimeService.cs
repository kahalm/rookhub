using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Games;
using RookHub.Api.Services.Social;

namespace RookHub.Api.Services.Games;

/// <summary>Trainingszeit einer Partie am Brett ansehen und selbst festlegen (<see cref="BoardGameTimes"/> rechnet).</summary>
public sealed class BoardGameTimeService(AppDbContext db, IMemoryCache? cache = null)
{
    public Task<List<BoardGameTimeDto>> ListAsync(int userId, CancellationToken ct = default) => BoardGameTimes.LoadAsync(db, userId, ct: ct);

    /// <summary><c>null</c> = keine eigene Partie am Brett, fremd oder unbekannt.</summary>
    public async Task<BoardGameTimeDto?> GetAsync(int userId, int gameId, CancellationToken ct = default) =>
        (await BoardGameTimes.LoadAsync(db, userId, ct: ct)).FirstOrDefault(g => g.GameId == gameId);

    /// <summary>Eigene Minuten setzen (0 = nicht mitzählen, <c>null</c> = wieder automatisch).</summary>
    public async Task<BoardGameTimeDto?> SetAsync(int userId, int gameId, int? minutes, CancellationToken ct = default)
    {
        if (await GetAsync(userId, gameId, ct) is null) return null;
        var g = await db.SavedGames.FirstAsync(x => x.Id == gameId && x.UserId == userId, ct);
        g.TrainingMinutes = minutes;
        await db.SaveChangesAsync(ct);
        cache?.Remove(TrainingGoalService.DailySeriesKey(userId));
        return await GetAsync(userId, gameId, ct);
    }
}
