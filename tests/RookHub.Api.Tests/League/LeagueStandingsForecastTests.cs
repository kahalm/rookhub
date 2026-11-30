using System.Diagnostics;
using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.League;
using Xunit.Abstractions;
using static RookHub.Api.Services.League.LeagueStandingsForecast;

namespace RookHub.Api.Tests.League;

/// <summary>Endplatz-Prognose (1.062.0): Simulation, Kalibrierung des Brett-Modells, Einbau in die Liga-Ansicht und Speicherung.</summary>
public class LeagueStandingsForecastTests(ITestOutputHelper output)
{
    private static readonly LeagueResultModel Model = LeagueResultModel.Default;

    private static Board OpenBoard(int homeElo, int awayElo, bool homeWhite = true) =>
        new(null, null, homeWhite, [new Cand(homeElo, 1)], [new Cand(awayElo, 1)]);

    /// <summary>Doppelrunde jeder gegen jeden; Bretter offen mit festen Zahlen je Mannschaft.</summary>
    private static Input RoundRobin(IReadOnlyDictionary<string, int> elo, int boards = 4, IReadOnlyDictionary<string, double>? forfeit = null)
    {
        var teams = elo.Keys.OrderBy(x => x, StringComparer.Ordinal).ToList();
        var fx = new List<Fixture>();
        var r = 1;
        foreach (var h in teams)
            foreach (var a in teams.Where(a => a != h))
                fx.Add(new Fixture(r++, h, a, null, null,
                    Enumerable.Range(0, boards).Select(k => OpenBoard(elo[h], elo[a], k % 2 == 0)).ToList()));
        return new Input(teams, fx, forfeit ?? new Dictionary<string, double>(), Model);
    }

    [Fact]
    public void Run_SameSeed_SameResult_OtherSeedSlightlyDifferent()
    {
        var input = RoundRobin(new Dictionary<string, int> { ["A"] = 2000, ["B"] = 1950, ["C"] = 1900, ["D"] = 1850 });
        var a = Run(input, 4000, 7);
        var b = Run(input, 4000, 7);
        var c = Run(input, 4000, 8);
        Assert.Equal(a.Select(x => x.Dist), b.Select(x => x.Dist));
        Assert.NotEqual(a.Select(x => x.Dist), c.Select(x => x.Dist));
        Assert.All(a, o => Assert.Equal(1.0, o.Dist.Sum(), 6));
        // jede Platzzahl wird genau einmal je Durchlauf vergeben
        for (var p = 0; p < 4; p++) Assert.Equal(1.0, a.Sum(o => o.Dist[p]), 6);
    }

    [Fact]
    public void Run_ClearFavourite_IsAlmostSurelyFirst()
    {
        var res = Run(RoundRobin(new Dictionary<string, int> { ["A"] = 2500, ["B"] = 1700, ["C"] = 1650, ["D"] = 1600 }), 5000, 1);
        var a = res.Single(o => o.Team == "A");
        Assert.True(a.Dist[0] > 0.99, $"A erster: {a.Dist[0]}");
        Assert.Equal(1, a.Mode);
        Assert.Equal(1, a.Lo);
        Assert.Equal(1, a.Hi);
        Assert.InRange(a.Mp, 11.5, 12.0);                        // 6 Kämpfe, fast alle gewonnen
        // die drei Schwachen liegen in der Erwartung in ihrer Reihenfolge
        Assert.True(res.Single(o => o.Team == "B").Expected < res.Single(o => o.Team == "D").Expected);
    }

    [Fact]
    public void Run_EverythingDecided_PlaceIsCertain_TiesSplitEvenly()
    {
        var fx = new List<Fixture>
        {
            new(1, "A", "B", 3, 1, []), new(1, "C", "D", 2, 2, []),
            new(2, "A", "C", 2.5, 1.5, []), new(2, "B", "D", 2, 2, []),
        };
        var input = new Input(["A", "B", "C", "D"], fx, new Dictionary<string, double>(), Model);
        var res = Run(input, 2000, 3).ToDictionary(o => o.Team);
        Assert.Equal(1.0, res["A"].Dist[0]);
        // C: 1 MP, 3,5 BP; D: 2 MP, 4 BP → D vor C; B: 1 MP, 3 BP
        Assert.Equal(1.0, res["D"].Dist[1]);
        Assert.Equal(1.0, res["C"].Dist[2]);
        Assert.Equal(1.0, res["B"].Dist[3]);

        // Echter Gleichstand nach MP+BP: zufällig getrennt, je etwa die Hälfte
        var tie = new Input(["X", "Y"], [new Fixture(1, "X", "Y", 2, 2, [])], new Dictionary<string, double>(), Model);
        var t = Run(tie, 10_000, 5);
        Assert.InRange(t[0].Dist[0], 0.47, 0.53);
        var table = Table(tie.Teams, tie.Fixtures);
        Assert.Equal(1, table[0].Rank);
        Assert.Equal(1, table[1].Rank);                         // gleicher Platz in der Tabelle
    }

