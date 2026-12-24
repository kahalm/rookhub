using System.Globalization;
using System.Net;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.League;

namespace RookHub.Api.Tests.League;

/// <summary>
/// Team-Suche (0.612.0): Stellungs-Fingerabdruck, das Lesen der Lichess-Antworten (Team-Suche, Mitglieder, Team-Battles,
/// Ergebnisse — Felder wie in den öffentlichen Schnittstellen, nachgesehen am 2026-09-30) und der ganze Weg vom Tiroler Team
/// zum Vorschlag, über den Klarnamen und über die Stellungen.
/// </summary>
public class LeagueTeamScoutTests : IDisposable
{
    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);

    public void Dispose() => _db.Dispose();

    private static string[] Moves(string line) => line.Split(' ', StringSplitOptions.RemoveEmptyEntries);

    private const string Ruy = "e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O h3 Nb8 d4 Nbd7";
    private const string Qgd = "d4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O Nf3 h6 Bh4 b6 cxd5 Nxd5 Bxe7 Qxe7 Nxd5 exd5";

    // ── Fingerabdruck ──────────────────────────────────────────────────────────────────────────

    [Fact]
    public void OwnPositions_AfterOwnMoves_UpToMaxPly_StopsAtIllegal()
    {
        var w = LeagueFingerprint.OwnPositions(Moves("e4 e5 Nf3 Nc6"), white: true);
        Assert.Equal(new[] { 1, 3 }, w.Keys.OrderBy(k => k));
        Assert.Equal("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b", w[1]);
        Assert.Equal(new[] { 2, 4 }, LeagueFingerprint.OwnPositions(Moves("e4 e5 Nf3 Nc6"), white: false).Keys.OrderBy(k => k));
        Assert.Equal(new[] { 1 }, LeagueFingerprint.OwnPositions(Moves("e4 e4 Nf3"), white: true).Keys);     // 2…e4 geht nicht
        Assert.Equal(LeagueFingerprint.MaxPly - 1, LeagueFingerprint.OwnPositions(Moves(Ruy + " Nbd2 Bb7"), white: true).Keys.Max());
    }

    [Fact]
    public void Depth_MeanDeepestSharedPly_CountsTranspositions()
    {
        var r = new LeagueFingerprint.Repertoire();
        r.Add(Moves("e4 e5 Nf3 Nc6 Bb5"), white: true);
        r.Add(Moves("Nf3 d5 d4 Nf6"), white: true);
        var games = new List<(IReadOnlyList<string>, bool)>
        {
            (Moves("e4 e5 Nf3 Nc6 Bc4 Bc5"), true),         // bis 3.? gleich → Halbzug 3
            (Moves("d4 d5 Nf3 Nf6"), true),                 // Zugumstellung: nach 2.Nf3 dieselbe Stellung wie nach 2.d4 → Halbzug 3
            (Moves("c4 e5"), true),                          // nichts gemeinsam
            (Moves("e4 e5 Nf3 Nc6"), false),                 // Schwarz: das Repertoire hat keine Schwarzpartien
        };
        Assert.Equal((3 + 3 + 0 + 0) / 4.0, LeagueFingerprint.Depth(games, r));
        Assert.Equal(0, LeagueFingerprint.Depth(new List<(IReadOnlyList<string>, bool)>(), r));
    }

    [Fact]
    public void Usable_DropsBullet_OnlyWithEnoughOtherGames()
    {
        var many = Enumerable.Repeat("blitz", 50).Concat(Enumerable.Repeat("bullet", 10)).ToList();
        Assert.Equal(50, LeagueFingerprint.Usable(many, s => s).Count);
        var few = Enumerable.Repeat("blitz", 10).Concat(Enumerable.Repeat("bullet", 5)).ToList();
        Assert.Equal(15, LeagueFingerprint.Usable(few, s => s).Count);
    }

    [Fact]
    public void Best_RatioToSecond_AndSingleHit()
    {
        var b = LeagueFingerprint.Best(new Dictionary<string, double> { ["a"] = 4, ["b"] = 2, ["c"] = 0 })!.Value;
        Assert.Equal(("a", 4.0, 2.0, (string?)"b"), (b.Fide, b.Depth, b.Ratio, b.Second));
        var one = LeagueFingerprint.Best(new Dictionary<string, double> { ["a"] = 3, ["b"] = 0 })!.Value;
        Assert.Equal((30.0, (string?)null), (one.Ratio, one.Second));                     // ein Zweiter ohne Treffer zählt 0,1
        Assert.Null(LeagueFingerprint.Best(new Dictionary<string, double> { ["a"] = 0 }));
    }

    // ── Lesen ──────────────────────────────────────────────────────────────────────────────────

    [Fact]
    public void ClubKeys_WholeWords_BothUmlautSpellings()
    {
        var places = LeagueTeamScout.DefaultPlaces;
        Assert.Equal(new[] { "kufstein", "woergl" }, LeagueTeamScout.ClubKeys("SPG Kufstein / Wörgl", places));
        Assert.Equal(new[] { "woergl" }, LeagueTeamScout.ClubKeys("Schachklub Worgl", places));
        Assert.Equal(new[] { "innsbruck" }, LeagueTeamScout.ClubKeys("Schachklub Innsbruck-Pradl", places));
        Assert.Empty(LeagueTeamScout.ClubKeys("Hallo Schach", places));                    // „Hallo" ist nicht Hall
        Assert.True(LeagueTeamScout.IsLocalTeam("SK Hall in Tirol", places));
        Assert.False(LeagueTeamScout.IsLocalTeam("Chess Club Berlin", places));
    }

    [Fact]
    public void ClubKeys_Bavaria_AdjectivesSpellingsAndAreaTeams()
    {
        var by = LeagueOnlineRegions.Bayern;
        Assert.Equal(new[] { "gauting" }, by.ClubKeys("Gautinger SC"));
        Assert.Equal(new[] { "windach" }, by.ClubKeys("Windacher Chess Academy"));
        Assert.Equal(new[] { "toelz" }, by.ClubKeys("Tölzer Schachtiger"));
        Assert.Equal(new[] { "toelz" }, by.ClubKeys("Schachfreunde Bad Tolz"));                    // ohne Umlaut
        Assert.Equal(new[] { "muenchen" }, by.ClubKeys("Münchner SC 1836"));
        Assert.Equal(new[] { "muenchen" }, by.ClubKeys("FC Bayern München Schachabteilung"));
        Assert.Equal(new[] { "weilheim" }, by.ClubKeys("SK Weilheim II"));
        Assert.Equal(new[] { "weilheim" }, by.ClubKeys("SK Weilheim und Freunde"));
        Assert.Empty(by.ClubKeys("Grobes Schach"));                                                 // kommt über die festen Teams
        // Kreis/Bezirk: in der Suche ja, als Verein nie
        Assert.True(by.IsLocalTeam("Schachkreis Zugspitze"));
        Assert.Empty(by.ClubKeys("Schachkreis Zugspitze"));
        Assert.Empty(by.ClubKeys("Schachbezirk Oberbayern"));
        Assert.Empty(by.ClubKeys("Schachkreis Ingolstadt-Freising"));
        Assert.False(by.IsLocalTeam("FC Bayern Fans"));                                              // „Bayern" allein nicht
        // Tirol bleibt beim Ortsnamen ohne „…er"
        Assert.Empty(LeagueOnlineRegions.Tirol.ClubKeys("Schwazer Schachfreunde"));
        Assert.Equal(new[] { "schwaz" }, LeagueOnlineRegions.Tirol.ClubKeys("SK Schwaz 2"));
        Assert.Contains("schachkreis-zugspitze", LeagueOnlineRegions.BayernTeams);
        Assert.DoesNotContain(LeagueOnlineRegions.BayernTeams, t => t.Contains("jugend"));
    }

    [Fact]
    public void Regions_FromConfiguration()
    {
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["LeagueOnline:TeamPlaces"] = "Kufstein", ["LeagueOnline:TeamPlaces:bayern"] = "Weilheim, Zugspitze", ["LeagueOnline:Teams:bayern"] = "a,b",
        }).Build();
        var regions = LeagueOnlineRegions.Configured(config);
        Assert.Equal(new[] { "Kufstein" }, regions[0].Places);
        Assert.Equal(new[] { "Weilheim", "Zugspitze" }, regions[1].Places);
        Assert.Equal(new[] { "a", "b" }, regions[1].FixedTeams);
        Assert.Equal(new[] { "Weilheim" }, regions[1].ClubPlaces);
        Assert.Same(LeagueOnlineRegions.Bayern, LeagueOnlineRegions.Configured(null)[1]);
    }

    [Fact]
    public void Parse_TeamSearchMembersBattlesAndResults()
    {
        Assert.Equal(new[] { ("sk-kufstein", "SK Kufstein") },
            LeagueTeamScout.ParseTeamSearch("""{"currentPage":1,"currentPageResults":[{"id":"sk-kufstein","name":"SK Kufstein","nbMembers":12}],"nbResults":1}"""));
        Assert.Equal(new[] { "Katzenpapa", "trigonias" }, LeagueTeamScout.ParseTeamMembers(
            "{\"id\":\"katzenpapa\",\"username\":\"Katzenpapa\"}\n{\"id\":\"trigonias\"}\nkaputt\n"));
        Assert.Equal(new[] { "tb1" }, LeagueTeamScout.ParseTeamBattles(
            "{\"id\":\"tb1\",\"teamBattle\":{\"teams\":[\"sk-kufstein\",\"x\"],\"nbLeaders\":5}}\n{\"id\":\"ar2\",\"fullName\":\"Arena\"}\n"));
        var teams = LeagueTeamScout.ParseBattleTeams("""{"id":"tb1","teamBattle":{"teams":{"sk-kufstein":["SK Kufstein",null],"x":"X Team"}}}""");
        Assert.Equal(("SK Kufstein", "X Team"), (teams["sk-kufstein"], teams["x"]));
        Assert.Empty(LeagueTeamScout.ParseBattleTeams("""{"id":"ar2"}"""));
        Assert.Equal(new[] { ("Trigonias", (string?)"sk-kufstein"), ("Solo", (string?)null) }, LeagueTeamScout.ParseResults(
            "{\"rank\":1,\"score\":20,\"username\":\"Trigonias\",\"team\":\"sk-kufstein\"}\n{\"rank\":2,\"username\":\"Solo\"}\n"));
    }

    // ── Der ganze Weg ──────────────────────────────────────────────────────────────────────────

    private sealed class FakeHttp(Func<HttpRequestMessage, HttpResponseMessage> answer) : HttpMessageHandler
    {
        public readonly List<string> Urls = new();
        public HttpResponseMessage Answer(HttpRequestMessage r) => answer(r);
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Urls.Add(request.Method + " " + request.RequestUri);
            return Task.FromResult(answer(request));
        }
    }

    private static HttpResponseMessage Ok(string body) => new(HttpStatusCode.OK) { Content = new StringContent(body, Encoding.UTF8) };
    private static HttpResponseMessage Status(HttpStatusCode c) => new(c) { Content = new StringContent("") };

    /// <summary>25 Schnellpartien von Trigonias mit Weiß, alle Spanisch.</summary>
    private static string OnlineGames(string line, string user = "Trigonias", int n = 25) => string.Join("\n", Enumerable.Range(0, n).Select(i =>
        "{\"id\":\"g" + i + "\",\"rated\":true,\"variant\":\"standard\",\"speed\":\"rapid\",\"createdAt\":" + (1_700_000_000_000L + i * 60_000)
        + ",\"status\":\"mate\",\"winner\":\"white\",\"players\":{\"white\":{\"user\":{\"name\":\"" + user + "\",\"id\":\"" + user.ToLowerInvariant() + "\"},\"rating\":1950},"
        + "\"black\":{\"user\":{\"name\":\"Opp" + i + "\",\"id\":\"opp" + i + "\"},\"rating\":1900}},\"moves\":\"" + line + "\"}"));

    /// <summary>Lichess mit einem Tiroler Team (SK Kufstein) samt einem Team-Battle und einem fremden Team.</summary>
    private static FakeHttp World(int year = 1987, int trigRating = 2100, string battleUser = "Trigonias", string onlineLine = Ruy) => new(req =>
    {
        var u = req.RequestUri!.ToString();
        var bu = battleUser.ToLowerInvariant();
        if (u.Contains("/api/team/search"))
            return Ok("""{"currentPage":1,"currentPageResults":[{"id":"sk-kufstein","name":"SK Kufstein"},{"id":"ccb","name":"Chess Club Berlin"}]}""");
        if (u.Contains("/api/team/sk-kufstein/users"))
            return Ok("{\"id\":\"katzenpapa\",\"username\":\"Katzenpapa\"}\n{\"id\":\"" + bu + "\",\"username\":\"" + battleUser + "\"}\n");
        if (u.Contains("/api/team/sk-kufstein/arena"))
            return Ok("{\"id\":\"tb1\",\"teamBattle\":{\"teams\":[\"sk-kufstein\",\"x\"]}}\n{\"id\":\"ar2\"}\n");
        if (u.EndsWith("/api/tournament/tb1"))
            return Ok("""{"id":"tb1","fullName":"Online TMM 2021 Runde 3 Team Battle","teamBattle":{"teams":{"sk-kufstein":["SK Kufstein",null],"x":["X Team",null]}}}""");
        if (u.Contains("/api/tournament/tb1/results"))
            return Ok("{\"username\":\"" + battleUser + "\",\"team\":\"sk-kufstein\"}\n{\"username\":\"Fremder\",\"team\":\"x\"}\n");
        if (u.EndsWith("/api/users"))
            return Ok("""[{"id":"katzenpapa","username":"Katzenpapa","profile":{"flag":"AT","realName":"Max Muster"}},"""
                + "{\"id\":\"" + bu + "\",\"username\":\"" + battleUser + "\",\"perfs\":{\"rapid\":{\"games\":200,\"rating\":" + trigRating + "}}}]");
        if (u.Contains("/api/games/user/" + bu)) return Ok(OnlineGames(onlineLine, battleUser));
        if (u.Contains("/api/fide/player/")) return Ok("{\"id\":1,\"federation\":\"AUT\",\"year\":" + year + "}");
        return Status(HttpStatusCode.NotFound);
    });

    private LeagueTeamScout Scout(FakeHttp http, int rateLimitWaits = 3, TimeSpan? rateLimitBudget = null) =>
        new(_db, new HttpClient(http), NullLogger<LeagueTeamScout>.Instance,
            new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["LeagueOnline:TeamPlaces"] = "Kufstein" }).Build())
        { Pause = TimeSpan.Zero, RetryPause = TimeSpan.Zero, PoolPause = TimeSpan.Zero, RateLimitCooldown = TimeSpan.Zero, RateLimitWaits = rateLimitWaits,
          RateLimitBudget = rateLimitBudget ?? TimeSpan.FromMinutes(15) };

    private static string Pgn(string white, string whiteFide, string black, string line, int year) =>
        $"[Event \"Liga\"]\n[Date \"{year}.01.01\"]\n[White \"{white}\"]\n[Black \"{black}\"]\n[WhiteFideId \"{whiteFide}\"]\n[Result \"1-0\"]\n\n"
        + string.Join(" ", Moves(line).Select((m, i) => i % 2 == 0 ? $"{i / 2 + 1}. {m}" : m)) + " 1-0\n\n";

    /// <summary>Muster (222) spielt Spanisch, Huber (333) Damengambit — beide für Kufstein, Maier (444) für Innsbruck.</summary>
    private async Task SeedAsync(string hubersLine = Qgd)
    {
        _db.LeagueTournaments.Add(new LeagueTournament { Tnr = 1, Name = "Landesliga", Season = "2026/27", League = "LL", Stage = "x" });
        _db.LeaguePlayers.AddRange(
            new LeaguePlayer { Tnr = 1, Team = "Kufstein 1", Name = "Muster, Max", NameKey = "muster, max", FideId = "222", Fed = "AUT", EloI = 1900 },
            new LeaguePlayer { Tnr = 1, Team = "Kufstein 2", Name = "Huber, Franz", NameKey = "huber, franz", FideId = "333", Fed = "AUT", EloI = 1800 },
            new LeaguePlayer { Tnr = 1, Team = "Innsbruck 1", Name = "Maier, Anna", NameKey = "maier, anna", FideId = "444", Fed = "AUT", EloI = 1700 });
        _db.LeaguePlayerProfiles.AddRange(
            new LeaguePlayerProfile { FideId = "222", Name = "Muster, Max", Pgn = Pgn("Muster, Max", "222", "Gegner, A", Ruy, 2024) + Pgn("Muster, Max", "222", "Gegner, B", Ruy, 2023) },
            new LeaguePlayerProfile { FideId = "333", Name = "Huber, Franz", Pgn = Pgn("Huber, Franz", "333", "Gegner, C", hubersLine, 2024) },
            new LeaguePlayerProfile { FideId = "444", Name = "Maier, Anna", Pgn = Pgn("Maier, Anna", "444", "Gegner, D", Ruy, 2024) });
        await _db.SaveChangesAsync();
    }

    [Fact]
    public async Task Pool_TakesMembersAndBattlePlayersOfLocalTeamsOnly()
    {
        var http = World();
        Assert.Equal(2, await Scout(http).RefreshPoolAsync(default));
        var pool = await _db.LeagueScoutAccounts.OrderBy(a => a.UserName).ToListAsync();
        Assert.Equal(new[] { "katzenpapa", "trigonias" }, pool.Select(a => a.UserName));
        Assert.Equal(("SK Kufstein", (string?)null), (pool[0].Teams, pool[0].PlayedFor));
        Assert.Equal(("Trigonias", "SK Kufstein", (string?)"SK Kufstein"), (pool[1].DisplayName, pool[1].Teams, pool[1].PlayedFor));
        Assert.Equal(((string?)null, (string?)"Online TMM 2021"), (pool[0].Events, pool[1].Events));   // Serie ohne Runde (0.619.0)
        Assert.DoesNotContain(http.Urls, x => x.Contains("/api/team/ccb/"));                 // nicht Tirol
        Assert.DoesNotContain(http.Urls, x => x.Contains("/api/tournament/ar2"));            // kein Team-Battle
        Assert.Equal(0, await Scout(World()).RefreshPoolAsync(default));                      // derselbe Stand: nichts Neues
    }

    /// <summary>Lichess in Oberbayern: die Suche findet „SK Weilheim und Freunde" (und dessen Jugend-Team), die festen Teams bringen
    /// den Kreis und „grobes-schach" (SC Gröbenzell), ein ZugLiga-Battle und ein Jugend-Battle.</summary>
    private static FakeHttp Bavaria() => new(req =>
    {
        var u = req.RequestUri!.ToString();
        if (u.Contains("/api/team/search"))
            return u.Contains("text=Weilheim")
                ? Ok("""{"currentPageResults":[{"id":"sk-weilheim-und-freunde","name":"SK Weilheim und Freunde"},{"id":"sk-weilheim-jugend","name":"SK Weilheim Jugend"},{"id":"x","name":"Chess Club Berlin"}]}""")
                : Ok("""{"currentPageResults":[]}""");
        if (u.EndsWith("/api/team/schachkreis-zugspitze")) return Ok("""{"id":"schachkreis-zugspitze","name":"Schachkreis Zugspitze"}""");
        if (u.EndsWith("/api/team/grobes-schach")) return Ok("""{"id":"grobes-schach","name":"Grobes Schach"}""");
        if (u.Contains("/api/team/sk-weilheim-und-freunde/users")) return Ok("{\"username\":\"Weilheimer\"}\n");
        if (u.Contains("/api/team/schachkreis-zugspitze/users")) return Ok("{\"username\":\"Kreisler\"}\n");
        if (u.Contains("/api/team/grobes-schach/users")) return Ok("{\"username\":\"Groebi\"}\n");
        if (u.Contains("/api/team/sk-weilheim-jugend/")) return Ok("{\"username\":\"Kind\"}\n");
        if (u.Contains("/api/team/schachkreis-zugspitze/arena"))
            return Ok("{\"id\":\"zl1\",\"teamBattle\":{}}\n{\"id\":\"jl1\",\"teamBattle\":{}}\n");
        if (u.EndsWith("/api/tournament/zl1"))
            return Ok("""{"id":"zl1","fullName":"1-ZugLiga 1-21 7+3 Team Battle","teamBattle":{"teams":{"sk-weilheim-und-freunde":["SK Weilheim und Freunde",null],"grobes-schach":["Grobes Schach",null]}}}""");
        if (u.EndsWith("/api/tournament/jl1"))
            return Ok("""{"id":"jl1","fullName":"1-ZugJugendLiga 1-21 7+3 Team Battle","teamBattle":{"teams":{"sk-weilheim-und-freunde":["SK Weilheim und Freunde",null]}}}""");
        if (u.Contains("/api/tournament/zl1/results"))
            return Ok("{\"username\":\"Spieler1\",\"team\":\"sk-weilheim-und-freunde\"}\n{\"username\":\"Groebi\",\"team\":\"grobes-schach\"}\n");
        if (u.Contains("/api/tournament/jl1/results")) return Ok("{\"username\":\"Kind2\",\"team\":\"sk-weilheim-und-freunde\"}\n");
        return Status(HttpStatusCode.NotFound);
    });

    [Fact]
    public async Task Pool_Bavaria_SearchPlusFixedTeams_NoYouth_OnlyRegionsWithLeagues()
    {
        _db.LeagueTournaments.Add(new LeagueTournament { Tnr = 912_026_001, Name = "Zugspitzliga", Season = "2026/27", League = "ZL", Stage = "Liga", Source = ZugspitzeSource.Source });
        await _db.SaveChangesAsync();
        var http = Bavaria();
        var scout = new LeagueTeamScout(_db, new HttpClient(http), NullLogger<LeagueTeamScout>.Instance,
            new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["LeagueOnline:TeamPlaces:bayern"] = "Weilheim,Zugspitze", ["LeagueOnline:Teams:bayern"] = "schachkreis-zugspitze,grobes-schach,sk-foo-jugend",
            }).Build())
        { Pause = TimeSpan.Zero, RetryPause = TimeSpan.Zero, PoolPause = TimeSpan.Zero, RateLimitCooldown = TimeSpan.Zero };
        Assert.Equal(4, await scout.RefreshPoolAsync(default));
        var pool = await _db.LeagueScoutAccounts.OrderBy(a => a.UserName).ToDictionaryAsync(a => a.UserName);
        Assert.Equal(new[] { "groebi", "kreisler", "spieler1", "weilheimer" }, pool.Keys);                // keine Jugend
        Assert.Equal(("Schachkreis Zugspitze", (string?)null), (pool["kreisler"].Teams, pool["kreisler"].PlayedFor));
        Assert.Equal(("SK Weilheim und Freunde", (string?)"ZugLiga"), (pool["spieler1"].PlayedFor, pool["spieler1"].Events));
        Assert.Equal("Grobes Schach", pool["groebi"].PlayedFor);
        Assert.DoesNotContain(http.Urls, x => x.Contains("jugend"));                                       // Jugend-Teams nie gelesen
        Assert.DoesNotContain(http.Urls, x => x.Contains("/api/tournament/jl1/results"));                  // Jugend-Battle übersprungen
        Assert.DoesNotContain(http.Urls, x => x.Contains("text=Kufstein") || x.Contains("text=Tirol"));    // keine Tiroler Ligen → kein Tirol
    }

    [Fact]
    public async Task CurrentSeason_PerRegion_TyroleanPlayersStayWithBavarianLeaguesAhead()
    {
        // Bis 0.710.0 galt die jüngste Saison ÜBERHAUPT — mit Zugspitze 2026/27 vor Tirol 2025/26 fielen die Tiroler heraus.
        _db.LeagueTournaments.AddRange(
            new LeagueTournament { Tnr = 1, Name = "LL alt", Season = "2024/25", League = "LL", Stage = "Liga" },
            new LeagueTournament { Tnr = 2, Name = "LL", Season = "2025/26", League = "LL", Stage = "Liga" },
            new LeagueTournament { Tnr = 912_026_001, Name = "ZL", Season = "2026/27", League = "ZL", Stage = "Liga", Source = ZugspitzeSource.Source },
            new LeagueTournament { Tnr = 912_025_001, Name = "ZL alt", Season = "2025/26", League = "ZL", Stage = "Liga", Source = ZugspitzeSource.Source });
        await _db.SaveChangesAsync();
        Assert.Equal(new[] { 2, 912_026_001 }, (await LeagueOnlineRegions.CurrentSeasonTnrsAsync(_db, default)).OrderBy(x => x));
        var seasons = await LeagueOnlineRegions.CurrentSeasonsAsync(_db, default);
        Assert.Equal(("2025/26", "2026/27"), (seasons["tirol"], seasons["bayern"]));
    }

    [Fact]
    public async Task Check_BavarianRealName_GermanProfile_BecomesASuggestion()
    {
        _db.LeagueTournaments.Add(new LeagueTournament { Tnr = 912_026_001, Name = "ZL", Season = "2026/27", League = "ZL", Stage = "Liga", Source = ZugspitzeSource.Source });
        _db.LeaguePlayers.Add(new LeaguePlayer { Tnr = 912_026_001, Team = "SK Weilheim II", Name = "Mustermann, Hans", NameKey = "mustermann, hans", FideId = "777", EloN = 1900 });
        _db.LeagueScoutAccounts.Add(new LeagueScoutAccount { UserName = "isarwolf", DisplayName = "Isarwolf", Teams = "Schachkreis Zugspitze", FoundAt = DateTime.UtcNow });
        await _db.SaveChangesAsync();
        var http = new FakeHttp(req =>
        {
            var u = req.RequestUri!.ToString();
            if (u.EndsWith("/api/users"))
                return Ok("""[{"id":"isarwolf","username":"Isarwolf","profile":{"flag":"DE","realName":"Hans Mustermann","location":"Weilheim"},"perfs":{"blitz":{"games":200,"rating":2050}}}]""");
            if (u.Contains("/api/fide/player/")) return Ok("{\"id\":777,\"federation\":\"GER\",\"year\":1970}");
            return Status(HttpStatusCode.NotFound);
        });
        Assert.False(await Scout(http).RunOnceAsync(TimeSpan.FromMinutes(1), refreshPool: false, default));
        var sugg = Assert.Single(await _db.LeagueAccountSuggestions.ToListAsync());
        Assert.Equal(("777", "Isarwolf", LeagueTeamScout.Source), (sugg.FideId, sugg.UserName, sugg.Source));
        Assert.Contains("Land Deutschland", sugg.Evidence);
        Assert.Contains("Bayerischer Ort im Profil", sugg.Evidence);
        Assert.StartsWith("Mitglied im Lichess-Team „Schachkreis Zugspitze“", sugg.Evidence);
    }

    /// <summary>G1-008: eine Zeitüberschreitung bei EINEM Konto hält die Team-Suche nicht an — das Konto bekommt einen Vermerk
    /// („morgen wieder“), das nächste wird geprüft. Vorher flog die TaskCanceledException aus RunOnceAsync, das Konto blieb
    /// ungeprüft vorn in der Warteschlange.</summary>
    [Fact]
    public async Task Run_TimeoutOnOneAccount_NotesItAndChecksTheNext()
    {
        _db.LeagueTournaments.Add(new LeagueTournament { Tnr = 912_026_001, Name = "ZL", Season = "2026/27", League = "ZL", Stage = "Liga", Source = ZugspitzeSource.Source });
        _db.LeaguePlayers.Add(new LeaguePlayer { Tnr = 912_026_001, Team = "SK Weilheim II", Name = "Mustermann, Hans", NameKey = "mustermann, hans", FideId = "777", EloN = 1900 });
        _db.LeagueScoutAccounts.AddRange(
            new LeagueScoutAccount { UserName = "aaa", DisplayName = "aaa", Teams = "Schachkreis Zugspitze", FoundAt = DateTime.UtcNow },
            new LeagueScoutAccount { UserName = "zzz", DisplayName = "zzz", Teams = "Schachkreis Zugspitze", FoundAt = DateTime.UtcNow });
        await _db.SaveChangesAsync();
        var http = new FakeHttp(req =>
        {
            var u = req.RequestUri!.ToString();
            if (u.EndsWith("/api/users"))
                return Ok("""[{"id":"aaa","username":"aaa","profile":{"flag":"DE","realName":"Hans Mustermann"}},{"id":"zzz","username":"zzz","profile":{}}]""");
            if (u.Contains("/api/fide/player/")) throw new TaskCanceledException("Zeitüberschreitung");
            return Status(HttpStatusCode.NotFound);
        });

        Assert.False(await Scout(http).RunOnceAsync(TimeSpan.FromMinutes(1), refreshPool: false, default));

        var rows = await _db.LeagueScoutAccounts.AsNoTracking().OrderBy(a => a.UserName).ToListAsync();
        Assert.StartsWith("Abruf gescheitert", rows[0].Result);
        Assert.NotNull(rows[0].CheckedAt);
        Assert.NotNull(rows[1].CheckedAt);
        Assert.DoesNotContain("Abruf gescheitert", rows[1].Result);
        Assert.Empty(await _db.LeagueAccountScans.ToListAsync());   // halbe Änderung aus CheckAsync verworfen
    }

    // UI-Sweep 2026-10-11 (r2-l-same-account): „Hans Schmidt" passt auf „Schmidt, Hans" (SC Garching 4) und „Schmidt, Hans
    // Christoph" (SC Haar 1) — das Konto spielte für SC Garching, also bekommt nur der Garchinger den Vorschlag.
    [Fact]
    public async Task Check_RealNameFitsTwoPlayers_TheClubDecides()
    {
        _db.LeagueTournaments.Add(new LeagueTournament { Tnr = 912_026_001, Name = "BOL", Season = "2026/27", League = "BOL", Stage = "Liga", Source = ZugspitzeSource.Source });
        _db.LeaguePlayers.AddRange(
            new LeaguePlayer { Tnr = 912_026_001, Team = "SC Garching 4", Name = "Schmidt, Hans", NameKey = "schmidt, hans", FideId = "301", EloN = 2070 },
            new LeaguePlayer { Tnr = 912_026_001, Team = "SC Haar 1", Name = "Schmidt, Hans Christoph", NameKey = "schmidt, hans christoph", FideId = "302", EloN = 1962 });
        _db.LeagueScoutAccounts.Add(new LeagueScoutAccount { UserName = "shape62", DisplayName = "Shape62", PlayedFor = "SC Garching 1980 e.V.", FoundAt = DateTime.UtcNow });
        await _db.SaveChangesAsync();
        var http = new FakeHttp(req =>
        {
            var u = req.RequestUri!.ToString();
            if (u.EndsWith("/api/users"))
                return Ok("""[{"id":"shape62","username":"Shape62","profile":{"flag":"DE","realName":"Hans Schmidt"},"perfs":{"blitz":{"games":200,"rating":2148}}}]""");
            if (u.Contains("/api/fide/player/")) return Ok("{\"federation\":\"GER\",\"year\":1970}");
            return Status(HttpStatusCode.NotFound);
        });
        await Scout(http).RunOnceAsync(TimeSpan.FromMinutes(1), refreshPool: false, default);
        var sugg = Assert.Single(await _db.LeagueAccountSuggestions.Where(x => x.UserName == "Shape62").ToListAsync());
        Assert.Equal("301", sugg.FideId);
        Assert.Equal("SC Garching 1980 e.V.", LeagueTeamScout.OriginClub(sugg.Evidence));
        Assert.True(LeagueTeamScout.SameClub("SC Garching 4", "SC Garching 1980 e.V.", LeagueRegions.Bayern));
        Assert.False(LeagueTeamScout.SameClub("SC Haar 1", "SC Garching 1980 e.V.", LeagueRegions.Bayern));
    }

    [Fact]
    public async Task Pool_SkipsATeamThatGivesNothing_AndReadsTheOnesAfterIt()
    {
        // 2026-09-30: „schachsport-union-innsbruck-team-2-mm-2021-osb-lv-tirol" hat seine Mitgliederliste verborgen
        // (401). Die Ausnahme flog durch RefreshPoolAsync, SaveChangesAsync am Ende wurde nie erreicht — kein Team
        // NACH ihm wurde je gelesen, LeagueScoutAccounts blieb seit der Einfuehrung leer. Das verborgene Team steht
        // hier bewusst VORN.
        var world = World();
        var http = new FakeHttp(req =>
        {
            var u = req.RequestUri!.ToString();
            if (u.Contains("/api/team/search"))
                return Ok("""{"currentPage":1,"currentPageResults":[{"id":"sk-kufstein-2","name":"SK Kufstein 2"},{"id":"sk-kufstein","name":"SK Kufstein"},{"id":"ccb","name":"Chess Club Berlin"}]}""");
            if (u.Contains("/api/team/sk-kufstein-2/")) return Status(HttpStatusCode.Unauthorized);
            return world.Answer(req);
        });
        Assert.Equal(2, await Scout(http).RefreshPoolAsync(default));
        var pool = await _db.LeagueScoutAccounts.OrderBy(a => a.UserName).ToListAsync();
        Assert.Equal(new[] { "katzenpapa", "trigonias" }, pool.Select(a => a.UserName));
        Assert.Equal((string?)"SK Kufstein", pool[1].PlayedFor);                              // das Battle lief trotzdem
    }

    [Fact]
    public async Task Pool_SkipsABattleThatGivesNothing_AndStillKeepsTheMembers()
    {
        var world = World();
        var http = new FakeHttp(req => req.RequestUri!.ToString().EndsWith("/api/tournament/tb1")
            ? Status(HttpStatusCode.Forbidden) : world.Answer(req));
        Assert.Equal(2, await Scout(http).RefreshPoolAsync(default));
        var pool = await _db.LeagueScoutAccounts.OrderBy(a => a.UserName).ToListAsync();
        Assert.Equal(new[] { "katzenpapa", "trigonias" }, pool.Select(a => a.UserName));      // die Mitglieder bleiben
        Assert.All(pool, a => Assert.Null(a.PlayedFor));                                      // das Battle war nicht zu lesen
    }

    [Fact]
    public async Task Pool_ATooManyRequests_StillEndsTheRun()
    {
        // Die Duldung gilt NUR fuer 401/403. Ein 429 ist eine RateLimitedException (erbt von Exception, nicht von
        // HttpRequestException) und muss durch den catch der Team-Schleife hindurchfliegen — sonst klopfte der
        // Durchgang nach der Drossel weiter an.
        var world = World();
        var http = new FakeHttp(req => req.RequestUri!.ToString().Contains("/api/team/sk-kufstein/users")
            ? Status(HttpStatusCode.TooManyRequests) : world.Answer(req));
        var scout = Scout(http, rateLimitWaits: 0);                                             // ohne Aussitzen
        await Assert.ThrowsAsync<LeagueOnlineSync.RateLimitedException>(() => scout.RefreshPoolAsync(default));
    }

    [Fact]
    public async Task Pool_RetriesOnceAfterATransientFailure_AndKeepsTheBattle()
    {
        // 01.10.2026 auf Prod: von 155 Team-Battles in Folge kamen 37 mit 502 zurueck, alle binnen drei Sekunden —
        // einzeln abgefragt antworten dieselben Kennungen mit 200. Ein 502 ist hier die Last, keine Auskunft.
        var world = World();
        var first = true;
        var http = new FakeHttp(req =>
        {
            if (req.RequestUri!.ToString().EndsWith("/api/tournament/tb1") && first) { first = false; return Status(HttpStatusCode.BadGateway); }
            return world.Answer(req);
        });
        Assert.Equal(2, await Scout(http).RefreshPoolAsync(default));
        var pool = await _db.LeagueScoutAccounts.OrderBy(a => a.UserName).ToListAsync();
        Assert.Equal((string?)"SK Kufstein", pool[1].PlayedFor);                              // der zweite Versuch trug
        Assert.Equal((string?)"Online TMM 2021", pool[1].Events);
        Assert.Equal(2, http.Urls.Count(x => x.EndsWith("/api/tournament/tb1")));             // genau EIN Wiederholversuch
    }

    [Fact]
    public async Task Pool_ATransientFailureThatStays_IsSkippedNotFatal()
    {
        var world = World();
        var http = new FakeHttp(req => req.RequestUri!.ToString().EndsWith("/api/tournament/tb1")
            ? Status(HttpStatusCode.ServiceUnavailable) : world.Answer(req));
        Assert.Equal(2, await Scout(http).RefreshPoolAsync(default));                          // die Mitglieder bleiben
        Assert.All(await _db.LeagueScoutAccounts.ToListAsync(), a => Assert.Null(a.PlayedFor));
        Assert.Equal(2, http.Urls.Count(x => x.EndsWith("/api/tournament/tb1")));             // zweimal versucht, dann Schluss
    }

    [Fact]
    public async Task Pool_SitsOutOneThrottle_AndFinishesTheRun()
    {
        // 01.10.2026 auf Prod: der Bestands-Aufbau traf Lichess' Drossel zweimal nach rund einer Minute (54 Abrufe in
        // 61 s) und verlor jedes Mal ALLES. Er sitzt sie jetzt aus — er laeuft nur alle 30 Tage, die Minute ist billig.
        var world = World();
        var throttled = true;
        var http = new FakeHttp(req =>
        {
            if (req.RequestUri!.ToString().Contains("/api/team/sk-kufstein/arena") && throttled) { throttled = false; return Status(HttpStatusCode.TooManyRequests); }
            return world.Answer(req);
        });
        Assert.Equal(2, await Scout(http).RefreshPoolAsync(default));
        var pool = await _db.LeagueScoutAccounts.OrderBy(a => a.UserName).ToListAsync();
        Assert.Equal((string?)"SK Kufstein", pool[1].PlayedFor);                               // das Battle kam noch dran
        Assert.Equal(2, http.Urls.Count(x => x.Contains("/api/team/sk-kufstein/arena")));      // derselbe Abruf, zweiter Versuch
    }

    /// <summary>Das Tor kennt die Restpause: jede Adresse wird einmal gedrosselt, danach antwortet sie.</summary>
    private static FakeHttp ThrottledOncePerUrl(FakeHttp world, TimeSpan remaining)
    {
        var seen = new HashSet<string>();
        return new FakeHttp(req => seen.Add(req.RequestUri!.ToString())
            ? throw new LeagueOnlineSync.RateLimitedException(LeagueRateGate.Lichess, remaining) : world.Answer(req));
    }

    [Fact]
    public async Task Pool_ALongPause_EndsTheRunInsteadOfBlockingTheScheduler()
    {
        // Das Tor verlaengert die Pause bis 20 min; der Takt wartet auf den Aufbau und stuende so lange still.
        var http = ThrottledOncePerUrl(World(), LeagueRateGate.MaxPause);
        var run = Scout(http).RefreshPoolAsync(default);
        var e = await Assert.ThrowsAsync<LeagueOnlineSync.RateLimitedException>(() => run.WaitAsync(TimeSpan.FromSeconds(30)));
        Assert.Equal(LeagueRateGate.MaxPause, e.Remaining);
        Assert.Single(http.Urls);
    }

    [Fact]
    public async Task Pool_TheWaitingBudget_CountsAcrossAllRequestsOfOneRun()
    {
        // Je Abruf waeren drei Wartezeiten frei — zusammen aber nur RateLimitBudget: zwei passen, die dritte nicht mehr.
        var http = ThrottledOncePerUrl(World(), TimeSpan.FromMilliseconds(20));
        var scout = Scout(http, rateLimitBudget: TimeSpan.FromMilliseconds(50));
        await Assert.ThrowsAsync<LeagueOnlineSync.RateLimitedException>(() => scout.RefreshPoolAsync(default));
        Assert.Equal(3, http.Urls.Distinct().Count());
        // Der naechste Durchgang beginnt mit vollem Budget: wieder zwei Wartezeiten, erst die dritte neue Adresse beendet ihn.
        await Assert.ThrowsAsync<LeagueOnlineSync.RateLimitedException>(() => scout.RefreshPoolAsync(default));
        Assert.Equal(6, http.Urls.Distinct().Count());
    }

    [Fact]
    public async Task Pool_KeepsWhatItGot_WhenTheThrottleDoesNotLetUp()
    {
        // Der Kern des Problems war nicht die Drossel, sondern dass SaveChangesAsync erst am ENDE stand: jeder
        // abgebrochene Anlauf schrieb NICHTS und begann von vorn. Jetzt wird im finally gespeichert.
        var world = World();
        var http = new FakeHttp(req => req.RequestUri!.ToString().Contains("/api/team/sk-kufstein/arena")
            ? Status(HttpStatusCode.TooManyRequests) : world.Answer(req));
        var scout = Scout(http, rateLimitWaits: 1);
        await Assert.ThrowsAsync<LeagueOnlineSync.RateLimitedException>(() => scout.RefreshPoolAsync(default));
        var pool = await _db.LeagueScoutAccounts.OrderBy(a => a.UserName).ToListAsync();
        Assert.Equal(new[] { "katzenpapa", "trigonias" }, pool.Select(a => a.UserName));        // die Mitglieder sind da
        Assert.All(pool, a => Assert.Equal((string?)"SK Kufstein", a.Teams));
        Assert.All(pool, a => Assert.Null(a.PlayedFor));                                       // die Battles nicht mehr
    }

    [Fact]
    public async Task Pool_A401IsAnAnswer_AndIsNotRetried()
    {
        var world = World();
        var http = new FakeHttp(req => req.RequestUri!.ToString().Contains("/api/team/sk-kufstein/users")
            ? Status(HttpStatusCode.Unauthorized) : world.Answer(req));
        await Scout(http).RefreshPoolAsync(default);
        Assert.Equal(1, http.Urls.Count(x => x.Contains("/api/team/sk-kufstein/users")));      // kein zweiter Versuch
    }

    [Fact]
    public async Task Run_AlsoSuggestsTheSameUserNameOnChessCom_WhenItFits()
    {
        // Wunsch 2026-09-30: „wenn du einen Treffer hast, prüfe, ob der gleiche Username auf chess.com bzw. Lichess existiert und eventuell auch passt".
        await SeedAsync();
        var world = World();
        var http = new FakeHttp(req => req.RequestUri!.ToString().EndsWith("/pub/player/katzenpapa")
            ? Ok("""{"url":"https://www.chess.com/member/Katzenpapa","username":"katzenpapa","name":"Max Muster","country":"https://api.chess.com/pub/country/AT"}""")
            : world.Answer(req));
        var scout = Scout(http);
        await scout.RefreshPoolAsync(default);
        await scout.RunOnceAsync(TimeSpan.FromMinutes(5), refreshPool: false, default);
        var twin = await _db.LeagueAccountSuggestions.SingleAsync(s => s.Site == "chess.com");
        Assert.Equal(("222", "Katzenpapa", LeagueTeamScout.Source), (twin.FideId, twin.UserName, twin.Source));
        Assert.StartsWith("gleicher Nutzername wie das Lichess-Konto „Katzenpapa“; Klarname im Profil", twin.Evidence);
        // Trigonias gibt es auf chess.com nicht — gefragt, aber kein Vorschlag.
        Assert.Contains(http.Urls, x => x.EndsWith("/pub/player/trigonias"));
        Assert.Equal(3, await _db.LeagueAccountSuggestions.CountAsync());
    }

    [Fact]
    public async Task Run_SuggestsByRealName_AndByPositionsWithinTheClub_AsTeamSuggestions()
    {
        await SeedAsync();
        var http = World();
        var scout = Scout(http);
        await scout.RefreshPoolAsync(default);
        Assert.False(await scout.RunOnceAsync(TimeSpan.FromMinutes(5), refreshPool: false, default));

        var list = await _db.LeagueAccountSuggestions.OrderBy(s => s.UserName).ToListAsync();
        Assert.Equal(new[] { "222:Katzenpapa", "222:Trigonias" }, list.Select(s => $"{s.FideId}:{s.UserName}"));
        Assert.All(list, s => Assert.Equal(LeagueTeamScout.Source, s.Source));
        Assert.Equal(1 + 3 + 1, list[0].Score);                                                 // Team + Klarname + Land
        Assert.StartsWith("Mitglied im Lichess-Team „SK Kufstein“; Klarname im Profil", list[0].Evidence);
        Assert.Equal(4, list[1].Score);                                                         // Abstand ≥ 2
        Assert.StartsWith("spielte für „SK Kufstein“ (Lichess-Team-Battle); seine Online-Eröffnungen erreichen Stellungen aus dem "
            + "Brett-Repertoire dieses Spielers, aber nicht aus dem des anderen verglichenen Vereinsspielers", list[1].Evidence);
        Assert.Contains("Lichess Schnell 2100 liegt 200 über der Elo 1900 (optimal: 100–300 darüber)", list[1].Evidence);
        // Maier (Innsbruck) spielt dasselbe, zählt aber nicht: verglichen wird nur mit dem Verein, für den das Konto spielte.
        Assert.DoesNotContain(list, s => s.FideId == "444");

        var checkedPool = await _db.LeagueScoutAccounts.OrderBy(a => a.UserName).ToListAsync();
        Assert.All(checkedPool, a => Assert.NotNull(a.CheckedAt));
        Assert.Equal(new[] { "Klarname: 1 Vorschlag/Vorschläge", "Stellungen → Muster, Max" }, checkedPool.Select(a => a.Result));
        // Der Jahrgang steht fest, bevor ein Vorschlag entsteht — die Namenssuche bleibt für den Spieler trotzdem fällig.
        var scan = await _db.LeagueAccountScans.SingleAsync();
        Assert.Equal(("222", (int?)1987, 0), (scan.FideId, scan.BirthYear, scan.Version));

        http.Urls.Clear();
        Assert.False(await scout.RunOnceAsync(TimeSpan.FromMinutes(5), refreshPool: false, default));
        Assert.Empty(http.Urls);                                                                // alles geprüft, nichts fällig

        // Die Namenssuche findet die beiden nicht — und räumt sie trotzdem nicht weg.
        var finder = new LeagueAccountFinder(_db, new HttpClient(new FakeHttp(req => req.RequestUri!.ToString() switch
        {
            var x when x.EndsWith("/api/users") => Ok("[]"),
            var x when x.Contains("/api/player/autocomplete") => Ok("""{"result":[]}"""),
            var x when x.Contains("/api/fide/player/") => Ok("""{"federation":"AUT","year":1987}"""),
            _ => Status(HttpStatusCode.NotFound),
        })), NullLogger<LeagueAccountFinder>.Instance) { ChessComPause = TimeSpan.Zero, PlayerPause = TimeSpan.Zero };
        await finder.ScanAsync((await finder.PlayerAsync("222", default))!, default);
        Assert.Equal(2, await _db.LeagueAccountSuggestions.CountAsync());
    }

    [Fact]
    public async Task Run_NoSuggestion_WhenPositionsAreNotClear_OrRatingTooLow()
    {
        await SeedAsync(hubersLine: Ruy);                                                      // Huber spielt dasselbe → kein Abstand
        var scout = Scout(World());
        await scout.RefreshPoolAsync(default);
        await scout.RunOnceAsync(TimeSpan.FromMinutes(5), refreshPool: false, default);
        Assert.Equal("Stellungen nicht eindeutig (Abstand 1.0)",
            (await _db.LeagueScoutAccounts.SingleAsync(a => a.UserName == "trigonias")).Result!.Replace(',', '.'));
        Assert.DoesNotContain(await _db.LeagueAccountSuggestions.ToListAsync(), s => s.UserName == "Trigonias");

        _db.ChangeTracker.Clear();
        _db.LeagueScoutAccounts.RemoveRange(_db.LeagueScoutAccounts);
        _db.LeaguePlayerProfiles.Single(p => p.FideId == "333").Pgn = Pgn("Huber, Franz", "333", "Gegner, C", Qgd, 2024);
        await _db.SaveChangesAsync();
        var low = Scout(World(trigRating: 1400));                                               // 500 unter Elo 1900
        await low.RefreshPoolAsync(default);
        await low.RunOnceAsync(TimeSpan.FromMinutes(5), refreshPool: false, default);
        Assert.Equal("Stellungen → Muster, Max, aber Wertung zu niedrig",
            (await _db.LeagueScoutAccounts.SingleAsync(a => a.UserName == "trigonias")).Result);
    }

    [Fact]
    public void OtherFirstName_FromRosterFirstNames_NotTheOwnOne()
    {
        var firsts = new HashSet<string> { "markus", "peter", "herbert", "max", "giorgio" };
        Assert.Equal("markus", LeagueTeamScout.OtherFirstName("Markus_Ragger", "Wohlfahrt, Herbert", firsts));
        Assert.Equal("peter", LeagueTeamScout.OtherFirstName("Peter-Dorfen", "Gugler, Giorgio", firsts));
        Assert.Equal("peter", LeagueTeamScout.OtherFirstName("PeterDorfen", "Gugler, Giorgio", firsts));      // Binnen-Großbuchstabe
        Assert.Null(LeagueTeamScout.OtherFirstName("MaxMuster", "Muster, Max", firsts));                     // der eigene
        Assert.Null(LeagueTeamScout.OtherFirstName("Joker_Smile", "Neuschmied, Siegfried", firsts));
        Assert.Null(LeagueTeamScout.OtherFirstName("randspringer", "Bertagnolli, Alexander", firsts));       // „max" steckt nur im Wort
    }

    /// <summary>0.614.0: offene Team-Battles — ein Stellungs-Treffer braucht Tiefe, keinen fremden Vornamen im Nutzernamen und ein
    /// Konto, das nicht schon ein anderer Spieler hat.</summary>
    [Fact]
    public async Task Run_PositionHit_NeedsDepth_NoOtherFirstName_AndAFreeAccount()
    {
        await SeedAsync();
        _db.LeaguePlayers.Add(new LeaguePlayer { Tnr = 1, Team = "Innsbruck 1", Name = "Kofler, Markus", NameKey = "kofler, markus", FideId = "555", Fed = "AUT", EloI = 1600 });
        await _db.SaveChangesAsync();
        async Task<string?> RunAsync(FakeHttp world, string user)
        {
            _db.ChangeTracker.Clear();
            _db.LeagueScoutAccounts.RemoveRange(_db.LeagueScoutAccounts);
            _db.LeagueAccountSuggestions.RemoveRange(_db.LeagueAccountSuggestions);
            await _db.SaveChangesAsync();
            var scout = Scout(world);
            await scout.RefreshPoolAsync(default);
            await scout.RunOnceAsync(TimeSpan.FromMinutes(5), refreshPool: false, default);
            Assert.DoesNotContain(await _db.LeagueAccountSuggestions.ToListAsync(), x => x.UserName == user);
            return (await _db.LeagueScoutAccounts.SingleAsync(a => a.UserName == user.ToLowerInvariant())).Result;
        }

        // Nur 1.e4 und 2.Nf3 gemeinsam: Abstand riesig (Huber hat nichts), aber nur bis Halbzug 3.
        Assert.Matches("^Stellungen → Muster, Max, aber gemeinsam nur bis Halbzug 3[.,]0$",
            await RunAsync(World(onlineLine: "e4 e5 Nf3 Nf6 d4 Nxe4 Bd3 d5"), "Trigonias"));
        Assert.Equal("Stellungen → Muster, Max, aber der Nutzername nennt einen anderen Vornamen („markus“)",
            await RunAsync(World(battleUser: "Markus_Ragger"), "Markus_Ragger"));

        _db.LeagueOnlineAccounts.Add(new LeagueOnlineAccount { FideId = "444", Site = "lichess", UserName = "Trigonias", Url = "u", Confidence = "sicher" });
        await _db.SaveChangesAsync();
        Assert.Equal("schon bekannt oder bei einem anderen Spieler", await RunAsync(World(), "Trigonias"));
    }

    [Fact]
    public async Task Run_MinorsSuggestionsStayHidden_AndRateLimitPauses()
    {
        await SeedAsync();
        var scout = Scout(World(year: DateTime.UtcNow.Year - 15));
        await scout.RefreshPoolAsync(default);
        await scout.RunOnceAsync(TimeSpan.FromMinutes(5), refreshPool: false, default);
        Assert.Equal(2, await _db.LeagueAccountSuggestions.CountAsync());
        Assert.Contains("222", await LeagueHiddenAccounts.FidesAsync(_db, null, default));

        _db.LeagueScoutAccounts.Add(new LeagueScoutAccount { UserName = "neu", DisplayName = "Neu", Teams = "SK Kufstein", FoundAt = DateTime.UtcNow });
        await _db.SaveChangesAsync();
        var limited = Scout(new FakeHttp(_ => Status(HttpStatusCode.TooManyRequests)));
        Assert.True(await limited.RunOnceAsync(TimeSpan.FromMinutes(5), refreshPool: false, default));   // noch Arbeit offen
        Assert.Null((await _db.LeagueScoutAccounts.AsNoTracking().SingleAsync(a => a.UserName == "neu")).CheckedAt);
    }
}
