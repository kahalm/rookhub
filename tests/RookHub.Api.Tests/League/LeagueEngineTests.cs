using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.League;

namespace RookHub.Api.Tests.League;

/// <summary>
/// LeagueHub-Rechenkern. Die Vergleichswerte der Rechenfunktionen sind mit der Python-Fassung gerechnet
/// (~/claude/league-analyzer, model.normalize / model.board_probs / parse.name_key) — wer eine Seite ändert,
/// prüft die andere.
/// </summary>
public class LeagueEngineTests
{
    private static readonly double[] Logits = { 0.1, -0.5, 1.2, -2.0, 0.3, 0.8, -1.1, 0.0 };

    [Fact]
    public void Normalize_MatchesPython()
    {
        var p = LeagueModel.Normalize(Logits, 6);
        double[] py = { 0.8250151437, 0.7212563958, 0.9340542637, 0.3660273651, 0.8520413616, 0.9047110975, 0.5867878763, 0.8101064963 };
        for (var i = 0; i < py.Length; i++) Assert.Equal(py[i], p[i], 8);
        Assert.Equal(6.0, p.Sum(), 6);
    }

    [Fact]
    public void BoardProbs_MatchesPython_AndIsConsistent()
    {
        var p = LeagueModel.Normalize(Logits, 6);
        var m = LeagueModel.BoardProbs(p, 6);
        Assert.Equal(0.8249973303, m[0, 0], 6);
        Assert.Equal(0.0, m[2, 5], 9);          // Spieler 3 kann nicht an Brett 6 sitzen (nur 5 Schlechtere)
        Assert.Equal(0.8100902001, m[7, 5], 6);
        double row2 = 0;
        for (var k = 0; k < 6; k++) row2 += m[2, k];
        Assert.Equal(0.9341500019, row2, 6);
        for (var k = 0; k < 6; k++)             // jedes Brett ist genau einmal besetzt
        {
            double col = 0;
            for (var i = 0; i < p.Length; i++) col += m[i, k];
            Assert.Equal(1.0, col, 6);
        }
    }

    [Theory]
    [InlineData("Schnabl, Andreas Dr.", "schnabl, andreas")]
    [InlineData("Tabernig, Bernhard Di Dr.", "tabernig, bernhard")]
    [InlineData("Irschick, Christoph M.Mag.", "irschick, christoph")]
    [InlineData("Prantl, Dietmar Mag. (Fh)", "prantl, dietmar")]
    [InlineData("Reitberger, Peter Dr.Ing.", "reitberger, peter")]
    [InlineData("Heinrich, Vanessa Msc", "heinrich, vanessa")]
    [InlineData("Müller, Hans Peter", "müller, hans peter")]
    [InlineData("Von Schlippe, Nikolai", "von schlippe, nikolai")]
    public void NameKey_StripsAcademicTitles(string name, string key) => Assert.Equal(key, LeagueNames.NameKey(name));

    [Theory]
    [InlineData("Spg Hall\\Mils", "Rum/Hall/Mils")]
    [InlineData("Rochade Rum", "Rum/Hall/Mils")]
    [InlineData("SPG Kufstein/Wörgl 2", "Kufstein/Wörgl")]
    [InlineData("Spg Fügen-Mayrhofen/Zillertal/", "Fügen/Zillertal/Rattenberg")]
    [InlineData("Sparkasse Jenbach 1", "Jenbach")]
    [InlineData("Sk Telfs", "Telfs")]
    [InlineData("Schwaz", "Schwaz")]
    [InlineData("Völs & Hak Ibk", "Völs & Hak Ibk")]
    public void Club_MergesRenamedTeams(string team, string club) => Assert.Equal(club, LeagueNames.Club(team));

    /// <summary>Mandanten-Schritt (2026-10-07): die Tiroler Namensregeln gelten nur für chess-results-Ligen — „hall" träfe
    /// sonst „Bad Reichenhall"; in Bayern fällt nur die Mannschaftsnummer weg.</summary>
    [Theory]
    [InlineData("SK Bad Reichenhall 2", "SK Bad Reichenhall")]
    [InlineData("SK Weilheim 1", "SK Weilheim")]
    [InlineData("SC Rum 10", "SC Rum")]
    public void Club_InBavaria_IgnoresTheTyroleanRules(string team, string club) =>
        Assert.Equal(club, LeagueNames.Club(team, LigamanagerSource.Source));

    [Fact]
    public void Mpt_IsSeparatedBySource()
    {
        // Tirol: Stufe 1 (1. Bundesliga) mit 2 Mannschaftskämpfen je Team; Bayern: Stufe 1 mit 1 — dieselbe Saison, dieselbe Stufe.
        var tirol = new LeagueTournament { Tnr = 1, Season = "2025/26", Level = LeagueLevels.Bundesliga, League = "1. Bundesliga", Stage = "Liga" };
        var bayern = new LeagueTournament { Tnr = 900_000_001, Season = "2025/26", Level = 1, League = "Oberliga", Stage = "Liga",
            Source = LigamanagerSource.Source };
        var matches = new List<LeagueMatch>
        {
            new() { Id = 1, Tnr = 1, Round = 1, Home = "A", Away = "B" },
            new() { Id = 2, Tnr = 1, Round = 2, Home = "B", Away = "A" },
            new() { Id = 3, Tnr = 900_000_001, Round = 1, Home = "SK X 1", Away = "SK Y 1" },
        };
        var w = new LeagueWorld(new[] { tirol, bayern }, Array.Empty<LeagueRound>(), matches, Array.Empty<LeagueGame>(),
            Array.Empty<LeaguePlayer>());
        Assert.Equal(2, w.MptOf(null, "2025/26", 1));
        Assert.Equal(1, w.MptOf(LigamanagerSource.Source, "2025/26", 1));
        Assert.Equal(0, w.MptOf(null, null, 1));
    }

    [Fact]
    public void Model_LoadsEmbeddedWeights()
    {
        var m = LeagueModel.FromEmbedded();
        Assert.Equal("const", m.Features[0]);
        Assert.Equal(m.Features.Count, m.Weights.Length);
        Assert.Contains("yest_played", m.Features);
        // „wer gestern spielte, spielt heute" muss positiv wirken, der Termin-Konflikt negativ
        Assert.True(m.Weights[m.Features.ToList().IndexOf("yest_played")] > 0);
        Assert.True(m.Weights[m.Features.ToList().IndexOf("conflict_hi")] < 0);
    }

