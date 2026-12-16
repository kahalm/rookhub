using RookHub.Api.Data;
using RookHub.Api.DTOs.Games;
using RookHub.Api.Services.Games;

namespace RookHub.Api.Services.Social.TrainingGoals;

/// <summary>Eigene klassische Partien am Brett (<see cref="BoardGameTimes"/>): Zeit am Tag der PARTIE, ohne Uhrzeit, Quelle „Klassisch“.
/// Die Partienzahl (<see cref="DayBuckets.PlayGames"/>) bleibt unberührt.</summary>
internal static class BoardGameProgress
{
    public static async Task AddAsync(AppDbContext db, int userId, DateTime windowStartUtc, TrainingDays days)
    {
        var from = DateOnly.FromDateTime(windowStartUtc.Date);
        Merge(await BoardGameTimes.LoadAsync(db, userId, from), from, days);
    }

    public static void Merge(IEnumerable<BoardGameTimeDto> games, DateOnly from, TrainingDays days)
    {
        foreach (var g in games)
            if (g.Reason is null && g.Date is { } date && date >= from)
                days.AddTime(date.ToDateTime(TimeOnly.MinValue), g.Seconds, TrainingCaps.PerBoardGameCapSeconds,
                    TrainingSource.Classical, TrainingTheme.Other);
    }
}
