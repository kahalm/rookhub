using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.DTOs.League;
using RookHub.Api.Models;
using RookHub.Api.Services.League;

namespace RookHub.Api.Tests.League;

/// <summary>
/// Fehlende Elo einer Vereinspartie aus den Meldelisten (1.053.0, <see cref="ClubGameRosterElo"/>). Anlass Prod-Partie 384
/// „Aichhorn, Dietmar – Schwaz“: Aichhorn steht ohne FIDE-ID mit nationaler Wertung in der Meldeliste von Kundl, hinter „Schwaz“
/// spielte Erlacher, Herbert (FIDE 1614533) — beide Seiten blieben ohne Elo.
/// </summary>
public class ClubGameRosterEloTests : IDisposable
{
    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
    private static readonly DateTime Now = new(2026, 11, 29, 12, 0, 0, DateTimeKind.Utc);
    public void Dispose() => _db.Dispose();

    private LeagueClubService Club() => new(_db, NullLogger<LeagueClubService>.Instance, () => Now);

    private const int Old = 1206267, Young = 1479342;   // 2025/26, 2026/27

    private void Tournament(int tnr, string season) =>
        _db.LeagueTournaments.Add(new LeagueTournament { Tnr = tnr, Name = "TMM " + season, Season = season, League = "TMM", UpdatedAt = Now });

    private void Player(int tnr, string team, string name, string? fide, int? eloI, int? eloN = null) =>
        _db.LeaguePlayers.Add(new LeaguePlayer
        {
            Tnr = tnr, Team = team, Name = name, NameKey = LeagueNames.NameKey(name), FideId = fide, EloI = eloI, EloN = eloN,
        });

    /// <summary>Wie auf Prod: Aichhorn ohne FIDE-ID, Wertung in <c>EloI</c> (national), <c>EloN</c> leer; Erlacher mit FIDE-ID für den
    /// eigenen Verein („Testdorf“ = „Schwaz“ der Tests).</summary>
    private async Task SeedAsync()
    {
        await TestClubs.SeedAsync(_db);
        Tournament(Old, "2025/26");
        Tournament(Young, "2026/27");
        Player(Old, "Verein Für Jugendschach Kundl", "Aichhorn, Dietmar", null, 1511);
        Player(Young, "Verein Für Jugendschach Kundl", "Aichhorn, Dietmar", null, 1475);
        Player(Old, "Testdorf", "Erlacher, Herbert", "1614533", 1795);
        Player(Young, "Testdorf", "Erlacher, Herbert", "1614533", 1758);
        Player(Young, "Absam", "Hengl, Philip", "222", 2172, 2050);
        Player(Young, "Absam", "Nur, National", "444", null, 1620);
        await _db.SaveChangesAsync();
    }

    private static LeagueClubGameRequest Form(string white, string black, int? year = 2026, string? date = null,
        int? whiteElo = null, int? blackElo = null) => new()
    {
        Moves = new() { "e4", "e5", "Nf3", "Nc6" }, White = white, Black = black, Result = "1-0", Year = year, Date = date,
        WhiteElo = whiteElo, BlackElo = blackElo,
    };

    [Fact]
    public async Task Form_NoFideOnlyNational_GetsTheRosterRating_AnonymizedSideViaItsRealPlayer()
    {
        await SeedAsync();
        var (g, reason, _) = await Club().AddGameAsync(TestClubs.Home, null, Form("Aichhorn, Dietmar", "Erlacher, Herbert"));

        Assert.Null(reason);
        Assert.Equal(("Aichhorn, Dietmar", "Testdorf", true), (g!.White, g.Black, g.Anonymized));
        Assert.Equal(("Erlacher, Herbert", "1614533"), (g.BlackRealName, g.BlackRealFide));
        // Nur das Jahr 2026: die jüngere der beiden Saisonen, die in 2026 fallen.
        Assert.Equal(((int?)1475, (int?)1758), (g.WhiteElo, g.BlackElo));
        Assert.Contains("[WhiteElo \"1475\"]", g.Pgn);
        Assert.Contains("[BlackElo \"1758\"]", g.Pgn);
        Assert.DoesNotContain("1614533", g.Pgn);                 // die interne FIDE-ID bleibt intern
        Assert.DoesNotContain("Erlacher", g.Pgn);
        var stored = await _db.LeagueClubGames.AsNoTracking().SingleAsync();
        Assert.Equal(((int?)1475, (int?)1758), (stored.WhiteElo, stored.BlackElo));
    }

