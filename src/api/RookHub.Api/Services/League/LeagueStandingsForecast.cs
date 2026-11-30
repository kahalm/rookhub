namespace RookHub.Api.Services.League;

/// <summary>
/// Geschätzte Endplatzierung jeder Mannschaft (1.062.0, Wunsch 2026-11-30): Monte-Carlo über die offenen Begegnungen einer Liga.
/// Gespielte Begegnungen zählen fest; jedes offene Brett zieht je Seite einen Spieler aus der Aufstellungs-Prognose, prüft
/// „kampflos" mit der bisherigen Quote der Mannschaft und würfelt das Ergebnis aus <see cref="LeagueResultModel"/>. Tabelle wie
/// im Saisonbericht: Mannschaftspunkte 2/1/0, dann Brettpunkte — KEINE Feinwertung; echter Gleichstand nach MP+BP wird in jedem
/// Durchlauf zufällig getrennt (so verteilt sich der Platz gerecht auf die Gleichen).
/// <para>Reine Rechnung ohne Datenbank: <see cref="LeagueViewBuilder"/> stellt die Eingaben zusammen, Tests füttern sie direkt.
/// Einfädig (Server-CPU schonen); seedbar (gleicher Seed + gleiche Eingabe = gleiches Ergebnis).</para>
/// </summary>
public static class LeagueStandingsForecast
{
    /// <summary>Vorgabe der Durchläufe — Fehler eines Prozentwerts ≤ ±0,7 Punkte (95 %).</summary>
    public const int DefaultRuns = 20_000;

    /// <summary>Ein möglicher Spieler an einem Brett: Wertungszahl und Wahrscheinlichkeit.</summary>
    public readonly record struct Cand(int Elo, double P);

    /// <summary>Ein Brett einer Begegnung: festes Ergebnis (Heim-/Gastpunkte; „beide nicht angetreten“ = 0 : 0) oder offen mit den Kandidaten beider Seiten.</summary>
    public sealed record Board(double? HomeScore, double? AwayScore, bool HomeWhite, IReadOnlyList<Cand> Home, IReadOnlyList<Cand> Away);

    /// <summary>Eine Begegnung. Mit <paramref name="HomePts"/>/<paramref name="AwayPts"/> ist sie entschieden; sonst zählen die
    /// <paramref name="Boards"/> (feste Bretter fest, offene gewürfelt).</summary>
    public sealed record Fixture(int Round, string Home, string Away, double? HomePts, double? AwayPts, IReadOnlyList<Board> Boards);

    public sealed record Input(IReadOnlyList<string> Teams, IReadOnlyList<Fixture> Fixtures,
        IReadOnlyDictionary<string, double> ForfeitRate, LeagueResultModel Model);

    /// <summary>Aktueller Stand einer Mannschaft (nur entschiedene Begegnungen).</summary>
    public sealed record Row(string Team, int Rank, int Played, int Won, int Drawn, int Lost, int Mp, double Bp);

    /// <summary>Prognose einer Mannschaft: Wahrscheinlichkeit je Platz (Index 0 = 1. Platz), Erwartungswert, wahrscheinlichster
    /// Platz, Bereich (10.–90. Perzentil), Ø Mannschafts- und Brettpunkte am Ende.</summary>
    public sealed record Outlook(string Team, double[] Dist, double Expected, int Mode, int Lo, int Hi, double Mp, double Bp);

    public static bool Decided(Fixture f) => f.HomePts is not null && f.AwayPts is not null;

    /// <summary>Tabelle aus den entschiedenen Begegnungen — gleiche MP+BP = gleicher Platz, sonst nach Name.</summary>
    public static List<Row> Table(IReadOnlyList<string> teams, IEnumerable<Fixture> fixtures)
    {
        var acc = teams.ToDictionary(t => t, _ => (P: 0, W: 0, D: 0, L: 0, Bp: 0.0), StringComparer.Ordinal);
        foreach (var f in fixtures.Where(Decided))
        {
            if (!acc.ContainsKey(f.Home) || !acc.ContainsKey(f.Away)) continue;
            void Add(string t, double mine, double theirs)
            {
                var r = acc[t];
                acc[t] = (r.P + 1, r.W + (mine > theirs ? 1 : 0), r.D + (mine == theirs ? 1 : 0), r.L + (mine < theirs ? 1 : 0), r.Bp + mine);
            }
            Add(f.Home, f.HomePts!.Value, f.AwayPts!.Value);
            Add(f.Away, f.AwayPts!.Value, f.HomePts!.Value);
        }
        var ordered = acc.Select(kv => (Team: kv.Key, kv.Value.P, kv.Value.W, kv.Value.D, kv.Value.L, Mp: 2 * kv.Value.W + kv.Value.D, kv.Value.Bp))
            .OrderByDescending(r => r.Mp).ThenByDescending(r => r.Bp).ThenBy(r => r.Team, StringComparer.Ordinal).ToList();
        var rows = new List<Row>();
        for (var i = 0; i < ordered.Count; i++)
        {
            var r = ordered[i];
            var rank = i > 0 && ordered[i - 1].Mp == r.Mp && ordered[i - 1].Bp == r.Bp ? rows[i - 1].Rank : i + 1;
            rows.Add(new Row(r.Team, rank, r.P, r.W, r.D, r.L, r.Mp, r.Bp));
        }
        return rows;
    }

