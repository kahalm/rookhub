using System.Security.Cryptography;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Courses;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Courses;

/// <summary>
/// Den EIGENEN Fortschritt von Hand setzen: Linien oder ein Kapitel als gelöst bzw. ungelöst markieren. Braucht nur Lesezugriff.
/// <para>Gelöst = <see cref="CoursePuzzleResult"/> mit 0 Sekunden und ohne <see cref="CourseAttempt"/>: der Kursfortschritt steigt, Trefferquote,
/// Trainingszeit und Bestenliste nicht (wie <see cref="CourseSolverService.ClaimLocalSolvedAsync"/>). Ungelöst = Eintrag weg und
/// <see cref="CourseLineReset"/>, wie beim Kapitel-Reset. Erklärlinien gelten dabei als gesehen bzw. ungesehen.</para>
/// <para>„Rückgängig“ stellt den Stand davor her. Er liegt 15 Minuten im Speicher, nicht beim Client: sonst ließe sich darüber
/// Trainingszeit erfinden.</para>
/// </summary>
public class CourseManualProgressService(AppDbContext db, IMemoryCache cache, ILogger<CourseManualProgressService> logger)
{
    private static readonly TimeSpan UndoWindow = TimeSpan.FromMinutes(15);

    private sealed record Before(
        int UserId, int BookId, bool Solved, List<int> Added, List<(int Line, DateTime At, int Seconds)> Removed,
        List<int> ViewsAdded, List<(int Line, DateTime At)> ViewsRemoved, Dictionary<int, DateTime?> Resets);

    public async Task<CourseSolvedChangeDto> SetAsync(int userId, int bookId, SetCourseSolvedDto dto, bool isAdmin, CancellationToken ct = default)
    {
        if (dto.LineIds?.Count > CourseSolverService.MaxClaimLines)
            throw new DomainValidationException($"At most {CourseSolverService.MaxClaimLines} lines.");
        await EnsureSolverCourseAsync(userId, bookId, isAdmin, ct);

        var all = await db.BookPuzzles.Where(bp => bp.BookId == bookId)
            .Select(bp => new { bp.Id, bp.Chapter, bp.IsInfoOnly }).ToListAsync(ct);
        var wantedIds = dto.LineIds?.ToHashSet();
        var chapter = ChapterOrder.NormalizeChapter(dto.Chapter);
        var lines = all.Where(l => wantedIds is null ? ChapterOrder.NormalizeChapter(l.Chapter) == chapter : wantedIds.Contains(l.Id)).ToList();
        if (lines.Count == 0) throw new NotFoundException(wantedIds is null ? "Chapter not found." : "Line not found.");
        var quiz = lines.Where(l => !l.IsInfoOnly).Select(l => l.Id).ToList();
        var info = lines.Where(l => l.IsInfoOnly).Select(l => l.Id).ToList();

        var results = await db.CoursePuzzleResults.Where(r => r.UserId == userId && quiz.Contains(r.BookPuzzleId)).ToListAsync(ct);
        var views = await db.CourseInfoViews.Where(v => v.UserId == userId && info.Contains(v.BookPuzzleId)).ToListAsync(ct);
        var before = new Before(userId, bookId, dto.Solved, [], [], [], [], []);
        var now = DateTime.UtcNow;
        if (dto.Solved)
        {
            before.Added.AddRange(quiz.Except(results.Select(r => r.BookPuzzleId)));
            before.ViewsAdded.AddRange(info.Except(views.Select(v => v.BookPuzzleId)));
            foreach (var id in before.Added) AddResult(userId, bookId, id, now, 0);
            foreach (var id in before.ViewsAdded) AddView(userId, bookId, id, now);
        }
        else
        {
            before.Removed.AddRange(results.Select(r => (r.BookPuzzleId, r.SolvedAt, r.TimeSeconds)));
            before.ViewsRemoved.AddRange(views.Select(v => (v.BookPuzzleId, v.SeenAt)));
            db.CoursePuzzleResults.RemoveRange(results);
            db.CourseInfoViews.RemoveRange(views);
            // Alle Aufgaben, nicht nur die gelösten: eine nur falsch versuchte bliebe sonst bis zum Reset aus der Übung.
            var resets = await db.CourseLineResets.Where(r => r.UserId == userId && quiz.Contains(r.BookPuzzleId)).ToDictionaryAsync(r => r.BookPuzzleId, ct);
            foreach (var id in quiz)
            {
                before.Resets[id] = resets.TryGetValue(id, out var r) ? r.ResetAt : null;
                if (r is not null) r.ResetAt = now;
                else db.CourseLineResets.Add(new CourseLineReset { UserId = userId, BookId = bookId, BookPuzzleId = id, ResetAt = now });
            }
        }
        await db.SaveIgnoringUniqueRaceAsync(logger);

        var changed = before.Added.Count + before.Removed.Count;
        if (changed + before.ViewsAdded.Count + before.ViewsRemoved.Count == 0) return new CourseSolvedChangeDto();
        var token = Convert.ToHexString(RandomNumberGenerator.GetBytes(16));
        cache.Set(Key(token), before, new MemoryCacheEntryOptions { AbsoluteExpirationRelativeToNow = UndoWindow, Size = 1 });
        return new CourseSolvedChangeDto { Changed = changed, UndoToken = token };
    }

