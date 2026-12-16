using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Social;
using RookHub.Api.Services.Games;
using RookHub.Api.Services.Puzzles;
using RookHub.Api.Services.Social.TrainingGoals;

namespace RookHub.Api.Services.Social.YearReviews;

/// <summary>
/// Trainingszeit, Trainingstage, Tagesstunden, gelöste Aufgaben und Kurse eines Jahres. Die Zeiten kommen aus denselben
/// Bausteinen wie der Tracker (<see cref="PuzzleProgress"/> …, gleiche Deckel, gleiche Regel gegen doppelt gezählte
/// Woodpecker-Zyklen); hier kommt nur die Ortszeit dazu.
/// </summary>
internal sealed class YearReviewTraining
{
    public const int TopCourses = 5;

    public long Puzzle, Course, Woodpecker, Chessable, Blitz, Rapid, Classical, Lesson, Rct, Offline;
    /// <summary>Klassische Partien am Brett im Jahr — aus derselben Liste wie ihre Zeit.</summary>
    public int LeagueGames, TournamentGames;
    public int ChessableMoves;
    public readonly SortedDictionary<DateOnly, int> DaySeconds = new();
    public readonly long[] HourSeconds = new long[24];
    public readonly int[] SolvedByMonth = new int[12];
    public int RatedAttempts, RatedSolved;
    public List<YearReviewCourseDto> Courses = [];

    public static async Task<YearReviewTraining> LoadAsync(AppDbContext db, int userId, YearReviewPeriod period, CancellationToken ct)
    {
        var r = new YearReviewTraining();
        await r.AddTimeAsync(db, userId, period);
        await r.AddSolvedAsync(db, userId, period, ct);
        await r.AddCoursesAsync(db, userId, period, ct);
        return r;
    }

    private async Task AddTimeAsync(AppDbContext db, int userId, YearReviewPeriod period)
    {
        var from = period.LoadFromUtc;
        var measured = new TrainingDays((when, seconds, source) =>
        {
            var local = period.Local(when);
            var day = DateOnly.FromDateTime(local);
            if (!period.Contains(day)) return;
            AddDay(day, seconds);
            HourSeconds[local.Hour] += seconds;
            switch (source)
            {
                case TrainingSource.CourseBook: Course += seconds; break;
                case TrainingSource.Chessable: Chessable += seconds; break;
                case TrainingSource.Woodpecker: Woodpecker += seconds; break;
                default: Puzzle += seconds; break;
            }
        });
        await PuzzleProgress.AddAsync(db, userId, from, measured);
        await CourseProgress.AddAsync(db, userId, from, measured);
        await ChessableProgress.AddAsync(db, userId, from, measured);
        await WoodpeckerProgress.AddAsync(db, userId, from, measured);

        // Gespielte Zeit (Brett, online), Trainerstunden, RCT-Tagessummen und Eingetragenes tragen nur ein Datum: zählt zu Summe und Tag, nicht zur Tagesstunde, und wird nicht umgerechnet.
        var dated = new TrainingDays((when, seconds, source) =>
        {
            var day = DateOnly.FromDateTime(when);
            if (!period.Contains(day)) return;
            AddDay(day, seconds);
            switch (source)
            {
                case TrainingSource.Blitz: Blitz += seconds; break;
                case TrainingSource.Rapid: Rapid += seconds; break;
                case TrainingSource.Classical: Classical += seconds; break;
                case TrainingSource.Lesson: Lesson += seconds; break;
                case TrainingSource.Rct: Rct += seconds; break;
                default: Offline += seconds; break;
            }
        });
        var games = await BoardGameTimes.LoadAsync(db, userId, period.FirstDay);
        BoardGameProgress.Merge(games, period.FirstDay, dated);
        LeagueGames = games.Count(g => g.Kind == OfficialBoardGame.League && g.Date is { } d && period.Contains(d));
        TournamentGames = games.Count(g => g.Kind == OfficialBoardGame.Single && g.Date is { } d && period.Contains(d));
        await OnlineGameProgress.AddAsync(db, userId, from, dated);
        await RctProgress.AddAsync(db, userId, from, dated);
        await LessonProgress.AddWithManualAsync(db, userId, from, dated);
    }

