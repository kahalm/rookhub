using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.League;
using RookHub.Api.Services.Engines;
using RookHub.Api.Services.Games;
using RookHub.Api.Services.Club;
using RookHub.Api.Services.Library;

namespace RookHub.Api.Tests.Club;

/// <summary>Vereinspartien bekommen automatisch eine zweite Analyse auf Lc0 mit Knotenziel (0.684.0) — die Stockfish-Analyse
/// bleibt die der Partie.</summary>
public class ClubSecondEngineSchedulerTests : IDisposable
{
    private const int Owner = 5;
    private const string Lc0 = "rhe_lc0test01";
    private const string Pgn = "[White \"Morphy\"]\n[Black \"Duke\"]\n[Result \"*\"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 *";
    private readonly AppDbContext _db;

    public ClubSecondEngineSchedulerTests()
    {
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        _db.AppUsers.Add(new AppUser { Id = Owner, Username = "kahalm", PasswordHash = "x", IsAdmin = true });
        _db.ExternalEngineRegistrations.Add(new ExternalEngineRegistration
        {
            Id = Lc0, UserId = Owner, Name = ClubSecondEngineScheduler.DefaultEngineName, ClientSecret = "s",
            ProviderSelector = "sel", MaxThreads = 1, MaxHash = 16, Variants = "chess",
        });
        _db.SaveChanges();
    }

    public void Dispose() => _db.Dispose();

    private GameAnalysisService Analyses() =>
        new(_db, new AnalysisJobService(_db), new CommentSetService(_db, NullLogger<CommentSetService>.Instance),
            NullLogger<GameAnalysisService>.Instance);

