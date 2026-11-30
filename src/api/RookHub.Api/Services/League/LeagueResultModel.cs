using RookHub.Api.Models;

namespace RookHub.Api.Services.League;

/// <summary>
/// Ergebnis EINES Bretts aus den Wertungszahlen (Endplatz-Prognose, 1.062.0): Erwartung nach Elo mit einem kleinen Weißvorteil,
/// Remisquote abhängig vom Niveau (Ø der beiden Zahlen) und vom Abstand — kalibriert aus den Ligapartien des Bestands (alle Regionen,
/// alle Saisonen, nur gespielte Bretter mit beiden Zahlen).
/// <para>Remis: <c>logit(D) = A + B·(Ø − 2000)/400 + C·|Δ|/400</c> (logistische Regression, Newton). Weißvorteil <c>W</c> in
/// Elo-Punkten: so gewählt, dass die Summe der Erwartungen <c>1/(1+10^(−(Δ+W)/400))</c> die tatsächlich von Weiß geholten Punkte
/// trifft. Sieg/Niederlage aus Erwartung E und Remis D: <c>pSieg = E − D/2</c>, <c>pNiederlage = 1 − E − D/2</c> (D wird so gekappt,
/// dass beide ≥ 0 bleiben). Ohne genug Partien gelten die Vorgaben (<see cref="Default"/>, Prod-Stand 2026-11-30).</para>
/// </summary>
public sealed record LeagueResultModel(double WhiteAdvantage, double A, double B, double C, int Games)
{
    /// <summary>Prod 2026-11-30: 16 701 Ligapartien mit beiden Zahlen, Remis 34,4 %, Weiß 52,7 % (siehe Doku).</summary>
    public static readonly LeagueResultModel Default = new(21.7, -0.131, 0.290, -1.393, 0);

    /// <summary>Darunter wird nicht kalibriert (Vorgabe).</summary>
    public const int MinGames = 500;

    /// <summary>Abstand für die Erwartung höchstens ±800 (FIDE kappt bei 400 — hier nur gegen Ausreißer).</summary>
    private const double MaxDiff = 800;

    public static double Expected(double diff) => 1.0 / (1.0 + Math.Pow(10, -Math.Clamp(diff, -MaxDiff, MaxDiff) / 400.0));

    /// <summary>Remiswahrscheinlichkeit für zwei Wertungszahlen.</summary>
    public double Draw(double white, double black)
    {
        var z = A + B * ((white + black) / 2 - 2000) / 400 + C * Math.Abs(white - black) / 400;
        return 1.0 / (1.0 + Math.Exp(-z));
    }

    /// <summary>(Weiß gewinnt, Remis) — der Rest ist der Sieg von Schwarz.</summary>
    public (double Win, double Draw) Probs(double white, double black)
    {
        var e = Expected(white - black + WhiteAdvantage);
        var d = Math.Min(Draw(white, black), 2 * Math.Min(e, 1 - e));
        return (Math.Max(0, e - d / 2), d);
    }

    /// <summary>Ein gespieltes Brett: Zahl Weiß, Zahl Schwarz, Punkte Weiß (1, ½, 0).</summary>
    public readonly record struct Sample(int White, int Black, double Score);

    /// <summary>Die Bretter des Bestands, die in die Kalibrierung gehen: gespielt (nicht kampflos), beide Zahlen &gt; 0, Ergebnis.</summary>
    public static IEnumerable<Sample> SamplesOf(IEnumerable<LeagueGame> games)
    {
        foreach (var g in games)
        {
            if (g.Forfeit != 0 || g.HomeScore is not { } hs || g.HomeElo is not > 0 || g.AwayElo is not > 0) continue;
            if (hs is not (0 or 0.5 or 1)) continue;
            yield return g.HomeColor == "s"
                ? new Sample(g.AwayElo!.Value, g.HomeElo!.Value, 1 - hs)
                : new Sample(g.HomeElo!.Value, g.AwayElo!.Value, hs);
        }
    }

    public static LeagueResultModel Calibrate(IEnumerable<LeagueGame> games) => Calibrate(SamplesOf(games).ToList());

    public static LeagueResultModel Calibrate(IReadOnlyList<Sample> s)
    {
        if (s.Count < MinGames) return Default;
        // Weißvorteil: Bisektion auf Σ E(Δ + W) = Σ Punkte Weiß
        var target = s.Sum(x => x.Score);
        double lo = -300, hi = 300;
        for (var i = 0; i < 50; i++)
        {
            var mid = (lo + hi) / 2;
            var sum = 0.0;
            foreach (var x in s) sum += Expected(x.White - x.Black + mid);
            if (sum < target) lo = mid; else hi = mid;
        }
        var adv = (lo + hi) / 2;
        // Remis: logistische Regression mit drei Gewichten (Newton, wenig Regularisierung gegen Entartung)
        var w = new[] { Default.A, Default.B, Default.C };
        for (var iter = 0; iter < 30; iter++)
        {
            var g = new double[3];
            var h = new double[3, 3];
            foreach (var x in s)
            {
                var f = new[] { 1.0, ((x.White + x.Black) / 2.0 - 2000) / 400, Math.Abs(x.White - x.Black) / 400.0 };
                var z = w[0] * f[0] + w[1] * f[1] + w[2] * f[2];
                var p = 1.0 / (1.0 + Math.Exp(-z));
                var y = x.Score == 0.5 ? 1.0 : 0.0;
                for (var a = 0; a < 3; a++)
                {
                    g[a] += (p - y) * f[a];
                    for (var b = 0; b < 3; b++) h[a, b] += p * (1 - p) * f[a] * f[b];
                }
            }
            for (var a = 0; a < 3; a++) { g[a] += 1e-3 * w[a]; h[a, a] += 1e-3; }
            var step = Solve3(h, g);
            if (step is null) break;
            var max = 0.0;
            for (var a = 0; a < 3; a++) { w[a] -= step[a]; max = Math.Max(max, Math.Abs(step[a])); }
            if (max < 1e-7) break;
        }
        if (w.Any(v => double.IsNaN(v) || double.IsInfinity(v))) return Default with { WhiteAdvantage = adv, Games = s.Count };
        return new LeagueResultModel(Math.Round(adv, 2), Math.Round(w[0], 4), Math.Round(w[1], 4), Math.Round(w[2], 4), s.Count);
    }

    /// <summary>3×3-Gleichungssystem (Cramer) — <c>null</c>, wenn singulär.</summary>
    private static double[]? Solve3(double[,] m, double[] v)
    {
        double Det(double[,] x) =>
            x[0, 0] * (x[1, 1] * x[2, 2] - x[1, 2] * x[2, 1]) - x[0, 1] * (x[1, 0] * x[2, 2] - x[1, 2] * x[2, 0])
            + x[0, 2] * (x[1, 0] * x[2, 1] - x[1, 1] * x[2, 0]);
        var d = Det(m);
        if (Math.Abs(d) < 1e-12) return null;
        var r = new double[3];
        for (var c = 0; c < 3; c++)
        {
            var mc = (double[,])m.Clone();
            for (var i = 0; i < 3; i++) mc[i, c] = v[i];
            r[c] = Det(mc) / d;
        }
        return r;
    }
}
