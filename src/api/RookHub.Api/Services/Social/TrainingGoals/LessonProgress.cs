using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Social.TrainingGoals;

/// <summary>
/// Trainerstunden (<see cref="TrainingLesson"/>, nur die des Kontos): die Dauer der Aufnahme zählt am Tag der Stunde, nicht das
/// spätere Ansehen. Eine Aufnahme steht in bis zu zwei Einträgen (privat/allgemein) und zählt einmal. Dazu die Einträge von Hand
/// (<see cref="ManualProgress"/>), weil beide dieselbe Stunde meinen können: an einem Tag mit Aufnahme UND eingetragenem Coaching
/// zählt nur das Größere von beiden.
/// </summary>
internal static class LessonProgress
{
    public sealed record Row(DateOnly Date, string? VideoFile, int Seconds);

    /// <summary>Trainerstunden und von Hand Eingetragenes zusammen.</summary>
    public static async Task AddWithManualAsync(AppDbContext db, int userId, DateTime windowStartUtc, TrainingDays days)
        => Merge(await LoadAsync(db, userId, windowStartUtc), await ManualProgress.LoadAsync(db, userId, windowStartUtc), days);

    public static Task<List<Row>> LoadAsync(AppDbContext db, int userId, DateTime windowStartUtc)
    {
        var from = DateOnly.FromDateTime(windowStartUtc.Date);
        return db.TrainingLessons.AsNoTracking().Where(l => l.UserId == userId && l.Date >= from && l.DurationSec > 0)
            .Select(l => new Row(l.Date, l.VideoFile, l.DurationSec!.Value)).ToListAsync();
    }

    public static void Merge(IEnumerable<Row> lessons, IReadOnlyList<ManualProgress.Row> manual, TrainingDays days)
    {
        // Je Datum eine Aufnahme (Schlüssel des Imports), dieselbe Datei auch an zwei Tagen nur einmal.
        var byDay = lessons.GroupBy(l => l.Date).Select(g => g.MaxBy(l => l.Seconds)!).OrderBy(l => l.Date)
            .DistinctBy(l => l.VideoFile ?? l.Date.ToString("O"))
            .ToDictionary(l => l.Date, l => Math.Min(l.Seconds, TrainingCaps.PerLessonCapSeconds));
        var coached = manual.Where(m => m.Kind == ManualActivityKind.Coaching).GroupBy(m => m.Date)
            .ToDictionary(g => g.Key, g => g.Sum(m => Math.Clamp(m.Amount * 60, 0, TrainingCaps.ManualMinutesCapSeconds)));
        foreach (var (date, seconds) in byDay)
            if (seconds >= coached.GetValueOrDefault(date))
                days.AddTime(date.ToDateTime(TimeOnly.MinValue), seconds, TrainingCaps.PerLessonCapSeconds, TrainingSource.Lesson, TrainingTheme.Other);
        ManualProgress.Merge(manual.Select(m => m.Kind == ManualActivityKind.Coaching
            && byDay.TryGetValue(m.Date, out var lesson) && lesson >= coached[m.Date] ? m with { Amount = 0 } : m), days);
    }
}
