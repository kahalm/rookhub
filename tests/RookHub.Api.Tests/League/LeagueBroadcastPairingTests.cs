using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.League;

namespace RookHub.Api.Tests.League;

/// <summary>
/// Brettpaarung übertragener Vereinspartien über die Runde der Übertragung und Nachprüfen fester Zuordnungen (1.048.0). Nachgebaut
/// nach Prod 28.11.2026, Bundesliga Runde 4 (Schwaz zu Hause gegen Austria Wien): 287 Hagner–Wagner ohne Brett (falscher Tag in der
/// Übertragung), 288 Borrmann–de Francesco an Brett 4 (dort Deglmann–Pechac), 291 Pechac–Deglmann ohne Brett, 283 (anonym, Absam)
/// an Brett 6. Feste Ids im 99xxxx-Bereich, jeder Test mit eigener Datenbank.
/// </summary>
public class LeagueBroadcastPairingTests : IDisposable
{
    private const int ClubId = 990801, Tnr = 990810;
    private const string Own = "Schachklub Schwaz", Opp = "SK Austria Wien";
    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
    private static readonly LeagueClub Schwaz = new() { Id = ClubId, Name = "SK Schwaz", TeamPrefix = "Schwaz", AnonName = "Schwaz", Region = LeagueRegions.Tirol };

    public void Dispose() => _db.Dispose();

    // Spieler (FIDE): Hagner 1, Wagner 2, Deglmann 3, Pechac 4, de Francesco 5, Borrmann 6, Pilz 7 (Absam, andere Liga)
    private const string Hagner = "990901", Wagner = "990902", Deglmann = "990903", Pechac = "990904", DeFrancesco = "990905", Borrmann = "990906", Pilz = "990907";

    private static LeagueGame Board(int id, int board, string? hp = null, string? hf = null, string? ap = null, string? af = null) =>
        new() { Id = id, Tnr = Tnr, Round = 4, MatchNo = 1, Board = board, HomeTeam = Own, AwayTeam = Opp, HomePlayer = hp, HomeFide = hf,
            AwayPlayer = ap, AwayFide = af, HomeColor = hp is null ? null : board % 2 == 1 ? "w" : "s" };

    private async Task SeedAsync(bool lineup)
    {
        _db.LeagueClubs.Add(Schwaz);
        _db.LeagueTournaments.Add(new LeagueTournament { Tnr = Tnr, Season = "2026/27", League = "1. Bundesliga", Stage = "Liga" });
        _db.LeaguePlayers.AddRange(
            new LeaguePlayer { Tnr = Tnr, Team = Opp, Name = "Wagner, Dennis", NameKey = "wagner, dennis", FideId = Wagner },
            new LeaguePlayer { Tnr = Tnr, Team = Opp, Name = "Pechac, Jergus", NameKey = "pechac, jergus", FideId = Pechac },
            new LeaguePlayer { Tnr = Tnr, Team = Opp, Name = "Borrmann, Laurenz", NameKey = "borrmann, laurenz", FideId = Borrmann });
        _db.LeagueGames.AddRange(lineup
            ? new[] { Board(990811, 1, "Hagner, Bennet", Hagner, "Wagner, Dennis", Wagner), Board(990814, 4, "Deglmann, Ludwig", Deglmann, "Pechac, Jergus", Pechac),
                      Board(990816, 6, "De Francesco, Klaus", DeFrancesco, "Borrmann, Laurenz", Borrmann) }
            : new[] { Board(990811, 1), Board(990814, 4), Board(990816, 6) });
        await _db.SaveChangesAsync();
    }

    private static LeagueClubGame Relayed(int id, string white, string wf, string black, string bf, string round, DateOnly playedOn) =>
        new() { Id = id, ClubId = ClubId, Year = playedOn.Year, White = white, WhiteFide = wf, Black = black, BlackFide = bf, Result = "1-0",
            Source = LeagueBroadcastImport.Source, SourceRound = round, PlayedOn = playedOn, Pgn = "1. e4 1-0", MovesHash = id.ToString() };

