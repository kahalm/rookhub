using RookHub.Api.Services;
using RookHub.Api.Services.Repertoires;

namespace RookHub.Api.Tests.Repertoires;

/// <summary>Seite „Pläne“: Aufbau-Karten, Zugvergleich und Nebenvarianten (<see cref="RepertoirePlanAnalysis"/>).</summary>
public class RepertoirePlanToolsTests
{
    private static RepertoirePlanAnalysis Bishop() => RepertoirePlanAnalysis.Build(PlanTestLines.Source(PlanTestLines.Bishop), 'b');

    [Fact]
    public void Setups_GroupLinesByTheOpponentsMove_AndMarkWhatOnlyThisGroupHas()
    {
        var setups = Bishop().ToDto("x").Setups;

        Assert.Equal(["Bf4", "Bg5"], setups.Select(s => Assert.Single(s.Steps).San));
        Assert.All(setups, s => Assert.Equal(3, s.Lines));
        Assert.Equal(["a6", "b5", "c5"], setups[0].Marks);
        Assert.Equal(["c6", "h6"], setups[1].Marks);   // a7 und b7 stehen nur noch zu Hause: kein Aufbau
        Assert.Equal([("O-O", false), ("c5", true), ("a6", true), ("b5", true)], setups[0].Always.Select(m => (m.San, m.Distinct)));
        Assert.Empty(setups[0].Sometimes);
        Assert.Equal(15, setups[0].Spot.Ply);   // nach 8…b5
    }

    [Fact]
    public void Setups_SplitALargeGroupByTheNextOpponentMove()
    {
        const string start = "1. e4 e5 2. Nf3 Nc6 ";
        var lines = new (string, string)[]
        {
            ("a", start + "3. Bc4 Nf6 4. d3 d6"), ("b", start + "3. Bc4 Nf6 4. d3 Be7"), ("c", start + "3. Bc4 Nf6 4. d3 h6"),
            ("d", start + "3. Bc4 Nf6 4. O-O d6"), ("e", start + "3. Bc4 Nf6 4. O-O Be7"), ("f", start + "3. Bc4 Nf6 4. O-O h6"),
            ("g", start + "3. Bc4 Nf6 4. O-O a6"), ("h", start + "3. Nc3 Nf6"),
        };

        var setups = RepertoirePlanAnalysis.Build(PlanTestLines.Source(lines), 'b').ToDto("x").Setups;

        Assert.Equal([("Bc4 O-O", 4), ("Bc4 d3", 3), ("Nc3", 1)], setups.Select(s => (string.Join(' ', s.Steps.Select(x => x.San)), s.Lines)));
    }

    [Fact]
    public void Setups_SingleLine_IsOneCardWithoutStepsOrMarks()
    {
        var setup = Assert.Single(RepertoirePlanAnalysis.Build(PlanTestLines.Source(("a", "1. e4 e5 2. Nf3 Nc6")), 'b').ToDto("x").Setups);

        Assert.Empty(setup.Steps);
        Assert.Empty(setup.Marks);
        Assert.Equal(3, setup.Spot.Ply);
    }

    [Fact]
    public void Compare_ListsTheFeaturesThatTellTheMovesApart()
    {
        var dto = Bishop().Compare(["c5", "c6"]);

        Assert.Equal([("c5", 3, 3), ("c6", 3, 3)], dto.Columns.Select(c => (c.San, c.Positions, c.Lines)));
        Assert.Equal("w|c7|c5|o:Bf4|+", dto.Columns[0].Rule!.Key);
        var strong = dto.Rows.Where(r => r.Strong).ToDictionary(r => r.Feature, r => r.Counts);
        Assert.Equal(["o:Bf4", "o:Bg5"], strong.Keys.Order());
        Assert.Equal([3, 0], strong["o:Bf4"]);
        Assert.Contains(dto.Rows, r => r.Feature == "o:Pa3" && !r.Strong);
        Assert.DoesNotContain(dto.Rows, r => r.Feature == "o:Pe3");              // in beiden Spalten gleich oft
        Assert.DoesNotContain(dto.Rows, r => r.Feature.StartsWith("z:"));
    }

    [Fact]
    public void Compare_NeverShowsWhatTheMoveItselfCreates()
    {
        // Vor …b5 steht der c-Bauer immer auf c5; in der Spalte von …c5 ist genau das der Zug selbst.
        var dto = Bishop().Compare(["c5", "b5", "h6"]);

        var row = Assert.Single(dto.Rows, r => r.Feature == "m:Pc5");
        Assert.Equal([null, 3, 0], row.Counts);
    }

    [Fact]
    public void Compare_MoveThatNoLongerOccurs_GetsAnEmptyColumn()
    {
        var dto = Bishop().Compare(["c5", "Qa5"]);

        Assert.Equal((0, 0), (dto.Columns[1].Positions, dto.Columns[1].Lines));
        Assert.Null(dto.Columns[1].Rule);
        Assert.Empty(dto.Rows);
    }

    [Fact]
    public void WithVariations_TurnsEachVariationIntoALineWithTheMovesBeforeIt()
    {
        var line = Assert.Single(PlanTestLines.Source(("a", "1. e4 e5 (1... c5 2. Nf3 (2. c3 d5) 2... d6) 2. Nf3 Nc6")));

        var lines = RepertoirePlanAnalysis.WithVariations(line).ToList();

        Assert.True(RepertoirePlanAnalysis.HasVariations(line.Moves));
        Assert.Equal(["e4 e5 Nf3 Nc6", "e4 c5 Nf3 d6", "e4 c5 c3 d5"], lines.Select(l => string.Join(' ', l.Moves.Select(m => m.San))));
        Assert.Equal([false, true, true], lines.Select(l => l.Variation));
        Assert.Equal([false, true, true], RepertoirePlanAnalysis.Build(lines, 'b').ToDto("x").Lines.Select(l => l.Variation));
    }
}
