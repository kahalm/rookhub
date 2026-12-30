using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.DTOs.Courses;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Courses;
using Xunit;

namespace RookHub.Api.IntegrationTests;

/// <summary>Auswahl und Termin-Fenster des Tagespuzzles gegen ECHTES MariaDB: korrelierte Zählung und Pause der Termine,
/// Datumsvergleich und die eine Zeile je (Puzzle, anonyme Session) — InMemory prüft weder SQL noch Unique-Index.</summary>
public class DailyPuzzleRotationSqlTests(DailyPuzzleRotationSqlFixture fixture)
    : IAsyncLifetime, IClassFixture<DailyPuzzleRotationSqlFixture>
{
    public Task InitializeAsync() => fixture.ResetAsync();
    public Task DisposeAsync() => Task.CompletedTask;

    private sealed class NullQueue : IWebhookTaskQueue
    {
        public ValueTask EnqueueAsync(Func<IServiceProvider, CancellationToken, Task> workItem) => ValueTask.CompletedTask;
        public ValueTask<Func<IServiceProvider, CancellationToken, Task>> DequeueAsync(CancellationToken cancellationToken)
            => throw new NotSupportedException();
    }

    [MySqlFact]
    public async Task Rounds_And_TermResults_TranslateAndHold()
    {
        await using var db = fixture.Schema.NewContext();
        var svc = new BookPuzzleService(db, NullLogger<BookPuzzleService>.Instance, new NullQueue());
        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        await Assert.ThrowsAsync<KeyNotFoundException>(() => svc.GetOrAssignDailyAsync(today));   // leerer Pool

        var book = new Book { FileName = "d.pgn", DisplayName = "d", ForDaily = true, Source = new BookSource() };
        db.Books.Add(book);
        var user = new AppUser { Username = "daily", Email = "daily@test.invalid", PasswordHash = "x" };
        db.AppUsers.Add(user);
        await db.SaveChangesAsync();
        for (var i = 0; i < 6; i++)
            db.BookPuzzles.Add(new BookPuzzle
            {
                LineId = $"d.pgn:{i}", BookFileName = "d.pgn", BookId = book.Id, Round = i.ToString(),
                Fen = "8/8/8/8/8/8/8/K6k w - - 0 1", Moves = "a1a2",
            });
        await db.SaveChangesAsync();

        for (var i = 7; i >= 2; i--)
        {
            db.DailyPuzzles.Add(new DailyPuzzle { Date = today.AddDays(-i), BookPuzzleId = (await DailyPuzzleRotation.PickAsync(db, today.AddDays(-i))).Id, CreatedAt = DateTime.UtcNow });
            await db.SaveChangesAsync();
        }
        Assert.Equal(6, await db.DailyPuzzles.Select(d => d.BookPuzzleId).Distinct().CountAsync());

        // Alle sechs stecken in der Pause: heute kommt das am längsten zurückliegende (vor 7 Tagen).
        var oldest = await db.DailyPuzzles.Where(d => d.Date == today.AddDays(-7)).Select(d => d.BookPuzzleId).SingleAsync();
        var id = (await svc.GetOrAssignDailyAsync(today)).Id;
        Assert.Equal(oldest, id);
        var firstDate = await db.DailyPuzzles.Where(d => d.BookPuzzleId == id).MinAsync(d => d.Date);
        var firstTerm = firstDate.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
        var session = Guid.NewGuid().ToString();
        db.BookPuzzleAttempts.Add(new BookPuzzleAttempt { BookPuzzleId = id, UserId = user.Id, Solved = true, TimeSeconds = 3, AttemptedAt = firstTerm.AddHours(1) });
        db.BookPuzzleAttempts.Add(new BookPuzzleAttempt { BookPuzzleId = id, AnonymousSessionId = session, Solved = true, TimeSeconds = 3, AttemptedAt = firstTerm.AddHours(1) });
        await db.SaveChangesAsync();

        var empty = await svc.GetResultsAsync(id, null);
        Assert.Equal((0, 0, 0), (empty.SolvedCount, empty.AnonymousSolvedCount, empty.AttemptCount));
        var first = await svc.GetResultsAsync(id, null, firstDate);
        Assert.Equal((1, 1), (first.SolvedCount, first.AnonymousSolvedCount));

        await svc.RecordAnonymousAttemptAsync(id, new RecordAnonymousBookAttemptDto { Solved = true, TimeSeconds = 9, SessionId = session });
        Assert.Equal(1, (await svc.GetResultsAsync(id, null)).AnonymousSolvedCount);
        Assert.Equal(1, await svc.ClaimSessionAsync(user.Id, session));
        Assert.Equal(1, (await svc.GetResultsAsync(id, null)).SolvedCount);

        Assert.NotEqual(id, (await svc.RegenerateDailyAsync(today)).Id);
    }
}

public sealed class DailyPuzzleRotationSqlFixture() : MariaDbClassFixture("dayrot", withApp: false);
