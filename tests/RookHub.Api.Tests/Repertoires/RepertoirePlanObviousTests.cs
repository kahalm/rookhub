using RookHub.Api.Services.Repertoires;

namespace RookHub.Api.Tests.Repertoires;

public class RepertoirePlanObviousTests
{
    private const string Start = "1. d4 Nf6 2. c4 g6 3. Nc3 Bg7 4. e4 d6 ";

    /// <summary>Mit Bauer auf d5 geht der Springer nach a6 (auf c6 stünde er ein), sonst nach c6.</summary>
    private static RepertoirePlanAnalysis Knight() => RepertoirePlanAnalysis.Build(PlanTestLines.Source(
        ("a", Start + "5. Nf3 O-O 6. Be2 Nc6"), ("b", Start + "5. h3 O-O 6. Be3 Nc6"),
        ("c", Start + "5. Nf3 O-O 6. d5 Na6"), ("d", Start + "5. h3 O-O 6. d5 Na6")), 'b');

    [Fact]
    public void Where_MoveWouldHangAPieceOtherwise_IsObvious_ButTheRealChoiceIsNot()
    {
        var analysis = Knight();

        Assert.True(analysis.Evaluate("w|b8|Nc6|o:Pd5|-")!.Obvious);
        Assert.False(analysis.Evaluate("w|b8|Na6|o:Pd5|+")!.Obvious);
    }

    [Fact]
    public void ToDto_ObviousHoldsForEveryWordingOfTheDecision_AndTheRuleStays()
    {
        var rules = Knight().ToDto("x").Rules;

        var knight = rules.Where(r => r.Group == "w|b8|Nc6").ToList();
        Assert.NotEmpty(knight);
        Assert.All(knight, r => Assert.True(r.Obvious));
        Assert.All(rules.Where(r => r.Kind != "where"), r => Assert.False(r.Obvious));
    }

    [Theory]
    // Springer nach c6: Bauer d5 schlägt ihn; ohne den Bauern ist das Feld frei; Läufer b5 gegen gedeckten Springer ist ein Tausch.
    [InlineData("rnbqkbnr/pppppppp/8/3P4/8/8/PPP1PPPP/RNBQKBNR", 'b', "b8", "c6", false)]
    [InlineData("rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR", 'b', "b8", "c6", true)]
    [InlineData("rnbqkbnr/pppp1ppp/8/1B2p3/4P3/8/PPPP1PPP/RNBQK1NR", 'b', "b8", "c6", true)]
    // Ein Bauer darf stehen bleiben, wo er geschlagen werden kann: das ist Teil des Plans.
    [InlineData("rnbqkbnr/pppppppp/8/8/2P5/8/PP1PPPPP/RNBQKBNR", 'b', "b7", "b5", true)]
    // Weg verstellt.
    [InlineData("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR", 'w', "f1", "c4", false)]
    // Rochade: frei, verstellt, durch ein angegriffenes Feld.
    [InlineData("rnbqk2r/ppppppbp/5np1/8/8/8/PPPPPPPP/RNBQKBNR", 'b', "e8", "g8", true)]
    [InlineData("rnbqkb1r/pppppp1p/5np1/8/8/8/PPPPPPPP/RNBQKBNR", 'b', "e8", "g8", false)]
    [InlineData("rnbqk2r/ppp2ppp/3p1n2/8/1B6/8/PPPPPPPP/RN1QKBNR", 'b', "e8", "g8", true)]
    [InlineData("rnbqk2r/ppp2ppp/5n2/8/1B6/8/PPPPPPPP/RN1QKBNR", 'b', "e8", "g8", false)]
    public void Playable_LegalAndNotLosingAPiece(string placement, char color, string from, string to, bool expected) =>
        Assert.Equal(expected, RepertoirePlanAnalysis.Playable(placement, color, from, to));
}