    [Fact]
    public async Task Form_WithFullDate_TakesTheSeasonOfThatDay()
    {
        await SeedAsync();
        var (g, _, _) = await Club().AddGameAsync(TestClubs.Home, null, Form("Aichhorn, Dietmar", "Erlacher, Herbert", date: "2026.03.14"));
        Assert.Equal(((int?)1511, (int?)1795), (g!.WhiteElo, g.BlackElo));       // 14.03.2026 = Saison 2025/26
    }

    [Fact]
    public async Task Fide_PrefersTheFideRating_OverTheNational_AndFallsBackToNational()
    {
        await SeedAsync();
        var (g, reason, _) = await Club().AddGameAsync(TestClubs.Home, null, Form("Hengl, Philip", "Nur, National"));
        Assert.Null(reason);
        Assert.Equal(((int?)2172, (int?)1620), (g!.WhiteElo, g.BlackElo));
    }

    [Fact]
    public async Task HeaderElo_WinsOverTheRoster_BothInPgnImportAndForm()
    {
        await SeedAsync();
        var pgn = "[Event \"Liga\"]\n[Date \"2026.10.04\"]\n[White \"Aichhorn, Dietmar\"]\n[Black \"Hengl, Philip\"]\n[Result \"0-1\"]\n"
            + "[WhiteElo \"1600\"]\n\n1. e4 e5 2. Nf3 Nc6 0-1\n";
        var r = await Club().ImportPgnAsync(TestClubs.Home, null, pgn, null);
        Assert.Equal(1, r.Added);
        var g = await _db.LeagueClubGames.AsNoTracking().SingleAsync();
        Assert.Equal(((int?)1600, (int?)2172), (g.WhiteElo, g.BlackElo));      // Kopf bleibt, fehlende Seite aus der Meldeliste
        Assert.Contains("[WhiteElo \"1600\"]", g.Pgn);

        var req = Form("Aichhorn, Dietmar", "Erlacher, Herbert", whiteElo: 1555, blackElo: 1700);
        req.Moves = new() { "d4", "d5", "c4" };
        var (f, _, _) = await Club().AddGameAsync(TestClubs.Home, null, req);
        Assert.Equal(((int?)1555, (int?)1700), (f!.WhiteElo, f.BlackElo));
    }

