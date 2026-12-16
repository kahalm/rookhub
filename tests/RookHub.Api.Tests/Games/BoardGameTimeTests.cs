using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Games;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Games;
using RookHub.Api.Services.Social;

namespace RookHub.Api.Tests.Games;

/// <summary>Partien am Brett als Trainingszeit: Dauer von der Uhr oder pauschal, eigene/klassische/datierte Partien, keine doppelt,
/// eigene Angabe. Spieler und Turniere erfunden.</summary>
public class BoardGameTimeTests : IDisposable
{
    private const int User = 995101;
    private const string Fide = "1234567";
    private static readonly DateOnly Day = new(2026, 3, 14);
    private static readonly BoardTimeControl Tc = new(5400, 40, 1800, 30);
    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
    private readonly MemoryCache _cache = new(new MemoryCacheOptions());

    public BoardGameTimeTests()
    {
        _db.AppUsers.Add(new AppUser
        {
            Id = User, Username = "anna", Email = "a@example.com", PasswordHash = "h",
            Profile = new UserProfile { FirstName = "Anna", LastName = "Ackermann", FideId = Fide },
        });
        _db.SaveChanges();
    }

    public void Dispose() { _db.Dispose(); _cache.Dispose(); }

    // ── Bedenkzeit ────────────────────────────────────────────────────

    [Theory]
    [InlineData("90min/40 Züge + 30min + 30s/Zug", 5400, 40, 1800, 30)]
    [InlineData("90 min + 30 min n. 40 Z. + 30 Sek. / Zug", 5400, 40, 1800, 30)]
    [InlineData("90' + 30'' pro Zug ab 1. Zug", 5400, 0, 0, 30)]
    [InlineData("90 min + 30 sec per move", 5400, 0, 0, 30)]
    [InlineData("90+30", 5400, 0, 0, 30)]
    [InlineData("40 Züge in 90 Minuten + 30 Minuten, zusätzlich 30 Sekunden pro Zug", 5400, 40, 1800, 30)]
    public void ParseText_ReadsChessResultsWording(string text, int seconds, int after, int bonus, int inc)
        => Assert.Equal(new BoardTimeControl(seconds, after, bonus, inc), BoardTimeControl.ParseText(text));

    [Theory]
    [InlineData(null)]
    [InlineData("-")]
    [InlineData("90 min/40 + 30 min/20 + 15 min + 30 sec")]   // drei Phasen
    [InlineData("90 min + 30 min")]                            // Zugabe ohne Zeitkontrolle
    [InlineData("90 min + 30")]                                // Einheit fehlt
    public void ParseText_Ambiguous_IsNull(string? text) => Assert.Null(BoardTimeControl.ParseText(text));

    [Fact]
    public void ParsePgn_CountsSeconds_AndClassicalNeedsMoreThanAnHour()
    {
        Assert.Equal(new BoardTimeControl(180, 0, 0, 2), BoardTimeControl.ParsePgn("180+2"));
        Assert.Equal(Tc, BoardTimeControl.ParsePgn("40/5400+30:1800+30"));
        Assert.False(BoardTimeControl.ParsePgn("1500+10")!.IsClassical);   // 35 min = Schnellschach
        Assert.True(BoardTimeControl.ParsePgn("5400+30")!.IsClassical);
        Assert.Null(BoardTimeControl.ParsePgn("1/86400"));
    }

    // ── Dauer ─────────────────────────────────────────────────────────

    /// <summary>Restzeiten in Minuten je Zug (ab Zug 1), weiß und schwarz gleich viele Züge.</summary>
    private static List<int?> Clocks(Func<int, int?> white, Func<int, int?> black, int moves) =>
        Enumerable.Range(1, moves).SelectMany(m => new[] { white(m) * 60, black(m) * 60 }).ToList();

    [Fact]
    public void FromClocks_AddsTheUsedTimeOfBothSides_WithIncrement()
    {
        // 30 Züge: Weiß 90 → 30 min, Schwarz 90 → 60 min; je 15 min Inkrement dazu: 75 + 45 = 120 min.
        Assert.Equal(120 * 60, BoardGameDuration.FromClocks(Clocks(m => 90 - 2 * m, m => 90 - m, 30), Tc));
    }

