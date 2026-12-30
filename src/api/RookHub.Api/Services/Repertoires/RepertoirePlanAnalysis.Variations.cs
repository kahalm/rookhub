namespace RookHub.Api.Services.Repertoires;

public sealed partial class RepertoirePlanAnalysis
{
    /// <summary>So viele Nebenvarianten einer Linie werden höchstens zu eigenen Linien.</summary>
    public const int MaxVariationsPerLine = 100;

    public static bool HasVariations(IEnumerable<PgnMove> moves) => moves.Any(m => m.Variations.Any(v => v.Count > 0));

    /// <summary>
    /// Die Linie und jede ihrer Nebenvarianten als eigene Linie: die Züge bis zur Abzweigung, dann die Variante. Eine Variante
    /// ist eine Alternative zu dem Zug, an dem sie steht. Reihenfolge: Hauptlinie, dann die Varianten von vorn nach hinten.
    /// </summary>
    public static IEnumerable<SourceLine> WithVariations(SourceLine line)
    {
        yield return line;
        int count = 0;
        foreach (var moves in Expand([], line.Moves))
        {
            if (++count > MaxVariationsPerLine) yield break;
            yield return line with { Moves = moves, Variation = true };
        }
    }

    private static IEnumerable<List<PgnMove>> Expand(List<PgnMove> prefix, IReadOnlyList<PgnMove> moves)
    {
        for (int i = 0; i < moves.Count && prefix.Count + i < MaxPlies; i++)
            foreach (var variation in moves[i].Variations)
            {
                if (variation.Count == 0) continue;
                List<PgnMove> before = [.. prefix, .. moves.Take(i)];
                yield return [.. before, .. variation];
                foreach (var nested in Expand(before, variation)) yield return nested;
            }
    }
}
