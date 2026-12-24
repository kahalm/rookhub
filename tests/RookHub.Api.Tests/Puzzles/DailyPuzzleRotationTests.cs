using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Courses;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Courses;

namespace RookHub.Api.Tests.Puzzles;

/// <summary>Tagespuzzle: lange Pause vor einer Wiederholung, und je Termin nur die Löser dieses einen Tages.</summary>
public class DailyPuzzleRotationTests : IDisposable
{
    private readonly AppDbContext _db;
    private readonly BookPuzzleService _service;
    private readonly Book _book = new() { FileName = "d.pgn", DisplayName = "d", ForDaily = true, Source = new BookSource() };
    private static readonly DateOnly Today = DateOnly.FromDateTime(DateTime.UtcNow);

    public DailyPuzzleRotationTests()
    {
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        _service = new BookPuzzleService(_db, NullLogger<BookPuzzleService>.Instance, new NoOpTaskQueue());
        _db.Books.Add(_book);
        _db.SaveChanges();
    }

    public void Dispose() => _db.Dispose();

    private async Task<int> PuzzleAsync(string round)
    {
        var p = new BookPuzzle
        {
            LineId = "d.pgn:" + round, BookFileName = _book.FileName, BookId = _book.Id, Round = round,
            Fen = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1", Moves = "e7e5",
        };
        _db.BookPuzzles.Add(p);
        await _db.SaveChangesAsync();
        return p.Id;
    }

    private async Task TermAsync(int puzzleId, int daysAgo)
    {
        _db.DailyPuzzles.Add(new DailyPuzzle { Date = Today.AddDays(-daysAgo), BookPuzzleId = puzzleId, CreatedAt = DateTime.UtcNow });
        await _db.SaveChangesAsync();
    }

    private async Task SolveAsync(int puzzleId, int? userId, DateTime at, string? session = null, bool solved = true)
    {
        _db.BookPuzzleAttempts.Add(new BookPuzzleAttempt
        {
            BookPuzzleId = puzzleId, UserId = userId, AnonymousSessionId = session, Solved = solved, TimeSeconds = 5, AttemptedAt = at,
        });
        await _db.SaveChangesAsync();
    }

    private static DateTime Day(int daysAgo) => Today.AddDays(-daysAgo).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
    private static string[] Names(BookPuzzleResultsDto r) => r.Solvers.Select(s => s.Name).ToArray();

    // --- Ziehung ---------------------------------------------------------------------------

    [Fact]
    public async Task Assign_WhileUnusedPuzzlesRemain_NeverRepeats()
    {
        for (var i = 1; i <= 12; i++) await PuzzleAsync(i.ToString());
        for (var i = 11; i >= 2; i--)   // 10 Termine, je über den echten Zieher
            await TermAsync((await DailyPuzzleRotation.PickAsync(_db, Today.AddDays(-i))).Id, i);

        await _service.GetOrAssignDailyAsync(Today.AddDays(-1));
        await _service.GetOrAssignDailyAsync(Today);

        var used = await _db.DailyPuzzles.Select(d => d.BookPuzzleId).ToListAsync();
        Assert.Equal(12, used.Count);
        Assert.Equal(12, used.Distinct().Count());
    }

    [Fact]
    public async Task Assign_PoolTooSmallForThePause_TakesTheOneLongestAgo()
    {
        for (var i = 1; i <= 4; i++) await PuzzleAsync(i.ToString());
        for (var i = 8; i >= 1; i--) await TermAsync((await DailyPuzzleRotation.PickAsync(_db, Today.AddDays(-i))).Id, i);

        // Jede Runde läuft in der Reihenfolge der ersten — größtmöglicher Abstand, nie zwei Tage hintereinander dasselbe.
        var drawn = await _db.DailyPuzzles.OrderBy(d => d.Date).Select(d => d.BookPuzzleId).ToListAsync();
        Assert.Equal(4, drawn.Take(4).Distinct().Count());
        Assert.Equal(drawn.Take(4), drawn.Skip(4));
        Assert.Equal(drawn[0], (await _service.GetOrAssignDailyAsync(Today)).Id);
    }