    [Fact]
    public void FromClocks_TimeAddedAtMove40_CountsOnlyOnceItShowsOnTheClock()
    {
        int? With(int m) => m < 40 ? 90 - 2 * m : 90 - 2 * m + 30;     // 50 Züge: 100 verbraucht + 25 Inkrement = 125
        int? Without(int m) => 90 - m;                                  // Zugabe steht noch nicht auf der Uhr: 50 + 25 = 75
        Assert.Equal(200 * 60, BoardGameDuration.FromClocks(Clocks(With, Without, 50), Tc));
    }

    [Fact]
    public void FromClocks_Unusable_IsNull()
    {
        int? Ok(int m) => 90 - m;
        Assert.Null(BoardGameDuration.FromClocks(Clocks(Ok, Ok, 30), null));                              // Bedenkzeit unbekannt
        Assert.Null(BoardGameDuration.FromClocks(Clocks(Ok, _ => null, 30), Tc));                          // eine Seite fehlt
        Assert.Null(BoardGameDuration.FromClocks(Clocks(Ok, m => m > 26 ? 90 - m : null, 30), Tc));        // nur 4 Notizen
        Assert.Null(BoardGameDuration.FromClocks(Clocks(Ok, m => m <= 24 ? 90 - m : null, 30), Tc));       // bricht 6 Züge vor Schluss ab
        Assert.NotNull(BoardGameDuration.FromClocks(Clocks(Ok, m => m <= 25 ? 90 - m : null, 30), Tc));    // 5 Züge gehen noch
        Assert.Null(BoardGameDuration.FromClocks(Clocks(Ok, m => m == 20 ? 40 : 90 - m, 30), Tc));         // Uhr springt zurück
        Assert.Null(BoardGameDuration.FromClocks(Clocks(Ok, m => 120 - m, 30), Tc));                       // mehr als die Bedenkzeit
        Assert.Null(BoardGameDuration.FromClocks(Clocks(Ok, m => m is > 36 and < 44 ? null : 90 - m, 46), Tc)); // Lücke um Zug 40
    }

    // ── Auswahl ───────────────────────────────────────────────────────

    private static readonly string[] Opening = "e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O h3 Nb8 d4 Nbd7 c4 c6 Nc3 Bb7 Bg5 h6 Bh4 Re8 a3 Bf8".Split(' ');
    private static readonly string[] Other = "d4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O Nf3 h6 Bh4 b6 cxd5 Nxd5 Bxe7 Qxe7 Nxd5 exd5 Rc1 Be6 Qa4 c5 Qa3 Rc8 Bb5 a6 dxc5 bxc5".Split(' ');

    private SavedGame Game(string white = "Ackermann, Anna", string black = "Berger, Bernd", DateOnly? date = null, bool dated = true, string? side = "white",
        string source = "scoresheet", string[]? moves = null, bool clocks = false, string? site = null, string? ev = null, string? tc = null, int? club = null)
    {
        moves ??= Opening;
        var text = string.Join(' ', moves.Select((s, i) => (i % 2 == 0 ? $"{i / 2 + 1}. " : "") + s + (clocks ? $" {{[%clk 1:{29 - i / 2:00}:00]}}" : "")));
        var g = new SavedGame
        {
            UserId = User, Source = source, White = white, Black = black, OwnerSide = side, TimeControl = tc, LeagueClubGameId = club,
            PlayedAt = dated ? (date ?? Day).ToDateTime(TimeOnly.MinValue) : null, ShareToken = Guid.NewGuid().ToString("N"),
            Pgn = $"[Event \"{ev ?? "?"}\"]\n[Site \"{site ?? "?"}\"]\n[White \"{white}\"]\n[Black \"{black}\"]\n\n{text} *",
        };
        _db.SavedGames.Add(g);
        _db.SaveChanges();
        return g;
    }

    private void Tournament(int tnr, string? text, TournamentSpeed speed, DateOnly? from = null, DateOnly? to = null)
    {
        _db.TournamentTimeControls.Add(new TournamentTimeControl { ChessResultsId = tnr.ToString(), TimeControlText = text, Speed = speed });
        if (to != null)
        {
            _db.PlayerTournamentResults.Add(new PlayerTournamentResult { PlayerKey = "fide:" + Fide, ChessResultsId = tnr.ToString(), TournamentName = "T", EndDate = to });
            _db.TournamentDirectoryEntries.Add(new TournamentDirectoryEntry { PublicId = "p" + tnr, ChessResultsId = tnr.ToString(), Name = "T", StartDate = from });
        }
        _db.SaveChanges();
    }

