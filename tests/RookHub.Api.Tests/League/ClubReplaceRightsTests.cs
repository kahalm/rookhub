using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.DTOs.League;
using RookHub.Api.Models;
using RookHub.Api.Services.League;

namespace RookHub.Api.Tests.League;

/// <summary>
/// Wann eine neue Formular-Fassung eine vorhandene Vereinspartie von selbst ersetzt: wer die alte bearbeiten darf, immer; ein
/// anderes Konto nur bei gleichen Spielern und gleichem Zuganfang; ohne Konto nie. Alles andere bleibt als mögliche Dublette
/// stehen, die der Verwalter mit „ältere archivieren“ bestätigt.
/// </summary>
public class ClubReplaceRightsTests : IDisposable
{
    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
    private static readonly DateTime Now = new(2026, 10, 6, 12, 0, 0, DateTimeKind.Utc);
    private const int Uploader = 990301, Other = 990302, Manager = 990303;
    private const string Link = "link-990301";
    private int _pairing;

    public void Dispose() => _db.Dispose();

    private LeagueClubService Club() => new(_db, NullLogger<LeagueClubService>.Instance, () => Now);

    private static readonly string[] Line = ("e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be3 e5 Nb3 Be6 f3 Be7 Qd2 O-O O-O-O Nbd7 g4 b5 "
        + "g5 b4 Ne2 Ne8 f4 a5 f5 a4 fxe6 axb3 exf7+ Rxf7 Kb1 bxc2+ Qxc2 Rc8").Split(' ');

    /// <summary>Zwei Ligapaarungen (Runde 2 und 3) an Brett 4 zwischen denselben Spielern.</summary>
    private async Task SeedAsync()
    {
        foreach (var id in new[] { Uploader, Other, Manager })
            _db.AppUsers.Add(new AppUser { Id = id, Username = $"u{id}", Email = $"u{id}@test", PasswordHash = "x" });
        _db.LeagueTournaments.Add(new LeagueTournament { Tnr = 7, Season = "2026/27", League = "Landesliga", Stage = "Liga" });
        _db.LeagueRounds.Add(new LeagueRound { Tnr = 7, Round = 2, Date = new DateOnly(2026, 10, 4) });
        foreach (var (name, fide, team) in new[] { ("Hengl, Philip", "222", "Absam"), ("Adler, Anton", "333", "Hall"), ("Berger, Bernd", "444", "Absam") })
            _db.LeaguePlayers.Add(new LeaguePlayer { Tnr = 7, Team = team, Name = name, NameKey = LeagueNames.NameKey(name), FideId = fide });
        var g = new LeagueGame { Tnr = 7, Round = 2, Board = 4, HomeTeam = "Absam", AwayTeam = "Hall", HomePlayer = "Hengl, Philip",
            AwayPlayer = "Adler, Anton", HomeColor = "w", Result = "1 - 0", HomeFide = "222", AwayFide = "333" };
        _db.LeagueGames.Add(g);
        await _db.SaveChangesAsync();
        _pairing = g.Id;
    }

    private LeagueClubGameRequest Sheet(IEnumerable<string>? moves = null, string white = "Hengl, Philip", string whiteFide = "222") => new()
    {
        Moves = (moves ?? Line).ToList(), White = white, WhiteFide = whiteFide, Black = "Adler, Anton", BlackFide = "333",
        Result = "1-0", Year = 2026, LeagueGameId = _pairing,
    };

    private async Task<int> StoredAsync()
    {
        var (g, reason, _) = await Club().AddGameAsync(TestClubs.Home, Uploader, Sheet());
        Assert.Null(reason);
        return g!.Id;
    }

    private Task<LeagueClubGame> RowAsync(int id) => _db.LeagueClubGames.IgnoreQueryFilters().AsNoTracking().SingleAsync(g => g.Id == id);