    [Fact]
    public void Run_ForfeitingTeam_LosesBoards()
    {
        var elo = new Dictionary<string, int> { ["A"] = 2000, ["B"] = 2000 };
        var even = Run(RoundRobin(elo), 4000, 2).Single(o => o.Team == "A");
        var bad = Run(RoundRobin(elo, forfeit: new Dictionary<string, double> { ["A"] = 0.5 }), 4000, 2).Single(o => o.Team == "A");
        Assert.InRange(even.Bp, 3.6, 4.4);
        Assert.True(bad.Bp < 2.5, $"BP mit halb kampflos: {bad.Bp}");
    }

    [Fact]
    public void Run_KnownBoardsOfAnOpenMatch_CountFixed()
    {
        // 3 von 4 Brettern für A entschieden, eines offen: A gewinnt sicher (mind. 3 : 1)
        var boards = new List<Board> { new(1, 0, true, [], []), new(1, 0, false, [], []), new(1, 0, true, [], []), OpenBoard(1500, 2500, false) };
        var input = new Input(["A", "B"], [new Fixture(1, "A", "B", null, null, boards)], new Dictionary<string, double>(), Model);
        var a = Run(input, 2000, 1).Single(o => o.Team == "A");
        Assert.Equal(1.0, a.Dist[0]);
        Assert.InRange(a.Bp, 3.0, 3.2);
    }

    [Fact]
    public void ResultModel_ProbsAreConsistent()
    {
        var (w, d) = Model.Probs(2000, 2000);
        Assert.True(w > 0 && d > 0 && w + d < 1);
        Assert.True(w > 1 - w - d);                              // Weißvorteil
        Assert.True(Model.Draw(2400, 2400) > Model.Draw(1600, 1600));   // höheres Niveau: mehr Remis
        Assert.True(Model.Draw(2000, 2000) > Model.Draw(2200, 1800));   // großer Abstand: weniger Remis
        var (w2, d2) = Model.Probs(2800, 1200);
        Assert.True(w2 > 0.95 && w2 + d2 <= 1.0000001);
    }

    /// <summary>Kalibrierung: aus Partien, die nach bekannten Werten gewürfelt sind, kommen diese Werte zurück.</summary>
    [Fact]
    public void Calibrate_RecoversKnownParameters()
    {
        var truth = new LeagueResultModel(35, -0.2, 0.4, -1.5, 0);
        var rnd = new Random(11);
        var s = new List<LeagueResultModel.Sample>();
        for (var i = 0; i < 40_000; i++)
        {
            var wElo = rnd.Next(1400, 2500);
            var bElo = wElo + rnd.Next(-400, 401);
            var (pw, pd) = truth.Probs(wElo, bElo);
            var u = rnd.NextDouble();
            s.Add(new LeagueResultModel.Sample(wElo, bElo, u < pw ? 1 : u < pw + pd ? 0.5 : 0));
        }
        var m = LeagueResultModel.Calibrate(s);
        Assert.InRange(m.WhiteAdvantage, 25, 45);
        Assert.InRange(m.A, -0.3, -0.1);
        Assert.InRange(m.B, 0.3, 0.5);
        Assert.InRange(m.C, -1.7, -1.3);
        Assert.Equal(40_000, m.Games);
        // zu wenige Partien → Vorgabe
        Assert.Equal(LeagueResultModel.Default, LeagueResultModel.Calibrate(s.Take(10).ToList()));
    }