    private const string Site = "https://chess-results.com/tnr990001.aspx?lan=0";
    private Task<List<BoardGameTimeDto>> Load() => BoardGameTimes.LoadAsync(_db, User);
    private async Task<BoardGameTimeDto> Only() => Assert.Single(await Load());

    [Fact]
    public async Task OwnScoresheet_WithoutClocks_CountsFourHoursOnTheDayOfTheGame()
    {
        Game();
        var d = await Only();
        Assert.Equal((4 * 3600, "flat", (string?)null, (DateOnly?)Day), (d.Seconds, d.Origin, d.Reason, d.Date));
    }

    [Fact]
    public async Task ClocksAndKnownTournament_CountTheClock()
    {
        Tournament(990001, "90 min + 30 sec / Zug", TournamentSpeed.Standard);
        Game(clocks: true, site: Site);
        // Zug 15: Restzeit 1:15 je Seite → 90 + 7,5 − 75 = 22,5 min je Seite.
        var d = await Only();
        Assert.Equal((45 * 60, "clock"), (d.Seconds, d.Origin));
    }

    [Fact]
    public async Task ClocksWithoutKnownTimeControl_StayFlat()
    {
        Game(clocks: true);
        Assert.Equal("flat", (await Only()).Origin);
    }

    [Fact]
    public async Task TimeControl_FromOwnTournamentsRunningThatDay_OnlyWhenTheyAgree()
    {
        Tournament(990002, "90 min + 30 sec / Zug", TournamentSpeed.Standard, Day.AddDays(-30), Day);
        Tournament(990003, "90' + 30'' pro Zug ab 1. Zug", TournamentSpeed.Standard, Day.AddDays(-1), Day.AddDays(60));
        Game(clocks: true);
        Assert.Equal("clock", (await Only()).Origin);

        Tournament(990004, "120 min + 30 sec / Zug", TournamentSpeed.Standard, Day, Day);
        Assert.Equal("flat", (await Only()).Origin);
    }

    [Theory]
    [InlineData(TournamentSpeed.Rapid)]
    [InlineData(TournamentSpeed.Blitz)]
    public async Task RapidAndBlitzTournament_DoNotCount(TournamentSpeed speed)
    {
        Tournament(990001, "15 min + 5 sec", speed);
        Game(site: Site);
        Assert.Equal((0, "notClassical"), ((await Only()).Seconds, (await Only()).Reason));
    }

    [Fact]
    public async Task RapidByTimeControlOrName_DoesNotCount()
    {
        Game(tc: "900+10");
        Game(ev: "Vereins-Schnellschach", black: "Huber, Hans", moves: Other);
        Assert.All(await Load(), d => Assert.Equal("notClassical", d.Reason));
    }

    [Fact]
    public async Task ForeignGames_DoNotCount()
    {
        Game(white: "Carl, Conrad", black: "Dorn, Dora", side: null);                               // selbst eingelesen: Hinweis
        Club(995201, fide: "7654321"); Game(white: "Carl, Conrad", black: "Dorn, Dora", side: null, source: "pgn", club: 995201); // Vereinspartie: gar nicht
        Assert.Equal("notOwn", (await Only()).Reason);
    }

    [Fact]
    public async Task OnlineGames_NeverCount_AndCannotBeEntered()
    {
        Game(source: "lichess", tc: "5400+30", ev: "Stadtopen 2026");
        Game(source: "chess.com", tc: "5400+30");
        var g = Game(source: "pgn", ev: "Rated classical game", site: "https://lichess.org/abcdefgh");
        Assert.Empty(await Load());
        Assert.Null(await Service().SetAsync(User, g.Id, 60));
    }

