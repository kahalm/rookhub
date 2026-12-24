using RookHub.Api.Services.Engines;

namespace RookHub.Api.Tests.Engines;

/// <summary>
/// Abzugsangriff und verlorene Figur stehen nicht nur bei den naheliegenden Antworten auf den besten Zug, sondern auch in der
/// Widerlegung des schwächeren Zuges und bei den anderen Verteidigungen — sonst erklärt der Text den Figurengewinn nur aus der
/// Materialsumme. Konstruierte Stellung: Ld3 öffnet die e-Linie für den Turm auf die Dame, die dabei den Springer b5 deckte.
/// </summary>
public class MoveComparisonLineFactsTests
{
    private const string Fen = "4q1k1/7p/8/1n6/4B3/8/P7/4R1K1 b - - 0 30";
    private const string Discovered = "Bd3 opens the e-file for the rook on e1, which now attacks the queen on e8 (a discovered attack)";
    private const string Hanging = "Bxb5 takes the knight on b5 and the bishop on b5 cannot be recaptured (at the start of this line the "
        + "knight was defended only by the queen on e8, which is no longer there)";

    private static string After(string fen, params string[] ucis)
        => ucis.Aggregate(fen, (f, uci) => MoveComparisonBoard.PlayUci(f, uci)!);

    private static MoveComparisonPrompts.PairFacts Facts(string moves, IReadOnlyList<MoveComparisonDefences.Decision>? defences = null)
    {
        var weak = After(Fen, "h7h6");
        var json = "{\"depth\":30,\"pvs\":[{\"depth\":30,\"cp\":500,\"moves\":["
                   + string.Join(',', moves.Split(' ').Select(x => $"\"{x}\"")) + "]}]}";
        return new MoveComparisonPrompts.PairFacts(Fen, false, 30, "Qxe4", After(Fen, "e8e4"), "+3.00", [],
            "h6", weak, "-5.00", MoveComparisonEval.Pvs(weak, json), [], defences);
    }

    [Fact]
    public void Widerlegung_nenntAbzugsangriffUndVerloreneFigur()
    {
        var prompt = ClubFableExplanations.UserPrompt(Facts("e4d3 e8d8 d3b5"));

        var line = prompt.Split('\n').Single(l => l.StartsWith("Concretely, after 30...h6 and the opponent's best answer line:", StringComparison.Ordinal));
        Assert.Contains(Discovered, line);
        Assert.Contains(Hanging, line);
    }

    [Fact]
    public void AndereVerteidigung_nenntAbzugsangriffUndVerloreneFigur()
    {
        var before = After(Fen, "h7h6", "a2a3");
        var prompt = ClubFableExplanations.UserPrompt(Facts("a2a3 g8f8",
            [new(["a3"], before, "Kf8", false, 20, false, [new("h5", After(before, "h6h5"), "-5.00", ["Bd3", "Qd8", "Bxb5"], [])])]));

        var line = prompt.Split('\n').Single(l => l.StartsWith("  Concretely, after 31...h5:", StringComparison.Ordinal));
        Assert.Contains(Discovered, line);
        Assert.Contains(Hanging, line);
    }

    [Fact]
    public void LokalerPrompt_bleibtOhneDieBeidenFakten()
    {
        var prompt = MoveComparisonPrompts.UserPrompt(Facts("e4d3 e8d8 d3b5"));

        Assert.DoesNotContain("discovered attack", prompt);
        Assert.DoesNotContain("cannot be recaptured", prompt);
    }
}
