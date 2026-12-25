using Microsoft.EntityFrameworkCore;
using RookHub.Api.Models;
using RookHub.Api.Services.Engines;
using RookHub.Api.Services.Repertoires;
using RookHub.Tools.LichessEvals;
using Xunit;

namespace RookHub.Api.IntegrationTests;

/// <summary>Das SQL aus <c>tools/lichess-evals</c> gegen ECHTES MariaDB: wiederholbar, ersetzt nur Flacheres, lässt Werte der Konten stehen.</summary>
public class LichessEvalsSqlTests(LichessEvalsSqlFixture fixture) : IAsyncLifetime, IClassFixture<LichessEvalsSqlFixture>
{
    public Task InitializeAsync() => fixture.ResetAsync();
    public Task DisposeAsync() => Task.CompletedTask;

    [MySqlFact]
    public async Task Script_RunTwice_ReplacesOnlyShallowerValues_OnMariaDb()
    {
        await using var db = fixture.Schema.NewContext();
        var user = new AppUser { Username = "evals", PasswordHash = "x" };
        db.PositionEvaluations.Add(new PositionEvaluation { User = user, KeyHash = 1, Cp = 99, Depth = 20, Engine = "Stockfish 18", UpdatedAt = DateTime.UtcNow });
        await db.SaveChangesAsync();
        async Task RunAsync(params (long, Evaluation)[] hits)
        {
            var sql = new StringWriter();
            SqlScript.Write(sql, hits);
            await db.Database.ExecuteSqlRawAsync(sql.ToString());
        }

        (long, Evaluation)[] first = [(1, new(10, null, 30)), (2, new(20, null, 30)), (3, new(null, -4, 30))];
        await RunAsync(first);
        await RunAsync(first);
        await RunAsync((1, new(11, null, 29)), (2, new(null, 5, 31)), (long.MinValue, new(0, null, 20)));

        var rows = await db.PositionEvaluations.AsNoTracking().Where(e => e.UserId == null).OrderBy(e => e.KeyHash).ToListAsync();
        Assert.Equal(new (long, int?, int?, int)[] { (long.MinValue, 0, null, 20), (1, 10, null, 30), (2, null, 5, 31), (3, null, -4, 30) },
            rows.Select(e => (e.KeyHash, e.Cp, e.Mate, e.Depth)));
        Assert.All(rows, e => Assert.Equal((PositionEvaluationSource.Lichess, "Stockfish"), (e.Source, e.Engine)));
        Assert.Equal(99, (await db.PositionEvaluations.AsNoTracking().SingleAsync(e => e.UserId != null)).Cp);
    }

    [MySqlFact]
    public async Task Lookup_LichessValueForEveryAccount_OnMariaDb()
    {
        const string e4 = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1", e5 = "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2";
        await using var db = fixture.Schema.NewContext();
        var user = new AppUser { Username = "evals", PasswordHash = "x" };
        db.PositionEvaluations.AddRange(new[] { e4, e5 }.Select(fen => new PositionEvaluation
            { User = user, KeyHash = RepertoirePositionIndexer.HashFen(fen), Cp = 99, Depth = 40, Engine = "Stockfish 18", UpdatedAt = DateTime.UtcNow }));
        await db.SaveChangesAsync();
        var sql = new StringWriter();
        SqlScript.Write(sql, [(RepertoirePositionIndexer.HashFen(e4), new(31, null, 30))]);
        await db.Database.ExecuteSqlRawAsync(sql.ToString());

        var found = await new PositionEvaluationService(db).FindAsync(user.Id, [e4, e5], default);

        Assert.Equal([(e4, 31, "lichess"), (e5, 99, "browser")], found.Select(e => (e.Fen, e.Cp!.Value, e.Source)));
    }
}

public sealed class LichessEvalsSqlFixture() : MariaDbClassFixture("lievals", withApp: false);