    /// <summary>Unbekannte Bedenkzeit genügt bei einem PGN-Import nicht: es braucht einen Turnier- oder Ligabezug.</summary>
    [Theory]
    [InlineData("?", null, null, null, "unproven")]
    [InlineData("Freundschaftsspiel", null, null, null, "unproven")]
    [InlineData("Simultan Stadtopen 2026", null, null, null, "unproven")]
    [InlineData("Stadtopen Blitz 2026", null, null, null, "notClassical")]
    [InlineData("Freundschaftsspiel", null, "5400+30", null, null)]                                      // klassische Bedenkzeit an der Partie
    [InlineData("Freundschaftsspiel", null, "900+10", null, "notClassical")]
    [InlineData("Stadtopen 2026", null, null, null, null)]                                                // Turniername
    [InlineData("TMM 1", null, null, null, null)]                                                         // Mannschaftsbewerb
    [InlineData("A-Gruppe", "https://chess-results.com/tnr990061.aspx", null, null, null)]                // Turniernummer
    [InlineData("A-Gruppe", "https://chess-results.com/tnr990061.aspx", null, "Rapid", "notClassical")]
    public async Task PgnImport_NeedsProof(string ev, string? site, string? tc, string? speed, string? reason)
    {
        if (speed != null) Tournament(990061, "15 min", Enum.Parse<TournamentSpeed>(speed));
        var g = Game(source: "pgn", ev: ev, site: site, tc: tc);
        Assert.Equal(reason, (await Only()).Reason);
        Assert.Equal(reason is null ? 14400 : 0, (await Only()).Seconds);
        Assert.Equal(reason is null, (await Only()).Kind != null);
        Assert.Equal(90 * 60, (await Service().SetAsync(User, g.Id, 90))!.Seconds);   // von Hand geht es immer
    }

    [Fact]
    public async Task PgnImport_OnADayOfAnOwnClassicalTournament_IsProven_ButNotDuringAWholeLeagueSeason()
    {
        Game(source: "pgn", ev: "Runde 3");
        Tournament(990062, "90 min + 30 sec per move", TournamentSpeed.Standard, Day.AddDays(-100), Day.AddDays(60));
        Assert.Equal("unproven", (await Only()).Reason);
        Tournament(990063, "90 min + 30 sec per move", TournamentSpeed.Standard, Day.AddDays(-1), Day.AddDays(3));
        Assert.Null((await Only()).Reason);
    }

    [Fact]
    public async Task WithoutDate_DoesNotCount_UntilTheDateIsAdded()
    {
        var g = Game(dated: false);
        Assert.Equal((0, "noDate"), ((await Only()).Seconds, (await Only()).Reason));
        g.PlayedAt = Day.ToDateTime(TimeOnly.MinValue);
        await _db.SaveChangesAsync();
        Assert.Equal((14400, (string?)null), ((await Only()).Seconds, (await Only()).Reason));
    }

    [Fact]
    public async Task FutureDate_DoesNotCount()
    {
        Game(date: DateOnly.FromDateTime(DateTime.UtcNow).AddDays(10));
        Assert.Equal("future", (await Only()).Reason);
    }

    // ── Vereinspartien ────────────────────────────────────────────────

    private void Club(int id, bool archive = true, int? tnr = null, int? round = null, bool provisional = false, string fide = Fide)
    {
        _db.LeagueClubGames.Add(new LeagueClubGame { Id = id, ClubId = 1, White = "Verein", WhiteRealFide = fide, Black = "Berger", MovesHash = "h" + id, LeagueTnr = tnr, LeagueRound = round, LeaguePairingProvisional = provisional });
        if (archive) _db.ScoresheetScanArchives.Add(new ScoresheetScanArchive { ScoresheetScanId = id, Page = 1, LeagueClubGameId = id });
        _db.SaveChanges();
    }

    [Fact]
    public async Task CopyOfOwnClubGameFromScoresheet_Counts_AlsoAfterTheArchiveExpired()
    {
        Club(995211);
        var g = Game(white: "Ackermann", side: null, source: "pgn", club: 995211);
        Assert.Null((await Only()).Reason);

        _db.ScoresheetScanArchives.RemoveRange(_db.ScoresheetScanArchives);
        await _db.SaveChangesAsync();
        Assert.Equal("unproven", (await Only()).Reason);
        g.FromScoresheet = true;
        await _db.SaveChangesAsync();
        Assert.Null((await Only()).Reason);
    }

    [Fact]
    public async Task CopyWithoutDate_TakesTheDayOfTheLeagueRound_ButNotOfAProvisionalPairing()
    {
        Club(995221, tnr: 990011, round: 5);
        _db.LeagueRounds.Add(new LeagueRound { Tnr = 990011, Round = 5, Date = Day });
        Game(source: "pgn", club: 995221, dated: false);
        Assert.Equal(((DateOnly?)Day, (string?)null), ((await Only()).Date, (await Only()).Reason));

        _db.LeagueClubGames.Single().LeaguePairingProvisional = true;
        await _db.SaveChangesAsync();
        Assert.Equal("noDate", (await Only()).Reason);
    }

