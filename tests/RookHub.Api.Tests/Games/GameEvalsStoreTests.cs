using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.Games;

namespace RookHub.Api.Tests.Games;

/// <summary>Zähler der Partieseite („Vertiefung — x von y Stellungen“) aus <see cref="GameEvalsStore.ReadAsync"/>.</summary>
public class GameEvalsStoreTests : IDisposable
{
    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>()
        .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);

    public void Dispose() => _db.Dispose();

    private const string Start = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
    private const string Candidates = "[{\"uci\":\"e2e4\",\"cp\":30}]";

    // Gemeldet 2026-12-05 (Partie 3118, 127 Halbzüge, 128 Stellungen, Halbzug 118 offen): „127 of 127“ —
    // die Endstellung zählte bei „vertieft“ mit, in der Gesamtzahl nicht.
    [Fact]
    public async Task ReadAsync_RefinedCount_ExcludesFinalPositionLikeTotal()
    {
        const int plyCount = 6;
        var a = new GameAnalysis { Pgn = "x", StartFen = Start, Status = GameAnalysisStatus.Done, PlyCount = plyCount, RefineDepth = 30 };
        _db.GameAnalyses.Add(a);
        await _db.SaveChangesAsync();
        for (var ply = 0; ply <= plyCount; ply++)   // 0..6: sechs Züge + Endstellung
        {
            _db.GameAnalysisPositions.Add(new GameAnalysisPosition
            {
                GameAnalysisId = a.Id, Ply = ply, Fen = Start, GameMoveUci = ply < plyCount ? "e2e4" : "", GameMoveSan = ply < plyCount ? "e4" : "",
                CandidatesJson = Candidates, Depth = 20, AnalyzedAt = DateTime.UtcNow, Refined = ply != 3,
            });
        }
        await _db.SaveChangesAsync();

        var head = new GameEvalsStore.Head(a.Id, a.Status, a.PlyCount, a.TargetDepth, a.RefineDepth, null);
        var dto = await GameEvalsStore.ReadAsync(_db, head, null);

        Assert.Equal(6, dto.Total);
        Assert.Equal(6, dto.Analyzed);
        Assert.Equal(5, dto.Refined);   // Halbzug 3 offen, die (vertiefte) Endstellung zählt nicht
        Assert.True(dto.Refining);
    }

    // Fehleranalyse (1.138.0, Wunsch 2026-12-11): die Partieseite zeigt „Fehleranalyse läuft — x von y“, solange Zugvergleiche
    // der Analyse offen sind. Gescheiterte zählen als erledigt; Vergleiche ohne Halbzug (von Hand) gehören nicht dazu.
    [Fact]
    public async Task ReadAsync_MistakeComparisons_CountsByStatus()
    {
        var a = new GameAnalysis { Pgn = "x", StartFen = Start, Status = GameAnalysisStatus.Done, PlyCount = 2 };
        _db.GameAnalyses.Add(a);
        await _db.SaveChangesAsync();
        var ply = 0;
        foreach (var status in new[] { MoveComparisonStatus.Done, MoveComparisonStatus.Done, MoveComparisonStatus.Failed,
                     MoveComparisonStatus.Waiting, MoveComparisonStatus.Candidates })
            _db.MoveComparisons.Add(new MoveComparison { GameAnalysisId = a.Id, Ply = ply++, Fen = Start, Status = status, Language = "de" });
        _db.MoveComparisons.Add(new MoveComparison { GameAnalysisId = a.Id, Ply = null, Fen = Start, Status = MoveComparisonStatus.Waiting, Language = "de" });
        await _db.SaveChangesAsync();

        var head = new GameEvalsStore.Head(a.Id, a.Status, a.PlyCount, a.TargetDepth, null, null);
        var dto = await GameEvalsStore.ReadAsync(_db, head, null);

        Assert.Equal((5, 2, 1), (dto.MistakeComparisons, dto.MistakeComparisonsDone, dto.MistakeComparisonsFailed));

        // Läuft die Analyse noch, gibt es keine Vergleiche zu zählen.
        var running = await GameEvalsStore.ReadAsync(_db, head with { Status = GameAnalysisStatus.Running }, null);
        Assert.Equal(0, running.MistakeComparisons);
    }
}