    [Theory]
    [InlineData(4.5, "4½")]
    [InlineData(0.5, "½")]
    [InlineData(3.0, "3")]
    [InlineData(0.0, "0")]
    public void ScoreStr_UsesHalfSign(double x, string s) => Assert.Equal(s, LeagueViewBuilder.ScoreStr(x));

    [Fact]
    public void FmtDate_UsesGermanWeekday() =>
        Assert.Equal("Sa 03.10.2026", LeagueViewBuilder.FmtDate(new DateOnly(2026, 10, 3)));

    [Fact]
    public void ShareExpires_ThreeMonthsAfterRound()
    {
        // 0.897.0, Wunsch 2026-11-08: „Freigabelinks von LeagueHub sollen für 3 Monate gelten"
        Assert.Equal(new DateOnly(2027, 1, 3), LeagueService.ExpiresFor("Sa 03.10.2026", new DateOnly(2026, 9, 27)));
        Assert.Equal(new DateOnly(2026, 12, 27), LeagueService.ExpiresFor(null, new DateOnly(2026, 9, 27)));
        // Runde längst gespielt: der frische Link gilt trotzdem drei Monate ab heute, statt früher abzulaufen
        Assert.Equal(new DateOnly(2027, 2, 8), LeagueService.ExpiresFor("Sa 03.10.2026", new DateOnly(2026, 11, 8)));
    }

    [Fact]
    public void Token_IsLongAndUrlSafe()
    {
        var t = LeagueService.NewToken();
        Assert.Equal(24, t.Length);
        Assert.Matches("^[A-Za-z0-9_-]+$", t);
        Assert.NotEqual(t, LeagueService.NewToken());
    }

    // ---- kleine Liga: Merkmale, Freigabe-Regel, Brett-Prognose -------------------------------------

    /// <summary>Landesliga mit vier Teams: Runde 1 gespielt (Sa), Runde 2 am Tag danach (So), Runde 3 später.</summary>
    internal static LeagueWorld TinyWorld(bool round2Played = false, string? withoutFide = null)
    {
        var t = new LeagueTournament { Tnr = 1, Name = "TMM Landesliga 2026/2027", Season = "2026/27", Level = 3, League = "Landesliga", Stage = "Liga" };
        var rounds = new[]
        {
            new LeagueRound { Tnr = 1, Round = 1, Date = new DateOnly(2026, 10, 3) },
            new LeagueRound { Tnr = 1, Round = 2, Date = new DateOnly(2026, 10, 4) },
            new LeagueRound { Tnr = 1, Round = 3, Date = new DateOnly(2026, 11, 7) },
        };
        var matches = new List<LeagueMatch>
        {
            new() { Id = 1, Tnr = 1, Round = 1, Home = "A", Away = "B", HomePts = 1, AwayPts = 1 },
            new() { Id = 2, Tnr = 1, Round = 1, Home = "C", Away = "D", HomePts = 2, AwayPts = 0 },
            new() { Id = 3, Tnr = 1, Round = 2, Home = "B", Away = "C", HomePts = round2Played ? 1 : null, AwayPts = round2Played ? 1 : null },
            new() { Id = 4, Tnr = 1, Round = 2, Home = "D", Away = "A", HomePts = round2Played ? 1 : null, AwayPts = round2Played ? 1 : null },
            new() { Id = 5, Tnr = 1, Round = 3, Home = "A", Away = "C" },
            new() { Id = 6, Tnr = 1, Round = 3, Home = "D", Away = "B" },
        };
        var players = new List<LeaguePlayer>();
        var id = 1;
        foreach (var team in new[] { "A", "B", "C", "D" })
            for (var rb = 1; rb <= 4; rb++)
                players.Add(new LeaguePlayer
                {
                    Id = id++, Tnr = 1, Team = team, RosterBoard = rb, Name = $"{team}spieler, Nr{rb}",
                    NameKey = $"{team.ToLowerInvariant()}spieler, nr{rb}", FideId = $"{team}{rb}" == withoutFide ? null : $"{team}{rb}", EloI = 2000 - rb * 50,
                });
        var games = new List<LeagueGame>();
        var gid = 1;
        void Match(int rnd, int no, string h, string a, bool played)
        {
            for (var b = 1; b <= 2; b++)
                games.Add(new LeagueGame
                {
                    Id = gid++, Tnr = 1, Round = rnd, MatchNo = no, Board = b, HomeTeam = h, AwayTeam = a,
                    HomePlayer = played ? $"{h}spieler, Nr{b + 1}" : null, AwayPlayer = played ? $"{a}spieler, Nr{b}" : null,
                    HomeFide = played ? $"{h}{b + 1}" : null, AwayFide = played ? $"{a}{b}" : null,
                    Result = played ? "½ - ½" : "", HomeScore = played ? .5 : null, AwayScore = played ? .5 : null,
                    HomeColor = b % 2 == 1 ? "w" : "s",
                });
        }
        Match(1, 1, "A", "B", true);
        Match(1, 2, "C", "D", true);
        Match(2, 1, "B", "C", round2Played);
        Match(2, 2, "D", "A", round2Played);
        Match(3, 1, "A", "C", false);
        Match(3, 2, "D", "B", false);
        return new LeagueWorld(new[] { t }, rounds, matches, games, players);
    }

    [Fact]
    public void RowsFor_UsesOnlyKnowledgeBeforeTheRound()
    {
        var w = TinyWorld();
        var rows = LeagueFeatures.RowsFor(w, 1, "A", 2);
        Assert.Equal(4, rows.Count);
        Assert.All(rows, r => Assert.Equal(1, r.N));                 // Runde 1 ist bekannt
        Assert.Equal(1, rows.Single(r => r.Pid == "A2").Last);         // A2 spielte Runde 1
        Assert.Equal(0, rows.Single(r => r.Pid == "A1").Last);
        Assert.All(rows, r => Assert.Equal(1, r.Yesterday));          // Sonntag nach Samstag
        var early = LeagueFeatures.RowsFor(w, 1, "A", 2, asof: new DateOnly(2026, 10, 3));
        Assert.All(early, r => Assert.Equal(0, r.N));                 // vorab: Samstag noch unbekannt
    }