    // ── Nie doppelt ───────────────────────────────────────────────────

    [Fact]
    public async Task SameGameTwice_CountsOnce_AndDeletingTheFirstLetsTheSecondCount()
    {
        var a = Game();
        var b = Game(black: "Bergar, B.", moves: [.. Opening[..4], .. Other[..2]]);  // zweites Foto, anders gelesen: gleicher Tag und Gegner
        var all = await Load();
        Assert.Equal(14400, all.Sum(d => d.Seconds));
        Assert.Equal(("duplicate", (int?)a.Id), (all.Single(d => d.GameId == b.Id).Reason, all.Single(d => d.GameId == b.Id).DuplicateOf));

        _db.SavedGames.Remove(a);
        await _db.SaveChangesAsync();
        Assert.Equal((b.Id, 14400), ((await Only()).GameId, (await Only()).Seconds));
    }

    [Fact]
    public async Task SameMoves_ShorterOrUndatedVersion_IsADuplicate()
    {
        Game();
        Game(black: "?", side: "white", moves: Opening[..26], dated: false);
        Assert.Equal([null, "duplicate"], (await Load()).Select(d => d.Reason).OrderBy(r => r));
    }

    [Fact]
    public async Task TwoDifferentGamesOnOneDay_BothCount()
    {
        Game();
        Game(black: "Huber, Hans", moves: Other);
        Assert.Equal(8 * 3600, (await Load()).Sum(d => d.Seconds));
    }

    // ── Eigene Angabe + Trainingszeit ─────────────────────────────────

    private BoardGameTimeService Service() => new(_db, _cache);

    [Fact]
    public async Task OwnMinutes_ReplaceTheAutomaticValue_ZeroExcludes_NullResets()
    {
        var g = Game();
        var set = await Service().SetAsync(User, g.Id, 315);
        Assert.Equal((315 * 60, "own", 14400), (set!.Seconds, set.Origin, set.AutoSeconds));
        Assert.Equal((0, "excluded"), ((await Service().SetAsync(User, g.Id, 0))!.Seconds, (await Only()).Reason));
        Assert.Equal((14400, "flat"), ((await Service().SetAsync(User, g.Id, null))!.Seconds, (await Only()).Origin));
        Assert.Null(await Service().SetAsync(User + 1, g.Id, 60));
    }

    [Fact]
    public async Task ExcludedGame_DoesNotComeBackThroughItsDuplicate()
    {
        var a = Game();
        Game();
        await Service().SetAsync(User, a.Id, 0);
        Assert.Equal(0, (await Load()).Sum(d => d.Seconds));
    }

    [Fact]
    public async Task Tracker_HasItsOwnSource_IsNotCappedAtFourHours_AndLeavesTheGameCountAlone()
    {
        var day = DateOnly.FromDateTime(DateTime.UtcNow).AddDays(-3);
        var g = Game(date: day);
        var goals = new TrainingGoalService(_db, _cache);
        Assert.Equal(14400, Assert.Single((await goals.GetDailySeriesAsync(User)).Days).TotalSeconds);

        await Service().SetAsync(User, g.Id, 400);   // verwirft die gemerkte Tagesreihe
        var d = Assert.Single((await goals.GetDailySeriesAsync(User)).Days);
        Assert.Equal((day.ToString("yyyy-MM-dd"), 24000, 24000, 0, false), (d.Date, d.TotalSeconds, d.BySource.ClassicalSeconds, d.PlayGames, d.HasManual));
        Assert.Equal(24000, (await goals.GetTrackerAsync(User, 4)).BreakdownBySource.ClassicalSeconds);
        Assert.Equal(24000, d.ByTheme.OtherSeconds);
    }

    [Fact]
    public async Task Tracker_GameBeforeTheWindow_IsLeftOut()
    {
        Game(date: DateOnly.FromDateTime(DateTime.UtcNow).AddDays(-60));
        Assert.Empty((await new TrainingGoalService(_db).GetTrackerAsync(User, 4)).Days);
    }
}
