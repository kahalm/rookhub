using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.Games;

namespace RookHub.Api.Tests.Games;

/// <summary>Reihenfolge der Partienliste (<c>GET /api/games</c>): nach dem Datum, das die Spalte „Datum“ zeigt —
/// <c>PlayedAt</c>, sonst <c>CreatedAt</c> —, neueste zuerst, gleiches Datum → höhere Id zuerst; der Deckel <c>take</c>
/// schneidet NACH dieser Ordnung.</summary>
public class SavedGameListOrderTests : IDisposable
{
    private readonly AppDbContext _db;
    private readonly SavedGameService _service;

    public SavedGameListOrderTests()
    {
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        _service = TestServices.SavedGames(_db);
    }

    public void Dispose() => _db.Dispose();

    private async Task AddAsync(int id, DateTime createdAt, DateTime? playedAt = null, string source = "pgn")
    {
        _db.SavedGames.Add(new SavedGame
        {
            Id = id, UserId = 1, White = "Anna", Black = "Bert", Source = source, Pgn = "1. e4 e5 *\n", ShareToken = $"t{id}",
            MoveCount = 2, HeadersScanned = true, CreatedAt = createdAt, PlayedAt = playedAt,
        });
        await _db.SaveChangesAsync();
    }

    private async Task<List<int>> IdsAsync(int take = 200, string? kind = null)
        => (await _service.ListAsync(1, take, null, kind)).Select(g => g.Id).ToList();

    [Fact]
    public async Task List_SortsByPlayedAtDescending_NotByImportDate()
    {
        // Heute importierte Partie von 2019 gehört nach unten, nicht nach oben.
        await AddAsync(1, createdAt: new DateTime(2026, 12, 1), playedAt: new DateTime(2019, 5, 1));
        await AddAsync(2, createdAt: new DateTime(2026, 1, 1), playedAt: new DateTime(2026, 11, 20));
        await AddAsync(3, createdAt: new DateTime(2026, 6, 1), playedAt: new DateTime(2024, 3, 3));
        Assert.Equal(new[] { 2, 3, 1 }, await IdsAsync());
    }

    [Fact]
    public async Task List_WithoutPlayedAt_FallsBackToCreatedAt()
    {
        await AddAsync(1, createdAt: new DateTime(2026, 11, 25));                                  // kein Spieldatum → 25.11.
        await AddAsync(2, createdAt: new DateTime(2026, 11, 30), playedAt: new DateTime(2026, 11, 10));
        await AddAsync(3, createdAt: new DateTime(2026, 11, 5));                                   // kein Spieldatum → 5.11.
        Assert.Equal(new[] { 1, 2, 3 }, await IdsAsync());
    }

    [Fact]
    public async Task List_SameDate_HigherIdFirst()
    {
        var day = new DateTime(2026, 10, 10);
        await AddAsync(4, createdAt: new DateTime(2026, 1, 1), playedAt: day);
        await AddAsync(9, createdAt: new DateTime(2026, 2, 1), playedAt: day);
        await AddAsync(6, createdAt: day); // ohne Spieldatum, aber gleicher Tag über CreatedAt
        Assert.Equal(new[] { 9, 6, 4 }, await IdsAsync());
    }

    [Fact]
    public async Task List_TakeCutsAfterOrdering_AlsoInTab()
    {
        await AddAsync(1, createdAt: new DateTime(2026, 12, 1), playedAt: new DateTime(2018, 1, 1), source: "lichess");
        await AddAsync(2, createdAt: new DateTime(2026, 1, 1), playedAt: new DateTime(2026, 11, 1), source: "lichess");
        await AddAsync(3, createdAt: new DateTime(2026, 2, 1), playedAt: new DateTime(2025, 1, 1), source: "chess.com");
        Assert.Equal(new[] { 2, 3 }, await IdsAsync(take: 2));
        Assert.Equal(new[] { 2 }, await IdsAsync(take: 1, kind: "online"));
    }
}
