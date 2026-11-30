using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.League;

namespace RookHub.Api.Tests.League;

/// <summary>
/// Region Oberösterreich (1.072.0, Union Hartkirchen — „es ist eigentlich nicht Region Tirol, sondern Oberösterreich"): die OÖ-Ligen
/// kommen von chess-results wie Tirol, tragen aber die Quelle <see cref="LeagueRegions.ChessResultsOberoesterreich"/> und mischen
/// sich damit nirgends mehr mit Tirol (Nenner der Einsatzquote, Vereine, Startseite); österreichische Namensregel ja, Tiroler
/// Vereinsregeln nein; eigene Stufennamen; Prognose bewusst mit dem Tiroler Modell.
/// </summary>
public class LeagueOberoesterreichTests : IDisposable
{
    private const string Ooe = LeagueRegions.ChessResultsOberoesterreich;
    private static readonly DateTime Now = new(2026, 11, 30, 18, 0, 0, DateTimeKind.Utc);
    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
    public void Dispose() => _db.Dispose();

    [Fact]
    public void Regions_SourceAndRegion_RoundTrip()
    {
        Assert.Equal("oberoesterreich", LeagueRegions.Oberoesterreich);
        Assert.Equal("chess-results-ooe", Ooe);
        Assert.Equal(LeagueRegions.Oberoesterreich, LeagueRegions.Of(Ooe));
        Assert.Equal(LeagueRegions.Tirol, LeagueRegions.Of(null));
        Assert.Equal(new string?[] { Ooe }, LeagueRegions.SourcesOf(LeagueRegions.Oberoesterreich));
        Assert.Equal(new[] { "tirol", "bayern", "oberoesterreich" }, LeagueRegions.All);
        Assert.True(LeagueRegions.Valid("oberoesterreich"));
        Assert.True(LeagueRegions.IsAustria(LeagueRegions.Oberoesterreich) && LeagueRegions.IsAustria(LeagueRegions.Tirol));
        Assert.False(LeagueRegions.IsAustria(LeagueRegions.Bayern));
        Assert.True(LeagueRegions.IsChessResults(null) && LeagueRegions.IsChessResults(Ooe));
        Assert.False(LeagueRegions.IsChessResults(LigamanagerSource.Source));
        Assert.Equal(Ooe, LeagueRegions.ChessResultsSourceOf(LeagueRegions.Oberoesterreich));
        Assert.Null(LeagueRegions.ChessResultsSourceOf(LeagueRegions.Tirol));
        Assert.Equal("Oberösterreich", LeagueRegions.DisplayName(LeagueRegions.Oberoesterreich));
    }

    /// <summary>Die Namen des Prod-Bestands (30.11.2026) und die Gegenbeispiele (TMM, Bundesliga).</summary>
    [Theory]
    [InlineData("OÖ Landesliga", null, "oberoesterreich")]
    [InlineData("OÖ Kreisliga", "OÖ Kreisliga Nord 2026/27", "oberoesterreich")]
    [InlineData("OÖ 1. Klasse", null, "oberoesterreich")]
    [InlineData("1. Klasse", "OÖ 1. Klasse Mitte/West 2026/27", "oberoesterreich")]
    [InlineData("Landesliga", "Landesliga Oberösterreich 2026/27", "oberoesterreich")]
    [InlineData("Landesliga", "TMM Landesliga 2026/2027", "tirol")]
    [InlineData("2. Bundesliga", "2. Bundesliga Mitte 2026/27", "tirol")]
    [InlineData("Kreisliga", null, "tirol")]
    public void ChessResultsRegionOf_ByLeagueName(string league, string? name, string region) =>
        Assert.Equal(region, LeagueRegions.ChessResultsRegionOf(league, name));

    /// <summary>Österreichische Regel (Vereinsform + Mannschaftsnummer weg) ja, Tiroler Vereinsregeln („hall", „rum") nein.</summary>
    [Theory]
    [InlineData("Union Hartkirchen 2", "Hartkirchen")]
    [InlineData("Hartkirchen 5", "Hartkirchen")]
    [InlineData("SK Hall 2", "Hall")]                 // in Tirol „Rum/Hall/Mils"
    [InlineData("Rochade Rum", "Rochade Rum")]
    [InlineData("ASV Linz 2", "ASV Linz")]
    public void Club_InUpperAustria_AustrianRuleOnly(string team, string club) => Assert.Equal(club, LeagueNames.Club(team, Ooe));

    [Fact]
    public void Club_TyroleanRulesStayInTirol() =>
        Assert.Equal("Rum/Hall/Mils", LeagueNames.Club("Rochade Rum", null));

