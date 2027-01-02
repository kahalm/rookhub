using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.Engines;
using RookHub.Api.Services.Games;

namespace RookHub.Api.Tests.Games;

/// <summary>Mit der Partie geht ihre gespeicherte Analyse.</summary>
public class SavedGameDeleteAnalysisTests : IDisposable
{
    private const string Pgn = """
        [White "Muster"]
        [Black "Beispiel"]

        1. e4 e5 (1... c5 2. Nf3) 2. Nf3 *
        """;
    private const int Me = 997401, Other = 997402;

    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
    private readonly LineStudyService _studies;
    private readonly SavedGameService _games;

    public SavedGameDeleteAnalysisTests()
    {
        _studies = TestServices.LineStudies(_db);
        _games = TestServices.SavedGames(_db);
        _db.AppUsers.Add(new AppUser { Id = Me, Username = "me", PasswordHash = "x" });
        _db.AppUsers.Add(new AppUser { Id = Other, Username = "other", PasswordHash = "x" });
        _db.SaveChanges();
    }

    public void Dispose() => _db.Dispose();

    [Fact]
    public async Task Delete_RemovesTheAnalysisOfTheGame_ButNotThoseOfOtherAccounts()
    {
        await _games.ImportPgnAsync(Me, Pgn);
        await _games.ImportPgnAsync(Other, Pgn);
        var mine = await _db.LineStudies.SingleAsync(s => s.UserId == Me);
        await _studies.GetAsync(Me, mine.GameKey);   // legt die Stellungen an

        Assert.True(await _games.DeleteAsync(Me, (await _db.SavedGames.SingleAsync(g => g.UserId == Me)).Id));

        Assert.Equal(Other, (await _db.LineStudies.SingleAsync()).UserId);
        Assert.Empty(_db.LineStudyPositions.Where(p => p.LineStudyId == mine.Id));
    }

    [Fact]
    public async Task Delete_KeepsTheAnalysis_WhileAnotherOwnGameHasTheSameMoves()
    {
        await _games.ImportPgnAsync(Me, Pgn);
        var first = await _db.SavedGames.SingleAsync();
        _db.SavedGames.Add(new SavedGame { UserId = Me, Pgn = first.Pgn, MoveCount = first.MoveCount, ShareToken = "zweite", Source = first.Source });
        await _db.SaveChangesAsync();

        Assert.True(await _games.DeleteAsync(Me, first.Id));
        Assert.Equal(1, await _db.LineStudies.CountAsync());

        Assert.True(await _games.DeleteAsync(Me, (await _db.SavedGames.SingleAsync()).Id));
        Assert.Equal(0, await _db.LineStudies.CountAsync());
    }
}