    [Fact]
    public void SamplesOf_SkipsForfeitsAndMissingElo_TurnsColours()
    {
        var games = new List<LeagueGame>
        {
            new() { HomeElo = 2000, AwayElo = 1900, HomeScore = 1, AwayScore = 0, HomeColor = "w" },
            new() { HomeElo = 2000, AwayElo = 1900, HomeScore = 1, AwayScore = 0, HomeColor = "s" },
            new() { HomeElo = 2000, AwayElo = 1900, HomeScore = 1, AwayScore = 0, Forfeit = 1 },
            new() { HomeElo = null, AwayElo = 1900, HomeScore = 1, AwayScore = 0 },
        };
        var s = LeagueResultModel.SamplesOf(games).ToList();
        Assert.Equal(2, s.Count);
        Assert.Equal(new LeagueResultModel.Sample(2000, 1900, 1), s[0]);
        Assert.Equal(new LeagueResultModel.Sample(1900, 2000, 0), s[1]);   // Heim mit Schwarz gewann: Weiß (Gast) 0
    }

    [Fact]
    public void ForecastOrder_ByExpectedPlace_ThenExpectedBp_ThenCurrentPlace_KeepsRank()
    {
        static Row R(string t, int rank, int mp, double bp) => new(t, rank, 5, 0, 0, 0, mp, bp);
        static Outlook O(string t, double exp, double bp) => new(t, [], exp, 1, 1, 1, 0, bp);
        // Beispiel Prod (Liga 1479342): Schwaz führt jetzt, Jenbach 1 hat den besten Ø
        var table = new List<Row> { R("Schwaz", 1, 8, 14), R("SOG", 2, 8, 13), R("Jenbach 1", 3, 7, 13), R("X", 4, 6, 12), R("Y", 4, 6, 12) };
        var outlook = new[]
        {
            O("Schwaz", 2.6, 25), O("SOG", 2.0, 24), O("Jenbach 1", 1.9, 26),
            O("X", 4.004, 20), O("Y", 4.0, 20),   // gleicher Ø (auf 2 Stellen) + gleiche BP → jetziger Platz/Tabellenfolge
        }.ToDictionary(o => o.Team);
        var order = ForecastOrder(table, outlook);
        Assert.Equal(new[] { "Jenbach 1", "SOG", "Schwaz", "X", "Y" }, order.Select(r => r.Team));
        Assert.Equal(new[] { 3, 2, 1, 4, 4 }, order.Select(r => r.Rank));   // Platz bleibt der jetzige

        // gleicher Ø → mehr erwartete BP zuerst, auch gegen den jetzigen Platz
        outlook["X"] = O("X", 4.0, 19.5);
        outlook["Y"] = O("Y", 4.0, 21);
        Assert.Equal(new[] { "Y", "X" }, ForecastOrder(table, outlook).Skip(3).Select(r => r.Team));

        // ohne Prognose für eine Zeile: ans Ende, in Tabellenfolge
        outlook.Remove("SOG");
        Assert.Equal("SOG", ForecastOrder(table, outlook)[^1].Team);
    }

    // ── Einbau in die Liga-Ansicht ────────────────────────────────────────────────────────────

    private static LeagueViewBuilder Builder(LeagueWorld w, IReadOnlyDictionary<int, double>? club = null) =>
        new(w, LeagueModel.FromEmbedded(), new Dictionary<string, int>(), new Dictionary<string, List<LeagueOnlineAccount>>())
        {
            ResultModel = Model, ClubBoardScores = club, StandingsRuns = 3000,
        };

    [Fact]
    public void View_OpenSeason_HasTableAndForecastPerTeam()
    {
        var w = LeagueEngineTests.TinyWorld();
        var st = Builder(w).Build(1, w.Games)["standings"]!;
        Assert.False(st["final"]!.GetValue<bool>());
        Assert.Equal(1, st["after"]!.GetValue<int>());
        var rows = st["rows"]!.AsArray();
        // „rank“ = jetziger Platz: C 2 MP, A/B 1 MP, D 0 (A = B nach MP+BP)
        var rank = rows.ToDictionary(r => r!["team"]!.GetValue<string>(), r => r!["rank"]!.GetValue<int>());
        Assert.Equal(new Dictionary<string, int> { ["C"] = 1, ["A"] = 2, ["B"] = 2, ["D"] = 4 }, rank);
        // Reihenfolge mit Prognose: Ø Endplatz ↑, dann erwartete BP ↓
        var keys = rows.Select(r => (Exp: r!["fc"]!["exp"]!.GetValue<double>(), Bp: r!["fc"]!["bp"]!.GetValue<double>())).ToList();
        for (var i = 1; i < keys.Count; i++)
            Assert.True(keys[i - 1].Exp < keys[i].Exp || (keys[i - 1].Exp == keys[i].Exp && keys[i - 1].Bp >= keys[i].Bp),
                $"Zeile {i}: {keys[i - 1]} vor {keys[i]}");
        foreach (var r in rows)
        {
            var fc = r!["fc"]!;
            var dist = fc["dist"]!.AsArray().Select(x => x!.GetValue<double>()).ToList();
            Assert.Equal(4, dist.Count);
            Assert.Equal(1.0, dist.Sum(), 2);
            Assert.InRange(fc["lo"]!.GetValue<int>(), 1, fc["hi"]!.GetValue<int>());
        }
        // gleiche Daten → gleiche Zahlen (Seed = Turniernummer)
        Assert.Equal(st.ToJsonString(), Builder(w).Build(1, w.Games)["standings"]!.ToJsonString());
    }

