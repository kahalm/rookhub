using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Controllers.Engines;
using RookHub.Api.DTOs.Engines;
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

    private const string AfterE4 = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";

    private sealed class FakeMaia(params MaiaMove[]? policy) : MaiaService(null, NullLogger<MaiaService>.Instance)
    {
        public (string Fen, int Self, int Oppo)? Asked;
        public override IReadOnlyList<MaiaMove>? Predict(string fen, int eloSelf, int eloOppo) { Asked = (fen, eloSelf, eloOppo); return policy; }
    }

    private static ActionResult<PositionCharacterDto> Post(MaiaService maia, string? fen, params PositionCharacterLineDto[] lines) =>
        new PositionCharacterController(maia).Rate(new PositionCharacterRequest { Fen = fen, Lines = [.. lines] });

    [Fact]
    public void Rate_LinesAreFromWhitesView_BlackToMove()
    {
        var maia = new FakeMaia(new MaiaMove("f7f6", 0.8), new MaiaMove("e7e5", 0.2));

        var dto = Assert.IsType<PositionCharacterDto>(Assert.IsType<OkObjectResult>(
            Post(maia, AfterE4, new() { Uci = "e7e5", Cp = 20 }, new() { Uci = "f7f6", Cp = 120 }).Result).Value);

        Assert.Equal("hard", dto.Level);
        Assert.Equal(0.8 * dto.GapSecond!.Value, dto.ExpectedLoss!.Value, 6);
        Assert.InRange(dto.GapSecond.Value, 0.08, 0.1);
        Assert.Equal((AfterE4, 1600, 1600), maia.Asked);
        Assert.Equal(1600, dto.Elo);
    }

    [Fact]
    public void Rate_WithoutMaia_HasNoLevel()
    {
        var dto = (PositionCharacterDto)((OkObjectResult)Post(new FakeMaia(null), AfterE4, new() { Uci = "e7e5", Cp = 20 }, new() { Uci = "c7c5", Cp = 25 }).Result!).Value!;

        Assert.Null(dto.Level);
        Assert.Null(dto.ExpectedLoss);
        Assert.NotNull(dto.GapSecond);
    }

    [Theory]
    [InlineData(0.0099, "easy")]
    [InlineData(0.01, "medium")]
    [InlineData(0.0399, "medium")]
    [InlineData(0.04, "hard")]
    public void LevelOf_Bounds(double loss, string level) => Assert.Equal(level, PositionCharacter.LevelOf(loss));

    [Fact]
    public void Rate_UnusableInput_Is400()
    {
        var maia = new FakeMaia(null);
        PositionCharacterLineDto e5 = new() { Uci = "e7e5", Cp = 20 }, c5 = new() { Uci = "c7c5", Cp = 25 };
        foreach (var result in new[]
        {
            Post(maia, null, e5, c5), Post(maia, "kaputt", e5, c5), Post(maia, new string('x', 121), e5, c5),
            Post(maia, AfterE4), Post(maia, AfterE4, e5), Post(maia, AfterE4, e5, e5), Post(maia, AfterE4, e5, new() { Uci = "e2e4", Cp = 1 }),
            Post(maia, AfterE4, e5, new() { Uci = "c7c5" }), Post(maia, AfterE4, e5, new() { Uci = "c7c5", Cp = 1, Mate = 1 }),
            Post(maia, AfterE4, e5, new() { Uci = "c7c5", Mate = 0 }), Post(maia, AfterE4, e5, null!),
        }) Assert.IsType<BadRequestObjectResult>(result.Result);
        Assert.Null(maia.Asked);
    }
}