    private void AddDay(DateOnly day, int seconds) => DaySeconds[day] = DaySeconds.GetValueOrDefault(day) + seconds;

    private async Task AddSolvedAsync(AppDbContext db, int userId, YearReviewPeriod period, CancellationToken ct)
    {
        var (from, to) = (period.LoadFromUtc, period.LoadToUtc);
        void Count(DateTime at, bool solved)
        {
            var local = period.Local(at);
            if (local.Year != period.Year) return;
            RatedAttempts++;
            if (!solved) return;
            RatedSolved++;
            SolvedByMonth[local.Month - 1]++;
        }

        foreach (var a in await db.PuzzleAttempts.AsNoTracking().Where(a => a.UserId == userId && a.AttemptedAt >= from && a.AttemptedAt < to)
                     .Select(a => new { a.AttemptedAt, a.Solved }).ToListAsync(ct)) Count(a.AttemptedAt, a.Solved);
        foreach (var a in await db.BookPuzzleAttempts.AsNoTracking().Where(a => a.UserId == userId && a.AttemptedAt >= from && a.AttemptedAt < to)
                     .Select(a => new { a.AttemptedAt, a.Solved }).ToListAsync(ct)) Count(a.AttemptedAt, a.Solved);
        foreach (var a in await db.WeeklyPostAttempts.AsNoTracking().Where(a => a.UserId == userId && a.AttemptedAt >= from && a.AttemptedAt < to)
                     .Select(a => new { a.AttemptedAt, a.Solved }).ToListAsync(ct)) Count(a.AttemptedAt, a.Solved);
        foreach (var a in await db.CourseAttempts.AsNoTracking().Where(a => a.UserId == userId && a.AttemptedAt >= from && a.AttemptedAt < to)
                     .Select(a => new { a.AttemptedAt, a.Solved }).ToListAsync(ct)) Count(a.AttemptedAt, a.Solved);

        // Zyklus 1 übernimmt Kurs-Versuche — die sind oben schon gezählt.
        var imported = await WoodpeckerProgress.LoadImportedKeysAsync(db, userId, from);
        foreach (var a in await db.WoodpeckerAttempts.AsNoTracking()
                     .Where(a => a.Plan!.UserId == userId && a.AttemptedAt >= from && a.AttemptedAt < to)
                     .Select(a => new { a.AttemptedAt, a.Solved, a.Cycle, a.BookPuzzleId }).ToListAsync(ct))
            if (a.Cycle != 1 || !imported.Contains((a.BookPuzzleId, a.AttemptedAt))) Count(a.AttemptedAt, a.Solved);
        foreach (var a in await db.WoodpeckerRecapAttempts.AsNoTracking()
                     .Where(a => a.Recap!.Plan!.UserId == userId && a.AttemptedAt >= from && a.AttemptedAt < to)
                     .Select(a => new { a.AttemptedAt, a.Solved }).ToListAsync(ct)) Count(a.AttemptedAt, a.Solved);

        // Endlos: nur die gelösten sind gespeichert — Summe ja, Quote nein.
        foreach (var s in await db.EndlessSessions.AsNoTracking().Where(s => s.UserId == userId && s.CreatedAt >= from && s.CreatedAt < to)
                     .Select(s => new { s.CreatedAt, s.TotalSolved }).ToListAsync(ct))
        {
            var local = period.Local(s.CreatedAt);
            if (local.Year == period.Year) SolvedByMonth[local.Month - 1] += Math.Max(0, s.TotalSolved);
        }
    }

    private sealed record BookTime(int BookId, DateTime At, int Seconds);