    /// <summary>Reihenfolge der Tabelle MIT Prognose (Wunsch 2026-11-30): Ø Endplatz ↑, bei Gleichstand erwartete Brettpunkte am
    /// Saisonende ↓, dann der jetzige Platz (Reihenfolge von <paramref name="table"/>). Verglichen wird auf den ausgelieferten
    /// Stellen (Ø 2, BP 1 Nachkommastelle) — wie das Frontend (<c>sortByForecast</c>). Zeilen ohne Prognose ans Ende. Der Platz
    /// (<see cref="Row.Rank"/>) bleibt der jetzige.</summary>
    public static List<Row> ForecastOrder(IReadOnlyList<Row> table, IReadOnlyDictionary<string, Outlook> outlook) =>
        table.Select((r, i) => (r, i, o: outlook.GetValueOrDefault(r.Team)))
            .OrderBy(x => x.o is null)
            .ThenBy(x => x.o is null ? 0 : Math.Round(x.o.Expected, 2, MidpointRounding.ToEven))
            .ThenByDescending(x => x.o is null ? 0 : Math.Round(x.o.Bp, 1, MidpointRounding.ToEven))
            .ThenBy(x => x.i)
            .Select(x => x.r).ToList();

    // ── Simulation ────────────────────────────────────────────────────────────────────────────

    /// <summary>Vorbereitetes offenes Brett: kumulierte Kandidaten je Seite + (Heimsieg, Remis) je Paar.</summary>
    private sealed class OpenBoard
    {
        public double[] HomeCum = [], AwayCum = [];
        public double[] Win = [], Draw = [];
        public int AwayN;
        public double HomeForfeit, AwayForfeit;
    }

    private sealed class OpenFixture
    {
        public int Home, Away;
        public double FixedHome, FixedAway;
        public OpenBoard[] Boards = [];
    }

    private static double[] Cum(IReadOnlyList<Cand> c)
    {
        var sum = c.Sum(x => Math.Max(0, x.P));
        var cum = new double[c.Count];
        var run = 0.0;
        for (var i = 0; i < c.Count; i++)
        {
            run += sum > 0 ? Math.Max(0, c[i].P) / sum : 1.0 / c.Count;
            cum[i] = run;
        }
        if (cum.Length > 0) cum[^1] = 1.0;
        return cum;
    }

    private static int Pick(double[] cum, double u)
    {
        for (var i = 0; i < cum.Length - 1; i++) if (u < cum[i]) return i;
        return cum.Length - 1;
    }