    /// <summary>Stellt den Stand vor <see cref="SetAsync"/> her. Was seither gelöst oder gelöscht wurde, bleibt, wie es ist.</summary>
    public async Task UndoAsync(int userId, int bookId, string token, CancellationToken ct = default)
    {
        if (!cache.TryGetValue(Key(token), out Before? b) || b is null || b.UserId != userId || b.BookId != bookId)
            throw new NotFoundException("Nothing to undo.");
        cache.Remove(Key(token));

        var touched = b.Added.Concat(b.Removed.Select(r => r.Line)).Concat(b.ViewsAdded).Concat(b.ViewsRemoved.Select(v => v.Line)).Concat(b.Resets.Keys).ToHashSet();
        var alive = (await db.BookPuzzles.Where(bp => bp.BookId == bookId && touched.Contains(bp.Id)).Select(bp => bp.Id).ToListAsync(ct)).ToHashSet();
        var results = await db.CoursePuzzleResults.Where(r => r.UserId == userId && touched.Contains(r.BookPuzzleId)).ToListAsync(ct);
        var views = await db.CourseInfoViews.Where(v => v.UserId == userId && touched.Contains(v.BookPuzzleId)).ToListAsync(ct);

        // Von Hand Gesetztes hat 0 Sekunden; eine echte Lösung danach hätte die Zeile nicht ersetzt, aber einen Versuch hinterlassen.
        var added = b.Added.ToHashSet();
        var tried = (await db.CourseAttempts.Where(a => a.UserId == userId && a.Solved && added.Contains(a.BookPuzzleId))
            .Join(db.CoursePuzzleResults.Where(r => r.UserId == userId), a => a.BookPuzzleId, r => r.BookPuzzleId,
                (a, r) => new { a.BookPuzzleId, a.AttemptedAt, r.SolvedAt })
            .Where(x => x.AttemptedAt >= x.SolvedAt).Select(x => x.BookPuzzleId).ToListAsync(ct)).ToHashSet();
        db.CoursePuzzleResults.RemoveRange(results.Where(r => added.Contains(r.BookPuzzleId) && !tried.Contains(r.BookPuzzleId)));
        db.CourseInfoViews.RemoveRange(views.Where(v => b.ViewsAdded.Contains(v.BookPuzzleId)));

        var solved = results.Select(r => r.BookPuzzleId).ToHashSet();
        foreach (var r in b.Removed.Where(r => alive.Contains(r.Line) && !solved.Contains(r.Line))) AddResult(userId, bookId, r.Line, r.At, r.Seconds);
        var seen = views.Select(v => v.BookPuzzleId).ToHashSet();
        foreach (var v in b.ViewsRemoved.Where(v => alive.Contains(v.Line) && !seen.Contains(v.Line))) AddView(userId, bookId, v.Line, v.At);

        var resets = b.Resets.Count == 0 ? []
            : await db.CourseLineResets.Where(r => r.UserId == userId && r.BookId == bookId).ToListAsync(ct);
        foreach (var reset in resets)
            if (b.Resets.TryGetValue(reset.BookPuzzleId, out var was))
            {
                if (was is { } at) reset.ResetAt = at;
                else db.CourseLineResets.Remove(reset);
            }
        await db.SaveIgnoringUniqueRaceAsync(logger);
    }

    /// <summary>Lesbar und kein Kalkulationsbuch: dort zählt der eigene Analysebaum als erledigt, nicht „gelöst“.</summary>
    private async Task EnsureSolverCourseAsync(int userId, int bookId, bool isAdmin, CancellationToken ct)
    {
        if (!await CourseAccess.CanAccessAsync(db, userId, bookId, isAdmin, ct) || await CourseAccess.IsCalculationBookAsync(db, bookId, ct))
            throw new NotFoundException("Book not found.");
    }

    private void AddResult(int userId, int bookId, int line, DateTime at, int seconds) => db.CoursePuzzleResults.Add(
        new CoursePuzzleResult { UserId = userId, BookId = bookId, BookPuzzleId = line, SolvedAt = at, TimeSeconds = seconds });

    private void AddView(int userId, int bookId, int line, DateTime at) => db.CourseInfoViews.Add(
        new CourseInfoView { UserId = userId, BookId = bookId, BookPuzzleId = line, SeenAt = at });

    private static string Key(string token) => $"course-solved-undo:{token}";
}