    [Fact]
    public void View_OpensSaturdayAndSundayTogether_LaterRoundsProvisional()
    {
        var w = TinyWorld();
        var v = new LeagueViewBuilder(w, LeagueModel.FromEmbedded(), new Dictionary<string, int>(), new Dictionary<string, List<LeagueOnlineAccount>>())
            .Build(1, w.Games);
        var fx = v["fixtures"]!["A"]!.AsObject();
        Assert.Equal("played", fx["1"]!["status"]!.GetValue<string>());
        Assert.Equal("open", fx["2"]!["status"]!.GetValue<string>());
        // spätere Runden: vorläufige Prognose statt gesperrt (2026-10-06)
        Assert.Equal("open", fx["3"]!["status"]!.GetValue<string>());
        Assert.True(fx["3"]!["provisional"]!.GetValue<bool>());
        Assert.Equal(2, fx["3"]!["unlock_after"]!.GetValue<int>());
        Assert.NotEmpty(fx["3"]!["boards"]!.AsArray());
        Assert.Null(fx["2"]!["provisional"]);
        Assert.False(v["rounds"]!.AsArray().Single(r => r!["round"]!.GetValue<int>() == 3)!["open"]!.GetValue<bool>());
        Assert.Equal("So nach Sa", fx["2"]!["phase"]!.GetValue<string>());   // Samstag gespielt → Sonntag mit Samstag
        // Heim hat an ungeraden Brettern Weiß: A spielt Runde 3 heim → Gegner an Brett 1 mit Schwarz
        var boards = fx["2"]!["boards"]!.AsArray();
        Assert.Equal(2, boards.Count);
        Assert.Equal("w", boards[0]!["opp_color"]!.GetValue<string>());      // A auswärts in Runde 2
        var sum = fx["2"]!["roster"]!.AsArray().Sum(r => r!["p"]!.GetValue<double>());
        Assert.Equal(2.0, sum, 2);                                              // Summe der Einsätze = Bretter
    }

    /// <summary>Wunsch 2026-11-09 („die eigene geschätzte Aufstellung je Runde"): die Oberfläche liest die Prognose der EIGENEN
    /// Mannschaft aus der Begegnung des Gegners (<c>fixtures[Gegner][Runde]</c>, dort ist <c>opp</c> die eigene Mannschaft) —
    /// dieselbe Rechnung mit vertauschten Rollen, keine zweite. Hier abgesichert: dort stehen nur eigene Spieler, der Farbkreis
    /// zeigt die eigene Farbe (Gegenteil der Gegnerfarbe), gespielte Runden tragen die echte eigene Aufstellung.</summary>
    [Fact]
    public void View_OwnForecast_IsTheOpponentsFixture_WithRolesSwapped()
    {
        var w = TinyWorld();
        var v = new LeagueViewBuilder(w, LeagueModel.FromEmbedded(), new Dictionary<string, int>(), new Dictionary<string, List<LeagueOnlineAccount>>())
            .Build(1, w.Games);
        var fixtures = v["fixtures"]!;
        foreach (var rnd in new[] { "1", "2", "3" })
        {
            var mine = fixtures["A"]![rnd]!;
            var oppTeam = mine["opp"]!.GetValue<string>();
            var own = fixtures[oppTeam]![rnd]!;
            Assert.Equal("A", own["opp"]!.GetValue<string>());
            Assert.Equal(mine["home"]!.GetValue<bool>(), !own["home"]!.GetValue<bool>());
            var ownBoards = own["boards"]!.AsArray();
            var oppBoards = mine["boards"]!.AsArray();
            Assert.Equal(oppBoards.Count, ownBoards.Count);
            for (var k = 0; k < ownBoards.Count; k++)
            {
                var cand = ownBoards[k]!["cand"]!.AsArray();
                Assert.InRange(cand.Count, 1, 3);                                                     // erste drei je Brett
                Assert.All(cand, c => Assert.StartsWith("Aspieler", c!["n"]!.GetValue<string>()));    // nur eigene Spieler
                Assert.All(oppBoards[k]!["cand"]!.AsArray(), c => Assert.StartsWith($"{oppTeam}spieler", c!["n"]!.GetValue<string>()));
                Assert.NotEqual(oppBoards[k]!["opp_color"]!.GetValue<string>(), ownBoards[k]!["opp_color"]!.GetValue<string>());
            }
            Assert.All(own["roster"]!.AsArray(), r => Assert.StartsWith("Aspieler", r!["n"]!.GetValue<string>()));
        }
        // Runde 1 gespielt (A heim gegen B, A setzte Nr2 und Nr3): oben die echte eigene Aufstellung, darunter die damalige Prognose
        var played = fixtures["B"]!["1"]!["boards"]!.AsArray();
        Assert.Equal("Aspieler, Nr2", played[0]!["actual"]!["n"]!.GetValue<string>());
        Assert.Equal("Bspieler, Nr1", played[0]!["actual"]!["vs"]!.GetValue<string>());
        Assert.Equal("w", played[0]!["opp_color"]!.GetValue<string>());                             // A heim → Weiß an Brett 1
        Assert.Equal("Aspieler, Nr3", played[1]!["actual"]!["n"]!.GetValue<string>());
        Assert.NotNull(fixtures["B"]!["1"]!["eval"]);
    }

    [Fact]
    public void View_PlayedFixture_CarriesItsHits_ConsistentWithTheBoards()
    {
        var w = TinyWorld();
        var v = new LeagueViewBuilder(w, LeagueModel.FromEmbedded(), new Dictionary<string, int>(), new Dictionary<string, List<LeagueOnlineAccount>>())
            .Build(1, w.Games);
        var fx = v["fixtures"]!["A"]!.AsObject();
        var ev = fx["1"]!["eval"]!;
        Assert.Equal(2, ev["of"]!.GetValue<int>());                                         // zwei besetzte Bretter
        int Ranked(int max) => fx["1"]!["boards"]!.AsArray().Count(b => b!["actual"]?["rank"]?.GetValue<int>() is { } r && r <= max);
        Assert.Equal(Ranked(1), ev["top1"]!.GetValue<int>());                               // Platz 1 der Anzeige (0.658.0)
        Assert.Equal(Ranked(2), ev["top2"]!.GetValue<int>());
        Assert.Equal(Ranked(3), ev["top3"]!.GetValue<int>());
        // erwartet: Summe der Angaben der ersten 1/2/3 je Brett (Tausendstel), höchstens ein Treffer je Brett
        var (e1, e2, e3) = (ev["e1"]!.GetValue<int>(), ev["e2"]!.GetValue<int>(), ev["e3"]!.GetValue<int>());
        Assert.True(e1 <= e2 && e2 <= e3 && e3 <= 2000);
        Assert.InRange(ev["pa"]!.GetValue<int>(), 0, 2000);                                // Wahrscheinlichkeit für den, der kam
        Assert.Equal(2 * 1000 / fx["1"]!["roster"]!.AsArray().Count, ev["pb"]!.GetValue<int>());   // Raten: 1/Meldeliste je Brett
        var cal = ev["cal"]!.AsArray();
        Assert.Equal(10, cal.Count);
        Assert.True(cal.Sum(c => c![2]!.GetValue<long>()) <= 2);                            // je Brett höchstens ein Eintreffen
        Assert.Null(fx["2"]!["eval"]);                                                      // offen: noch nichts zu zählen
    }

