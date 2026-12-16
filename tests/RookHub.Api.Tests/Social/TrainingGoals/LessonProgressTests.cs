using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.Social;
using RookHub.Api.Services.Social.TrainingGoals;

namespace RookHub.Api.Tests.Social.TrainingGoals;

/// <summary>Aufgezeichnete Trainerstunden als Trainingszeit: je Aufnahme einmal, am selben Tag eingetragenes Coaching nicht dazu.</summary>
public class LessonProgressTests
{
    private static readonly DateOnly Day = new(2026, 6, 23);

    private static TrainingDays Merge(LessonProgress.Row[] lessons, params ManualProgress.Row[] manual)
    {
        var days = new TrainingDays();
        LessonProgress.Merge(lessons, manual, days);
        return days;
    }

    private static (int Lesson, int Manual) Of(TrainingDays d, DateOnly day) =>
        (d.Days[day].Source[(int)TrainingSource.Lesson], d.Days[day].Source[(int)TrainingSource.CourseBook]);

    [Fact]
    public void BothPartsOfOneRecording_CountOnce_AlsoUnderASecondDate()
    {
        var days = Merge([new(Day, "a.mp4", 3700), new(Day, "a.mp4", 3700), new(Day.AddDays(7), "a.mp4", 3700), new(Day.AddDays(8), null, 60)]);
        Assert.Equal([Day, Day.AddDays(8)], days.Days.Keys.Order());
        Assert.Equal(3700, days.Days[Day].Total);
    }

    [Theory]
    [InlineData(3721, 60, 3721, 0)]        // Aufnahme länger
    [InlineData(3581, 60, 0, 3600)]        // Eintrag länger
    [InlineData(3600, 60, 3600, 0)]
    public void CoachingOfTheSameDay_OnlyTheLargerCounts(int lesson, int minutes, int expectLesson, int expectManual)
    {
        var days = Merge([new(Day, "a.mp4", lesson)], new ManualProgress.Row(Day, ManualActivityKind.Coaching, minutes, null));
        Assert.Equal((expectLesson, expectManual), Of(days, Day));
        Assert.True(days.Days[Day].HasManual);
    }

    [Fact]
    public void OtherManualEntries_AndCoachingOnOtherDays_AreAdded()
    {
        var days = Merge([new(Day, "a.mp4", 3700)], new ManualProgress.Row(Day, ManualActivityKind.OfflineStudy, 75, null),
            new ManualProgress.Row(Day.AddDays(1), ManualActivityKind.Coaching, 60, null));
        Assert.Equal((3700, 4500), Of(days, Day));
        Assert.Equal((0, 3600), Of(days, Day.AddDays(1)));
    }

    [Fact]
    public async Task Tracker_OwnLessonsWithDurationOnly()
    {
        const int user = 995401;
        using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        db.AppUsers.Add(new AppUser { Id = user, Username = "anna", Email = "a@example.com", PasswordHash = "h", IsAdmin = true });
        var day = DateOnly.FromDateTime(DateTime.UtcNow).AddDays(-2);
        db.TrainingLessons.AddRange(
            new TrainingLesson { UserId = user, Date = day, Part = TrainingLessonParts.Private, VideoFile = "a.mp4", DurationSec = 3700 },
            new TrainingLesson { UserId = user, Date = day, Part = TrainingLessonParts.General, VideoFile = "a.mp4", DurationSec = 3700 },
            new TrainingLesson { UserId = user, Date = day.AddDays(-1), VideoFile = "b.mp4" },                       // ohne Dauer
            new TrainingLesson { UserId = user + 1, Date = day.AddDays(-1), VideoFile = "c.mp4", DurationSec = 900 }); // fremd
        await db.SaveChangesAsync();

        var tracker = await new TrainingGoalService(db).GetTrackerAsync(user, 4);
        var d = Assert.Single(tracker.Days);
        Assert.Equal((day.ToString("yyyy-MM-dd"), 3700, 3700, 3700), (d.Date, d.TotalSeconds, d.BySource.LessonSeconds, tracker.BreakdownBySource.LessonSeconds));
    }
}