    [Theory]
    [InlineData("Union Hartkirchen", "Union Hartkirchen 1", true)]
    [InlineData("Union Hartkirchen", "Hartkirchen 4", true)]
    [InlineData("Hartkirchen", "Union Hartkirchen 3", true)]
    [InlineData("Union Hartkirchen", "Union Waizenkirchen 1", false)]
    [InlineData("Rochade Rum", "Spg Hall/Mils", false)]   // Tiroler Vereinsregel gilt nicht
    public void OwnsTeam_UpperAustrianClub(string prefix, string team, bool own) =>
        Assert.Equal(own, new LeagueClub { TeamPrefix = prefix, Region = LeagueRegions.Oberoesterreich }.OwnsTeam(team));

    [Fact]
    public void Levels_OwnNames_Boards_NoRoundBlocks()
    {
        Assert.Equal(new[] { "BL", "2.BL", "LL", "2.LL", "KL", "1.Kl", "2.Kl" },
            Enumerable.Range(1, 7).Select(l => LeagueLevels.Short(Ooe, l)));
        Assert.Equal("1.Kl", LeagueLevels.Short(null, 4));                   // Tirol unverändert
        Assert.Equal(Enumerable.Range(1, 7), LeagueLevels.Of(Ooe).OrderBy(x => x));
        Assert.Equal(new[] { 6, 6, 6, 4, 4 }, new[] { 3, 4, 5, 6, 7 }.Select(l => LeagueLevels.DefaultBoards(Ooe, l)));
        Assert.False(LeagueLevels.HasRoundBlocks(Ooe, 3));
        Assert.True(LeagueLevels.HasRoundBlocks(null, 3));
        Assert.False(LeagueLevels.Consecutive(Ooe, 3, new DateOnly(2026, 10, 10), new DateOnly(2026, 10, 11)));
        Assert.Equal((1, 7), LeagueLevels.ChessResultsRange(LeagueRegions.Oberoesterreich));
        Assert.Equal((1, 6), LeagueLevels.ChessResultsRange(LeagueRegions.Tirol));
    }

    /// <summary>Landesliga Tirol und OÖ Landesliga liegen beide auf Stufe 3 derselben Saison — der Nenner der Einsatzquote und die
    /// Teams eines Vereins bleiben je Region getrennt.</summary>
    [Fact]
    public void Mpt_AndClubTeams_AreSeparatedFromTirol()
    {
        var tirol = new LeagueTournament { Tnr = 1, Season = "2025/26", Level = 3, League = "Landesliga", Stage = "Liga" };
        var ooe = new LeagueTournament { Tnr = 2, Season = "2025/26", Level = 3, League = "OÖ Landesliga", Stage = "Liga", Source = Ooe };
        var ooeKl = new LeagueTournament { Tnr = 3, Season = "2025/26", Level = 5, League = "OÖ Kreisliga", Grp = "Nord", Stage = "Liga", Source = Ooe };
        var matches = new List<LeagueMatch>
        {
            new() { Id = 1, Tnr = 1, Round = 1, Home = "A", Away = "B" },
            new() { Id = 2, Tnr = 1, Round = 2, Home = "B", Away = "A" },
            new() { Id = 3, Tnr = 2, Round = 1, Home = "Union Hartkirchen 1", Away = "SK Steyr 1" },
            new() { Id = 4, Tnr = 3, Round = 1, Home = "Hartkirchen 2", Away = "SV Wels 3" },
        };
        var w = new LeagueWorld(new[] { tirol, ooe, ooeKl }, Array.Empty<LeagueRound>(), matches, Array.Empty<LeagueGame>(),
            Array.Empty<LeaguePlayer>());
        Assert.Equal(2, w.MptOf(null, "2025/26", 3));
        Assert.Equal(1, w.MptOf(Ooe, "2025/26", 3));
        // „Union Hartkirchen 1" (Landesliga) und „Hartkirchen 2" (Kreisliga) sind EIN Verein der Region
        var teams = w.ClubTeamsOf(2, "Union Hartkirchen 1")!;
        Assert.Contains(teams, x => x.Item1 == 3);
    }

    [Fact]
    public void Model_UpperAustria_UsesTheTyroleanModel_OnPurpose()
    {
        var tirol = LeagueModel.FromEmbedded();
        var models = LeagueModels.WithEmbedded(tirol, NullLogger.Instance);
        Assert.Null(LeagueModel.FromEmbedded(LeagueRegions.Oberoesterreich));   // kein eigenes Modell eingebettet
        Assert.Same(tirol, models.For(Ooe));
        Assert.False(models.Has(LeagueRegions.Oberoesterreich));             // → keine erwartete Treffer-Quote
        Assert.Contains(LeagueRegions.Oberoesterreich, LeagueModels.TirolModelRegions);
        Assert.Null(LeagueViewBuilder.ExpectedHits(LeagueRegions.Oberoesterreich, false, 3, "R1"));
    }

