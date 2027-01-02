using RookHub.Api.DTOs.Engines;

namespace RookHub.Api.Services.Engines;

/// <summary>Kennung einer Partie für ihren Analyse-Baum (<c>LineStudy.GameKey</c>): Ausgangsstellung und Züge, gehasht (FNV-1a, 2 × 32 Bit).
/// Spiegel von <c>lineStudyKey</c> in <c>line-study.service.ts</c>; beide Seiten prüfen dieselben festen Werte
/// (<c>LineStudyKeyTests</c>, <c>line-study.service.spec.ts</c>).</summary>
public static class LineStudyKey
{
    public static string Of(string startFen, IReadOnlyCollection<string> ucis)
    {
        var fen = startFen.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries).Take(4);
        var text = string.Join(' ', fen) + "|" + string.Join(' ', ucis);
        unchecked
        {
            uint h1 = 0x811c9dc5, h2 = 0x01000193u ^ (uint)text.Length;
            foreach (var c in text)
            {
                h1 = (h1 ^ c) * 0x01000193u;
                h2 = (h2 ^ c) * 0x5bd1e995u;
            }
            return $"g:{h1:x8}{h2:x8}:{ucis.Count}";
        }
    }

    /// <summary>Steckt eigene Arbeit im Baum: eine Variante, angehängte Züge, ein Stern, ein Symbol oder ein Kommentar? Passt die
    /// Zugfolge nicht zur Kennung, gilt sie im Zweifel als eigene. Bewertungen der Engine zählen nicht.</summary>
    internal static bool HasOwnWork(string gameKey, string startFen, AnalysisTreeDto tree)
    {
        var nodes = tree.N ?? [];
        return tree.S == true || tree.C is not null
            || nodes.Where((n, i) => n.P != i - 1 || n.S == true || n.G is not null || n.V is not null || n.C is not null).Any()
            || Of(startFen, nodes.ConvertAll(n => n.U)) != gameKey;
    }
}