    [Theory]
    [InlineData(DailyPuzzleRotation.MinRepeatDays, true)]
    [InlineData(DailyPuzzleRotation.MinRepeatDays - 1, false)]
    public async Task Assign_PuzzleInsideThePause_IsSkippedEvenWithFewerTerms(int daysAgo, bool rested)
    {
        // „often“ ist ausgeruht, war aber öfter dran; „once“ kommt nur vor ihm, wenn seine Pause um ist.
        var often = await PuzzleAsync("1");
        var once = await PuzzleAsync("2");
        await TermAsync(often, 2000);
        await TermAsync(often, 1000);
        await TermAsync(once, daysAgo);

        Assert.Equal(rested ? once : often, (await _service.GetOrAssignDailyAsync(Today)).Id);
    }

    [Fact]
    public async Task Regenerate_PicksUnusedPuzzle_AndNeverTheRetiredOne()
    {
        var used = new List<int>();
        for (var i = 1; i <= 6; i++) { var id = await PuzzleAsync(i.ToString()); used.Add(id); await TermAsync(id, i); }
        var today = await PuzzleAsync("7");
        var unused = await PuzzleAsync("8");
        await TermAsync(today, 0);

        Assert.Equal(unused, (await _service.RegenerateDailyAsync(Today)).Id);
        // Kein ungenutztes mehr → das am längsten zurückliegende der übrigen, keines der ausgemusterten.
        Assert.Equal(used[^1], (await _service.RegenerateDailyAsync(Today)).Id);
    }

    // --- Löseranzeige ----------------------------------------------------------------------

    [Fact]
    public async Task Results_Daily_CountsOnlySolvesOfThatUtcDay()
    {
        var p = await PuzzleAsync("1");
        await TermAsync(p, 100);
        await TermAsync(p, 2);
        await SolveAsync(p, 1, Day(150));                    // früher im Buch
        await SolveAsync(p, 2, Day(100).AddHours(1));        // erster Termin
        await SolveAsync(p, 3, Day(3).AddHours(23));         // kurz vor dem neuen Termin
        await SolveAsync(p, null, Day(100).AddHours(2), "alt");
        await SolveAsync(p, 4, Day(2));                      // Beginn des neuen Termins
        await SolveAsync(p, 5, Day(1).AddSeconds(-1));       // letzte Sekunde des Tages
        await SolveAsync(p, 6, Day(1));                      // Nachlöser: Folgetag, 0 Uhr UTC
        await SolveAsync(p, null, Day(0), "spaet");
        await SolveAsync(p, null, Day(2).AddHours(3), "neu");

        var now = await _service.GetResultsAsync(p, null);
        Assert.Equal(new[] { "#4", "#5" }, Names(now));
        Assert.Equal(2, now.SolvedCount);
        Assert.Equal(1, now.AnonymousSolvedCount);
        Assert.Equal(3, now.AttemptCount);

        // since engt nur weiter ein, öffnet das Fenster aber nicht.
        Assert.Equal(new[] { "#4", "#5" }, Names(await _service.GetResultsAsync(p, Day(200).ToString("o"))));
        Assert.Equal(new[] { "#5" }, Names(await _service.GetResultsAsync(p, Day(2).AddHours(12).ToString("o"))));

        var first = await _service.GetResultsAsync(p, null, Today.AddDays(-100));
        Assert.Equal(new[] { "#2" }, Names(first));
        Assert.Equal(1, first.AnonymousSolvedCount);
        await Assert.ThrowsAsync<KeyNotFoundException>(() => _service.GetResultsAsync(p, null, Today.AddDays(-50)));
    }