    [Fact]
    public async Task Backfill_DryRunCountsOnly_ThenFillsOnce_SecondRunFindsNothing()
    {
        await SeedAsync();
        var sans = new[] { "e4", "e5" };
        var game = new LeagueClubGame
        {
            ClubId = TestClubs.HomeId, Year = 2026, White = "Aichhorn, Dietmar", Black = "Testdorf", Result = "1-0", Plies = 2,
            Anonymized = true, BlackRealName = "Erlacher, Herbert", BlackRealFide = "1614533", MovesHash = ClubPgnText.HashOf(sans),
        };
        game.Pgn = ClubPgnText.PgnOf(game, sans);
        var unknown = new LeagueClubGame
        {
            ClubId = TestClubs.HomeId, Year = 2026, White = "Niemand, Bekannt", Black = "Testdorf", Result = "1-0", Plies = 2, Anonymized = true,
            MovesHash = "x",
        };
        unknown.Pgn = ClubPgnText.PgnOf(unknown, sans);
        _db.LeagueClubGames.AddRange(game, unknown);
        await _db.SaveChangesAsync();
        var club = Club();

        var dry = await club.BackfillRosterEloAsync(dryRun: true);
        Assert.Equal((true, 2, 1, 1, 1), (dry.DryRun, dry.Scanned, dry.Games, dry.WhiteSides, dry.BlackSides));
        Assert.Equal((game.Id, (int?)1475, (int?)1758), (dry.Items[0].ClubGameId, dry.Items[0].WhiteElo, dry.Items[0].BlackElo));
        Assert.Null((await _db.LeagueClubGames.AsNoTracking().SingleAsync(g => g.Id == game.Id)).WhiteElo);   // Probelauf ändert nichts

        var run = await club.BackfillRosterEloAsync(dryRun: false);
        Assert.Equal(1, run.Games);
        var after = await _db.LeagueClubGames.AsNoTracking().SingleAsync(g => g.Id == game.Id);
        Assert.Equal(((int?)1475, (int?)1758), (after.WhiteElo, after.BlackElo));
        Assert.Contains("[WhiteElo \"1475\"]", after.Pgn);
        Assert.Contains("[BlackElo \"1758\"]", after.Pgn);

        var again = await club.BackfillRosterEloAsync(dryRun: false);
        Assert.Equal((1, 0), (again.Scanned, again.Games));                  // nur noch die unbekannte Partie, nichts zu tun
    }

    [Fact]
    public async Task Update_CorrectedName_GetsTheRatingOfTheNewPlayer()
    {
        await SeedAsync();
        var club = Club();
        var (g, _, _) = await club.AddGameAsync(TestClubs.Home, null, Form("Unbekannt, Wer", "Hengl, Philip"));
        Assert.Equal(((int?)null, (int?)2172), (g!.WhiteElo, g.BlackElo));
        var (u, reason) = await club.UpdateAsync(TestClubs.Home, 0, true, g.Id,
            new LeagueClubGameUpdateRequest { White = new() { Name = "Aichhorn, Dietmar" } });
        Assert.Null(reason);
        Assert.Equal(((int?)1475, (int?)2172), (u!.WhiteElo, u.BlackElo));
        Assert.Contains("[WhiteElo \"1475\"]", u.Pgn);
    }

    [Fact]
    public void Pick_PairedTournamentFirst_ThenSeasonOfTheDay_ThenYear_ThenYoungest()
    {
        var r = new List<LeagueRosterIndex.Rating>
        {
            new(3, "2026/27", 1475, null, false), new(2, "2025/26", 1511, null, false), new(1, "2023/24", 1303, null, false),
        };
        Assert.Equal(1303, ClubGameRosterElo.Pick(r, tnr: 1, date: new DateOnly(2026, 10, 1), year: 2026));
        Assert.Equal(1511, ClubGameRosterElo.Pick(r, null, new DateOnly(2026, 6, 30), 2026));
        Assert.Equal(1475, ClubGameRosterElo.Pick(r, null, new DateOnly(2026, 7, 1), 2026));
        Assert.Equal(1511, ClubGameRosterElo.Pick(r, null, null, 2025));
        Assert.Equal(1475, ClubGameRosterElo.Pick(r, null, null, 2019));        // keine passende Saison → die jüngste
        Assert.Null(ClubGameRosterElo.Pick(new List<LeagueRosterIndex.Rating> { new(1, "2026/27", null, 0, false) }, null, null, null));
        Assert.Equal(2100, ClubGameRosterElo.ValueOf(new(1, "2026/27", 2100, 2050, true)));      // mit FIDE-ID: FIDE-Elo
        Assert.Equal(2050, ClubGameRosterElo.ValueOf(new(1, "2026/27", 2100, 2050, false)));     // ohne: national zuerst
        Assert.Equal(1511, ClubGameRosterElo.ValueOf(new(1, "2025/26", 1511, null, false)));     // Tirol: national steht in EloI
    }
}
