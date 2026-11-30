using System.Text.Json.Nodes;
using RookHub.Api.Models;
using static RookHub.Api.Services.League.LeagueStandingsForecast;

namespace RookHub.Api.Services.League;

/// <summary>
/// Stellt die Eingaben der Endplatz-Prognose (<see cref="LeagueStandingsForecast"/>) aus dem Bestand einer Liga zusammen und
/// schreibt das Ergebnis als <c>standings</c> in die Liga-Ansicht (<c>LeagueViews.Json</c>, 1.062.0).
/// <list type="bullet">
/// <item>Ergebnis einer Begegnung: <c>LeagueMatches</c> (chess-results/Quelle); sonst je Brett das Ergebnis der Brettpaarung bzw. der
/// zugeordneten Vereinspartie (<paramref name="clubBoardScores"/>, Heimpunkte je <c>LeagueGames.Id</c>). Sind alle Bretter bekannt,
/// ist die Begegnung entschieden; sonst zählen die bekannten fest und die übrigen werden gewürfelt.</item>
/// <item>Offene Bretter: die Aufstellungs-Prognose (<paramref name="lineups"/>, je Mannschaft und Runde und Brett die Kandidaten aus
/// <see cref="LeagueModel.BoardProbs"/>); fehlt sie oder trägt das Brett zusammen unter <see cref="ThinLineup"/>, die Meldeliste nach
/// bisherigen Einsätzen der Mannschaft (meiste zuerst, dann Meldeplatz), Brett k ← k-ter.</item>
/// <item>Wertungszahl: die der Meldeliste (FIDE, sonst national — <see cref="RosterEntry.Elo"/>); ohne Zahl der Ersatzwert der Liga
/// (<see cref="ReplacementQuantile"/>-Quantil aller gemeldeten Zahlen, sonst <see cref="FallbackElo"/>).</item>
/// <item>Kampflos: bisherige Quote der Mannschaft in dieser Saison, zur Quote des ganzen Bestands hin geglättet
/// (<see cref="ForfeitPrior"/> Bretter Vorwissen).</item>
/// </list>
/// </summary>
public static class LeagueStandingsView
{
    public const double ThinLineup = 0.5;
    public const double ReplacementQuantile = 0.2;
    public const int FallbackElo = 1500;
    public const double ForfeitPrior = 16;
    /// <summary>Kandidaten unter diesem Anteil fallen weg (der Rest wird neu verteilt).</summary>
    public const double MinCandP = 0.01;

    /// <summary>Kandidaten je Brett (Index 0 = Brett 1) für eine Mannschaft in einer Runde.</summary>
    public static Cand[][] BoardCands(IReadOnlyList<FeatureRow> rows, double[,] bp, int boards)
    {
        var res = new Cand[boards][];
        var cols = bp.GetLength(1);
        for (var k = 0; k < boards; k++)
        {
            var list = new List<Cand>();
            if (k < cols)
                for (var i = 0; i < rows.Count; i++)
                    if (bp[i, k] >= MinCandP) list.Add(new Cand(rows[i].Elo, bp[i, k]));
            res[k] = list.ToArray();
        }
        return res;
    }

