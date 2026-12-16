using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Games;
using RookHub.Api.Models;
using RookHub.Api.Services.Games;
using RookHub.Api.Services.Social;
using RookHub.Api.Services.Social.YearReviews;
using RookHub.Api.Services.Tournaments;

namespace RookHub.Api.Tests.Games;

/// <summary>Gespielte Liga- und Turnierrunden neben den gespeicherten Partien: zählen ohne gespeicherte Partie pauschal, sonst einmal, und
/// geben einer Partie ohne Datum ihren Tag. Spieler und Turniere erfunden.</summary>
public class BoardGameRoundsTests : IDisposable
{
    private const int User = 995301, League = 990301, League2 = 990302, Open = 990311, City = 990312;
    private const string Fide = "1234567";
    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);

    public BoardGameRoundsTests()
    {
        _db.AppUsers.Add(new AppUser
        {
            Id = User, Username = "anna", Email = "a@example.com", PasswordHash = "h", CreatedAt = new(2024, 1, 1),
            Profile = new UserProfile { FirstName = "Anna", LastName = "Ackermann", FideId = Fide },
        });
        _db.LeagueTournaments.AddRange(new LeagueTournament { Tnr = League, Name = "TMM Landesliga 2025/2026" }, new LeagueTournament { Tnr = League2, Name = "TMM 2. Klasse 2025/2026" });
        _db.SaveChanges();
    }

    public void Dispose() => _db.Dispose();

    private static DateOnly D(int month, int day) => new(2026, month, day);

    /// <summary>Ligarunde; <paramref name="white"/> = Farbe des Kontoinhabers, hier abwechselnd Heim und Gast.</summary>
    private void Round(int tnr, int round, DateOnly date, string opponent, bool white, double points, int forfeit = 0)
    {
        var home = round % 2 == 0;
        _db.LeagueRounds.Add(new LeagueRound { Tnr = tnr, Round = round, Date = date });
        _db.LeagueGames.Add(new LeagueGame
        {
            Tnr = tnr, Round = round, HomePlayer = home ? "Ackermann, Anna" : opponent, AwayPlayer = home ? opponent : "Ackermann, Anna",
            HomeFide = home ? Fide : "7654321", AwayFide = home ? "7654321" : Fide, HomeColor = home == white ? "w" : "s",
            HomeScore = home ? points : 1 - points, Forfeit = forfeit,
        });
        _db.SaveChanges();
    }

    private void Card(int tnr, string name, PlayerTournamentGame[] games, TournamentSpeed speed = TournamentSpeed.Standard, int version = TournamentHistoryService.CurrentCardVersion)
    {
        _db.TournamentTimeControls.Add(new TournamentTimeControl { ChessResultsId = tnr.ToString(), Speed = speed });
        _db.PlayerTournamentResults.Add(new PlayerTournamentResult
        {
            PlayerKey = "fide:" + Fide, ChessResultsId = tnr.ToString(), TournamentName = name, Snr = 1, EndDate = games.Max(g => g.Date), GamesPlayed = games.Length,
            GamesJson = PlayerTournamentGame.ToJson(games), CardVersion = version,
        });
        _db.SaveChanges();
    }

    private SavedGame Saved(string opponent, bool white, string result, DateOnly? date, string ev, int? tnr = null, string source = "pgn")
    {
        var g = new SavedGame
        {
            UserId = User, Source = source, White = white ? "Ackermann, Anna" : opponent, Black = white ? opponent : "Ackermann, Anna", Result = result,
            PlayedAt = date?.ToDateTime(TimeOnly.MinValue), ShareToken = Guid.NewGuid().ToString("N"),
            Pgn = $"[Event \"{ev}\"]\n[Site \"{(tnr is null ? "?" : $"https://chess-results.com/tnr{tnr}.aspx?lan=0")}\"]\n\n1. e4 e5 {result}",
        };
        _db.SavedGames.Add(g);
        _db.SaveChanges();
        return g;
    }

    private Task<List<BoardGameTimeDto>> Load() => BoardGameTimes.LoadAsync(_db, User);

    [Fact]
    public async Task PlayedRoundWithoutSavedGame_CountsFlatOnTheDayOfTheRound_ForfeitsNever()
    {
        Round(League, 1, D(1, 10), "Berger, Bernd", true, 1, forfeit: 1);
        Round(League, 2, D(1, 31), "Conrad, Carl", false, 0.5);
        Card(Open, "Stadtopen 2026", [new(4, "Doll Dieter", "w", 0, D(8, 2)), new(5, "Egger Emil", "b", 1, null)]);   // Runde 5 ohne Termin

        var all = await Load();
        Assert.Equal([(D(8, 2), "tournament", "Ackermann, Anna", "Doll"), (D(1, 31), "league", "Conrad, Carl", "Ackermann, Anna")],
            all.Select(g => (g.Date!.Value, g.Kind!, g.White!, g.Black!)));
        Assert.All(all, g => Assert.Equal((null, 14400, "flat", null), (g.GameId, g.Seconds, g.Origin, g.Reason)));
    }

    [Fact]
    public async Task RapidTournament_OldCard_AndLeagueCard_DoNotCount()
    {
        Round(League, 2, D(1, 31), "Conrad, Carl", false, 0.5);
        Card(League, "TMM Landesliga 2025/2026", [new(2, "Conrad Carl", "b", 0.5m, D(1, 31))]);          // dieselbe Runde, schon als Liga gezählt
        Card(Open, "Schnellschach 2026", [new(1, "Doll Dieter", "w", 0, D(8, 2))], TournamentSpeed.Rapid);
        Card(City, "Stadtmeisterschaft", [new(1, "Egger Emil", "w", 0, D(9, 2))], version: TournamentHistoryService.CurrentCardVersion - 1);
        Assert.Equal("league", Assert.Single(await Load()).Kind);
    }

    [Fact]
    public async Task SavedGameAndItsRound_CountOnce_TheSavedOneWins_EvenWhenPostponed()
    {
        Round(League, 2, D(1, 31), "Conrad, Carl", false, 0.5);
        Round(League, 3, D(2, 14), "Dollinger, Dieter", true, 1);
        var moved = Saved("Conrad, Carl", false, "1/2-1/2", D(1, 20), "TMM Landesliga 2025/2026", League);       // vorgespielt, gleiche Turniernummer
        var near = Saved("Dolinger, D.", true, "1-0", D(2, 15), "?");                                              // einen Tag daneben, ohne Turnier
        Assert.Equal([(near.Id, D(2, 15)), (moved.Id, D(1, 20))], (await Load()).Select(g => (g.GameId!.Value, g.Date!.Value)));
    }

    [Fact]
    public async Task SavedGameAgainstTheSameOpponentMuchLater_IsAnotherGame()
    {
        Round(League, 2, D(1, 31), "Conrad, Carl", false, 0.5);
        Saved("Conrad, Carl", false, "1/2-1/2", D(5, 20), "Stadtopen 2026");
        Assert.Equal(2, (await Load()).Count(g => g.Reason is null));
    }

    [Fact]
    public async Task ExcludedGame_IsNotReplacedByItsRound_ButStaysInTheNumber()
    {
        Round(League, 2, D(1, 31), "Conrad, Carl", false, 0.5);
        var g = Saved("Conrad, Carl", false, "1/2-1/2", D(1, 31), "TMM Landesliga 2025/2026", League);
        g.TrainingMinutes = 0;
        await _db.SaveChangesAsync();
        var only = Assert.Single(await Load());
        Assert.Equal(("excluded", 0, "league"), (only.Reason, only.Seconds, only.Kind));
    }

    // ── Datum aus der Runde ───────────────────────────────────────────

    /// <summary>Gegen denselben Gegner gibt es eine Ligapartie (remis) und eine Turnierpartie (gewonnen).</summary>
    [Theory]
    [InlineData("SSM 26", true, "1-0", "2026-11-20")]
    [InlineData("Schwazer Stadtmeisterschaft", true, "1-0", "2026-11-20")]
    [InlineData("TMM 26", true, "1/2-1/2", "2026-02-14")]
    [InlineData("SSM 25", true, "1-0", null)]                   // anderes Jahr
    [InlineData("SSM 26", true, "1/2-1/2", null)]               // Ergebnis passt nur zur Liga, der Name nicht
    [InlineData("SSM 26", false, "0-1", null)]                  // falsche Farbe
    [InlineData("Vereinsturnier", true, "1-0", null)]
    [InlineData("?", true, "1-0", null)]
    public async Task UndatedGame_TakesTheDayOfTheOnlyFittingRound(string ev, bool white, string result, string? day)
    {
        Round(League, 8, D(2, 14), "Falk, Franz", true, 0.5);
        Card(City, "61. Schwazer Stadtmeisterschaft 2026", [new(3, "Falk Franz", "w", 1, D(11, 20))]);
        var g = Saved("Falk, Franz", white, result, null, ev);

        var dto = (await Load()).Single(x => x.GameId == g.Id);
        Assert.Equal(day, dto.Date?.ToString("yyyy-MM-dd"));
        Assert.Equal(day is null, dto.Reason != null);
        Assert.Null((await _db.SavedGames.AsNoTracking().SingleAsync()).PlayedAt);      // die Partie bleibt, wie sie ist
        Assert.Equal(2, (await Load()).Count(x => x.Reason is null));                    // beide Runden zählen, so oder so einmal
    }

    [Fact]
    public async Task UndatedGame_TwoFittingRounds_StaysWithoutDate()
    {
        Card(City, "Schwazer Stadtmeisterschaft 2026", [new(1, "Falk Franz", "w", 1, D(11, 6)), new(5, "Falk Franz", "w", 1, D(12, 4))]);
        var g = Saved("Falk, Franz", true, "1-0", null, "Stadtmeisterschaft 26");
        Assert.Equal("noDate", (await Load()).Single(x => x.GameId == g.Id).Reason);
    }

    [Fact]
    public void Surname_DropsTheFirstName()
    {
        Assert.Equal("Falk", OfficialBoardGames.Surname("Falk Franz"));
        Assert.Equal("Falk, Franz", OfficialBoardGames.Surname("Falk, Franz"));
        Assert.False(BoardGameTimes.SameName("Huber Franz", OfficialBoardGames.Surname("Falk Franz")));
    }

    // ── ein ganzes Jahr ───────────────────────────────────────────────

    /// <summary>
    /// Ein Jahr mit 23 klassischen Partien: 11 in der Liga, 12 in drei Turnieren; 20 gespeichert (zwei ohne Datum, eine doppelt), drei nur
    /// aus Liga bzw. Spielerkarte. Dazu kampflose Runden, ein Blitzturnier, eine Simultanpartie und Online. Zahl und Zeit müssen gleich laufen.
    /// </summary>
    [Fact]
    public async Task AWholeYear_23Games_TimeAndNumberAgree()
    {
        (int Tnr, int Round, DateOnly Date, string Opponent, bool White, double Points, bool IsSaved)[] league =
        [
            (League2, 7, D(1, 31), "Lang, Lisa", true, 0, false), (League, 8, D(2, 14), "Falk, Franz", true, 0.5, true), (League2, 8, D(2, 21), "Moser, Max", false, 1, true),
            (League, 10, D(3, 14), "Nagl, Nina", true, 1, true), (League, 11, D(3, 21), "Ortner, Otto", true, 0, true), (League, 12, D(3, 22), "Pichl, Paul", false, 0, true),
            (League2, 11, D(4, 11), "Reiter, Rosa", true, 1, true), (League, 13, D(10, 4), "Stern, Sara", true, 0, true), (League, 14, D(10, 24), "Thaler, Toni", false, 0.5, true),
            (League, 15, D(11, 8), "Unger, Udo", false, 1, true), (League, 16, D(11, 28), "Vogl, Vera", true, 0.5, true),
        ];
        foreach (var g in league) Round(g.Tnr, g.Round, g.Date, g.Opponent, g.White, g.Points);
        Round(League, 6, D(1, 10), "Kampf, Los", true, 1, forfeit: 1);
        Card(Open, "18. Seen Open 2026", [new(1, "Adler Adam", "b", 0.5m, D(5, 22)), new(2, "Bauer Beate", "w", 0, D(5, 23)), new(3, "Cerny Carl", "b", 0, D(5, 24)), new(5, "Doll Dieter", "w", 1, D(5, 25))]);
        Card(Open + 50, "Grenzland Open 2026", [new(1, "Egger Emil", "b", 0, D(7, 31)), new(3, "Gruber Gabi", "w", 0, D(8, 1)), new(4, "Hofer Hans", "w", 0, D(8, 2))]);
        Card(City, "61. Schwazer Stadtmeisterschaft 2026", [new(1, "Iser Ida", "w", 0.5m, D(11, 6)), new(2, "Jager Jan", "b", 0.5m, D(11, 13)),
            new(3, "Falk Franz", "w", 1, D(11, 20)), new(4, "Kofler Kurt", "b", 1, D(11, 27)), new(5, "Zach Zita", "w", 1, D(12, 4))]);
        Card(990399, "Stadtblitz 2026", [new(1, "Iser Ida", "w", 1, D(6, 1))], TournamentSpeed.Blitz);

        static string R(bool white, double p) => p == 0.5 ? "1/2-1/2" : (p == 1) == white ? "1-0" : "0-1";
        foreach (var g in league.Where(g => g.IsSaved)) Saved(g.Opponent, g.White, R(g.White, g.Points), g.Date, "TMM 2025/2026", g.Tnr);
        Saved("Adler, Adam", false, "1/2-1/2", D(5, 22), "18. Seen Open 2026", Open);
        Saved("Bauer, Beate", true, "0-1", D(5, 23), "18. Seen Open 2026", Open);
        Saved("Cerny, Carl", false, "1-0", D(5, 24), "18. Seen Open 2026", Open);
        Saved("Doll, Dieter", true, "1-0", D(5, 25), "18. Seen Open 2026", Open);
        Saved("Egger, Emil", false, "1-0", D(7, 31), "Grenzland Open 2026", Open + 50, "scoresheet");
        Saved("Egger, Emil", false, "1-0", D(7, 31), "Grenzland Open 2026", Open + 50);                     // dieselbe als Vereinskopie
        Saved("Gruber, Gabi", true, "0-1", D(8, 1), "Grenzland Open 2026", Open + 50);
        Saved("Jager, Jan", false, "1/2-1/2", D(11, 13), "Stadtmeisterschaft");
        Saved("Falk, Franz", true, "1-0", null, "SSM 26");
        Saved("Kofler", false, "0-1", null, "SSM 26");
        Saved("zach", true, "*", D(12, 4), "schwazer statdmeisterschaft", source: "scoresheet");
        Saved("Pilz, Peter", false, "0-1", null, "Simulton 2026");                                           // kein Beleg
        Saved("Iser, Ida", true, "1-0", D(6, 1), "Stadtblitz 2026", 990399);
        Saved("schachfreund", true, "1-0", D(6, 2), "Live Chess", source: "chess.com");

        var counted = (await Load()).Where(g => g.Reason is null).ToList();
        Assert.Equal(23, counted.Count);
        Assert.Equal(3, counted.Count(g => g.GameId is null));
        Assert.Equal((11, 12), (counted.Count(g => g.Kind == "league"), counted.Count(g => g.Kind == "tournament")));
        Assert.Equal([D(1, 31), D(2, 14), D(2, 21), D(3, 14), D(3, 21), D(3, 22), D(4, 11), D(5, 22), D(5, 23), D(5, 24), D(5, 25), D(7, 31), D(8, 1), D(8, 2),
            D(10, 4), D(10, 24), D(11, 6), D(11, 8), D(11, 13), D(11, 20), D(11, 27), D(11, 28), D(12, 4)], counted.Select(g => g.Date!.Value).Order());

        var review = (await new YearReviewService(_db, new YearReviewWins(_db), null, new Clock()).GetOwnAsync(User, 2026)).Review;
        Assert.Equal((11, 12, 23 * 14400L), (review.Games.League, review.Games.Tournament, review.Time.BoardGameSeconds));
        Assert.Equal(23 * 14400, (await new TrainingGoalService(_db).GetDailySeriesAsync(User)).Days.Sum(d => d.BySource.BoardGameSeconds));
    }

    private sealed class Clock : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => new(2026, 12, 16, 12, 0, 0, TimeSpan.Zero);
    }
}