    [Fact]
    public void View_AllRoundsPlayed_IsFinal_WithoutForecast()
    {
        var w = LeagueEngineTests.TinyWorld(round2Played: true);
        // Runde 3 per Mannschaftsergebnis nachtragen
        var full = new LeagueWorld(w.T.Values, w.RDate.Select(kv => new LeagueRound { Tnr = kv.Key.Item1, Round = kv.Key.Item2, Date = kv.Value }),
            w.Matches.Values.SelectMany(x => x).Select(m => m.Round == 3 ? Clone(m, 1.5, 0.5) : m), w.Games,
            Array.Empty<LeaguePlayer>());
        var st = Builder(full).Build(1, full.Games)["standings"]!;
        Assert.True(st["final"]!.GetValue<bool>());
        Assert.Equal(3, st["after"]!.GetValue<int>());
        Assert.All(st["rows"]!.AsArray(), r => Assert.Null(r!["fc"]));
    }

    private static LeagueMatch Clone(LeagueMatch m, double h, double a) =>
        new() { Id = m.Id, Tnr = m.Tnr, Round = m.Round, Home = m.Home, Away = m.Away, HomePts = h, AwayPts = a };

    [Fact]
    public void Inputs_ClubGameScores_DecideBoardsWithoutResult()
    {
        var w = LeagueEngineTests.TinyWorld();
        // Runde 2, B – C: beide Bretter über Vereinspartien bekannt (Heim gewinnt beide)
        var ids = w.Games.Where(g => g.Round == 2 && g.HomeTeam == "B").Select(g => g.Id).ToList();
        var club = ids.ToDictionary(id => id, _ => 1.0);
        var input = LeagueStandingsView.Inputs(w, 1, ["A", "B", "C", "D"], new Dictionary<(string, int), Cand[][]>(), club, Model);
        var fx = input.Fixtures.Single(f => f.Round == 2 && f.Home == "B");
        Assert.True(Decided(fx));
        Assert.Equal(2.0, fx.HomePts);
        Assert.Equal(0.0, fx.AwayPts);
        // ohne Prognose: Meldeliste nach Einsätzen — für A spielten in Runde 1 Nr2 (1900) und Nr3 (1850), nicht Nr1 (1950)
        var open = input.Fixtures.Single(f => f.Round == 3 && f.Home == "A");
        Assert.All(open.Boards, b => Assert.Single(b.Home));
        Assert.Equal(1900, open.Boards[0].Home[0].Elo);
        Assert.Equal(1850, open.Boards[1].Home[0].Elo);
    }

    [Fact]
    public void ForfeitRates_UseTeamHistory_SmoothedTowardsAll()
    {
        var w = LeagueEngineTests.TinyWorld();
        var rates = LeagueStandingsView.ForfeitRates(w, 1, ["A", "B"]);
        Assert.All(rates.Values, r => Assert.InRange(r, 0, 0.02));        // keine kampflosen Bretter im Bestand
    }

