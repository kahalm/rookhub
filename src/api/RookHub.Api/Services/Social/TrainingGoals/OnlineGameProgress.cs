using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Social.TrainingGoals;

/// <summary>Gespielte Zeit auf Lichess/chess.com (<see cref="OnlineGameTime"/>): Tagessummen ohne Uhrzeit, je Kategorie eine Quelle.
/// Abschaltbar je Konto (<see cref="UserProfile.CountOnlineGames"/>), auch rückwirkend.</summary>
internal static class OnlineGameProgress
{
    public sealed record Row(DateOnly Day, GameSpeed Speed, int Seconds);

    public static async Task AddAsync(AppDbContext db, int userId, DateTime windowStartUtc, TrainingDays days)
    {
        if (await db.UserProfiles.AsNoTracking().AnyAsync(p => p.UserId == userId && !p.CountOnlineGames)) return;
        var from = DateOnly.FromDateTime(windowStartUtc.Date);
        Merge(await db.OnlineGameTimes.AsNoTracking().Where(g => g.UserId == userId && g.Day >= from)
            .Select(g => new Row(g.Day, g.Speed, g.Seconds)).ToListAsync(), days);
    }

    public static void Merge(IEnumerable<Row> rows, TrainingDays days)
    {
        foreach (var g in rows)
            days.AddTime(g.Day.ToDateTime(TimeOnly.MinValue), g.Seconds, TrainingCaps.OnlineGameDayCapSeconds, SourceOf(g.Speed), TrainingTheme.Other);
    }

    public static TrainingSource SourceOf(GameSpeed speed) => speed switch
    {
        GameSpeed.Blitz => TrainingSource.Blitz,
        GameSpeed.Rapid => TrainingSource.Rapid,
        _ => TrainingSource.Classical,
    };
}