    /// <summary>Mit dem echten Cache der LeagueHub-Karten (Größengrenze, wie in Program.cs): bis 0.657.2 warf Set ohne Size
    /// „Cache entry must specify a value for Size when SizeLimit is set", der Endpunkt antwortete immer 500. Der zweite Aufruf
    /// kommt aus dem Cache.</summary>
    [Fact]
    public async Task ForecastStats_WithTheSizeLimitedLeagueCache_StoresAndServesFromCache()
    {
        await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        db.LeagueTournaments.Add(new LeagueTournament { Tnr = 1, Season = "2026/27", Level = 3, League = "Landesliga", Stage = "Liga" });
        db.LeagueViews.Add(new LeagueView { Tnr = 1, GeneratedAt = DateTime.UtcNow,
            Json = "{\"fixtures\":{\"A\":{\"1\":{\"eval\":{\"top1\":3,\"top2\":5,\"top3\":6,\"of\":8}}}}}" });
        await db.SaveChangesAsync();
        using var cache = new Microsoft.Extensions.Caching.Memory.MemoryCache(new Microsoft.Extensions.Caching.Memory.MemoryCacheOptions
            { SizeLimit = LeagueProfileStore.CacheSizeLimit });
        var svc = new LeagueService(db, LeagueModel.FromEmbedded(), NullLogger<LeagueService>.Instance, cache);

        var first = await svc.ForecastStatsAsync(null, default);
        Assert.Equal(1, cache.Count);
        var second = await svc.ForecastStatsAsync(null, default);
        Assert.Equal(first.ToJsonString(), second.ToJsonString());
        Assert.Equal(6, second["total"]!["top3"]!.GetValue<int>());
    }

    [Fact]
    public async Task ForecastStats_PerRoundLeagueAndTotal_OverAllFixtures_OnlyCurrentSeason()
    {
        await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        db.LeagueTournaments.AddRange(
            new LeagueTournament { Tnr = 1, Season = "2026/27", Level = 3, League = "Landesliga", Stage = "Liga" },
            new LeagueTournament { Tnr = 2, Season = "2026/27", Level = 4, League = "1. Klasse", Grp = "Ost", Stage = "Liga" },
            new LeagueTournament { Tnr = 9, Season = "2025/26", Level = 3, League = "Landesliga", Stage = "Liga" });
        static string Ev(int t1, int t2, int t3, int of) => $"{{\"eval\":{{\"top1\":{t1},\"top2\":{t2},\"top3\":{t3},\"of\":{of}}}}}";
        db.LeagueViews.AddRange(
            new LeagueView { Tnr = 1, GeneratedAt = DateTime.UtcNow, Json = $"{{\"fixtures\":{{\"A\":{{\"1\":{Ev(3, 5, 6, 8)},\"2\":{Ev(4, 6, 7, 8)},\"3\":{{\"status\":\"open\"}}}},\"B\":{{\"1\":{Ev(2, 4, 5, 8)}}}}}}}" },
            new LeagueView { Tnr = 2, GeneratedAt = DateTime.UtcNow, Json = $"{{\"fixtures\":{{\"C\":{{\"1\":{Ev(1, 3, 4, 6)},\"2\":{{\"status\":\"played\",\"eval\":{{\"players\":5,\"boards\":2,\"of\":6}}}}}}}}}}" },
            new LeagueView { Tnr = 9, GeneratedAt = DateTime.UtcNow, Json = $"{{\"fixtures\":{{\"A\":{{\"1\":{Ev(8, 8, 8, 8)}}}}}}}" });
        await db.SaveChangesAsync();

        var s = await new LeagueService(db, LeagueModel.FromEmbedded(), NullLogger<LeagueService>.Instance).ForecastStatsAsync(null, default);

        Assert.Equal("2026/27", s["season"]!.GetValue<string>());
        Assert.Equal("{\"fixtures\":4,\"top1\":10,\"top2\":18,\"top3\":22,\"of\":30,\"e1\":0,\"e2\":0,\"e3\":0,\"pa\":0,\"pb\":0}", s["total"]!.ToJsonString());   // ohne Vorsaison, ohne eval der alten Form
        Assert.Equal(10, s["calibration"]!.AsArray().Count);
        var r = s["rounds"]!.AsArray();
        Assert.Equal(new[] { 1, 2 }, r.Select(x => x!["round"]!.GetValue<int>()));
        Assert.Equal(3, r[0]!["fixtures"]!.GetValue<int>());                                  // Runde 1 über beide Ligen
        Assert.Equal(15, r[0]!["top3"]!.GetValue<int>());
        var l = s["leagues"]!.AsArray();
        Assert.Equal(new[] { "Landesliga", "1. Klasse Ost" }, l.Select(x => x!["name"]!.GetValue<string>()));
        Assert.Equal(18, l[0]!["top3"]!.GetValue<int>());
        Assert.Equal(2, l[0]!["rounds"]!.AsArray().Count);
        Assert.Single(l[1]!["rounds"]!.AsArray());
    }

    // ---- Teilen-Links -----------------------------------------------------------------------------

    private static (AppDbContext Db, LeagueService Svc) ShareFixture(IMemoryCache? cache = null,
        Func<string, Microsoft.EntityFrameworkCore.Diagnostics.IInterceptor>? interceptor = null)
    {
        var name = Guid.NewGuid().ToString();
        var builder = new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(name);
        if (interceptor != null) builder.AddInterceptors(interceptor(name));
        var db = new AppDbContext(builder.Options);
        var svc = new LeagueService(db, LeagueModel.FromEmbedded(), NullLogger<LeagueService>.Instance, cache);
        var w = TinyWorld();
        var v = new LeagueViewBuilder(w, LeagueModel.FromEmbedded(), new Dictionary<string, int>(),
            new Dictionary<string, List<LeagueOnlineAccount>>
            {
                ["B1"] = new() { new() { FideId = "B1", Site = "lichess", UserName = "sicher1", Url = "u", Confidence = "sicher" } },
                ["B2"] = new() { new() { FideId = "B2", Site = "chess.com", UserName = "vielleicht", Url = "u", Confidence = "wahrscheinlich" } },
            }).Build(1, w.Games);
        db.LeagueViews.Add(new LeagueView { Tnr = 1, Json = v.ToJsonString(), GeneratedAt = DateTime.UtcNow });
        db.LeagueClubs.AddRange(TestClubs.Home, TestClubs.Other);   // ein Link gehört einem Verein (Mandanten-Schritt)
        db.SaveChanges();
        return (db, svc);
    }