    [Fact]
    public void OnlineRegion_UpperAustria()
    {
        var r = LeagueOnlineRegions.Of(LeagueRegions.Oberoesterreich);
        Assert.Equal((LeagueRegions.Oberoesterreich, "AT", "Oberösterreichischer Ort"), (r.Id, r.Country, r.PlaceLabel));
        Assert.Equal("Linz", r.PlaceIn("wohnt in Linz"));
        Assert.Null(r.PlaceIn("Innsbruck"));
        Assert.Contains(r, LeagueOnlineRegions.All);
        Assert.Equal(new List<string> { "hartkirchen" }, r.ClubKeys("Union Hartkirchen"));
        Assert.Empty(r.ClubKeys("Oberösterreich"));                          // Land = kein Verein
        Assert.Matches(r.OnlineLeagueSeries, "OÖ Online-Liga Runde 3");
        Assert.DoesNotMatch(r.OnlineLeagueSeries, "TMM 2021");
    }

    [Fact]
    public async Task Index_UpperAustrianClub_SeesOnlyItsLeagues_TyroleanClubNone()
    {
        var hart = new LeagueClub { Id = 3, Name = "Union Hartkirchen", TeamPrefix = "Union Hartkirchen", AnonName = "Hartkirchen",
            Region = LeagueRegions.Oberoesterreich };
        var tirolClub = new LeagueClub { Id = 1, Name = "SK Testdorf", TeamPrefix = "Testdorf", AnonName = "Testdorf" };
        _db.LeagueClubs.AddRange(hart, tirolClub);
        _db.LeagueTournaments.AddRange(
            new LeagueTournament { Tnr = 1, Season = "2026/27", Level = 3, League = "Landesliga", Stage = "Liga" },
            new LeagueTournament { Tnr = 2, Season = "2026/27", Level = 3, League = "OÖ Landesliga", Stage = "Liga", Source = Ooe },
            new LeagueTournament { Tnr = 3, Season = "2026/27", Level = 6, League = "OÖ 1. Klasse", Grp = "Mitte/West", Stage = "Liga", Source = Ooe });
        _db.LeagueViews.AddRange(new LeagueView { Tnr = 1, Json = "{}", GeneratedAt = Now }, new LeagueView { Tnr = 2, Json = "{}", GeneratedAt = Now },
            new LeagueView { Tnr = 3, Json = "{}", GeneratedAt = Now });
        _db.LeagueMatches.AddRange(
            new LeagueMatch { Tnr = 1, Round = 1, Home = "Testdorf", Away = "Absam" },
            new LeagueMatch { Tnr = 2, Round = 1, Home = "Union Hartkirchen 1", Away = "SK Steyr 1" },
            new LeagueMatch { Tnr = 3, Round = 1, Home = "SV Wels 5", Away = "Hartkirchen 4" });
        await _db.SaveChangesAsync();
        var league = new LeagueService(_db, LeagueModel.FromEmbedded(), NullLogger<LeagueService>.Instance);

        var ix = await league.IndexAsync(hart, default);
        Assert.Equal(new[] { 2, 3 }, ix["leagues"]!.AsArray().Select(l => l!["tnr"]!.GetValue<int>()));
        Assert.Equal("oberoesterreich", ix["club"]!["region"]!.GetValue<string>());
        var all = await league.IndexAsync(hart, default, all: true);
        Assert.DoesNotContain(1, all["leagues"]!.AsArray().Select(l => l!["tnr"]!.GetValue<int>()));
        Assert.Equal(new[] { 1 }, (await league.IndexAsync(tirolClub, default))["leagues"]!.AsArray().Select(l => l!["tnr"]!.GetValue<int>()));
    }

    [Fact]
    public async Task ClubAdmin_AcceptsUpperAustria()
    {
        var admin = new LeagueClubAdminService(_db, NullLogger<LeagueClubAdminService>.Instance);
        var (club, _) = await admin.CreateAsync("Union Hartkirchen", "Union Hartkirchen", "Hartkirchen", "tirol", default);
        Assert.Equal("oberoesterreich", (await admin.UpdateAsync(club!.Id, null, null, null, " Oberoesterreich ", default)).Club!.Region);
        Assert.Equal("invalidRegion", (await admin.UpdateAsync(club.Id, null, null, null, "oberösterreich", default)).Reason);
    }
}
