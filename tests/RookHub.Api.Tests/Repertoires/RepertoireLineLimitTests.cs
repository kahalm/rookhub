using Chess;
using RookHub.Api.Services;
using RookHub.Api.Services.Repertoires;

namespace RookHub.Api.Tests.Repertoires;

/// <summary>Obergrenzen beim Nachspielen von Repertoire-Linien: eine Zugfolge wird nur bis zu einer festen Tiefe gelesen,
/// und eine übergroße Linie kürzt allein sich selbst.</summary>
public class RepertoireLineLimitTests
{
    private const string Short = "[Event \"b\"]\n[White \"Kurz\"]\n\n1. d4 d5 2. c4 *\n";

    private static long HashAfter(params string[] sans)
    {
        var b = new ChessBoard();
        foreach (var s in sans) Assert.True(b.Move(s));
        return RepertoirePositionIndexer.HashFen(b.ToFen());
    }

    private static string Game(string moves) => "[Event \"a\"]\n[White \"Lang\"]\n\n" + moves + "\n\n";

    [Fact]
    public void Index_LineOverThePositionCap_DoesNotDropTheFollowingLines()
    {
        var built = RepertoirePositionIndexer.Build(1, [Game(TestLines.WideTree(RepertoirePositionIndexer.MaxPositionsPerLine + 500)) + Short]);

        Assert.True(built.Truncated);
        Assert.Equal(2, built.Lines.Count);
        Assert.Equal(RepertoirePositionIndexer.MaxPositionsPerLine, built.Positions.Count(p => p.GameIndex == 0));
        Assert.Equal(3, built.Positions.Count(p => p.GameIndex == 1));
        Assert.Contains(built.Positions, p => p.GameIndex == 1 && p.KeyHash == HashAfter("d4", "d5", "c4") && p.Ply == 3);
    }

    [Fact]
    public void Index_VeryLongLine_IsShortened_AndMarksTheIndexTruncated()
    {
        var built = RepertoirePositionIndexer.Build(1, [Game(TestLines.Shuffle(5000)) + Short]);

        Assert.True(built.Truncated);
        Assert.Equal(new[] { 0, 1 }, built.Lines.Select(l => l.GameIndex));     // gameIndex bleibt, wie ihn der Client zählt
        Assert.Equal(4, built.Positions.Count(p => p.GameIndex == 0));
        Assert.Equal(3, built.Positions.Count(p => p.GameIndex == 1));
    }

    [Fact]
    public void Reach_VeryLongLine_IsShortened()
    {
        var graph = RepertoireReach.Build(PgnMoveTree.ParseSections(Game(TestLines.Shuffle(5000)) + Short), 'w');

        Assert.Equal(2, graph.Mainlines.Count);
        Assert.InRange(graph.Mainlines[0].Count, 1000, 1001);
        Assert.Equal(4, graph.Mainlines[1].Count);
    }

    [Fact]
    public void Index_AtTheReplayLimit_KeepsAllNames_AndThePositionsBefore()
    {
        var built = RepertoirePositionIndexer.Build(1, [Short + "\n" + Game(TestLines.WideTree(200)) + Short], replayUnits: 50);

        Assert.True(built.Truncated);
        Assert.Equal(3, built.Lines.Count);
        Assert.Equal(3, built.Positions.Count(p => p.GameIndex == 0));
        Assert.InRange(built.Positions.Count(p => p.GameIndex == 1), 1, 50);
        Assert.DoesNotContain(built.Positions, p => p.GameIndex == 2);
    }

    [Fact]
    public void Index_Canceled_Throws()
    {
        Assert.Throws<OperationCanceledException>(() => RepertoirePositionIndexer.Build(1, [Short], ct: new CancellationToken(true)));
    }

    [Fact]
    public void Reach_AtTheReplayLimit_KeepsOneMainlinePerSection()
    {
        var sections = PgnMoveTree.ParseSections(Game(TestLines.WideTree(200)) + Short);

        var cut = RepertoireReach.Build(sections, 'w', new ReplayBudget(50));
        Assert.True(cut.Truncated);
        Assert.Equal(2, cut.Mainlines.Count);
        Assert.Single(cut.Mainlines[1]);

        Assert.False(RepertoireReach.Build(sections, 'w').Truncated);
        Assert.Throws<OperationCanceledException>(() => RepertoireReach.Build(sections, 'w', new ReplayBudget(ct: new CancellationToken(true))));
    }

    /// <summary>Die Einheiten wachsen mit der Tiefe; ein Zug am Anfang einer Linie kostet genau eine.</summary>
    [Theory]
    [InlineData(0, 10)]
    [InlineData(100, 5)]
    [InlineData(900, 1)]
    public void ReplayBudget_CountsDeepMovesHigher(int ply, int moves)
    {
        var budget = new ReplayBudget(10);
        var played = 0;
        while (budget.Take(ply)) played++;
        Assert.Equal(moves, played);
        Assert.True(budget.Exhausted);
        Assert.False(budget.Take(0));
    }
}