    [Fact]
    public async Task Share_IsIdempotent_AndHidesUnsureAccounts()
    {
        var (db, svc) = ShareFixture();
        var s1 = await svc.CreateShareAsync(TestClubs.Home, 1, 1, "A", 7, default);
        var s2 = await svc.CreateShareAsync(TestClubs.Home, 1, 1, "A", 7, default);
        Assert.NotNull(s1);
        Assert.Equal(s1!.Token, s2!.Token);
        var pub = await svc.PublicShareAsync(s1.Token, default);
        Assert.NotNull(pub);
        Assert.Matches(@"^\d{2}\.\d{2}\.\d{4}, \d{2}:\d{2}$", pub!["generated"]!.GetValue<string>());
        var roster = pub!["fixture"]!["roster"]!.AsArray();
        Assert.Single(roster.Single(r => r!["fide"]!.GetValue<string>() == "B1")!["acc"]!.AsArray());
        Assert.Empty(roster.Single(r => r!["fide"]!.GetValue<string>() == "B2")!["acc"]!.AsArray());
        Assert.True(await svc.ShareCoversAsync(s1.Token, "B3", default));
        Assert.False(await svc.ShareCoversAsync(s1.Token, "C1", default));  // anderer Gegner: gehört nicht zum Link
        db.Dispose();
    }

    /// <summary>G1-006: zwei gleichzeitige „Link teilen“ für dieselbe Begegnung — die zweite läuft in den eindeutigen Index
    /// und bekommt jetzt den Link der ersten statt einer DbUpdateException (500).</summary>
    [Fact]
    public async Task Share_ConcurrentCreate_UniqueRaceReturnsTheOtherLink()
    {
        var (db, svc) = ShareFixture(interceptor: name => new ShareRaceInterceptor(name));
        var s = await svc.CreateShareAsync(TestClubs.Home, 1, 1, "A", 7, default);
        Assert.Equal("rival-token", s!.Token);
        Assert.Equal("rival-token", Assert.Single(await db.LeagueShares.AsNoTracking().ToListAsync()).Token);
        db.Dispose();
    }

