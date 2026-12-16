using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Social;
using RookHub.Api.Models;
using RookHub.Api.Services.Social.YearReviews;
using Xunit;

namespace RookHub.Api.IntegrationTests;

public sealed class YearReviewFixture() : MariaDbClassFixture("yr", withApp: false);

/// <summary>Jahresrückblick gegen echtes MariaDB: Zählabfragen, Ergänzungen und Link, dazu die Migration ein zweites Mal.</summary>
public class YearReviewSqlTests(YearReviewFixture fixture) : IAsyncLifetime, IClassFixture<YearReviewFixture>
{
    private sealed class Clock : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => new(2025, 12, 20, 12, 0, 0, TimeSpan.Zero);
    }

    private AppDbContext _db = null!;

    public async Task InitializeAsync()
    {
        await fixture.ResetAsync();
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>()
            .UseMySql(fixture.Schema.ConnectionString, DbServerVersion.Current).Options);
    }

    public async Task DisposeAsync()
    {
        if (_db is not null) await _db.DisposeAsync();
    }

    private YearReviewService Service() => new(_db, new YearReviewWins(_db), time: new Clock());

    [MySqlFact]
    public async Task Review_CountsAndSettingsAndLink_OnMariaDb()
    {
        var at = new DateTime(2025, 3, 1, 12, 0, 0, DateTimeKind.Utc);
        var user = new AppUser
        {
            Username = "yr", Email = "yr@t.local", PasswordHash = "x", CreatedAt = at.AddYears(-1),
            Profile = new UserProfile { FirstName = "Anna", LastName = "Ackermann", FideId = "1234567" },
        };
        _db.AppUsers.Add(user);
        var book = new Book { FileName = "yr.pgn", DisplayName = "Kurs", Source = new BookSource() };
        _db.Books.Add(book);
        await _db.SaveChangesAsync();
        var line = new BookPuzzle { BookId = book.Id, BookFileName = book.FileName, LineId = "yr1", Round = "1", Fen = "8/8/8/8/8/8/8/K6k w - - 0 1", Moves = "a1a2" };
        _db.BookPuzzles.Add(line);
        await _db.SaveChangesAsync();
        _db.CourseAttempts.Add(new CourseAttempt { UserId = user.Id, BookId = book.Id, BookPuzzleId = line.Id, AttemptedAt = at, TimeSeconds = 600, Solved = true });
        _db.EndlessSessions.Add(new EndlessSession { UserId = user.Id, CreatedAt = at, DurationSeconds = 300, TotalSolved = 4 });
        _db.ManualActivities.Add(new ManualActivity { UserId = user.Id, Date = new(2025, 3, 2), Kind = ManualActivityKind.Coaching, Amount = 60 });
        var plan = new WoodpeckerPlan { UserId = user.Id, Name = "Plan" };
        _db.WoodpeckerPlans.Add(plan);
        await _db.SaveChangesAsync();
        _db.WoodpeckerAttempts.Add(new WoodpeckerAttempt { PlanId = plan.Id, Cycle = 2, BookId = book.Id, BookPuzzleId = line.Id, Solved = false, TimeSeconds = 200, AttemptedAt = at });
        var game = new SavedGame
        {
            UserId = user.Id, White = "Ackermann, Anna", Black = "Gegner, Georg", Result = "1-0", PlayedAt = at, CreatedAt = at,
            Pgn = "[White \"Ackermann, Anna\"]\n[Black \"Gegner, Georg\"]\n[Result \"1-0\"]\n[BlackElo \"2100\"]\n\n1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0",
            BlackElo = 2100, ShareToken = "yrgame",
        };
        _db.SavedGames.Add(game);
        await _db.SaveChangesAsync();

        var r = (await Service().GetOwnAsync(user.Id, 2025)).Review;

        Assert.Equal((600L, 300L, 200L, 3600L), (r.Time.CourseSeconds, r.Time.PuzzleSeconds, r.Time.WoodpeckerSeconds, r.Time.OfflineSeconds));
        Assert.Equal((2, 5), (r.Days.Count, r.Solved.Total));
        Assert.Equal((2100, 4), (r.BestWin!.OpponentRating, r.BestWin.Moves));
        Assert.Equal((0, 0), (r.Games.League, r.Games.Tournament));

        var saved = await Service().SaveSettingsAsync(user.Id, 2025, new YearReviewSettingsDto { ChessableMinutes = 120, BestWinGameId = game.Id, BestWinTitle = "FM" });
        Assert.Equal((7200L, "FM"), (saved.Review.Time.ChessableSeconds, saved.Review.BestWin!.OpponentTitle));
        var token = await Service().SetSharedAsync(user.Id, 2025, true);
        Assert.NotNull(await Service().GetSharedAsync(token!));
        Assert.Null(await Service().GetSharedAsync(token!.ToUpperInvariant() == token ? token.ToLowerInvariant() : token.ToUpperInvariant()));
        await Service().SetSharedAsync(user.Id, 2025, false);
        Assert.Null(await Service().GetSharedAsync(token));
        Assert.False(await Service().RequestExternalAsync(user.Id, 2025, "Europe/Vienna") && user.Profile!.FideId is null);
    }

    /// <summary>MariaDB schreibt DDL sofort fest: bricht der Start dazwischen ab, läuft die Migration auf einem halben Stand noch einmal.</summary>
    [MySqlFact]
    public async Task Migration_RunsTwice()
    {
        await _db.Database.ExecuteSqlRawAsync("DELETE FROM __EFMigrationsHistory WHERE MigrationId LIKE '%\\_YearReviews'");
        Assert.Single(await _db.Database.GetPendingMigrationsAsync());
        await _db.Database.MigrateAsync();   // ohne Ziel: ein Ziel nähme jüngere Migrationen zurück
        Assert.Empty(await _db.Database.GetPendingMigrationsAsync());
    }
}
