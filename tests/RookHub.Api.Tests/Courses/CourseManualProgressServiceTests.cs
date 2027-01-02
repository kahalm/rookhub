using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Courses;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Courses;

namespace RookHub.Api.Tests.Courses;

/// <summary>Eigenen Kursfortschritt von Hand setzen: Zähler ja, Versuche und Zeiten nein; „Rückgängig“ stellt genau den Stand davor her.</summary>
public class CourseManualProgressServiceTests : IDisposable
{
    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
    private readonly CourseManualProgressService _svc;
    private int _user, _book;
    private readonly List<int> _lines = [];

    public CourseManualProgressServiceTests()
        => _svc = new CourseManualProgressService(_db, new MemoryCache(new MemoryCacheOptions()), NullLogger<CourseManualProgressService>.Instance);

    public void Dispose() => _db.Dispose();

    /// <summary>Kapitel A: zwei Aufgaben und eine Erklärlinie, Kapitel B: eine Aufgabe.</summary>
    private async Task SeedAsync(bool calc = false)
    {
        var user = new AppUser { Username = "u", PasswordHash = "x" };
        _db.AppUsers.Add(user);
        var book = new Book { FileName = "b.pgn", DisplayName = "Kurs", IsPublic = true, IsCalculation = calc, Source = new BookSource() };
        _db.Books.Add(book);
        await _db.SaveChangesAsync();
        (_user, _book) = (user.Id, book.Id);
        foreach (var (chapter, info) in new[] { ("A", false), ("A", false), ("A", true), ("B", false) })
        {
            var line = new BookPuzzle { BookId = _book, BookFileName = "b.pgn", LineId = $"b:{_lines.Count}", Round = $"{_lines.Count}", Fen = "x", Moves = "e2e4", Chapter = chapter, IsInfoOnly = info };
            _db.BookPuzzles.Add(line);
            await _db.SaveChangesAsync();
            _lines.Add(line.Id);
        }
    }

    private Task<CourseSolvedChangeDto> SetAsync(bool solved, string? chapter = null, params int[] ids)
        => _svc.SetAsync(_user, _book, new SetCourseSolvedDto { Solved = solved, Chapter = chapter, LineIds = ids.Length > 0 ? [.. ids] : null }, false);

    private List<int> Solved() => _db.CoursePuzzleResults.AsNoTracking().Where(r => r.UserId == _user).Select(r => r.BookPuzzleId).Order().ToList();

    [Fact]
    public async Task Chapter_IsSolved_WithoutAttemptOrTime_AndOnlyThatChapter()
    {
        await SeedAsync();
        var change = await SetAsync(true, "A");
        Assert.Equal(2, change.Changed);
        Assert.Equal([_lines[0], _lines[1]], Solved());
        Assert.All(_db.CoursePuzzleResults, r => Assert.Equal(0, r.TimeSeconds));
        Assert.Empty(_db.CourseAttempts);
        Assert.Equal(_lines[2], (await _db.CourseInfoViews.SingleAsync()).BookPuzzleId);
        Assert.Null((await SetAsync(true, "A")).UndoToken);   // nichts mehr zu tun
    }

    [Fact]
    public async Task UndoSolve_KeepsWhatWasSolvedBefore()
    {
        await SeedAsync();
        _db.CoursePuzzleResults.Add(new CoursePuzzleResult { UserId = _user, BookId = _book, BookPuzzleId = _lines[0], TimeSeconds = 42 });
        await _db.SaveChangesAsync();
        var change = await SetAsync(true, "A");
        Assert.Equal(1, change.Changed);
        await _svc.UndoAsync(_user, _book, change.UndoToken!);
        Assert.Equal([_lines[0]], Solved());
        Assert.Equal(42, (await _db.CoursePuzzleResults.SingleAsync()).TimeSeconds);
        Assert.Empty(_db.CourseInfoViews);
        await Assert.ThrowsAsync<NotFoundException>(() => _svc.UndoAsync(_user, _book, change.UndoToken!));
    }

    [Fact]
    public async Task UndoSolve_LeavesALineThatWasReallySolvedSince()
    {
        await SeedAsync();
        var change = await SetAsync(true, null, _lines[0], _lines[1]);
        _db.CourseAttempts.Add(new CourseAttempt { UserId = _user, BookId = _book, BookPuzzleId = _lines[0], Solved = true, AttemptedAt = DateTime.UtcNow.AddSeconds(5) });
        await _db.SaveChangesAsync();
        await _svc.UndoAsync(_user, _book, change.UndoToken!);
        Assert.Equal([_lines[0]], Solved());
    }

    [Fact]
    public async Task Unsolve_BringsTheLineBack_KeepsAttempts_AndUndoRestoresTimeAndReset()
    {
        await SeedAsync();
        var (at, reset) = (DateTime.UtcNow.AddDays(-3), DateTime.UtcNow.AddDays(-5));
        _db.CoursePuzzleResults.Add(new CoursePuzzleResult { UserId = _user, BookId = _book, BookPuzzleId = _lines[0], SolvedAt = at, TimeSeconds = 42 });
        _db.CourseAttempts.Add(new CourseAttempt { UserId = _user, BookId = _book, BookPuzzleId = _lines[0], Solved = true, AttemptedAt = at });
        _db.CourseLineResets.Add(new CourseLineReset { UserId = _user, BookId = _book, BookPuzzleId = _lines[0], ResetAt = reset });
        await _db.SaveChangesAsync();

        var change = await SetAsync(false, null, _lines[0], _lines[1]);
        Assert.Equal(1, change.Changed);
        Assert.Empty(Solved());
        Assert.Equal(1, await _db.CourseAttempts.CountAsync());
        Assert.Empty(CourseProgressRules.AttemptsSinceReset(_db, _user, _book, DateTime.MinValue));

        await _svc.UndoAsync(_user, _book, change.UndoToken!);
        var back = await _db.CoursePuzzleResults.SingleAsync();
        Assert.Equal((at, 42), (back.SolvedAt, back.TimeSeconds));
        Assert.Equal(reset, (await _db.CourseLineResets.SingleAsync()).ResetAt);
    }

    [Fact]
    public async Task ForeignTokenUnknownLineAndCalculationBook_AreNotFound()
    {
        await SeedAsync();
        var change = await SetAsync(true, "A");
        await Assert.ThrowsAsync<NotFoundException>(() => _svc.UndoAsync(_user + 1, _book, change.UndoToken!));
        await Assert.ThrowsAsync<NotFoundException>(() => SetAsync(true, "Gibt es nicht"));
        await Assert.ThrowsAsync<NotFoundException>(() => SetAsync(true, null, 9999));
        (await _db.Books.SingleAsync()).IsCalculation = true;
        await _db.SaveChangesAsync();
        await Assert.ThrowsAsync<NotFoundException>(() => SetAsync(true, "A"));
    }
}