    /// <summary>Beim ersten Speichern eines neuen Links legt „die andere Anfrage“ denselben Link an und das eigene Speichern
    /// scheitert wie unter MariaDB mit „Duplicate entry“ (die InMemory-Datenbank kennt keine eindeutigen Indizes).</summary>
    private sealed class ShareRaceInterceptor(string dbName) : Microsoft.EntityFrameworkCore.Diagnostics.SaveChangesInterceptor
    {
        private bool _raced;
        public override async ValueTask<Microsoft.EntityFrameworkCore.Diagnostics.InterceptionResult<int>> SavingChangesAsync(
            Microsoft.EntityFrameworkCore.Diagnostics.DbContextEventData eventData,
            Microsoft.EntityFrameworkCore.Diagnostics.InterceptionResult<int> result, CancellationToken cancellationToken = default)
        {
            var added = eventData.Context!.ChangeTracker.Entries<LeagueShare>().FirstOrDefault(e => e.State == EntityState.Added)?.Entity;
            if (added != null && !_raced)
            {
                _raced = true;
                await using var other = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(dbName).Options);
                other.LeagueShares.Add(new LeagueShare
                {
                    Token = "rival-token", ClubId = added.ClubId, Tnr = added.Tnr, Round = added.Round, Team = added.Team,
                    CreatedAt = DateTime.UtcNow, Expires = added.Expires,
                });
                await other.SaveChangesAsync(cancellationToken);
                throw new DbUpdateException("An error occurred while saving the entity changes.",
                    new InvalidOperationException("Duplicate entry for key 'IX_LeagueShares_ClubId_Tnr_Round_Team'"));
            }
            return await base.SavingChangesAsync(eventData, result, cancellationToken);
        }
    }

    /// <summary>GA-07 (G1-006): zwei gleichzeitige „Link teilen“ für eine Begegnung mit ABGELAUFENEM Link — beide löschen den
    /// toten Link, die zweite trifft beim Löschen 0 Zeilen (DbUpdateConcurrencyException statt Unique-Verletzung) und bekam
    /// 500. Jetzt bekommt sie den frischen Link der ersten.</summary>
    [Fact]
    public async Task Share_ConcurrentReplaceOfExpired_ReturnsTheOtherLink()
    {
        var (db, svc) = ShareFixture(interceptor: name => new ExpiredShareRaceInterceptor(name));
        db.LeagueShares.Add(new LeagueShare
        {
            Token = "old-token", ClubId = TestClubs.Home.Id, Tnr = 1, Round = 1, Team = "A", CreatedAt = DateTime.UtcNow.AddYears(-1),
            Expires = DateOnly.FromDateTime(DateTime.UtcNow).AddDays(-1),
        });
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();

        var s = await svc.CreateShareAsync(TestClubs.Home, 1, 1, "A", 7, default);

        Assert.Equal("rival-token", s!.Token);
        Assert.Equal("rival-token", Assert.Single(await db.LeagueShares.AsNoTracking().ToListAsync()).Token);
        db.Dispose();
    }

    /// <summary>Beim Ersetzen eines abgelaufenen Links räumt „die andere Anfrage“ ihn vorher weg und legt ihren frischen an;
    /// das eigene Speichern scheitert dann wie unter MariaDB am Löschen, das 0 Zeilen trifft.</summary>
    private sealed class ExpiredShareRaceInterceptor(string dbName) : Microsoft.EntityFrameworkCore.Diagnostics.SaveChangesInterceptor
    {
        private bool _raced;
        public override async ValueTask<Microsoft.EntityFrameworkCore.Diagnostics.InterceptionResult<int>> SavingChangesAsync(
            Microsoft.EntityFrameworkCore.Diagnostics.DbContextEventData eventData,
            Microsoft.EntityFrameworkCore.Diagnostics.InterceptionResult<int> result, CancellationToken cancellationToken = default)
        {
            var tracker = eventData.Context!.ChangeTracker;
            var removed = tracker.Entries<LeagueShare>().FirstOrDefault(e => e.State == EntityState.Deleted)?.Entity;
            var added = tracker.Entries<LeagueShare>().FirstOrDefault(e => e.State == EntityState.Added)?.Entity;
            if (removed != null && added != null && !_raced)
            {
                _raced = true;
                await using var other = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(dbName).Options);
                other.LeagueShares.Remove(await other.LeagueShares.SingleAsync(x => x.Token == removed.Token, cancellationToken));
                other.LeagueShares.Add(new LeagueShare
                {
                    Token = "rival-token", ClubId = added.ClubId, Tnr = added.Tnr, Round = added.Round, Team = added.Team,
                    CreatedAt = DateTime.UtcNow, Expires = added.Expires,
                });
                await other.SaveChangesAsync(cancellationToken);
                throw new DbUpdateConcurrencyException(
                    "The database operation was expected to affect 1 row(s), but actually affected 0 row(s).");
            }
            return await base.SavingChangesAsync(eventData, result, cancellationToken);
        }
    }

    /// <summary>Codereview 2026-09-29, N4-003: jede Karten-Anfrage über einen Teilen-Link (jeder Klick im Baum) parste die
    /// ganze Liga-Ansicht und klonte die Begegnung, nur um zu prüfen, ob der Spieler in der Meldeliste steht. Jetzt je
    /// Ansicht (<c>GeneratedAt</c>) einmal; ein widerrufener Link gilt trotzdem sofort nicht mehr.</summary>
    [Fact]
    public async Task ShareCovers_ReadsTheRosterOncePerView_LinkStillCheckedEveryTime()
    {
        using var cache = new MemoryCache(new MemoryCacheOptions { SizeLimit = LeagueProfileStore.CacheSizeLimit });
        var (db, svc) = ShareFixture(cache);
        var s = await svc.CreateShareAsync(TestClubs.Home, 1, 1, "A", 7, default);
        Assert.True(await svc.ShareCoversAsync(s!.Token, "B3", default));
        Assert.False(await svc.ShareCoversAsync(s.Token, "C1", default));

        var view = db.LeagueViews.Single();
        var json = view.Json;
        view.Json = "{}";                                                 // ohne neues GeneratedAt: nicht neu gelesen
        db.SaveChanges();
        Assert.True(await svc.ShareCoversAsync(s.Token, "B3", default));

        view.GeneratedAt = view.GeneratedAt.AddMinutes(1);                // neu gerechnet: neu gelesen
        db.SaveChanges();
        Assert.False(await svc.ShareCoversAsync(s.Token, "B3", default));
        view.Json = json;
        view.GeneratedAt = view.GeneratedAt.AddMinutes(1);
        db.SaveChanges();
        Assert.True(await svc.ShareCoversAsync(s.Token, "B3", default));

        Assert.True(await svc.DeleteShareAsync(TestClubs.Home, s.Token, default));
        Assert.False(await svc.ShareCoversAsync(s.Token, "B3", default));  // Link weg: der Cache hilft ihm nicht
        db.Dispose();
    }

    /// <summary>Codereview 2026-09-29, N4-003: die öffentliche Ansicht eines Teilen-Links parste je Aufruf die ganze
    /// Liga-Ansicht. Jetzt je Link kurz im Cache: ein Parse für viele Aufrufe, Antwort byte-gleich zur ungecachten, ein
    /// Patch der Ansichten (Konto, Partienzahl) liest neu, ein widerrufener Link gilt sofort nicht mehr.</summary>
    [Fact]
    public async Task PublicShare_ParsesTheViewOncePerLink_SameBytes_PatchAndRevokeStillSeen()
    {
        using var cache = new MemoryCache(new MemoryCacheOptions { SizeLimit = LeagueProfileStore.CacheSizeLimit });
        var (db, svc) = ShareFixture(cache);
        var s = await svc.CreateShareAsync(TestClubs.Home, 1, 1, "A", 7, default);
        var uncached = new LeagueService(db, LeagueModel.FromEmbedded(), NullLogger<LeagueService>.Instance);
        var expected = (await uncached.PublicShareAsync(s!.Token, default))!.ToJsonString();

        var before = svc.FixtureParses;
        var epoch = LeagueService.ViewsEpoch;
        var first = await svc.PublicShareAsync(s.Token, default);
        var second = await svc.PublicShareAsync(s.Token, default);
        Assert.Equal(expected, first!.ToJsonString());
        Assert.Equal(expected, second!.ToJsonString());
        // Ein paralleler Test, der Ansichten patcht, zählt den (prozessweiten) Zähler hoch — dann darf neu gelesen werden.
        if (LeagueService.ViewsEpoch == epoch) Assert.Equal(before + 1, svc.FixtureParses);
        second["round"] = 99;                                             // die Kopie gehört dem Aufrufer
        Assert.Equal(expected, (await svc.PublicShareAsync(s.Token, default))!.ToJsonString());

        // Patch ohne neues GeneratedAt (z. B. ein Konto wird „sicher"): die Teilen-Ansicht zeigt es sofort.
        await LeagueService.PatchViewsAsync(db, json => json.Replace("vielleicht", "patched"), default);
        var afterPatch = svc.FixtureParses;
        var patched = await svc.PublicShareAsync(s.Token, default);
        Assert.Equal(afterPatch + 1, svc.FixtureParses);
        Assert.Equal((await uncached.PublicShareAsync(s.Token, default))!.ToJsonString(), patched!.ToJsonString());

        Assert.True(await svc.DeleteShareAsync(TestClubs.Home, s.Token, default));
        Assert.Null(await svc.PublicShareAsync(s.Token, default));       // Link weg: der Cache hilft ihm nicht
        db.Dispose();
    }

    /// <summary>Die API baut <see cref="LeagueService"/> mit dem eigenen, begrenzten Cache (Program.cs) — mit SizeLimit wirft
    /// jeder Eintrag ohne Size, also prüft das auch, dass alle eine haben.</summary>
    [Fact]
    public async Task DependencyInjection_LeagueServiceGetsTheKeyedSizeLimitedCache()
    {
        var services = new ServiceCollection();
        var dbName = Guid.NewGuid().ToString();
        services.AddDbContext<AppDbContext>(o => o.UseInMemoryDatabase(dbName));
        services.AddLogging();
        services.AddMemoryCache();
        services.AddSingleton(LeagueModel.FromEmbedded());
        services.AddKeyedSingleton<IMemoryCache>(LeagueProfileStore.CacheServiceKey, (_, _) =>
            new MemoryCache(new MemoryCacheOptions { SizeLimit = LeagueProfileStore.CacheSizeLimit }));
        services.AddScoped<LeagueService>();
        using var provider = services.BuildServiceProvider();
        using (var seed = provider.CreateScope())
        {
            var db = seed.ServiceProvider.GetRequiredService<AppDbContext>();
            db.LeaguePlayerProfiles.Add(new LeaguePlayerProfile
            {
                FideId = "222", Name = "Hengl, Philip", UpdatedAt = DateTime.UtcNow,
                Pgn = "[Date \"2024.01.01\"]\n[White \"Hengl, Philip\"]\n[Black \"X, Y\"]\n[WhiteFideId \"222\"]\n[Result \"1-0\"]\n\n1. e4 e5 1-0\n",
            });
            db.SaveChanges();
        }

        using var scope = provider.CreateScope();
        var tree = await scope.ServiceProvider.GetRequiredService<LeagueService>().TreeAsync("222", "w", null, default);

        Assert.Equal(1, tree!["total"]!.GetValue<int>());
        Assert.Equal(1, ((MemoryCache)provider.GetRequiredKeyedService<IMemoryCache>(LeagueProfileStore.CacheServiceKey)).Count);
        Assert.Equal(0, ((MemoryCache)provider.GetRequiredService<IMemoryCache>()).Count);
        var src = StartupSource.All();
        Assert.Contains("AddKeyedSingleton<Microsoft.Extensions.Caching.Memory.IMemoryCache>(RookHub.Api.Services.League.LeagueProfileStore.CacheServiceKey", src);
        Assert.Contains("SizeLimit = RookHub.Api.Services.League.LeagueProfileStore.CacheSizeLimit", src);
    }

    [Fact]
    public async Task Share_SourcesOnlyWithAValidLink()
    {
        // „Die Info auch auf den Link hin" (0.627.0): Partien je Quelle über den Teilen-Link — aber nur mit gültigem Token.
        var (db, svc) = ShareFixture();
        db.LeaguePlayers.AddRange(
            new LeaguePlayer { Tnr = 1, Team = "A", Name = "A1, A", NameKey = "a1, a", FideId = "A1" },
            new LeaguePlayer { Tnr = 1, Team = "B", Name = "B1, B", NameKey = "b1, b", FideId = "B1" },
            new LeaguePlayer { Tnr = 2, Team = "Z", Name = "Z1, Z", NameKey = "z1, z", FideId = "Z1" });   // andere Liga
        await db.SaveChangesAsync();
        var s = await svc.CreateShareAsync(TestClubs.Home, 1, 1, "A", null, default);
        var controller = new RookHub.Api.Controllers.League.LeagueShareController(svc);
        var sources = new LeagueGameSources(db);
        var ok = Assert.IsType<Microsoft.AspNetCore.Mvc.OkObjectResult>(await controller.Sources(s!.Token, sources, default));
        var body = (System.Text.Json.Nodes.JsonObject)ok.Value!;
        Assert.NotNull(body["boardTotal"]);
        // Gegner = die Meldeliste der GETEILTEN Begegnung, vom Server bestimmt (0.628.0).
        var pub = (await svc.PublicShareAsync(s.Token, default))!;
        var rosterFides = pub["fixture"]!["roster"]!.AsArray().Select(r => (string?)r!["fide"]).Where(f => !string.IsNullOrEmpty(f)).Distinct().Count();
        Assert.True(rosterFides > 0);
        Assert.Equal(rosterFides, body["opponent"]!["players"]!.GetValue<int>());
        // Liga = die Liga des Links (alle ihre Meldelisten), ebenfalls vom Server bestimmt.
        var leagueFides = await db.LeaguePlayers.Where(p => p.Tnr == 1 && p.FideId != null && p.FideId != "").Select(p => p.FideId).Distinct().CountAsync();
        Assert.Equal(2, leagueFides);
        Assert.Equal(leagueFides, body["league"]!["players"]!.GetValue<int>());
        Assert.IsType<Microsoft.AspNetCore.Mvc.NotFoundResult>(await controller.Sources("falsch", sources, default));
        Assert.True(await svc.DeleteShareAsync(TestClubs.Home, s.Token, default));
        Assert.IsType<Microsoft.AspNetCore.Mvc.NotFoundResult>(await controller.Sources(s.Token, sources, default));
        db.Dispose();
    }

    [Fact]
    public async Task Share_AddAccount_WithoutLogin_SureAndAnonymous_OnlyForPlayersOfTheLink()
    {
        // Wunsch 2026-10-01: „Hinzufügen von Online-Accounts soll auch für nicht registrierte User möglich sein — direkt als sicher,
        // beim Spieler vermerken, wer ihn hinzugefügt hat, in dem Fall dann anonym".
        var (db, svc) = ShareFixture();
        db.LeaguePlayers.AddRange(
            new LeaguePlayer { Tnr = 1, Team = "B", Name = "B2, B", NameKey = "b2, b", FideId = "B2" },
            new LeaguePlayer { Tnr = 1, Team = "B", Name = "B3, B", NameKey = "b3, b", FideId = "B3" },
            new LeaguePlayer { Tnr = 1, Team = "C", Name = "C1, C", NameKey = "c1, c", FideId = "C1" });
        db.LeagueOnlineAccounts.Add(new LeagueOnlineAccount { FideId = "B1", Site = "lichess", UserName = "sicher1", Url = "u", Confidence = "sicher" });
        await db.SaveChangesAsync();
        var s = (await svc.CreateShareAsync(TestClubs.Home, 1, 1, "A", null, default))!;
        var controller = new RookHub.Api.Controllers.League.LeagueShareController(svc);
        var accounts = new LeagueOnlineAccountService(db);
        var req = new RookHub.Api.Controllers.League.LeagueShareController.ShareAccountRequest("lichess", "https://lichess.org/@/NeuerB3", " vom Gegner selbst ");

        var ok = Assert.IsType<Microsoft.AspNetCore.Mvc.OkObjectResult>(await controller.AddAccount(s.Token, "B3", req, accounts, default));
        Assert.Equal("NeuerB3", (string?)((System.Text.Json.Nodes.JsonObject)ok.Value!)["user"]);
        var acc = await db.LeagueOnlineAccounts.SingleAsync(a => a.FideId == "B3");
        Assert.Equal(("sicher", "anonym", LeagueClubService.ShareHashOf(s.Token)), (acc.Confidence, acc.AddedBy, acc.AddedShareHash));
        Assert.Equal("Über einen Teilen-Link hinzugefügt (anonym): vom Gegner selbst", acc.Evidence);

        // Nur Spieler der geteilten Begegnung, nur mit gültigem Link; ein Konto eines anderen Spielers nimmt der Link nicht.
        Assert.IsType<Microsoft.AspNetCore.Mvc.NotFoundResult>(await controller.AddAccount(s.Token, "C1", req, accounts, default));
        Assert.IsType<Microsoft.AspNetCore.Mvc.NotFoundResult>(await controller.AddAccount("falsch", "B3", req, accounts, default));
        var taken = Assert.IsType<Microsoft.AspNetCore.Mvc.BadRequestObjectResult>(await controller.AddAccount(s.Token, "B2",
            new("lichess", "sicher1", null), accounts, default));
        Assert.Contains("takenElsewhere", System.Text.Json.JsonSerializer.Serialize(taken.Value));
        var twice = Assert.IsType<Microsoft.AspNetCore.Mvc.BadRequestObjectResult>(await controller.AddAccount(s.Token, "B3", req, accounts, default));
        Assert.Contains("duplicate", System.Text.Json.JsonSerializer.Serialize(twice.Value));
        Assert.Single(await db.LeagueOnlineAccounts.Where(a => a.FideId == "B3").ToListAsync());

        // R2-005: über die Runden-Schreibweise „{token}~{runde}" desselben Links hängt der Vermerk am Token der Link-Zeile
        // (vorher am Routenwert — ein anderer Hash für denselben Link).
        Assert.IsType<Microsoft.AspNetCore.Mvc.OkObjectResult>(await controller.AddAccount(s.Token + "~1", "B2",
            new("lichess", "NeuerB2", null), accounts, default));
        Assert.Equal(LeagueClubService.ShareHashOf(s.Token),
            (await db.LeagueOnlineAccounts.SingleAsync(a => a.FideId == "B2" && a.UserName == "NeuerB2")).AddedShareHash);

        // Angemeldet eingetragen: der Nutzername steht da; das Konto-JSON zeigt ihn.
        var (byUser, _) = await accounts.CreateAsync("C1", new("chess.com", "cee1", true, null), default, "patrik");
        Assert.Equal("patrik", (string?)LeagueOnlineAccountService.ToJson(byUser!, full: true)["addedBy"]);
        Assert.Null(LeagueOnlineAccountService.ToJson(byUser!, full: true, hidden: true)["addedBy"]);
        db.Dispose();
    }

    [Fact]
    public async Task Share_ProvisionalRound_IsShareable_AndRevokedLinkIsGone()
    {
        var (db, svc) = ShareFixture();
        Assert.NotNull(await svc.CreateShareAsync(TestClubs.Home, 1, 3, "A", null, default));   // spätere Runde: vorläufige Prognose (2026-10-06)
        var s = await svc.CreateShareAsync(TestClubs.Home, 1, 2, "A", null, default);
        Assert.NotNull(s);
        Assert.True(await svc.DeleteShareAsync(TestClubs.Home, s!.Token, default));
        Assert.Null(await svc.PublicShareAsync(s.Token, default));
        db.Dispose();
    }

    [Fact]
    public async Task Share_ExpiredButNotCleanedUp_IsReplacedByAFreshLink()
    {
        var (db, svc) = ShareFixture();
        db.LeagueShares.Add(new LeagueShare { ClubId = TestClubs.HomeId, Token = "abgelaufenabgelaufen1234", Tnr = 1, Round = 1, Team = "A", Expires = new DateOnly(2020, 1, 1) });
        db.SaveChanges();
        var s = await svc.CreateShareAsync(TestClubs.Home, 1, 1, "A", 7, default);
        Assert.NotNull(s);
        Assert.NotEqual("abgelaufenabgelaufen1234", s!.Token);
        Assert.True(s.Expires >= DateOnly.FromDateTime(DateTime.UtcNow).AddMonths(LeagueService.ShareKeepMonths));
        Assert.NotNull(await svc.PublicShareAsync(s.Token, default));
        Assert.Single(db.LeagueShares.Where(x => x.Tnr == 1 && x.Round == 1 && x.Team == "A"));
        db.Dispose();
    }

    /// <summary>0.899.0, Wunsch 2026-11-08: „der anonyme Link soll es ermöglichen, innerhalb der Liga, in der er geteilt wurde, die
    /// Runden zu wechseln" — <c>{token}~{runde}</c> zeigt dieselbe Mannschaft in einer anderen teilbaren Runde.</summary>
    [Fact]
    public async Task Share_RoundSuffix_SwitchesRoundWithinLeague()
    {
        var (db, svc) = ShareFixture();
        var s = await svc.CreateShareAsync(TestClubs.Home, 1, 1, "A", 7, default);
        var pub = await svc.PublicShareAsync(s!.Token, default);
        var rounds = pub!["rounds"]!.AsArray().Select(r => r!["round"]!.GetValue<int>()).ToList();
        Assert.Contains(1, rounds);
        Assert.Contains(2, rounds);

        var other = await svc.PublicShareAsync(s.Token + "~2", default);
        Assert.NotNull(other);
        Assert.Equal(2, other!["round"]!.GetValue<int>());
        Assert.Equal("A", other["team"]!.GetValue<string>());
        Assert.Equal((1, 2, "A"), await svc.ShareFixtureAsync(s.Token + "~2", default));
        Assert.Equal(s.Token, await svc.ValidShareTokenAsync(s.Token + "~2", default));   // Deckel/Vermerk am Link, nicht an der Runde
        Assert.NotEqual(pub["fixture"]!.ToJsonString(), other["fixture"]!.ToJsonString());

        Assert.Null(await svc.PublicShareAsync(s.Token + "~99", default));   // gibt es in der Liga nicht
        Assert.Null(await svc.ShareFixtureAsync(s.Token + "~99", default));
        Assert.Null(await svc.PublicShareAsync("unbekanntunbekannt123456~2", default));
        Assert.Equal(("abc", (int?)null), LeagueService.SplitShareToken("abc"));
        Assert.Equal(("abc~x", (int?)null), LeagueService.SplitShareToken("abc~x"));
        Assert.Equal(("abc", (int?)3), LeagueService.SplitShareToken("abc~3"));
        db.Dispose();
    }

    [Fact]
    public async Task Share_Expired_IsHidden()
    {
        var (db, svc) = ShareFixture();
        db.LeagueShares.Add(new LeagueShare { ClubId = TestClubs.HomeId, Token = "abcdefghijklmnopqrstuvwx", Tnr = 1, Round = 1, Team = "A", Expires = new DateOnly(2020, 1, 1) });
        db.SaveChanges();
        Assert.Null(await svc.PublicShareAsync("abcdefghijklmnopqrstuvwx", default));
        db.Dispose();
    }
}
