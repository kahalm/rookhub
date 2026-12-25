using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Accounts;
using RookHub.Api.Services.Engines;
using Xunit;

namespace RookHub.Api.IntegrationTests;

/// <summary>Starten und Nachreihen der Zugvergleiche gegen ECHTES MariaDB: die Abfragen mit Vermerk, Besitzer und Vorrang.</summary>
public class MoveComparisonStartSqlTests(MoveComparisonStartSqlFixture fixture) : IAsyncLifetime, IClassFixture<MoveComparisonStartSqlFixture>
{
    private const string Start = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
    private const string AfterE4 = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1";
    private const string AfterD4 = "rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq d3 0 1";

    public Task InitializeAsync() => fixture.ResetAsync();
    public Task DisposeAsync() => Task.CompletedTask;

    private sealed class NoControl : IAnalysisJobControl
    {
        public void Interrupt(int jobId) { }
        public void PreemptBackground(string engineId) { }
    }

    private sealed class NoLlm : IClaudeJsonClient
    {
        public bool IsConfigured => false;
        public bool IsLocal => false;
        public string TranslationModel => "none";
        public Task<string?> GenerateHintsJsonAsync(string system, string userPrompt, CancellationToken ct = default) => Task.FromResult<string?>(null);
        public Task<string?> TranslateCommentsJsonAsync(string system, string userPrompt, CancellationToken ct = default) => Task.FromResult<string?>(null);
        public Task<string?> CompleteJsonAsync(string purpose, string system, string userPrompt, JsonNode schema, int maxTokens, CancellationToken ct = default)
            => Task.FromResult<string?>(null);
    }

    private static (MoveComparisonService Service, ClubMistakeComparisons Club) Services(AppDbContext db)
    {
        var service = new MoveComparisonService(db, new AnalysisJobService(db, new NoControl()), new NoLlm(), new MoveComparisonExplainJobs(),
            new ServiceCollection().BuildServiceProvider().GetRequiredService<IServiceScopeFactory>(), NullLogger<MoveComparisonService>.Instance);
        return (service, new ClubMistakeComparisons(db, service, NullLogger<ClubMistakeComparisons>.Instance));
    }

    private static MoveComparison Comparison(int user, MoveComparisonStatus status, DateTime updated, string? fen = null) => new()
    {
        UserId = user, Fen = Start, Depth = 22, Language = "de", Status = status, Source = MoveComparisonSource.Engine,
        CreatedAt = updated, UpdatedAt = updated,
        Lines =
        [
            new() { Kind = MoveComparisonLineKind.Candidate, CandidateUci = "e2e4", Ordinal = 0, Fen = fen ?? AfterE4 },
            new() { Kind = MoveComparisonLineKind.Candidate, CandidateUci = "d2d4", Ordinal = 1, Fen = fen ?? AfterD4 },
        ],
    };