    /// <summary>Die Eingabe der Simulation für Liga <paramref name="tnr"/>.</summary>
    public static Input Inputs(LeagueWorld w, int tnr, IReadOnlyList<string> teams,
        IReadOnlyDictionary<(string Team, int Round), Cand[][]> lineups, IReadOnlyDictionary<int, double>? clubBoardScores,
        LeagueResultModel model)
    {
        var b = w.BoardsOf(tnr);
        var games = w.Games.Where(g => g.Tnr == tnr).ToList();
        var replacement = Replacement(w, tnr);
        int EloOr(int elo) => elo > 0 ? elo : replacement;

        // Meldeliste nach bisherigen Einsätzen (nur diese Liga, gespielte Runden)
        var fallback = new Dictionary<string, Cand[][]>(StringComparer.Ordinal);
        foreach (var team in teams)
        {
            var apps = new Dictionary<string, int>(StringComparer.Ordinal);
            foreach (var s in w.SchedOf(tnr, team))
                if (w.Real.Contains((tnr, s.Round, team)))
                    foreach (var p in w.LineupOf(tnr, s.Round, team).Keys) apps[p] = apps.GetValueOrDefault(p) + 1;
            var roster = w.Roster.TryGetValue((tnr, team), out var r) ? r : new List<RosterEntry>();
            var ranked = roster.Select((e, i) => (e, i)).OrderByDescending(x => apps.GetValueOrDefault(x.e.Pid)).ThenBy(x => x.i)
                .Take(b).OrderBy(x => x.i).Select(x => x.e).ToList();
            fallback[team] = Enumerable.Range(0, b)
                .Select(k => new[] { new Cand(k < ranked.Count ? EloOr(ranked[k].Elo) : replacement, 1) }).ToArray();
        }

        Cand[] CandsOf(string team, int round, int k)
        {
            if (lineups.TryGetValue((team, round), out var l) && k < l.Length && l[k].Sum(c => c.P) >= ThinLineup)
                return l[k].Select(c => c with { Elo = EloOr(c.Elo) }).ToArray();
            return fallback.TryGetValue(team, out var f) ? f[k] : [new Cand(replacement, 1)];
        }

        var fixtures = new List<Fixture>();
        foreach (var ((tn, rnd), ms) in w.Matches.OrderBy(x => x.Key.Item2))
        {
            if (tn != tnr) continue;
            foreach (var m in ms)
            {
                if (IsBye(m.Home) || IsBye(m.Away)) continue;
                if (m.HomePts is not null && m.AwayPts is not null)
                {
                    fixtures.Add(new Fixture(rnd, m.Home, m.Away, m.HomePts, m.AwayPts, []));
                    continue;
                }
                var mg = games.Where(g => g.Round == rnd && g.HomeTeam == m.Home && g.AwayTeam == m.Away)
                    .GroupBy(g => g.Board).ToDictionary(g => g.Key, g => g.OrderByDescending(x => x.HomeScore is not null).First());
                var boards = new List<Board>();
                for (var k = 0; k < b; k++)
                {
                    var homeWhite = k % 2 == 0;     // Heim hat an ungeraden Brettern Weiß (wie die Prognose)
                    if (mg.TryGetValue(k + 1, out var g))
                    {
                        homeWhite = g.HomeColor is null ? homeWhite : g.HomeColor != "s";
                        if (g.HomeScore is { } hs && g.AwayScore is { } aws)
                        {
                            boards.Add(new Board(hs, aws, homeWhite, [], []));
                            continue;
                        }
                        if (clubBoardScores?.TryGetValue(g.Id, out var cs) == true)
                        {
                            boards.Add(new Board(cs, 1 - cs, homeWhite, [], []));
                            continue;
                        }
                    }
                    boards.Add(new Board(null, null, homeWhite, CandsOf(m.Home, rnd, k), CandsOf(m.Away, rnd, k)));
                }
                if (boards.All(x => x.HomeScore is not null))
                    fixtures.Add(new Fixture(rnd, m.Home, m.Away, boards.Sum(x => x.HomeScore!.Value), boards.Sum(x => x.AwayScore!.Value), []));
                else
                    fixtures.Add(new Fixture(rnd, m.Home, m.Away, null, null, boards));
            }
        }
        return new Input(teams, fixtures, ForfeitRates(w, tnr, teams), model);
    }

    public static bool IsBye(string? team) => string.IsNullOrWhiteSpace(team) || team == "spielfrei";

    /// <summary>Ersatz-Wertungszahl der Liga: <see cref="ReplacementQuantile"/>-Quantil der gemeldeten Zahlen.</summary>
    internal static int Replacement(LeagueWorld w, int tnr)
    {
        var elos = w.Roster.Where(kv => kv.Key.Item1 == tnr).SelectMany(kv => kv.Value).Select(e => e.Elo).Where(e => e > 0)
            .OrderBy(e => e).ToList();
        return elos.Count == 0 ? FallbackElo : elos[(int)Math.Floor(ReplacementQuantile * (elos.Count - 1))];
    }

