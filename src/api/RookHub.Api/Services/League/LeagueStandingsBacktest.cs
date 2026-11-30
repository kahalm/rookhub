using System.Text.Json.Nodes;
using RookHub.Api.Models;

namespace RookHub.Api.Services.League;

/// <summary>
/// Backtest der Endplatz-Prognose (1.062.0): jede abgeschlossene Liga früherer Saisonen vom Stand nach Runde k aus simulieren
/// (Ergebnisse und Bretter späterer Runden dieser Liga entfernt, Ergebnis-Modell nur aus FRÜHEREN Saisonen kalibriert) und mit
/// der echten Endtabelle (MP, dann BP; Gleichstand = gleicher Platz) vergleichen. Je Runde k: mittlere Abweichung |Ø Platz −
/// Endplatz|, dieselbe für „Platz bleibt, wie er nach Runde k ist" (Basis), Brier über alle Plätze (Σ (p − 1)² je Mannschaft) und
/// Anteil „wahrscheinlichster Platz getroffen". Läuft ohne Datenbank auf einer <see cref="LeagueWorld"/> — der Test
/// <c>LeagueStandingsBacktestTests</c> lädt dafür einen Abzug (Umgebungsvariable <c>LEAGUE_DUMP_DIR</c>).
/// </summary>
public static class LeagueStandingsBacktest
{
    public sealed record Case(int Tnr, int Round, int Rounds, int Teams, double Mae, double MaeBase, double Brier, double ModeHit);

    public sealed record Summary(int Round, int Cases, int TeamsTotal, double Mae, double MaeBase, double Brier, double ModeHit);

    public static List<Case> Run(IReadOnlyList<LeagueTournament> ts, IReadOnlyList<LeagueRound> rounds, IReadOnlyList<LeagueMatch> matches,
        IReadOnlyList<LeagueGame> games, IReadOnlyList<LeaguePlayer> players, LeagueModels models, int runs = 5000,
        Action<string>? log = null)
    {
        var full = new LeagueWorld(ts, rounds, matches, games, players);
        var current = full.Seasons.Count > 0 ? full.Seasons[^1] : null;
        var cases = new List<Case>();
        foreach (var t in ts.Where(t => t.Stage == "Liga" && !t.Aborted && t.Season != current).OrderBy(t => t.Season).ThenBy(t => t.Tnr))
        {
            var ms = matches.Where(m => m.Tnr == t.Tnr && !LeagueStandingsView.IsBye(m.Home) && !LeagueStandingsView.IsBye(m.Away)).ToList();
            if (ms.Count == 0 || ms.Any(m => m.HomePts is null || m.AwayPts is null)) continue;
            var teams = ms.SelectMany(m => new[] { m.Home, m.Away }).Distinct().OrderBy(x => x, StringComparer.Ordinal).ToList();
            var final = LeagueStandingsForecast.Table(teams,
                ms.Select(m => new LeagueStandingsForecast.Fixture(m.Round, m.Home, m.Away, m.HomePts, m.AwayPts, []))).ToDictionary(r => r.Team, r => r.Rank);
            var rs = ms.Select(m => m.Round).Distinct().OrderBy(r => r).ToList();
            // Ergebnis-Modell nur aus früheren Saisonen (kein Blick in die Zukunft)
            var earlier = ts.Where(x => string.CompareOrdinal(x.Season, t.Season) < 0).Select(x => x.Tnr).ToHashSet();
            var model = LeagueResultModel.Calibrate(games.Where(g => earlier.Contains(g.Tnr)));
            foreach (var k in rs.Take(rs.Count - 1))
            {
                var ms2 = matches.Select(m => m.Tnr == t.Tnr && m.Round > k
                    ? new LeagueMatch { Id = m.Id, Tnr = m.Tnr, Round = m.Round, MatchNo = m.MatchNo, Home = m.Home, Away = m.Away, Date = m.Date, Time = m.Time, Venue = m.Venue }
                    : m).ToList();
                var gs2 = games.Where(g => g.Tnr != t.Tnr || g.Round <= k).ToList();
                var w = new LeagueWorld(ts, rounds, ms2, gs2, players);
                var view = new LeagueViewBuilder(w, models, new Dictionary<string, int>(), new Dictionary<string, List<LeagueOnlineAccount>>())
                {
                    ResultModel = model, StandingsRuns = runs,
                }.Build(t.Tnr, w.Games);
                if (view["standings"]?["rows"] is not JsonArray rows) continue;
                double mae = 0, maeBase = 0, brier = 0, hit = 0;
                var n = 0;
                foreach (var row in rows)
                {
                    var team = row!["team"]!.GetValue<string>();
                    if (!final.TryGetValue(team, out var actual) || row["fc"] is not JsonObject fc) continue;
                    var dist = fc["dist"]!.AsArray().Select(x => x!.GetValue<double>()).ToArray();
                    mae += Math.Abs(fc["exp"]!.GetValue<double>() - actual);
                    maeBase += Math.Abs(row["rank"]!.GetValue<int>() - actual);
                    for (var p = 0; p < dist.Length; p++) brier += Math.Pow(dist[p] - (p + 1 == actual ? 1 : 0), 2);
                    if (fc["mode"]!.GetValue<int>() == actual) hit++;
                    n++;
                }
                if (n == 0) continue;
                cases.Add(new Case(t.Tnr, k, rs.Count, n, mae / n, maeBase / n, brier / n, hit / n));
                log?.Invoke($"{t.Season} {t.Tnr} {t.League} {t.Grp} nach R{k}/{rs.Count}: MAE {mae / n:0.00} (Basis {maeBase / n:0.00}), Brier {brier / n:0.000}");
            }
        }
        return cases;
    }

    /// <summary>Mittel je Runde k (gewichtet nach Mannschaften).</summary>
    public static List<Summary> ByRound(IEnumerable<Case> cases) => cases.GroupBy(c => c.Round).OrderBy(g => g.Key).Select(g =>
    {
        var n = g.Sum(c => c.Teams);
        double W(Func<Case, double> f) => g.Sum(c => f(c) * c.Teams) / n;
        return new Summary(g.Key, g.Count(), n, W(c => c.Mae), W(c => c.MaeBase), W(c => c.Brier), W(c => c.ModeHit));
    }).ToList();
}