    /// <summary>Die Simulation. <paramref name="seed"/> macht sie wiederholbar; die Reihenfolge der Ausgabe = <see cref="Input.Teams"/>.</summary>
    public static List<Outlook> Run(Input input, int runs = DefaultRuns, ulong seed = 1)
    {
        var teams = input.Teams;
        var n = teams.Count;
        var idx = new Dictionary<string, int>(StringComparer.Ordinal);
        for (var i = 0; i < n; i++) idx[teams[i]] = i;
        var baseMp = new int[n];
        var baseBp = new double[n];
        var open = new List<OpenFixture>();
        foreach (var f in input.Fixtures)
        {
            if (!idx.TryGetValue(f.Home, out var h) || !idx.TryGetValue(f.Away, out var a)) continue;
            if (Decided(f))
            {
                AddResult(baseMp, baseBp, h, a, f.HomePts!.Value, f.AwayPts!.Value);
                continue;
            }
            var of = new OpenFixture { Home = h, Away = a };
            var boards = new List<OpenBoard>();
            foreach (var b in f.Boards)
            {
                if (b.HomeScore is { } hs) { of.FixedHome += hs; of.FixedAway += b.AwayScore ?? 1 - hs; continue; }
                var home = b.Home.Count > 0 ? b.Home : [new Cand(0, 1)];
                var away = b.Away.Count > 0 ? b.Away : [new Cand(0, 1)];
                var ob = new OpenBoard
                {
                    HomeCum = Cum(home), AwayCum = Cum(away), AwayN = away.Count,
                    Win = new double[home.Count * away.Count], Draw = new double[home.Count * away.Count],
                    HomeForfeit = input.ForfeitRate.GetValueOrDefault(f.Home), AwayForfeit = input.ForfeitRate.GetValueOrDefault(f.Away),
                };
                for (var i = 0; i < home.Count; i++)
                    for (var j = 0; j < away.Count; j++)
                    {
                        var (w, d) = b.HomeWhite ? input.Model.Probs(home[i].Elo, away[j].Elo) : input.Model.Probs(away[j].Elo, home[i].Elo);
                        // Kandidaten liefern die Wahrscheinlichkeit aus Sicht Weiß — für Heim mit Schwarz umdrehen
                        ob.Win[i * away.Count + j] = b.HomeWhite ? w : Math.Max(0, 1 - w - d);
                        ob.Draw[i * away.Count + j] = d;
                    }
                boards.Add(ob);
            }
            of.Boards = boards.ToArray();
            open.Add(of);
        }

        var rng = new XorShift(seed);
        var placeCount = new long[n, n];
        var sumMp = new double[n];
        var sumBp = new double[n];
        var mp = new int[n];
        var bp = new double[n];
        var tie = new double[n];
        var order = new int[n];
        for (var run = 0; run < runs; run++)
        {
            Array.Copy(baseMp, mp, n);
            Array.Copy(baseBp, bp, n);
            foreach (var of in open)
            {
                double hs = of.FixedHome, aws = of.FixedAway;
                foreach (var b in of.Boards)
                {
                    var hf = b.HomeForfeit > 0 && rng.Next() < b.HomeForfeit;
                    var af = b.AwayForfeit > 0 && rng.Next() < b.AwayForfeit;
                    if (hf || af)
                    {
                        // beide nicht da: 0 : 0
                        if (!hf) hs += 1;
                        if (!af) aws += 1;
                        continue;
                    }
                    var k = Pick(b.HomeCum, rng.Next()) * b.AwayN + Pick(b.AwayCum, rng.Next());
                    var u = rng.Next();
                    if (u < b.Win[k]) hs += 1;
                    else if (u < b.Win[k] + b.Draw[k]) { hs += 0.5; aws += 0.5; }
                    else aws += 1;
                }
                AddResult(mp, bp, of.Home, of.Away, hs, aws);
            }
            for (var i = 0; i < n; i++) { order[i] = i; tie[i] = rng.Next(); }
            // Einfügen sortiert (n ≤ ~14): MP ↓, BP ↓, Zufall
            for (var i = 1; i < n; i++)
            {
                var x = order[i];
                var j = i - 1;
                while (j >= 0 && Before(x, order[j], mp, bp, tie)) { order[j + 1] = order[j]; j--; }
                order[j + 1] = x;
            }
            for (var p = 0; p < n; p++) placeCount[order[p], p]++;
            for (var i = 0; i < n; i++) { sumMp[i] += mp[i]; sumBp[i] += bp[i]; }
        }

        var result = new List<Outlook>(n);
        for (var i = 0; i < n; i++)
        {
            var dist = new double[n];
            double exp = 0;
            int mode = 0;
            for (var p = 0; p < n; p++)
            {
                dist[p] = runs > 0 ? (double)placeCount[i, p] / runs : 0;
                exp += (p + 1) * dist[p];
                if (dist[p] > dist[mode]) mode = p;
            }
            result.Add(new Outlook(teams[i], dist, exp, mode + 1, Quantile(dist, 0.1), Quantile(dist, 0.9),
                runs > 0 ? sumMp[i] / runs : 0, runs > 0 ? sumBp[i] / runs : 0));
        }
        return result;
    }

    private static bool Before(int a, int b, int[] mp, double[] bp, double[] tie) =>
        mp[a] != mp[b] ? mp[a] > mp[b] : bp[a] != bp[b] ? bp[a] > bp[b] : tie[a] < tie[b];

    /// <summary>Kleinster Platz, bis zu dem die Summe die Schwelle erreicht (1-basiert).</summary>
    private static int Quantile(double[] dist, double q)
    {
        var run = 0.0;
        for (var p = 0; p < dist.Length; p++)
        {
            run += dist[p];
            if (run >= q - 1e-9) return p + 1;
        }
        return dist.Length;
    }

    private static void AddResult(int[] mp, double[] bp, int h, int a, double hs, double aws)
    {
        bp[h] += hs;
        bp[a] += aws;
        if (hs > aws) mp[h] += 2;
        else if (hs < aws) mp[a] += 2;
        else { mp[h] += 1; mp[a] += 1; }
    }

    /// <summary>xorshift64* — schnell und auf jeder Plattform gleich (System.Random mit Seed ist es nicht über alle Fassungen).</summary>
    private sealed class XorShift(ulong seed)
    {
        private ulong _s = seed == 0 ? 0x9E3779B97F4A7C15UL : seed * 0x9E3779B97F4A7C15UL | 1;

        /// <summary>Gleichverteilt in [0, 1).</summary>
        public double Next()
        {
            _s ^= _s >> 12;
            _s ^= _s << 25;
            _s ^= _s >> 27;
            return ((_s * 2685821657736338717UL) >> 11) * (1.0 / (1UL << 53));
        }
    }
}
