using RookHub.Api.Services.Engines;
using RookHub.Api.Services.Tactics;

namespace RookHub.Api.Tests.Engines;

public class PositionCharacterTests
{
    private static List<TacticHarvest.Cand> Lines(params int[] cps) => cps.Select((cp, i) => Line("abcdefgh"[i] + "2" + "abcdefgh"[i] + "3", cp)).ToList();
    private static TacticHarvest.Cand Line(string uci, int? cp, int? mate = null) => new(uci, cp, mate, []);

    [Fact]
    public void Of_GapsAreWinChance_SoAPawnCountsLessWhenWinning()
    {
        var level = PositionCharacter.Of(Lines(0, -100, -150, -200), 20, null)!;
        var winning = PositionCharacter.Of(Lines(600, 500, 450, 400), 20, null)!;

        Assert.Equal(0.091, level.GapSecond!.Value, 3);
        Assert.Equal(0.176, level.GapFourth!.Value, 3);
        Assert.True(winning.GapSecond < level.GapSecond / 2);
        Assert.Null(level.ExpectedLoss);
        Assert.Null(level.Uncovered);
    }

    [Fact]
    public void Of_ExpectedLoss_WeighsTheLossWithWhatHumansPlay()
    {
        var lines = Lines(0, -100, -300);
        var easy = PositionCharacter.Of(lines, 3, [new("a2a3", 0.9), new("b2b3", 0.1)])!;
        var hard = PositionCharacter.Of(lines, 3, [new("C2C3", 0.9), new("a2a3", 0.1)])!;

        Assert.Equal(0.009, easy.ExpectedLoss!.Value, 3);
        Assert.Equal(0.226, hard.ExpectedLoss!.Value, 3);
        Assert.Equal(0, hard.Uncovered!.Value, 6);
        Assert.Null(easy.GapFourth);
    }

    [Fact]
    public void Of_MovesWithoutALine_CountLikeTheLastLine_AndAreReported()
    {
        var r = PositionCharacter.Of(Lines(0, -100), 30, [new("a2a3", 0.5), new("h2h4", 0.3), new("g2g4", 0.2)])!;

        Assert.Equal(0.5 * 0.091, r.ExpectedLoss!.Value, 3);
        Assert.Equal(0.5, r.Uncovered!.Value, 6);
    }

    [Fact]
    public void Of_ObviousOnlyMove_HasAGapButIsNotHard()
    {
        var r = PositionCharacter.Of(Lines(0, -900), 30, [new("a2a3", 0.99), new("b2b3", 0.01)])!;

        Assert.True(r.GapSecond > 0.4);
        Assert.True(r.ExpectedLoss < 0.01);
    }

    [Fact]
    public void Of_MateAndForcedMove()
    {
        var mate = PositionCharacter.Of([Line("a2a3", null, 2), Line("b2b3", 0), Line("c2c3", null, -1)], 3, null)!;
        var forced = PositionCharacter.Of(Lines(-400), 1, [new("a2a3", 1)])!;

        Assert.Equal(0.5, mate.GapSecond!.Value, 6);
        Assert.Null(forced.GapSecond);
        Assert.Equal(0, forced.ExpectedLoss!.Value, 6);
    }

    [Fact]
    public void Of_LaterLineAheadOfTheFirst_IsNoLoss() => Assert.Equal(0, PositionCharacter.Of(Lines(10, 14), 20, null)!.GapSecond);

    [Fact]
    public void Of_TooLittleAnalysis_IsNull()
    {
        Assert.Null(PositionCharacter.Of([], 20, null));
        Assert.Null(PositionCharacter.Of(Lines(30), 20, null));
    }
}
