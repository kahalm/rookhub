using RookHub.Api.DTOs.Engines;
using RookHub.Api.Services.Tactics;

namespace RookHub.Api.Services.Engines;

/// <summary>
/// Wie schwer ist eine Stellung für die Seite am Zug (Issue #46)? Rechnet nur aus Vorhandenem: der Kandidatenliste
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
    /// <param name="extra">Einzeln nachgerechnete Züge ohne eigene Linie; sie zählen nur für den erwarteten Verlust.</param>
    public static Result? Of(IReadOnlyList<TacticHarvest.Cand> lines, int legalMoves, IReadOnlyList<MaiaMove>? policy,
        IReadOnlyList<TacticHarvest.Cand>? extra = null)
    {
        if (lines.Count == 0 || (lines.Count == 1 && legalMoves > 1)) return null;
        // Spätere Linien können eine Iteration flacher sein und dadurch knapp vor der ersten liegen.
        double Loss(TacticHarvest.Cand l) => Math.Max(0, (TacticHarvest.WinChance(lines[0]) - TacticHarvest.WinChance(l)) / 2);
        var losses = lines.Select(Loss).ToList();
        double? expected = null, uncovered = null;
        if (policy is { Count: > 0 })
        {
            var byMove = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase);
            for (var i = 0; i < lines.Count; i++) byMove.TryAdd(lines[i].Uci, losses[i]);
            foreach (var e in extra ?? []) byMove.TryAdd(e.Uci, Loss(e));
            var worst = losses.Max();
            expected = policy.Sum(m => m.P * byMove.GetValueOrDefault(m.Uci, worst));
            uncovered = policy.Where(m => !byMove.ContainsKey(m.Uci)).Sum(m => m.P);
        }
        return new Result(losses.Count > 1 ? losses[1] : null, losses.Count > 3 ? losses[3] : null, expected, uncovered);
    }

    /// <summary>Stärke, für die <see cref="Rate"/> schätzt (Lichess-Wertung). Fest: in der Stichprobe unten ordnete die eigene
    /// Stärke der Spieler die Stellungen nicht besser als diese.</summary>
    public const int RateElo = 1600;

    /// <summary>
    /// Grenzen der Stufen. Gemessen an 1 500 Stellungen aus Lichess-Partien (Januar 2013, ohne Bullet, Stockfish 18 lite mit
    /// 300 000 Knoten): ein Verlust von mindestens 10 Prozentpunkten Gewinnchance folgte mit drei Linien bei leicht in 2 %, mittel
    /// in 10 %, schwer in 33 % der Fälle. Trennschärfe (AUC) 0,81 mit drei Linien, 0,85 mit drei Linien und den
    /// <see cref="MissingOf"/> (2 %, 5 %, 31 %), 0,84 mit fünf; der Abstand zum viertbesten Zug allein kommt auf 0,72.
    /// </summary>
    public const double MediumFrom = 0.01, HardFrom = 0.04;

    public static string LevelOf(double expectedLoss) => expectedLoss >= HardFrom ? "hard" : expectedLoss >= MediumFrom ? "medium" : "easy";

    /// <summary>So viele Züge lohnt es nachzurechnen; ein dritter änderte in der Stichprobe nichts mehr.</summary>
    public const int MaxMissing = 2;
    public const double MissingFrom = 0.05;

    /// <summary>Naheliegende Züge ohne Bewertung, der wahrscheinlichste zuerst: sie einzeln zu rechnen verbessert den Wert.</summary>
    public static List<string> MissingOf(IReadOnlyList<MaiaMove> policy, IEnumerable<TacticHarvest.Cand> known)
    {
        var have = known.Select(l => l.Uci).ToHashSet(StringComparer.OrdinalIgnoreCase);
        return policy.Where(m => m.P >= MissingFrom && !have.Contains(m.Uci)).OrderByDescending(m => m.P).Take(MaxMissing).Select(m => m.Uci).ToList();
    }

    /// <summary>Eine Stellung mit mitgebrachten Engine-Linien einstufen. Ohne Maia bleiben Stufe und Verlust leer.</summary>
    /// <exception cref="ArgumentException">Stellung oder Linien sind unbrauchbar.</exception>
    public static PositionCharacterDto Rate(PositionCharacterRequest request, MaiaService maia)
    {
        var (lines, extra, legal) = Read(request);
        var policy = maia.Predict(request.Fen!, RateElo, RateElo);
        var r = Of(lines, legal, policy, extra)!;
        return new PositionCharacterDto
        {
            Level = r.ExpectedLoss is { } loss ? LevelOf(loss) : null, ExpectedLoss = r.ExpectedLoss, Uncovered = r.Uncovered,
            GapSecond = r.GapSecond, GapFourth = r.GapFourth, Elo = RateElo, Missing = policy is null ? [] : MissingOf(policy, [.. lines, .. extra]),
        };
    }

    /// <summary>So viele Stellungen der Hauptvariante nimmt <see cref="RateLine"/> höchstens; jede kostet einen Aufruf von Maia.</summary>
    public const int MaxLinePositions = 10;

    /// <summary>
    /// Beide Seiten: Mittel des erwarteten Verlusts über die Stellungen der Hauptvariante, getrennt nach der Seite am Zug.
    ///
    /// <para>Gemessen an 399 Lichess-Partien mit sechs Stellungen zu fünf Linien: in den nächsten drei eigenen Zügen machte eine Seite
    /// bei leicht in 13 %, mittel in 35 %, schwer in 59 % der Fälle einen Fehler ab 10 Prozentpunkten. Der UNTERSCHIED der Seiten
    /// taugt dagegen kaum als Vorhersage, wer mehr verdirbt (Rangkorrelation 0,11, klare Fälle zu 61 % richtig): Partien verlassen
    /// die Hauptvariante früh. Deshalb zwei Stufen und kein Gesamturteil.</para>
    /// </summary>
    /// <exception cref="ArgumentException">Eine Stellung ist unbrauchbar, oder eine Seite kommt nicht vor.</exception>
    public static PositionCharacterLineResultDto RateLine(PositionCharacterLineRequest request, MaiaService maia)
    {
        if (request.Positions is not { Count: >= 2 and <= MaxLinePositions } given || given.Any(p => p is null)) throw new ArgumentException("Invalid positions.");
        var read = given.Select(p => (Fen: p.Fen!, Position: Read(p))).ToList();
        if (read.Select(p => FenFields.WhiteToMove(p.Fen)).Distinct().Count() < 2) throw new ArgumentException("Invalid positions.");
        List<double> white = [], black = [];
        foreach (var (fen, (lines, extra, legal)) in read)
        {
            if (Of(lines, legal, maia.Predict(fen, RateElo, RateElo), extra)!.ExpectedLoss is not { } loss) return new PositionCharacterLineResultDto();
            (FenFields.WhiteToMove(fen) ? white : black).Add(loss);
        }
        static PositionCharacterSideDto Side(List<double> v) => new() { ExpectedLoss = v.Average(), Level = LevelOf(v.Average()) };
        return new PositionCharacterLineResultDto { White = Side(white), Black = Side(black) };
    }

    private static (List<TacticHarvest.Cand> Lines, List<TacticHarvest.Cand> Extra, int Legal) Read(PositionCharacterRequest request)
    {
        if (request.Fen is not { Length: > 0 and <= 120 } fen || MaiaEncoding.Encode(fen) is not { } position)
            throw new ArgumentException("Invalid position.");
        if (request.Lines is not { Count: > 0 and <= AnalysisJobService.MaxMultiPv } given || request.Extra is { Count: > MaxMissing })
            throw new ArgumentException("Invalid lines.");
        var sign = FenFields.WhiteToMove(fen) ? 1 : -1;
        var seen = new HashSet<string>();
        TacticHarvest.Cand Line(PositionCharacterLineDto? l) =>
            l?.Uci is not { } uci || (l.Cp is null) == (l.Mate is null) || l.Cp == int.MinValue || l.Mate is 0 or int.MinValue
            || !position.Legal.Contains(uci) || !seen.Add(uci)
                ? throw new ArgumentException("Invalid lines.") : new TacticHarvest.Cand(uci, l.Cp * sign, l.Mate * sign, []);
        var lines = given.Select(Line).ToList();
        var extra = (request.Extra ?? []).Select(Line).ToList();
        return Of(lines, position.Legal.Count, null) is null ? throw new ArgumentException("Invalid lines.") : (lines, extra, position.Legal.Count);
    }
}