    private static ClubSecondEngineScheduler Scheduler(string? name = null) =>
        new(null!, new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["ClubSecondEngine:EngineName"] = name,
        }).Build(), NullLogger<ClubSecondEngineScheduler>.Instance);

    private LeagueClubGame ClubGame()
    {
        var g = new LeagueClubGame { ClubId = TestClubs.HomeId, White = "Morphy", Black = "Duke", Pgn = Pgn, Plies = 6, Year = 2025,
            MovesHash = Guid.NewGuid().ToString("N") };
        _db.LeagueClubGames.Add(g);
        _db.SaveChanges();
        return g;
    }

    [Fact]
    public async Task Tick_legtLc0AnalyseMitKnotenzielAn_neuestePartieZuerst()
    {
        var older = ClubGame();
        var newer = ClubGame();

        var id = await Scheduler().TickOnceAsync(_db, Analyses(), default);

        var a = await _db.GameAnalyses.SingleAsync(g => g.Id == id);
        Assert.Equal((GameAnalysisOrigin.Club, (int?)newer.Id, Lc0, (long?)100_000, 3),
            (a.Origin, a.LeagueClubGameId, a.EngineId, a.TargetNodes, a.MultiPv));
        Assert.EndsWith("(100k nodes)", a.Title);
        // eine offen → keine zweite
        Assert.Null(await Scheduler().TickOnceAsync(_db, Analyses(), default));
        Assert.NotEqual(older.Id, a.LeagueClubGameId);
    }

    [Fact]
    public async Task Lc0Analyse_verdecktDieStockfishAnalyseNicht()
    {
        var game = ClubGame();
        await Scheduler().TickOnceAsync(_db, Analyses(), default);

        // Die Stockfish-Analyse der Partie fehlt noch — der Meisterpartien-Takt muss sie weiter anlegen.
        var cred = new LichessEngineCredential { UserId = Owner, EncryptedToken = "enc", ShareAsHouseEngine = true };
        cred.SetBackgroundEngines(["rhe_sf1"]);
        _db.LichessEngineCredentials.Add(cred);
        await _db.SaveChangesAsync();
        var master = new MasterAnalysisScheduler(null!, new QuietHours(""), new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["Encryption:Key"] = "TestEncryptionKey32CharsLong!!!!" }).Build(),
            NullLogger<MasterAnalysisScheduler>.Instance, await new League.LeagueQueueScopes("ohne-liga").ReadyQueueAsync());
        var sfId = await master.TickOnceAsync(_db, Analyses(), default);

        var sf = await _db.GameAnalyses.SingleAsync(g => g.Id == sfId);
        Assert.Equal(((int?)game.Id, (string?)null), (sf.LeagueClubGameId, sf.EngineId));
    }

    [Fact]
    public async Task OhneEngineNamen_oderUnbekannteEngine_passiertNichts()
    {
        ClubGame();
        Assert.Null(await Scheduler("Gibt es nicht").TickOnceAsync(_db, Analyses(), default));
        Assert.Empty(_db.GameAnalyses);
    }

    /// <summary>Vereinsleser sehen die Lc0-Analyse der Partien IHRES Vereins (Test vorher ohne Vereinsbezug; seit R4-017 braucht
    /// der Leser die Mitgliedschaft).</summary>
    [Fact]
    public async Task Vereinsleser_findenDieLc0Analyse_andereNicht()
    {
        await SeedClubsAsync();
        var game = ClubGame();
        var id = (await Scheduler().TickOnceAsync(_db, Analyses(), default))!.Value;
        Assert.Equal(TestClubs.HomeId, game.ClubId);

        Assert.Empty(await Analyses().SameGameAsync(HomeMember, Ucis));
        var seen = await Analyses().SameGameAsync(HomeMember, Ucis, clubReader: true);
        Assert.Equal(id, Assert.Single(seen).Id);
        Assert.Null(await Analyses().EvalsOfAsync(HomeMember, id));
        Assert.NotNull(await Analyses().EvalsOfAsync(HomeMember, id, clubReader: true));
    }

    /// <summary>R4-017: ein Vereinsleser (<c>league.view</c>) eines ANDEREN Vereins bekommt weder Bewertungen (mit der Zugfolge)
    /// noch über die Züge den Titel der Lc0-Analyse; ein Konto ohne Verein ebenso wenig. Admin sieht alle.</summary>
    [Fact]
    public async Task Vereinsleser_einesFremdenVereins_siehtDieLc0AnalyseNicht()
    {
        await SeedClubsAsync();
        ClubGame();
        var id = (await Scheduler().TickOnceAsync(_db, Analyses(), default))!.Value;

        Assert.Empty(await Analyses().SameGameAsync(OtherMember, Ucis, clubReader: true));
        Assert.Null(await Analyses().EvalsOfAsync(OtherMember, id, clubReader: true));
        Assert.Empty(await Analyses().SameGameAsync(NoClub, Ucis, clubReader: true));
        Assert.Null(await Analyses().EvalsOfAsync(NoClub, id, clubReader: true));
        Assert.NotNull(await Analyses().EvalsOfAsync(Owner, id, clubReader: true));   // Owner ist Admin (und Engine-Besitzer)
    }

    private const int HomeMember = 9, OtherMember = 10, NoClub = 11;
    private static readonly string[] Ucis = ["e2e4", "e7e5", "g1f3", "b8c6", "f1b5", "a7a6"];

    /// <summary>Zwei Vereine mit je einer Gruppe; die Testpartien gehören <see cref="TestClubs.HomeId"/>.</summary>
    private async Task SeedClubsAsync()
    {
        await TestClubs.SeedAsync(_db);
        _db.Groups.AddRange(new Group { Id = 20, Name = "Heim" }, new Group { Id = 21, Name = "Fremd" });
        _db.LeagueClubMembers.AddRange(new LeagueClubMember { ClubId = TestClubs.HomeId, GroupId = 20 },
            new LeagueClubMember { ClubId = TestClubs.OtherId, GroupId = 21 });
        foreach (var uid in new[] { HomeMember, OtherMember, NoClub })
            _db.AppUsers.Add(new AppUser { Id = uid, Username = $"u{uid}", PasswordHash = "x" });
        _db.UserGroups.AddRange(new UserGroup { UserId = HomeMember, GroupId = 20 }, new UserGroup { UserId = OtherMember, GroupId = 21 });
        await _db.SaveChangesAsync();
    }

    /// <summary>R4-001: Registrierung aufgeräumt, gleichnamig neu angemeldet (neue rhe_-Kennung) → die schon gerechnete
    /// Partie wird NICHT noch einmal eingereiht.</summary>
    [Fact]
    public async Task NachAufraeumenUndNeuanmeldung_rechnetDieGerechnetePartieNichtNeu()
    {
        ClubGame();
        var id = (await Scheduler().TickOnceAsync(_db, Analyses(), default))!.Value;
        var done = await _db.GameAnalyses.SingleAsync(a => a.Id == id);
        Assert.Equal(ClubSecondEngineScheduler.DefaultEngineName, done.EngineName);
        done.Status = GameAnalysisStatus.Done;
        _db.ExternalEngineRegistrations.Remove(await _db.ExternalEngineRegistrations.SingleAsync(r => r.Id == Lc0));
        _db.ExternalEngineRegistrations.Add(new ExternalEngineRegistration
        {
            Id = "rhe_lc0test02", UserId = Owner, Name = ClubSecondEngineScheduler.DefaultEngineName, ClientSecret = "s",
            ProviderSelector = "sel2", MaxThreads = 1, MaxHash = 16, Variants = "chess",
        });
        await _db.SaveChangesAsync();

        Assert.Null(await Scheduler().TickOnceAsync(_db, Analyses(), default));
        Assert.Single(_db.GameAnalyses);

        // Eine NEUE Partie bekommt die neue Kennung.
        var fresh = ClubGame();
        var nextId = (await Scheduler().TickOnceAsync(_db, Analyses(), default))!.Value;
        var next = await _db.GameAnalyses.SingleAsync(a => a.Id == nextId);
        Assert.Equal(((int?)fresh.Id, "rhe_lc0test02"), (next.LeagueClubGameId, next.EngineId));
    }

    /// <summary>Die zweite Engine gehört einem Admin-Konto; gleichnamige Registrierungen anderer Konten zählen nicht.</summary>
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Tick_gleichnamigeRegistrierungOhneAdmin_zaehltNicht(bool houseEnginePresent)
    {
        const int member = 6;
        _db.AppUsers.Add(new AppUser { Id = member, Username = "mitglied", PasswordHash = "x" });
        if (!houseEnginePresent) _db.ExternalEngineRegistrations.Remove(await _db.ExternalEngineRegistrations.SingleAsync(r => r.Id == Lc0));
        _db.ExternalEngineRegistrations.Add(new ExternalEngineRegistration
        {
            Id = "rhe_lc0member1", UserId = member, Name = ClubSecondEngineScheduler.DefaultEngineName, ClientSecret = "s",
            ProviderSelector = "sel3", MaxThreads = 1, MaxHash = 16, Variants = "chess",
        });
        ClubGame();

        var id = await Scheduler().TickOnceAsync(_db, Analyses(), default);

        if (houseEnginePresent) Assert.Equal((Owner, Lc0), _db.GameAnalyses.Where(a => a.Id == id).Select(a => new ValueTuple<int, string?>(a.UserId, a.EngineId)).Single());
        else Assert.Null(id);
        Assert.False(await _db.GameAnalyses.AnyAsync(a => a.UserId == member));
    }
}
