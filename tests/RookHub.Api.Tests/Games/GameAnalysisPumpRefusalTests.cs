using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Engines;
using RookHub.Api.DTOs.Games;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Engines;
using RookHub.Api.Services.Games;
using RookHub.Api.Services.Library;

namespace RookHub.Api.Tests.Games;

/// <summary>Nimmt der Auftragsdienst nichts an, unterscheidet die Pumpe am AUSNAHMETYP (TODO K20): keine Hintergrund-Engine =
/// die Partie ist gescheitert, voller Deckel = sie wartet.</summary>
public class GameAnalysisPumpRefusalTests : IDisposable
{
    private const string Pgn = "1. e4 e5 2. Nf3 Nc6 *";
    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>()
        .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
    private readonly AnalysisJobService _jobs;
    private readonly GameAnalysisService _svc;

    public GameAnalysisPumpRefusalTests()
    {
        _jobs = new AnalysisJobService(_db, null);
        _svc = new GameAnalysisService(_db, _jobs,
            new CommentSetService(_db, NullLogger<CommentSetService>.Instance), NullLogger<GameAnalysisService>.Instance);
    }

    public void Dispose() => _db.Dispose();

    private async Task<int> UserAsync(bool withEngine)
    {
        var user = new AppUser { Username = "u", Email = "u@t.com", PasswordHash = "h" };
        _db.AppUsers.Add(user);
        await _db.SaveChangesAsync();
        if (withEngine)
            _db.LichessEngineCredentials.Add(new LichessEngineCredential
            {
                UserId = user.Id, EncryptedToken = "enc", BackgroundEngineIds = "eei_test",
            });
        await _db.SaveChangesAsync();
        return user.Id;
    }

    [Fact]
    public async Task JobService_WithoutBackgroundEngine_ThrowsItsOwnType_WithTheSameMessage()
    {
        var userId = await UserAsync(withEngine: false);

        var ex = await Assert.ThrowsAsync<NoBackgroundEngineException>(() => _jobs.CreateAsync(userId,
            new CreateAnalysisJobRequest { Fen = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1", TargetDepth = 20, MultiPv = 1 }));

        Assert.IsAssignableFrom<InvalidOperationException>(ex);   // die Controller fangen die Oberklasse
        Assert.Equal("No background engine configured", ex.Message);
    }

    [Fact]
    public async Task Pump_WithoutBackgroundEngine_FailsTheGame()
    {
        var userId = await UserAsync(withEngine: false);

        var dto = await _svc.CreateAsync(userId, new CreateGameAnalysisRequest { Pgn = Pgn });

        var game = await _db.GameAnalyses.SingleAsync(g => g.Id == dto.Id);
        Assert.Equal((GameAnalysisStatus.Failed, "Keine Hintergrund-Engine konfiguriert"), (game.Status, game.LastError));
    }

    [Fact]
    public async Task Pump_AtTheOpenJobLimit_KeepsTheGameWaiting()
    {
        var userId = await UserAsync(withEngine: true);
        for (var i = 0; i < AnalysisJobService.MaxOpenJobsPerUser; i++)
            _db.AnalysisJobs.Add(new AnalysisJob
            {
                UserId = userId, Fen = "8/8/8/8/8/8/8/K6k w - - 0 1", EngineId = "eei_test", TargetDepth = 20, MultiPv = 1,
                Status = AnalysisJobStatus.Queued,
            });
        await _db.SaveChangesAsync();

        var dto = await _svc.CreateAsync(userId, new CreateGameAnalysisRequest { Pgn = Pgn });

        var game = await _db.GameAnalyses.SingleAsync(g => g.Id == dto.Id);
        Assert.NotEqual(GameAnalysisStatus.Failed, game.Status);
        Assert.Null(game.LastError);
    }
}