    private async Task AssertKeptAsPossibleDuplicateAsync(int oldId, LeagueClubGame added)
    {
        Assert.Equal(0, added.Replaced);
        var old = await RowAsync(oldId);
        Assert.Equal(((DateTime?)null, (int?)null), (old.ArchivedAt, old.ReplacedById));
        var list = (await Club().ListAsync(TestClubs.Home, Manager, true, null, null, 1, default)).Items.ToDictionary(i => i.Id);
        Assert.Contains(oldId, list[added.Id].DuplicateIds ?? new());
        Assert.Contains(added.Id, list[oldId].DuplicateIds ?? new());
        // Der Verwalter bestätigt: genau die gemeldete ältere Fassung geht ins Archiv.
        Assert.Equal(1, await Club().ArchiveOlderAsync(TestClubs.Home, added.Id));
        Assert.Equal(added.Id, (await RowAsync(oldId)).ReplacedById);
    }

    private static readonly string[] OtherLine = "d4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O Nf3 h6 Bh4 b6".Split(' ');

    [Theory]
    [InlineData("same")]      // dieselbe Partie, eine Lesung mit anderem Schluss
    [InlineData("other")]     // andere Züge an derselben Paarung
    [InlineData("longer")]    // ein Halbzug mehr als die vorhandene
    public async Task UeberDenTeilenLink_ersetztNie_bleibtMoeglicheDublette(string kind)
    {
        await SeedAsync();
        var old = await StoredAsync();
        var moves = kind switch { "same" => Line.Take(30).Concat(["fxe6", "axb3", "cxb3"]), "other" => OtherLine, _ => Line.Append("Qb3") };

        var (added, reason, _) = await Club().AddGameViaShareAsync(TestClubs.Home, Link, Sheet(moves));

        Assert.Null(reason);
        await AssertKeptAsPossibleDuplicateAsync(old, added!);
    }

    [Fact]
    public async Task AnderesKonto_andereZuegeOderAnderePerson_ersetztNicht()
    {
        await SeedAsync();
        var old = await StoredAsync();
        var (a, r1, _) = await Club().AddGameAsync(TestClubs.Home, Other, Sheet(OtherLine));
        Assert.Null(r1);
        await AssertKeptAsPossibleDuplicateAsync(old, a!);
    }

    [Fact]
    public async Task AnderesKonto_andererSpielerAnDerselbenPaarung_ersetztNicht_undIstSichtbar()
    {
        await SeedAsync();
        var old = await StoredAsync();
        var (b, r2, _) = await Club().AddGameAsync(TestClubs.Home, Other, Sheet(Line.Take(37).Append("Rb8"), "Berger, Bernd", "444"));
        Assert.Null(r2);
        await AssertKeptAsPossibleDuplicateAsync(old, b!);
    }

    [Fact]
    public async Task AnderesKonto_gleicheSpielerUndGleicherAnfang_ersetzt()
    {
        await SeedAsync();
        var old = await StoredAsync();
        var (added, reason, _) = await Club().AddGameAsync(TestClubs.Home, Other, Sheet(Line.Append("Qb3")));
        Assert.Null(reason);
        Assert.Equal(1, added!.Replaced);
        Assert.Equal((Now, (int?)added.Id), ((DateTime, int?))((await RowAsync(old)).ArchivedAt!.Value, (await RowAsync(old)).ReplacedById));
    }

    [Fact]
    public async Task DeutlichKuerzereLesung_verdraengtDieLaengereNicht()
    {
        await SeedAsync();
        var old = await StoredAsync();
        var (added, reason, _) = await Club().AddGameAsync(TestClubs.Home, Other, Sheet(Line.Take(20)));
        Assert.Null(reason);
        await AssertKeptAsPossibleDuplicateAsync(old, added!);
    }

    [Fact]
    public async Task Hochladender_ersetztSeineEigeneFassung_auchMitAnderenZuegen()
    {
        await SeedAsync();
        var old = await StoredAsync();
        var (added, _, _) = await Club().AddGameAsync(TestClubs.Home, Uploader, Sheet(Line.Take(4).Concat(["Bb5+", "Bd7"]).Concat(
            "Bxd7+ Qxd7 O-O Nc6 c3 Nf6 Re1 e6 d4 cxd4 cxd4 d5 e5 Ne4 Nbd2 Nxd2 Bxd2 Be7 Rc1 O-O Bc3 Rfc8 a3 a5 Qd3 a4".Split(' '))));
        Assert.Equal(1, added!.Replaced);
        Assert.Equal(added.Id, (await RowAsync(old)).ReplacedById);
    }