    [Theory]
    [InlineData("4.6", 4, 6)]
    [InlineData(" 11.1 ", 11, 1)]
    [InlineData("4", 4, null)]
    public void ParseRound_RundeUndBrett(string s, int round, int? board) => Assert.Equal((round, board), LeagueBroadcastPairing.ParseRound(s));

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("Round 4")]
    [InlineData("4.x")]
    [InlineData("0.1")]
    public void ParseRound_Unlesbar_null(string? s) => Assert.Null(LeagueBroadcastPairing.ParseRound(s));

    [Fact]
    public async Task Recheck_Prod28November_umhaengenLoesenZuordnen()
    {
        await SeedAsync(lineup: true);
        var falsch = Relayed(990288, "Borrmann, Laurenz", Borrmann, "de Francesco, Klaus", DeFrancesco, "4.6", new DateOnly(2026, 11, 28));
        LeagueGameLinks.Set(falsch, await _db.LeagueGames.FindAsync(990814));
        var anon = new LeagueClubGame { Id = 990283, ClubId = ClubId, Year = 2026, White = "Pilz, Dieter", WhiteFide = Pilz, Black = "Schwaz", Anonymized = true,
            Result = "1/2-1/2", Pgn = "1. e4 1/2-1/2", MovesHash = "a" };
        LeagueGameLinks.Set(anon, await _db.LeagueGames.FindAsync(990816));
        _db.LeagueClubGames.AddRange(falsch, anon,
            Relayed(990287, "Hagner, Bennet", Hagner, "Wagner, Dennis", Wagner, "4.1", new DateOnly(2026, 11, 10)),   // falscher Tag
            Relayed(990291, "Pechac, Jergus", Pechac, "Deglmann, Ludwig", Deglmann, "4.4", new DateOnly(2026, 11, 28)));
        await _db.SaveChangesAsync();

        var r = await LeagueBroadcastPairing.RecheckAsync(_db, Tnr, default);
        Assert.Equal(new LeagueBroadcastPairing.RecheckResult(1, 1, 2), r);
        _db.ChangeTracker.Clear();
        int? BoardOf(int id) => _db.LeagueClubGames.Single(c => c.Id == id).LeagueBoard;
        Assert.Equal(6, BoardOf(990288));
        Assert.Null(BoardOf(990283));
        Assert.Equal(1, BoardOf(990287));
        Assert.Equal(4, BoardOf(990291));
        Assert.Equal(990811, _db.LeagueClubGames.Single(c => c.Id == 990287).LeagueGameId);

        // ein zweiter Lauf ändert nichts mehr
        Assert.Equal(new LeagueBroadcastPairing.RecheckResult(0, 0, 0), await LeagueBroadcastPairing.RecheckAsync(_db, Tnr, default));
    }

    [Fact]
    public async Task Recheck_EinTrefferAufEinerSeite_bleibtStehen()
    {
        await SeedAsync(lineup: true);
        // Hagner (Weiß) sitzt richtig, der Gegner ist falsch eingetragen — eine Seite trifft, also kein Widerspruch
        var g = Relayed(990299, "Hagner, Bennet", Hagner, "Fremder, X", "990999", "4.1", new DateOnly(2026, 11, 28));
        LeagueGameLinks.Set(g, await _db.LeagueGames.FindAsync(990811));
        _db.LeagueClubGames.Add(g);
        await _db.SaveChangesAsync();
        Assert.Equal(new LeagueBroadcastPairing.RecheckResult(0, 0, 0), await LeagueBroadcastPairing.RecheckAsync(_db, Tnr, default));
    }

    [Fact]
    public async Task Pick_LeereBretter_BrettAusDerUebertragung()
    {
        await SeedAsync(lineup: false);
        var g288 = Relayed(990288, "Borrmann, Laurenz", Borrmann, "de Francesco, Klaus", DeFrancesco, "4.6", new DateOnly(2026, 11, 28));
        var g291 = Relayed(990291, "Pechac, Jergus", Pechac, "Deglmann, Ludwig", Deglmann, "4.4", new DateOnly(2026, 11, 28));
        // Brett 5 der Übertragung, aber Schwaz hätte dort Weiß — Gegner Wagner ist Weiß → keine Wahl
        var wrongColor = Relayed(990292, "Wagner, Dennis", Wagner, "Binder, Moriz", "990908", "4.5", new DateOnly(2026, 11, 28));
        _db.LeagueGames.Add(Board(990815, 5));
        await _db.SaveChangesAsync();
        var picks = await LeagueBroadcastPairing.PickAsync(_db, Schwaz, new[] { g288, g291, wrongColor }, default);
        Assert.Equal(990816, picks[g288].Id);
        Assert.Equal(990814, picks[g291].Id);
        Assert.False(picks.ContainsKey(wrongColor));
    }

    [Fact]
    public void Contradicts_JedeBekannteSeiteFalsch()
    {
        var b = new LeagueGame { HomeColor = "s", HomeFide = Deglmann, AwayFide = Pechac, HomePlayer = "x", AwayPlayer = "y" };   // Weiß = Pechac
        Assert.True(LeagueBroadcastPairing.Contradicts(b, Borrmann, DeFrancesco));
        Assert.True(LeagueBroadcastPairing.Contradicts(b, Pilz, null));
        Assert.False(LeagueBroadcastPairing.Contradicts(b, Pechac, DeFrancesco));
        Assert.False(LeagueBroadcastPairing.Contradicts(b, null, null));
        Assert.True(LeagueBroadcastPairing.BothSeated(b, Pechac, Deglmann));
        Assert.False(LeagueBroadcastPairing.BothSeated(b, Deglmann, Pechac));
    }
}