    private async Task<int> SeedAsync()
    {
        await using var db = fixture.Schema.NewContext();
        var user = new AppUser { Username = "haus", PasswordHash = "x", IsAdmin = true };
        db.AppUsers.Add(user);
        await db.SaveChangesAsync();
        var encryption = new EncryptionService(new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Encryption:Key"] = "TestEncryptionKey32CharsLong!!!!",
        }).Build());
        db.LichessEngineCredentials.Add(new LichessEngineCredential
        {
            UserId = user.Id, EncryptedToken = encryption.Encrypt("lip_tok"), BackgroundEngineIds = "eei_bg",
        });
        await db.SaveChangesAsync();
        return user.Id;
    }

    [MySqlFact]
    public async Task Tick_SkipsTheOneThatCannotStart_AndStartsTheNext()
    {
        var user = await SeedAsync();
        int broken, good;
        await using (var db = fixture.Schema.NewContext())
        {
            var ids = new List<int>();
            foreach (var (fen, days) in new[] { ("kein FEN", 0), ((string?)null, -1) })
            {
                var analysis = new GameAnalysis
                {
                    UserId = user, Pgn = "", StartFen = Start, Origin = GameAnalysisOrigin.Club, Status = GameAnalysisStatus.Done,
                    FinishedAt = DateTime.UtcNow.AddDays(days), MistakeComparisonsAt = DateTime.UtcNow,
                };
                db.GameAnalyses.Add(analysis);
                await db.SaveChangesAsync();
                var c = Comparison(user, MoveComparisonStatus.Waiting, DateTime.UtcNow, fen);
                (c.GameAnalysisId, c.Ply) = (analysis.Id, 0);
                db.MoveComparisons.Add(c);
                await db.SaveChangesAsync();
                ids.Add(c.Id);
            }
            (broken, good) = (ids[0], ids[1]);
        }

        await using (var db = fixture.Schema.NewContext()) await Services(db).Club.TickAsync();

        await using var fresh = fixture.Schema.NewContext();
        var row = await fresh.MoveComparisons.SingleAsync(c => c.Id == broken);
        Assert.Equal(MoveComparisonStatus.Waiting, row.Status);
        Assert.Contains("Invalid FEN", row.Error);
        Assert.Equal(MoveComparisonStatus.Candidates, (await fresh.MoveComparisons.SingleAsync(c => c.Id == good)).Status);
        Assert.Equal(2, await fresh.AnalysisJobs.CountAsync());
    }

    /// <summary>Nachtrag und Abgleich laufen auch, wenn gerade etwas pausiert (die Schritte werden einzeln gerufen: der Takt finge
    /// eine nicht übersetzbare Abfrage ab).</summary>
    [MySqlFact]
    public async Task BackfillAndCheck_SkipWhatIsPaused()
    {
        var user = await SeedAsync();
        await using (var db = fixture.Schema.NewContext())
        {
            var analysis = new GameAnalysis { UserId = user, Pgn = "", StartFen = Start, Origin = GameAnalysisOrigin.Club, Status = GameAnalysisStatus.Done };
            db.GameAnalyses.Add(analysis);
            await db.SaveChangesAsync();
            for (var ply = 0; ply < 2; ply++)
            {
                var c = Comparison(user, MoveComparisonStatus.Waiting, DateTime.UtcNow);
                (c.GameAnalysisId, c.Ply, c.Source) = (analysis.Id, ply, null);
                db.MoveComparisons.Add(c);
            }
            await db.SaveChangesAsync();
        }

        await using (var db = fixture.Schema.NewContext())
        {
            var (service, club) = Services(db);
            var paused = await db.MoveComparisons.Where(c => c.Ply == 0).Select(c => c.Id).SingleAsync();
            foreach (var step in Enum.GetValues<MoveComparisonRetries.Step>()) service.Retries.Failed(step, paused);
            Assert.Equal(1, await club.ApplyAnalysisToUncheckedAsync(default));
            Assert.False(await club.BackfillStepAsync(default));   // die Analyse gehört zu keiner Vereinspartie
            Assert.Equal(1, await club.StartWaitingAsync(default));
            await service.PumpAllAsync();
        }
        await using var fresh = fixture.Schema.NewContext();
        Assert.Equal([null, MoveComparisonSource.Engine], await fresh.MoveComparisons.OrderBy(c => c.Ply).Select(c => c.Source).ToListAsync());
    }

    [MySqlFact]
    public async Task Pump_QueuesLinesThatHaveNoJob()
    {
        var user = await SeedAsync();
        await using (var db = fixture.Schema.NewContext())
        {
            db.MoveComparisons.Add(Comparison(user, MoveComparisonStatus.Candidates, DateTime.UtcNow.AddHours(-1)));
            await db.SaveChangesAsync();
        }
        await using (var db = fixture.Schema.NewContext()) await Services(db).Service.PumpAllAsync();
        await using var fresh = fixture.Schema.NewContext();
        Assert.All(await fresh.MoveComparisonLines.ToListAsync(), l => Assert.NotNull(l.AnalysisJobId));
        Assert.Equal(2, await fresh.AnalysisJobs.CountAsync());
    }
}

public sealed class MoveComparisonStartSqlFixture() : MariaDbClassFixture("mcstart", withApp: false);
