using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Games;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Engines;
using RookHub.Api.Services.Games;
using RookHub.Api.Services.Library;

namespace RookHub.Api.Tests.Games;

/// <summary>Längengrenze des PGN beim Anlegen einer Partie-Analyse (TODO K6).</summary>
public class GameAnalysisIntakeLimitTests : IDisposable
{
    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>()
        .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
    private readonly GameAnalysisService _svc;

    public GameAnalysisIntakeLimitTests()
    {
        _svc = new GameAnalysisService(_db, new AnalysisJobService(_db, null),
            new CommentSetService(_db, NullLogger<CommentSetService>.Instance), NullLogger<GameAnalysisService>.Instance);
    }

    public void Dispose() => _db.Dispose();

    /// <summary>Eine SPIELBARE Partie, mit einem Kommentar auf die gewünschte Länge gebracht — abgelehnt wird damit
    /// nachweislich die Länge und nicht der Inhalt.</summary>
    private static string PgnOfLength(int length)
    {
        const string head = "1. e4 {", tail = "} e5 2. Nf3 Nc6 *";
        return head + new string('x', length - head.Length - tail.Length) + tail;
    }

    private async Task<int> UserWithEngineAsync()
    {
        var user = new AppUser { Username = "u", Email = "u@t.com", PasswordHash = "h" };
        _db.AppUsers.Add(user);
        await _db.SaveChangesAsync();
        _db.LichessEngineCredentials.Add(new LichessEngineCredential
        {
            UserId = user.Id, EncryptedToken = "enc", BackgroundEngineIds = "eei_test",
        });
        await _db.SaveChangesAsync();
        return user.Id;
    }

    [Fact]
    public async Task Create_PgnOverTheLimit_IsRejected()
    {
        var userId = await UserWithEngineAsync();

        var ex = await Assert.ThrowsAsync<ArgumentException>(() => _svc.CreateAsync(userId,
            new CreateGameAnalysisRequest { Pgn = PgnOfLength(1_000_001) }));

        Assert.Contains("too long", ex.Message);
        Assert.Empty(_db.GameAnalyses);
    }

    [Fact]
    public async Task Create_PgnAtTheLimit_IsAccepted()
    {
        var userId = await UserWithEngineAsync();

        var dto = await _svc.CreateAsync(userId, new CreateGameAnalysisRequest { Pgn = PgnOfLength(1_000_000) });

        Assert.Equal(4, (await _db.GameAnalyses.SingleAsync(g => g.Id == dto.Id)).PlyCount);
    }

    [Fact]
    public async Task CreateForGuess_PgnOverTheLimit_SaysInvalidPgn()
    {
        var userId = await UserWithEngineAsync();

        var result = await _svc.CreateForGuessAsync(userId, new CreateGuessGameRequest { Pgn = PgnOfLength(1_000_001) });

        Assert.Equal(GuessUploadReason.InvalidPgn, result.Reason);
        Assert.Empty(_db.GameAnalyses);
    }
}
