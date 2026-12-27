using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Services.Repertoires;

namespace RookHub.Api.Tests.Repertoires;

/// <summary>Von mehreren Bedingungen, die gleich gut trennen, kommt die zuerst, auf deren Feld die Figur wirkt.</summary>
public class RepertoirePlanSightTests
{
    /// <summary>
    /// Der Läufer geht nach b2, solange kein eigener Bauer auf d4 steht, sonst nach g5. Mit d4 kommt in denselben Linien immer …g6:
    /// „kein Bauer auf g6“ trennt genauso gut, hat mit dem Läufer aber nichts zu tun.
    /// </summary>
    private static readonly (string Name, string Moves)[] Lines =
    [
        ("a", "1. Nf3 Nf6 2. b3 e6 3. Bb2 Be7"), ("b", "1. Nf3 Nf6 2. b3 d5 3. Bb2 c5"), ("c", "1. Nf3 Nf6 2. b3 c5 3. Bb2 b6"),
        ("d", "1. Nf3 Nf6 2. d4 g6 3. Bg5 Bg7"), ("e", "1. Nf3 Nf6 2. c4 g6 3. d4 Bg7 4. Bg5 d6"), ("f", "1. Nf3 Nf6 2. e3 g6 3. d4 d6 4. e4 Bg7 5. Bg5 c5"),
    ];

    [Fact]
    public void Where_SameSplit_PrefersTheSquareThePieceLooksAt()
    {
        var rules = RepertoirePlanAnalysis.Build(PlanTestLines.Source(Lines), 'w').ToDto("x").Rules;

        var bishop = rules.Where(r => r.Group == "w|c1|Bb2").ToList();
        Assert.Equal("w|c1|Bb2|m:Pd4|-", bishop[0].Key);
        // Die andere geht nicht verloren: gleiche Zahlen, zur Auswahl unter derselben Regel, mit eigener Kennung.
        Assert.DoesNotContain(bishop, r => r.Feature == "o:Pg6");
        Assert.Contains(new PlanReasonDto("w|c1|Bb2|o:Pg6|-", "o:Pg6", true), bishop[0].Same);
        Assert.InRange(bishop[0].Same.Count, 1, RepertoirePlanAnalysis.MaxSame);
        Assert.Equal((3, 3, 0), (bishop[0].Hits, bishop[0].Total, bishop[0].Missed));
    }

    [Fact]
    public void Evaluate_SeveralConditions_CountOnlyWhereAllHold()
    {
        var analysis = RepertoirePlanAnalysis.Build(PlanTestLines.Source(Lines), 'w');

        // Ohne …d5 bleiben zwei der drei Stellungen mit Lb2; die dritte ist jetzt eine Ausnahme.
        var rule = analysis.Evaluate("w|c1|Bb2|m:Pd4|-|o:Pd5|-")!;
        Assert.Equal((2, 2, 1), (rule.Hits, rule.Total, rule.Missed));
        Assert.Equal(("m:Pd4", true), (rule.Feature, rule.Negated));
        Assert.Equal([new PlanConditionDto("o:Pd5", true)], rule.And);
        Assert.Equal("w|c1|Bb2", rule.Group);
        Assert.Equal("w|c1|Bb2|m:Pd4|-|o:Pd5|-", rule.Key);
        // Halbe Bedingung, unbekanntes Vorzeichen, mehr als vier.
        Assert.Null(analysis.Evaluate("w|c1|Bb2|m:Pd4|-|o:Pd5"));
        Assert.Null(analysis.Evaluate("w|c1|Bb2|m:Pd4|-|o:Pd5|?"));
        Assert.Null(analysis.Evaluate("w|c1|Bb2|a|+|b|+|c|+|d|+|e|+"));
    }

    [Fact]
    public void Where_BlockedLine_DoesNotCount()
    {
        // Wie oben, aber auf c3 steht der eigene Springer im Weg: d4 sieht der Läufer nicht, die gewöhnliche Reihenfolge gilt.
        var lines = Lines.Select(l => (l.Name, Moves: l.Moves.Replace("1. Nf3", "1. Nc3"))).ToArray();
        var rules = RepertoirePlanAnalysis.Build(PlanTestLines.Source(lines), 'w').ToDto("x").Rules;

        Assert.Equal("w|c1|Bb2|o:Pg6|-", rules.First(r => r.Group == "w|c1|Bb2").Key);
    }
}