    private async Task AddCoursesAsync(AppDbContext db, int userId, YearReviewPeriod period, CancellationToken ct)
    {
        var (from, to) = (period.LoadFromUtc, period.LoadToUtc);
        var rows = await db.CourseAttempts.AsNoTracking().Where(a => a.UserId == userId && a.AttemptedAt >= from && a.AttemptedAt < to)
            .Select(a => new BookTime(a.BookId, a.AttemptedAt, a.TimeSeconds)).ToListAsync(ct);
        var imported = await WoodpeckerProgress.LoadImportedKeysAsync(db, userId, from);
        rows.AddRange((await db.WoodpeckerAttempts.AsNoTracking()
                .Where(a => a.Plan!.UserId == userId && a.AttemptedAt >= from && a.AttemptedAt < to)
                .Select(a => new { a.BookId, a.AttemptedAt, a.TimeSeconds, a.Cycle, a.BookPuzzleId }).ToListAsync(ct))
            .Where(a => a.Cycle != 1 || !imported.Contains((a.BookPuzzleId, a.AttemptedAt)))
            .Select(a => new BookTime(a.BookId, a.AttemptedAt, a.TimeSeconds)));
        rows.AddRange(await db.WoodpeckerRecapAttempts.AsNoTracking()
            .Where(a => a.Recap!.Plan!.UserId == userId && a.AttemptedAt >= from && a.AttemptedAt < to)
            .Select(a => new BookTime(a.BookId, a.AttemptedAt, a.TimeSeconds)).ToListAsync(ct));

        var byBook = rows.Where(r => period.Contains(DateOnly.FromDateTime(period.Local(r.At)))).GroupBy(r => r.BookId)
            .ToDictionary(g => g.Key, g => g.Sum(r => (long)Math.Clamp(r.Seconds, 0, TrainingCaps.PerPuzzleCapSeconds)));
        var ids = byBook.Keys.ToList();
        var names = await db.Books.AsNoTracking().Where(b => ids.Contains(b.Id)).Select(b => new { b.Id, b.DisplayName }).ToListAsync(ct);

        var chessable = await db.ChessableActivities.AsNoTracking()
            .Where(a => a.UserId == userId && a.AttemptedAt >= from && a.AttemptedAt < to)
            .Select(a => new { a.AttemptedAt, a.TimeSeconds, a.MovesTrained, a.CourseName }).ToListAsync(ct);
        var inYear = chessable.Where(a => period.Contains(DateOnly.FromDateTime(period.Local(a.AttemptedAt)))).ToList();
        ChessableMoves = inYear.Sum(a => Math.Max(0, a.MovesTrained));

        // Derselbe Kurs auf Chessable und als Buch in RookHub ist für den Leser EIN Kurs.
        Courses = names.Select(b => (Name: (string?)b.DisplayName, Seconds: byBook[b.Id]))
            .Concat(inYear.Select(a => (Name: a.CourseName, Seconds: (long)Math.Clamp(a.TimeSeconds, 0, TrainingCaps.PerChessableFlushCapSeconds))))
            .Where(c => !string.IsNullOrWhiteSpace(c.Name))
            .GroupBy(c => c.Name!.Trim(), StringComparer.OrdinalIgnoreCase)
            .Select(g => new YearReviewCourseDto(g.Key, g.Sum(c => c.Seconds)))
            .Where(c => c.Seconds >= 60).OrderByDescending(c => c.Seconds).ThenBy(c => c.Name, StringComparer.Ordinal)
            .Take(TopCourses).ToList();
    }

    public double? Accuracy => RatedAttempts == 0 ? null : AttemptStats.Accuracy(RatedSolved, RatedAttempts);

    /// <summary>Längste Folge aufeinanderfolgender Trainingstage; bei Gleichstand die frühere.</summary>
    public static YearReviewStreakDto? LongestStreak(IEnumerable<DateOnly> days)
    {
        YearReviewStreakDto? best = null;
        DateOnly start = default, last = default;
        var length = 0;
        foreach (var day in days.Order())
        {
            if (length > 0 && day == last.AddDays(1)) length++;
            else { start = day; length = 1; }
            last = day;
            if (best is null || length > best.Days) best = new YearReviewStreakDto(length, start, day, false);
        }
        return best;
    }

    /// <summary>Stufe eines Tages: unter 30 min, 1 h 15, 2 h 15, bis 3 h 30, darüber.</summary>
    public static int LevelOf(int seconds) => seconds switch
    {
        <= 0 => 0, < 1800 => 1, < 4500 => 2, < 8100 => 3, <= 12600 => 4, _ => 5,
    };
}