    /// <summary>Laufzeit: 12er-Liga, 11 Runden, davon 6 offen, 8 Bretter mit je 3 Kandidaten — Ziel: wenige Sekunden je Liga.</summary>
    [Fact]
    public void Run_TwelveTeams_TakesFewSeconds()
    {
        var teams = Enumerable.Range(1, 12).Select(i => $"T{i:00}").ToList();
        var fx = new List<Fixture>();
        var rnd = new Random(3);
        // Kreis-System: 11 Runden
        var rot = teams.Skip(1).ToList();
        for (var r = 1; r <= 11; r++)
        {
            var list = new[] { teams[0] }.Concat(rot).ToList();
            for (var i = 0; i < 6; i++)
            {
                var (h, a) = (list[i], list[11 - i]);
                if (r <= 5) { var hp = rnd.Next(0, 17) / 2.0; fx.Add(new Fixture(r, h, a, hp, 8 - hp, [])); continue; }
                fx.Add(new Fixture(r, h, a, null, null, Enumerable.Range(0, 8).Select(k => new Board(null, null, k % 2 == 0,
                    [new Cand(2000 - k * 30, .6), new Cand(1950 - k * 30, .3), new Cand(1800, .1)],
                    [new Cand(1990 - k * 30, .5), new Cand(1940 - k * 30, .4), new Cand(1750, .1)])).ToList()));
            }
            rot.Insert(0, rot[^1]);
            rot.RemoveAt(rot.Count - 1);
        }
        var input = new Input(teams, fx, teams.ToDictionary(t => t, _ => 0.01), Model);
        var sw = Stopwatch.StartNew();
        var res = Run(input);
        sw.Stop();
        output.WriteLine($"12er-Liga, 36 offene Begegnungen × 8 Bretter, {DefaultRuns} Durchläufe: {sw.ElapsedMilliseconds} ms");
        Assert.Equal(12, res.Count);
        Assert.True(sw.Elapsed < TimeSpan.FromSeconds(10), $"{sw.ElapsedMilliseconds} ms");
    }

    // ── Speicherung ───────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task Rebuild_StoresStandingsInTheView_WithClubGameResult()
    {
        await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        var w = LeagueEngineTests.TinyWorld();
        db.LeagueTournaments.AddRange(w.T.Values);
        db.LeagueRounds.AddRange(w.RDate.Select(kv => new LeagueRound { Tnr = kv.Key.Item1, Round = kv.Key.Item2, Date = kv.Value }));
        db.LeagueMatches.AddRange(w.Matches.Values.SelectMany(x => x));
        db.LeagueGames.AddRange(w.Games);
        var id = 1;
        foreach (var team in new[] { "A", "B", "C", "D" })
            for (var rb = 1; rb <= 4; rb++)
                db.LeaguePlayers.Add(new LeaguePlayer
                {
                    Id = id++, Tnr = 1, Team = team, RosterBoard = rb, Name = $"{team}spieler, Nr{rb}",
                    NameKey = $"{team.ToLowerInvariant()}spieler, nr{rb}", FideId = $"{team}{rb}", EloI = 2000 - rb * 50,
                });
        // Runde 2, D – A: beide Bretter als Vereinspartien da (Brett 1 Heim Weiß gewinnt, Brett 2 Heim Schwarz, Weiß gewinnt)
        var r2 = w.Games.Where(g => g.Round == 2 && g.HomeTeam == "D").OrderBy(g => g.Board).ToList();
        db.LeagueClubGames.AddRange(
            new LeagueClubGame { ClubId = 1, White = "x", Black = "y", Result = "1-0", LeagueGameId = r2[0].Id },
            new LeagueClubGame { ClubId = 1, White = "x", Black = "y", Result = "1-0", LeagueGameId = r2[1].Id });
        await db.SaveChangesAsync();

        Assert.Equal(1, await new LeagueService(db, LeagueModel.FromEmbedded(), NullLogger<LeagueService>.Instance).RebuildViewsAsync(default));
        var st = JsonNode.Parse((await db.LeagueViews.SingleAsync()).Json)!["standings"]!;
        var rows = st["rows"]!.AsArray().ToDictionary(r => r!["team"]!.GetValue<string>());
        // D – A 1 : 1 aus den Vereinspartien zählt in der Tabelle
        Assert.Equal(2, rows["D"]!["played"]!.GetValue<int>());
        Assert.Equal(1, rows["D"]!["mp"]!.GetValue<int>());
        Assert.Equal(2.0, rows["A"]!["bp"]!.GetValue<double>());   // 1 (R1) + 1 (R2)
        Assert.NotNull(rows["A"]!["fc"]);
        Assert.Equal(LeagueStandingsForecast.DefaultRuns, st["runs"]!.GetValue<int>());
    }
}
