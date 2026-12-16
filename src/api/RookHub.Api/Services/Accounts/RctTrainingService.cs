using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Accounts;
using RookHub.Api.Models;
using RookHub.Api.Services.Social;

namespace RookHub.Api.Services.Accounts;

/// <summary>Nimmt die Rechenzeit aus „Real Chess Training“ entgegen. RCT meldet die Summe je Konto und UTC-Tag; gespeichert wird die
/// höhere von alter und neuer Summe — so ist die Meldung wiederholbar und darf in beliebiger Reihenfolge ankommen.</summary>
public sealed class RctTrainingService(AppDbContext db, RctConnectService connect, IMemoryCache? cache = null, TimeProvider? clock = null)
{
    public const int MaxEntries = 500;
    public const int MaxSecondsPerDay = 24 * 3600;
    /// <summary>Einführung der Erfassung; ältere Tage kann RCT nicht kennen.</summary>
    public static readonly DateOnly FirstDay = new(2026, 12, 16);

    /// <summary>Ein Tag Vorlauf: die Uhren der beiden Server dürfen um Mitternacht auseinanderliegen.</summary>
    public bool IsValid(IReadOnlyCollection<RctTrainingEntry>? days)
    {
        var last = DateOnly.FromDateTime((clock ?? TimeProvider.System).GetUtcNow().UtcDateTime).AddDays(1);
        return days is { Count: > 0 and <= MaxEntries }
            && days.All(d => d is { UserId: > 0, Seconds: > 0 and <= MaxSecondsPerDay } && d.Day >= FirstDay && d.Day <= last);
    }

    public async Task<RctTrainingResultDto> StoreAsync(IReadOnlyCollection<RctTrainingEntry> days, CancellationToken ct)
    {
        var ignored = new List<int>();
        var now = (clock ?? TimeProvider.System).GetUtcNow().UtcDateTime;
        var stored = new List<int>();
        foreach (var user in days.GroupBy(d => d.UserId))
        {
            if (!await connect.IsAllowedAsync(user.Key, ct)) { ignored.Add(user.Key); continue; }
            var wanted = user.Select(d => d.Day).ToList();
            var rows = await db.RctTrainingDays.Where(r => r.UserId == user.Key && wanted.Contains(r.Day)).ToDictionaryAsync(r => r.Day, ct);
            foreach (var day in user.GroupBy(d => d.Day))
            {
                var seconds = day.Max(d => d.Seconds);
                if (!rows.TryGetValue(day.Key, out var row)) db.RctTrainingDays.Add(row = new RctTrainingDay { UserId = user.Key, Day = day.Key });
                if (seconds <= row.Seconds) continue;
                (row.Seconds, row.UpdatedAt) = (seconds, now);
            }
            stored.Add(user.Key);
        }
        await db.SaveChangesAsync(ct);
        foreach (var id in stored) cache?.Remove(TrainingGoalService.DailySeriesKey(id));
        return new RctTrainingResultDto(ignored);
    }
}
