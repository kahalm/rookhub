using RookHub.Api.Services.Tactics;

namespace RookHub.Api.Services.Engines;

/// <summary>
/// Wie schwer ist eine Stellung für die Seite am Zug (Issue #46, Stufe 1)? Rechnet nur aus Vorhandenem: der Kandidatenliste
/// einer Analyse und der Zugverteilung von <see cref="MaiaService"/>.
///
/// <para>Alle Abstände sind Gewinnchance 0..1 (Lichess-Kurve, <see cref="TacticHarvest.WinChance"/>), nicht Centipawns: ein Bauer
/// Unterschied ist bei +5 unwichtig, bei 0,00 entscheidend.</para>
/// </summary>
public static class PositionCharacter
{
    /// <param name="GapSecond">Bester minus zweitbester Zug; <c>null</c>, wenn es nur einen legalen Zug gibt.</param>
    /// <param name="GapFourth">Bester minus viertbester Zug; <c>null</c>, wenn die Analyse keine vier Linien hat.</param>
    /// <param name="ExpectedLoss">Was ein Mensch dieser Stärke im Schnitt verliert: Σ Maia-Wahrscheinlichkeit × Verlust;
    /// <c>null</c> ohne Maia. Untergrenze, siehe <paramref name="Uncovered"/>.</param>
    /// <param name="Uncovered">Wahrscheinlichkeit der Züge ohne eigene Linie. Sie zählen so schlecht wie die letzte Linie:
    /// schlechter sind sie, um wie viel, hat niemand gerechnet.</param>
    public sealed record Result(double? GapSecond, double? GapFourth, double? ExpectedLoss, double? Uncovered);

    /// <summary><c>null</c>, wenn die Analyse zu wenig hergibt: keine Linie, oder nur eine, obwohl es mehrere Züge gibt.</summary>
    /// <param name="lines">Kandidaten aus Sicht der Seite am Zug, beste zuerst (<c>GameAnalysisPosition.CandidatesJson</c>).</param>
    /// <param name="legalMoves">Zahl der legalen Züge der Stellung.</param>
    /// <param name="policy">Zugverteilung (Summe 1) oder <c>null</c>.</param>
    public static Result? Of(IReadOnlyList<TacticHarvest.Cand> lines, int legalMoves, IReadOnlyList<MaiaMove>? policy)
    {
        if (lines.Count == 0 || (lines.Count == 1 && legalMoves > 1)) return null;
        // Spätere Linien können eine Iteration flacher sein und dadurch knapp vor der ersten liegen.
        var losses = lines.Select(l => Math.Max(0, (TacticHarvest.WinChance(lines[0]) - TacticHarvest.WinChance(l)) / 2)).ToList();
        double? expected = null, uncovered = null;
        if (policy is { Count: > 0 })
        {
            var byMove = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase);
            for (var i = 0; i < lines.Count; i++) byMove.TryAdd(lines[i].Uci, losses[i]);
            var worst = losses.Max();
            expected = policy.Sum(m => m.P * byMove.GetValueOrDefault(m.Uci, worst));
            uncovered = policy.Where(m => !byMove.ContainsKey(m.Uci)).Sum(m => m.P);
        }
        return new Result(losses.Count > 1 ? losses[1] : null, losses.Count > 3 ? losses[3] : null, expected, uncovered);
    }
}
