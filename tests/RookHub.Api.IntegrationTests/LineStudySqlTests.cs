using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Engines;
using RookHub.Api.Models;
using RookHub.Api.Services.Engines;
using RookHub.Api.Services.Games;
using RookHub.Api.Services.Library;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace RookHub.Api.IntegrationTests;

public sealed class LineStudyFixture() : MariaDbClassFixture("linestudy", withApp: false);

/// <summary>Analysen je Partie gegen echtes MariaDB: Migration mit Bestand, Löschregel, gleichzeitiges Öffnen.</summary>
public class LineStudySqlTests(LineStudyFixture fixture) : IAsyncLifetime, IClassFixture<LineStudyFixture>
{
    private const string Start = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

    public Task InitializeAsync() => fixture.ResetAsync();
    public Task DisposeAsync() => Task.CompletedTask;

    private AppDbContext Db() => new(new DbContextOptionsBuilder<AppDbContext>()
        .UseMySql(fixture.Schema.ConnectionString, DbServerVersion.Current, o => o.EnableRetryOnFailure()).Options);

    private static LineStudyService Service(AppDbContext db) => new(db, new AnalysisJobService(db));

    private async Task<int> UserAsync()
    {
        await using var db = Db();
        var user = new AppUser { Username = "anna", PasswordHash = "x" };
        db.AppUsers.Add(user);
        await db.SaveChangesAsync();
        return user.Id;
    }

    private static AnalysisTreeDto Tree(string move, string? comment = null) => new() { N = [new() { P = -1, U = move, C = comment }] };

    private static SaveLineStudyRequest Save(string move, string? comment = null) =>
        new() { GameKey = "g:" + move, StartFen = Start, Tree = Tree(move, comment) };

    [MySqlFact]
    public async Task Migration_KeepsExistingStudies_AndRunsTwice()
    {
        var user = await UserAsync();
        await using var db = Db();
        var all = db.Database.GetMigrations().ToList();
        var own = all.FindIndex(m => m.EndsWith("_LineStudyOwnWork"));
        var migrator = db.GetService<IMigrator>();
        await migrator.MigrateAsync(all[own - 1]);
        const string tree = """{"n":[{"p":-1,"u":"e2e4"}]}""";
        await db.Database.ExecuteSqlAsync($"""
            INSERT INTO LineStudies (UserId, GameKey, StartFen, TreeJson, `Current`, CreatedAt, UpdatedAt)
            VALUES ({user}, 'alt', {Start}, {tree}, -1, NOW(6), NOW(6))
            """);
        await migrator.MigrateAsync();
        await db.Database.ExecuteSqlRawAsync("DELETE FROM __EFMigrationsHistory WHERE MigrationId = {0}", all[own]);
        await migrator.MigrateAsync();

        var study = await db.LineStudies.AsNoTracking().SingleAsync();
        Assert.Equal("alt", study.GameKey);
        Assert.Null(study.HasOwnWork);
    }

    [MySqlFact]
    public async Task ThreeHundredAndOneAnalyses_KeepTheFirstOneWithOwnWork()
    {
        var user = await UserAsync();
        await using (var db = Db())
        {
            await Service(db).SaveAsync(user, Save("e2e4", "Plan"));
            await db.LineStudies.ExecuteUpdateAsync(s => s.SetProperty(x => x.UpdatedAt, DateTime.UtcNow.AddYears(-2)));
            for (var i = 0; i < 300; i++)
                db.LineStudies.Add(new LineStudy { UserId = user, GameKey = $"g:{i}", StartFen = Start, HasOwnWork = false, UpdatedAt = DateTime.UtcNow.AddYears(-1).AddMinutes(i),
                    Positions = { new LineStudyPosition { PositionKey = "k", Fen = Start } } });
            await db.SaveChangesAsync();
        }
        await using (var db = Db())
        {
            // Die Zugfolge selbst, unter ihrer echten Kennung: nichts Eigenes.
            var untouched = Save("d2d4");
            untouched.GameKey = LineStudyKey.Of(Start, ["d2d4"]);
            await Service(db).SaveAsync(user, untouched);
        }
        await using var check = Db();
        Assert.Equal(301, await check.LineStudies.CountAsync());
        Assert.NotNull(await Service(check).GetAsync(user, "g:e2e4"));
        Assert.False(await check.LineStudies.AnyAsync(s => s.GameKey == "g:0"));
        Assert.True(await check.LineStudies.AnyAsync(s => s.GameKey == "g:1"));
    }

    [MySqlFact]
    public async Task DeletingAGame_RemovesItsAnalysis_WithPositions()
    {
        var user = await UserAsync();
        int game;
        await using (var db = Db())
        {
            var saved = new SavedGame { UserId = user, Source = "pgn", ShareToken = "loeschen", MoveCount = 2, Pgn = "1. e4 e5 *" };
            db.SavedGames.Add(saved);
            await db.SaveChangesAsync();
            game = saved.Id;
            var key = LineStudyKey.Of(Start, ["e2e4", "e7e5"]);
            await Service(db).SaveAsync(user, new() { GameKey = key, StartFen = Start, Tree = Tree("d2d4", "Plan") });
        }
        await using (var db = Db())
        {
            var games = new SavedGameService(db, new GameAnalysisService(db, new AnalysisJobService(db),
                new CommentSetService(db, NullLogger<CommentSetService>.Instance), NullLogger<GameAnalysisService>.Instance), null!, Service(db));
            Assert.True(await games.DeleteAsync(user, game));
        }
        await using var check = Db();
        Assert.Equal(0, await check.LineStudies.CountAsync());
        Assert.Equal(0, await check.LineStudyPositions.CountAsync());
    }

    [MySqlFact]
    public async Task ImportedAnalysis_OpenedTwiceAtOnce_GetsEachPositionOnce()
    {
        var user = await UserAsync();
        for (var round = 0; round < 5; round++)
        {
            var fen = $"4k3/8/8/8/8/8/{round + 1}P{6 - round}/4K3 w - - 0 1";
            var move = $"{(char)('a' + round + 1)}2{(char)('a' + round + 1)}4";
            await using (var db = Db())
                await Service(db).MergeAsync(user, new() { StartFen = fen, Tree = Tree(move, "Plan") }, default, analyze: false);
            await using (var db = Db()) Assert.Equal(round * 2, await db.LineStudyPositions.CountAsync());

            var opened = await Task.WhenAll(Enumerable.Range(0, 4).Select(async _ =>
            {
                await using var db = Db();
                return await Service(db).GetAsync(user, LineStudyKey.Of(fen, [move]));
            }));

            Assert.All(opened, o => Assert.Equal(2, o!.Total));
            await using (var db = Db()) Assert.Equal((round + 1) * 2, await db.LineStudyPositions.CountAsync());
        }
    }
}