    /// <summary>Kampflos verlorene Bretter je Mannschaft (Saison dieser Liga), geglättet zur Quote des ganzen Bestands.</summary>
    internal static Dictionary<string, double> ForfeitRates(LeagueWorld w, int tnr, IReadOnlyList<string> teams)
    {
        long all = 0, lost = 0;
        foreach (var g in w.Games)
        {
            if (g.HomeScore is null || g.Forfeit == 2) continue;
            all += 2;
            if (g.Forfeit == 1) lost++;
        }
        var prior = all > 0 ? (double)lost / all : 0.01;
        var res = new Dictionary<string, double>(StringComparer.Ordinal);
        foreach (var team in teams)
        {
            int n = 0, f = 0;
            foreach (var g in w.Games)
            {
                if (g.Tnr != tnr || g.HomeScore is null || g.Forfeit == 2) continue;
                var home = g.HomeTeam == team;
                if (!home && g.AwayTeam != team) continue;
                n++;
                // kampflos verloren = eigene Seite ohne Punkt
                if (g.Forfeit == 1 && (home ? g.HomeScore : g.AwayScore) == 0) f++;
            }
            res[team] = (f + ForfeitPrior * prior) / (n + ForfeitPrior);
        }
        return res;
    }

    /// <summary>Der fertige Abschnitt <c>standings</c>: aktuelle Tabelle und — solange noch etwas offen ist — je Mannschaft die
    /// Prognose (<c>fc</c>). <c>after</c> = letzte Runde, bis zu der alles entschieden ist; <c>final</c> = nichts mehr offen.</summary>
    public static JsonObject Json(Input input, int runs, ulong seed)
    {
        var table = Table(input.Teams, input.Fixtures);
        var rounds = input.Fixtures.Select(f => f.Round).Distinct().OrderBy(r => r).ToList();
        var after = 0;
        foreach (var r in rounds)
        {
            if (input.Fixtures.Where(f => f.Round == r).All(Decided)) after = r; else break;
        }
        var final = input.Fixtures.All(Decided);
        var outlook = final ? null : Run(input, runs, seed).ToDictionary(o => o.Team, StringComparer.Ordinal);
        double R(double x, int d) => Math.Round(x, d, MidpointRounding.ToEven);
        // Mit Prognose nach Ø Endplatz, erwarteten BP, jetzigem Platz (Wunsch 2026-11-30); „rank“ bleibt der jetzige Platz
        var ordered = outlook is null ? table : ForecastOrder(table, outlook);
        var rows = new JsonArray(ordered.Select(r =>
        {
            var o = new JsonObject
            {
                ["team"] = r.Team, ["rank"] = r.Rank, ["played"] = r.Played, ["won"] = r.Won, ["drawn"] = r.Drawn, ["lost"] = r.Lost,
                ["mp"] = r.Mp, ["bp"] = r.Bp,
            };
            if (outlook?.GetValueOrDefault(r.Team) is { } fc)
                o["fc"] = new JsonObject
                {
                    ["dist"] = new JsonArray(fc.Dist.Select(p => (JsonNode)R(p, 3)).ToArray()),
                    ["exp"] = R(fc.Expected, 2), ["mode"] = fc.Mode, ["lo"] = fc.Lo, ["hi"] = fc.Hi,
                    ["mp"] = R(fc.Mp, 1), ["bp"] = R(fc.Bp, 1),
                };
            return (JsonNode)o;
        }).ToArray());
        return new JsonObject
        {
            ["after"] = after, ["final"] = final, ["runs"] = final ? 0 : runs, ["rows"] = rows,
            ["model"] = new JsonObject
            {
                ["adv"] = input.Model.WhiteAdvantage, ["a"] = input.Model.A, ["b"] = input.Model.B, ["c"] = input.Model.C,
                ["games"] = input.Model.Games,
            },
        };
    }
}