    [Fact]
    public async Task Results_EarlierSolverSolvesAgain_CountsOnlyTheNewAttempts()
    {
        var p = await PuzzleAsync("1");
        await TermAsync(p, 100);
        await TermAsync(p, 0);
        await SolveAsync(p, 1, Day(100).AddHours(1));
        Assert.Empty((await _service.GetResultsAsync(p, null)).Solvers);

        await _service.RecordAttemptAsync(p, 1, new RecordBookAttemptDto { Solved = false, TimeSeconds = 4 });
        await _service.RecordAttemptAsync(p, 1, new RecordBookAttemptDto { Solved = true, TimeSeconds = 7 });

        var solver = Assert.Single((await _service.GetResultsAsync(p, null)).Solvers);
        Assert.Equal(1, solver.WrongAttempts);
    }

    [Fact]
    public async Task Results_NeverDaily_StillShowsAllSolvers()
    {
        var p = await PuzzleAsync("1");
        await SolveAsync(p, 1, Day(300));
        await SolveAsync(p, 2, Day(0));
        Assert.Equal(new[] { "#1", "#2" }, Names(await _service.GetResultsAsync(p, null)));
    }

    // --- Früheres Lösen blockiert den neuen Termin nicht -----------------------------------

    [Theory]
    [InlineData(0, 9, 0)]     // heute wieder Tagespuzzle → der neue Solve zählt, der alte Termin verliert ihn
    [InlineData(10, 5, 1)]    // neuerer Termin schon vorbei → Nachspielen nimmt dem alten Tag seinen Löser nicht weg
    [InlineData(null, 5, 1)]  // kein neuer Termin → ebenso
    public async Task AnonymousSolve_FromEarlierTerm_MovesOnlyIntoTodaysTerm(int? newTerm, int seconds, int inOldTerm)
    {
        var p = await PuzzleAsync("1");
        await TermAsync(p, 30);
        if (newTerm is int d) await TermAsync(p, d);
        var session = Guid.NewGuid().ToString();
        await SolveAsync(p, null, Day(30).AddHours(1), session);

        for (var i = 0; i < 2; i++)
            await _service.RecordAnonymousAttemptAsync(p, new RecordAnonymousBookAttemptDto { Solved = true, TimeSeconds = 9, SessionId = session });

        var row = await _db.BookPuzzleAttempts.SingleAsync();   // Unique-Index (Puzzle, Session): weiter eine Zeile
        Assert.Equal(seconds, row.TimeSeconds);
        Assert.Equal(inOldTerm, (await _service.GetResultsAsync(p, null, Today.AddDays(-30))).AnonymousSolvedCount);
        if (newTerm == 0) Assert.Equal(1, (await _service.GetResultsAsync(p, null)).AnonymousSolvedCount);
    }

    [Theory]
    [InlineData(30, 1)]    // eigener Versuch nur im alten Termin → der heutige anonyme Solve wird übernommen
    [InlineData(0, 0)]     // eigener Versuch heute → Duplikat, wie bisher verworfen
    public async Task ClaimSession_KeepsSolveOfNewTerm(int ownDaysAgo, int transferred)
    {
        var p = await PuzzleAsync("1");
        await TermAsync(p, 30);
        await TermAsync(p, 0);
        var session = Guid.NewGuid().ToString();
        await SolveAsync(p, 1, Day(ownDaysAgo));
        await SolveAsync(p, null, DateTime.UtcNow, session);

        Assert.Equal(transferred, await _service.ClaimSessionAsync(1, session));
        Assert.Equal("#1", Assert.Single((await _service.GetResultsAsync(p, null)).Solvers).Name);
        Assert.False(await _db.BookPuzzleAttempts.AnyAsync(a => a.AnonymousSessionId != null));
    }

    [Fact]
    public async Task ClaimSession_LateOwnAttempt_DoesNotReplaceTheSolveOfTheDay()
    {
        var p = await PuzzleAsync("1");
        await TermAsync(p, 5);
        var session = Guid.NewGuid().ToString();
        await SolveAsync(p, null, Day(5).AddHours(3), session);   // anonym am Tag selbst
        await SolveAsync(p, 1, Day(2));                           // später angemeldet noch einmal

        Assert.Equal(1, await _service.ClaimSessionAsync(1, session));
        Assert.Equal("#1", Assert.Single((await _service.GetResultsAsync(p, null)).Solvers).Name);
    }
}
