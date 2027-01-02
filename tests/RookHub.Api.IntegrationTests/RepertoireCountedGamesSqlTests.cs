using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Models;
using RookHub.Api.Services.Repertoires;
using Xunit;

namespace RookHub.Api.IntegrationTests;

/// <summary>
/// „Partien zählen als Wiederholung“ gegen ECHTES MariaDB: die Abfragen über Stellungen, Linien und Kapitelfarben, die auf Mikrosekunden
/// gekürzten Zeiten bei der Rücknahme und die neuen Tabellen samt Löschweitergabe kennt InMemory nicht.
/// </summary>
public class RepertoireCountedGamesSqlTests(RepertoireCountedGamesSqlFixture fixture) : IAsyncLifetime, IClassFixture<RepertoireCountedGamesSqlFixture>
{
    public Task InitializeAsync() => fixture.ResetAsync();
    public Task DisposeAsync() => Task.CompletedTask;

    private static string Line(string moves, string chapter) =>
        $"[Event \"R\"]\n[White \"L\"]\n[Black \"{chapter}\"]\n[ChessableColor \"white\"]\n\n{moves} *\n\n";

    [MySqlFact]
    public async Task Run_CountsUndoesAndRedoes_OnMariaDb()
    {
        await using var db = fixture.Schema.NewContext();
        var user = new AppUser { Username = "count", PasswordHash = "x" };
        db.AppUsers.Add(user);
        // Zwei Kapitel, die sich nur in Groß/klein unterscheiden; eines ist auf Schwarz festgelegt.
        var pgn = Line("1. e4 e5 2. Nf3 Nc6 3. Bc4", "Caro") + Line("1. e4 e5 2. Nf3 Nc6 3. Bb5", "caro");
        var rep = new Repertoire { User = user, Name = "A", Kind = RepertoireKind.Opening };
        db.Repertoires.Add(rep);
        await db.SaveChangesAsync();
        db.RepertoireFiles.Add(new RepertoireFile { RepertoireId = rep.Id, FileName = "a.pgn", PgnContent = pgn, FileSize = pgn.Length });
        db.RepertoireTrainingPrefs.Add(new RepertoireTrainingPref { UserId = user.Id, RepertoireId = rep.Id, ChapterColorsJson = "{\"caro\":\"b\"}" });
        await db.SaveChangesAsync();
        var indexer = new RepertoirePositionIndexer(db);
        await indexer.IndexAsync(rep.Id, CancellationToken.None);
        // Mit krummen Sekundenbruchteilen: die Rücknahme muss den Stand trotzdem wiedererkennen.
        var played = new DateTime(2026, 12, 21, 18, 0, 0, DateTimeKind.Utc).AddTicks(1234567);
        foreach (var line in await db.RepertoireIndexLines.Where(l => l.RepertoireId == rep.Id).ToListAsync())
            db.RepertoireCardStates.Add(new RepertoireCardState { UserId = user.Id, RepertoireId = rep.Id, CardKey = line.LineKey!, InPool = true, Level = 3 });
        var positions = new RepertoirePositionTraining(db);
        const string fen = "r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3";
        await positions.ApplyAsync(user.Id, rep.Id,
        [
            new PositionReviewDto { Fen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", After = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1", Move = "e2e4", Result = "correct", Level = 3 },
            new PositionReviewDto { Fen = fen, After = "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3", Move = "f1c4", Result = "correct", Level = 3 },
        ], [1, 1, 1, 1, 1, 1, 1, 1, 1], played.AddDays(-9), CancellationToken.None);
        db.SavedGames.Add(new SavedGame { UserId = user.Id, Source = "pgn", OwnerSide = "white", ShareToken = "t1", PlayedAt = played, Pgn = "[Event \"x\"]\n\ne4 e5 Nf3 Nc6 Bb5 a6 *" });
        await db.SaveChangesAsync();

        var svc = new RepertoireCountedGamesService(db, indexer, new OnlineGameFetcher(new HttpClient(), new MemoryCache(new MemoryCacheOptions()),
            NullLogger<OnlineGameFetcher>.Instance)) { InlineBudget = TimeSpan.FromMinutes(2) };
        await svc.SaveSettingsAsync(user.Id, new GameCountSettingsRequestDto { Enabled = true, Speeds = ["unknown"] }, played.AddDays(-1), CancellationToken.None);
        Assert.Single((await svc.GetSettingsAsync(user.Id, CancellationToken.None)).Repertoires);

        // 3.Bb5 steht nur im auf Schwarz festgelegten Kapitel: für Weiß ein Fehler.
        Assert.Equal(1, (await svc.RunAsync(user.Id, false, played.AddDays(1), CancellationToken.None)).Games);
        db.ChangeTracker.Clear();
        var game = Assert.Single((await svc.ListAsync(user.Id, 0, CancellationToken.None)).Games);
        Assert.Equal((1, 1), (game.Right, game.Wrong));
        Assert.Equal(("Bb5", "Bc4", 1), (game.Moves[1].San, game.Moves[1].Expected, game.Moves[1].LevelAfter));
        Assert.Equal(0, (await svc.RunAsync(user.Id, false, played.AddDays(1), CancellationToken.None)).Games);

        db.ChangeTracker.Clear();
        Assert.Equal(0, (await svc.SetCountedAsync(user.Id, game.Id, false, CancellationToken.None)).Kept);
        db.ChangeTracker.Clear();
        Assert.All(await db.RepertoirePositionStates.Where(s => s.UserId == user.Id).ToListAsync(), s => Assert.Equal(4, s.Level));
        Assert.Equal(0, (await svc.SetCountedAsync(user.Id, game.Id, true, CancellationToken.None)).Kept);
        db.ChangeTracker.Clear();
        Assert.Equal(1, (await db.RepertoirePositionStates.SingleAsync(s => s.UserId == user.Id && s.Move == "f1c4")).Level);

        db.RepertoireCountedGames.Add(new RepertoireCountedGame { UserId = user.Id, GameKey = "saved#" + game.GameId, Source = "pgn", Color = "w" });
        await Assert.ThrowsAsync<DbUpdateException>(() => db.SaveChangesAsync());
        db.ChangeTracker.Clear();
        await db.RepertoireCardStates.Where(c => c.UserId == user.Id).ExecuteDeleteAsync();
        await db.AppUsers.Where(u => u.Id == user.Id).ExecuteDeleteAsync();
        Assert.Equal((0, 0), (await db.RepertoireCountedGames.CountAsync(), await db.RepertoireGameCountSettings.CountAsync()));
    }
}

public sealed class RepertoireCountedGamesSqlFixture() : MariaDbClassFixture("gcount", withApp: false);
