using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;

namespace RookHub.Api.Services.Social.TrainingGoals;

/// <summary>Aktive Rechenzeit in „Real Chess Training“ (<see cref="Models.RctTrainingDay"/>): eine Tagessumme ohne Uhrzeit. Thema Taktik,
/// wie ein Kalkulationsbuch ohne eigene Themen.</summary>
internal static class RctProgress
{
    public static async Task AddAsync(AppDbContext db, int userId, DateTime windowStartUtc, TrainingDays days)
    {
        var from = DateOnly.FromDateTime(windowStartUtc.Date);
        foreach (var d in await db.RctTrainingDays.AsNoTracking().Where(d => d.UserId == userId && d.Day >= from)
                     .Select(d => new { d.Day, d.Seconds }).ToListAsync())
            days.AddTime(d.Day.ToDateTime(TimeOnly.MinValue), d.Seconds, TrainingCaps.RctDayCapSeconds, TrainingSource.Rct, TrainingTheme.Tactics);
    }
}