    /// <summary>Solange der Verwalter nichts bestätigt hat, zeigt das Brett der Begegnung weiter die mit Konto gespeicherte Partie.</summary>
    [Fact]
    public async Task Begegnung_zeigtDieFassungMitKonto_vorDerUeberDenLink()
    {
        await SeedAsync();
        var old = await StoredAsync();
        await Club().AddGameViaShareAsync(TestClubs.Home, Link, Sheet(OtherLine));
        var pairing = Assert.Single(await new LeagueFixtureGames(_db).ForFixtureAsync(TestClubs.Home, 7, 2, "Absam", default));
        Assert.Equal(old, pairing.ClubGameId);
    }

    // ── Zurücknehmen ────────────────────────────────────────────────

    private async Task<(int A, int B)> ReplacedRowsAsync(string? hashOfB)
    {
        await SeedAsync();
        LeagueClubGame Row(string white, string? share) => new() { ClubId = TestClubs.HomeId, Year = 2026, White = white, Black = "x", Result = "1-0",
            Pgn = "[White \"" + white + "\"]\n\n1. e4 e5 1-0", MovesHash = white, Plies = 2, UploadShareHash = share };
        var a = Row("a", null);
        var b = Row("b", hashOfB);
        _db.LeagueClubGames.AddRange(a, b);
        await _db.SaveChangesAsync();
        (a.ArchivedAt, a.ReplacedById) = (Now, b.Id);
        await _db.SaveChangesAsync();
        return (a.Id, b.Id);
    }

    [Fact]
    public async Task RueckbauEinesLinks_holtDieErsetzteFassungZurueck()
    {
        var (a, _) = await ReplacedRowsAsync(LeagueClubService.ShareHashOf(Link));
        Assert.Equal(1, await Club().DeleteByShareAsync(TestClubs.Home, Link, dryRun: false));
        var row = await RowAsync(a);
        Assert.Equal(((DateTime?)null, (int?)null), (row.ArchivedAt, row.ReplacedById));
        Assert.Equal(a, (await _db.LeagueClubGames.SingleAsync()).Id);
    }

    [Fact]
    public async Task RueckbauEinesLinks_dazwischenInDerKette_dieJuengsteFassungBleibtDieAktive()
    {
        var (a, bId) = await ReplacedRowsAsync(LeagueClubService.ShareHashOf(Link));
        var c = new LeagueClubGame { ClubId = TestClubs.HomeId, Year = 2026, White = "c", Black = "x", Pgn = "p", MovesHash = "c", UploadedByUserId = Uploader };
        _db.LeagueClubGames.Add(c);
        await _db.SaveChangesAsync();
        var b = await _db.LeagueClubGames.SingleAsync(g => g.Id == bId);
        (b.ArchivedAt, b.ReplacedById) = (Now, c.Id);
        await _db.SaveChangesAsync();

        await Club().DeleteByShareAsync(TestClubs.Home, Link, dryRun: false);

        var row = await RowAsync(a);
        Assert.Equal((Now, (int?)c.Id), ((DateTime, int?))(row.ArchivedAt!.Value, row.ReplacedById));
        Assert.Equal(c.Id, (await _db.LeagueClubGames.SingleAsync()).Id);
    }

    [Fact]
    public async Task Loeschen_derNeuenFassung_holtDieErsetzteZurueck()
    {
        var (a, b) = await ReplacedRowsAsync(null);
        await Club().DeleteAsync(TestClubs.Home, Manager, true, b);
        var row = await RowAsync(a);
        Assert.Equal(((DateTime?)null, (int?)null), (row.ArchivedAt, row.ReplacedById));
    }
}
