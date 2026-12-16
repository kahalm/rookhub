using System.Net;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.Controllers.Social;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Social;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.League;
using RookHub.Api.Services.Og;
using RookHub.Api.Services.Social.YearReviews;
using RookHub.Api.Services.Tournaments;

namespace RookHub.Api.Tests.Social;

/// <summary>Jahresrückblick: Zählregeln (Deckel, Doppelzählung, Jahresgrenze, Ortszeit, klassisch, kampflos, Ersetzen statt Addieren),
/// bester Sieg, öffentlicher Link, Abruf von außen. Spieler und Zahlen erfunden.</summary>
public class YearReviewTests : IDisposable
{
    private const int Year = 2025;
    private const string Fide = "1234567";
    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
    private DateTime _now = new(2025, 12, 20, 12, 0, 0, DateTimeKind.Utc);
    private int _next = 1;

    public void Dispose() => _db.Dispose();

    private sealed class Clock(Func<DateTime> now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => new(now(), TimeSpan.Zero);
    }

    private YearReviewService Service(IMemoryCache? cache = null) => new(_db, new YearReviewWins(_db), cache, new Clock(() => _now));

    private static DateTime Utc(int month, int day, int hour = 12, int minute = 0, int year = Year) => new(year, month, day, hour, minute, 0, DateTimeKind.Utc);

    private async Task<AppUser> UserAsync(string name = "anna", string? fide = Fide, string? chessCom = null, string? lichess = null, DateTime? created = null)
    {
        var u = new AppUser
        {
            Username = name, Email = $"{name}@example.com", PasswordHash = "h", CreatedAt = created ?? Utc(1, 1, 0, 0, 2024),
            Profile = new UserProfile { FirstName = "Anna", LastName = "Ackermann", FideId = fide, ChessComUsername = chessCom, LichessUsername = lichess },
        };
        _db.AppUsers.Add(u);
        await _db.SaveChangesAsync();
        return u;
    }

    private Book Book(string name = "Kurs")
    {
        var id = _next++;
        var b = new Book { Id = id, FileName = $"b{id}.pgn", DisplayName = name, Source = new BookSource() };
        _db.Books.Add(b);
        return b;
    }

    private BookPuzzle Line(Book book)
    {
        var id = _next++;
        var p = new BookPuzzle { Id = id, LineId = $"l{id}", BookFileName = book.FileName, BookId = book.Id, Fen = "x", Moves = "x" };
        _db.BookPuzzles.Add(p);
        return p;
    }

    private void Attempt(int userId, Book book, BookPuzzle line, DateTime at, int seconds = 600, bool solved = true) => _db.CourseAttempts.Add(
        new CourseAttempt { UserId = userId, BookId = book.Id, BookPuzzleId = line.Id, AttemptedAt = at, TimeSeconds = seconds, Solved = solved });

    private async Task<YearReviewDto> ReviewAsync(int userId, int year = Year)
    {
        await _db.SaveChangesAsync();
        return (await Service().GetOwnAsync(userId, year)).Review;
    }

    // ── Zeit ────────────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task Time_UsesTrackerCaps_AndSplitsBySource()
    {
        var u = await UserAsync();
        var book = Book();
        Attempt(u.Id, book, Line(book), Utc(3, 1), seconds: 9000);                                                        // Deckel 1800
        _db.ChessableActivities.Add(new ChessableActivity { UserId = u.Id, AttemptedAt = Utc(3, 1), TimeSeconds = 9000, MovesTrained = 12 }); // 3600
        _db.EndlessSessions.Add(new EndlessSession { UserId = u.Id, CreatedAt = Utc(3, 1), DurationSeconds = 600, TotalSolved = 7 });
        _db.ManualActivities.Add(new ManualActivity { UserId = u.Id, Date = new(Year, 3, 2), Kind = ManualActivityKind.Coaching, Amount = 90 });

        var r = await ReviewAsync(u.Id);

        Assert.Equal(1800, r.Time.CourseSeconds);
        Assert.Equal(3600, r.Time.ChessableSeconds);
        Assert.Equal(600, r.Time.PuzzleSeconds);
        Assert.Equal(5400, r.Time.OfflineSeconds);
        Assert.Equal(1800 + 3600 + 600 + 5400, r.Time.TotalSeconds);
        Assert.Equal(12, r.Time.ChessableMoves);
        Assert.Equal([new(new(Year, 3, 1), 3), new(new(Year, 3, 2), 3)], r.Days);
        Assert.Equal(100, r.HourMinutes.Sum());   // Eingetragenes hat keine Uhrzeit
    }

    [Fact]
    public async Task Woodpecker_ImportedCycleOne_IsNotCountedTwice()
    {
        var u = await UserAsync();
        var book = Book();
        var (a, b) = (Line(book), Line(book));
        Attempt(u.Id, book, a, Utc(5, 1));
        var plan = new WoodpeckerPlan { UserId = u.Id, Name = "Plan" };
        _db.WoodpeckerPlans.Add(plan);
        await _db.SaveChangesAsync();
        _db.WoodpeckerAttempts.AddRange(
            new WoodpeckerAttempt { PlanId = plan.Id, Cycle = 1, BookId = book.Id, BookPuzzleId = a.Id, Solved = true, TimeSeconds = 600, AttemptedAt = Utc(5, 1) },
            new WoodpeckerAttempt { PlanId = plan.Id, Cycle = 1, BookId = book.Id, BookPuzzleId = b.Id, Solved = false, TimeSeconds = 300, AttemptedAt = Utc(5, 2) });

        var r = await ReviewAsync(u.Id);

        Assert.Equal((600, 300), (r.Time.CourseSeconds, r.Time.WoodpeckerSeconds));
        Assert.Equal(1, r.Solved.Total);
        Assert.Equal(50, r.Solved.Accuracy);
        Assert.Equal(new YearReviewCourseDto("Kurs", 900), Assert.Single(r.Courses));
    }

    [Fact]
    public async Task YearBoundary_AndHour_FollowLocalTime_NotUtc()
    {
        var u = await UserAsync();
        var book = Book();
        Attempt(u.Id, book, Line(book), Utc(12, 31, 23, 30, Year - 1));   // in Wien schon 1. Jänner, 0:30
        Attempt(u.Id, book, Line(book), Utc(7, 1, 22, 30));               // Sommerzeit: 2. Juli, 0:30
        Attempt(u.Id, book, Line(book), Utc(12, 31, 23, 30));             // in Wien schon das nächste Jahr
        _now = Utc(1, 5, year: Year + 1);

        var r = await ReviewAsync(u.Id);

        Assert.Equal([new DateOnly(Year, 1, 1), new DateOnly(Year, 7, 2)], r.Days.Select(d => d.Date));
        Assert.Equal(20, r.HourMinutes[0]);
        Assert.Equal((1, 1, 2), (r.Solved.Months[0], r.Solved.Months[6], r.Solved.Total));
        Assert.False(r.Running);

        // Dieselben Daten in New York: der erste Versuch gehört ins Vorjahr, der letzte ins Jahr.
        _db.YearReviews.Add(new YearReview { UserId = u.Id, Year = Year, TimeZone = "America/New_York" });
        var ny = await ReviewAsync(u.Id);
        Assert.Equal([new DateOnly(Year, 7, 1), new DateOnly(Year, 12, 31)], ny.Days.Select(d => d.Date));
        Assert.Equal(20, ny.HourMinutes[18]);
    }

    [Fact]
    public async Task Solved_EndlessCountsInTotal_NotInAccuracy()
    {
        var u = await UserAsync();
        var book = Book();
        Attempt(u.Id, book, Line(book), Utc(2, 1));
        Attempt(u.Id, book, Line(book), Utc(2, 1, 13), solved: false);
        _db.EndlessSessions.Add(new EndlessSession { UserId = u.Id, CreatedAt = Utc(2, 3), DurationSeconds = 60, TotalSolved = 40 });

        var r = await ReviewAsync(u.Id);

        Assert.Equal((41, 41, 50.0), (r.Solved.Total, r.Solved.Months[1], r.Solved.Accuracy!.Value));
    }

    [Fact]
    public async Task BoardGamesFromScoresheets_AreTheirOwnSource_OnTheDayOfTheGame_WithoutAnHour()
    {
        var u = await UserAsync();
        _db.SavedGames.Add(new SavedGame { UserId = u.Id, Source = "scoresheet", OwnerSide = "white", White = "Ackermann", Black = "Berger", Pgn = "1. e4 e5 *", PlayedAt = Utc(12, 31, 0, 0, Year - 1), ShareToken = "bg1" });
        _db.SavedGames.Add(new SavedGame { UserId = u.Id, Source = "scoresheet", OwnerSide = "white", White = "Ackermann", Black = "Huber", Pgn = "1. d4 d5 *", PlayedAt = Utc(5, 10, 0), ShareToken = "bg2" });
        await _db.SaveChangesAsync();

        var r = (await Service().GetOwnAsync(u.Id, Year)).Review;

        Assert.Equal((14400L, 14400L, 0L), (r.Time.ClassicalSeconds, r.Time.TotalSeconds, r.Time.OfflineSeconds));
        Assert.Equal(new DateOnly(Year, 5, 10), Assert.Single(r.Days).Date);
        Assert.All(r.HourMinutes, m => Assert.Equal(0, m));
        Assert.Equal((0, 1), (r.Games.League, r.Games.Tournament));   // Zahl und Zeit aus derselben Liste
    }

    [Fact]
    public async Task OwnNumbers_ChessableReplaces_OfflineAdds_StreakCreatesNoDays()
    {
        var u = await UserAsync();
        _db.ChessableActivities.Add(new ChessableActivity { UserId = u.Id, AttemptedAt = Utc(4, 1), TimeSeconds = 3600, MovesTrained = 50 });
        _db.ManualActivities.Add(new ManualActivity { UserId = u.Id, Date = new(Year, 4, 1), Kind = ManualActivityKind.OfflineStudy, Amount = 30 });
        await _db.SaveChangesAsync();

        var own = await Service().SaveSettingsAsync(u.Id, Year, new YearReviewSettingsDto
        {
            ChessableMinutes = 600, ChessableMoves = 900, ExtraOfflineMinutes = 60,
            ChessableStreakFrom = new(Year, 1, 1), ChessableStreakTo = new(Year, 1, 30),
        });

        var t = own.Review.Time;
        Assert.Equal((36000, 90 * 60, 36000 + 90 * 60, 900), (t.ChessableSeconds, t.OfflineSeconds, t.TotalSeconds, t.ChessableMoves));
        Assert.True(t is { ChessableOwn: true, OfflineOwn: true, ChessableMovesOwn: true });
        Assert.Equal(new YearReviewStreakDto(30, new(Year, 1, 1), new(Year, 1, 30), true), own.Review.Streak);
        Assert.Single(own.Review.Days);
    }

    [Theory]
    [InlineData(5, 1, 4, 1)]     // Ende vor Anfang
    [InlineData(12, 1, 12, 31)]  // Ende in der Zukunft
    public async Task Settings_InvalidStreak_IsRejected(int m1, int d1, int m2, int d2)
    {
        var u = await UserAsync();
        await Assert.ThrowsAsync<DomainValidationException>(() => Service().SaveSettingsAsync(u.Id, Year,
            new YearReviewSettingsDto { ChessableStreakFrom = new(Year, m1, d1), ChessableStreakTo = new(Year, m2, d2) }));
    }

    [Fact]
    public void LongestStreak_FindsLongestRun_EarlierOnTie()
    {
        DateOnly D(int m, int d) => new(Year, m, d);
        Assert.Null(YearReviewTraining.LongestStreak([]));
        Assert.Equal(new YearReviewStreakDto(2, D(1, 31), D(2, 1), false),
            YearReviewTraining.LongestStreak([D(5, 2), D(1, 31), D(2, 1), D(5, 1), D(3, 1)]));
    }

    [Fact]
    public async Task NoData_GivesEmptyReview_AndNoRow()
    {
        var u = await UserAsync(fide: null, created: Utc(6, 10));
        var own = await Service().GetOwnAsync(u.Id, Year);
        var r = own.Review;
        Assert.Equal((0L, 0, 0), (r.Time.TotalSeconds, r.Days.Count, r.Solved.Total));
        Assert.Null(r.Solved.Accuracy);
        Assert.Null(r.Streak);
        Assert.Null(r.BestWin);
        Assert.Equal((new DateOnly(Year, 6, 10), new DateOnly(Year, 12, 20), true), (r.From, r.Through, r.Running));
        Assert.Equal(["fide", "chesscom", "lichess"], own.ExternalMissing);
        Assert.Empty(_db.YearReviews);
    }

    [Theory]
    [InlineData(Year - 2)]
    [InlineData(Year + 1)]
    public async Task YearOutsideMembership_Is404(int year)
    {
        var u = await UserAsync();
        await Assert.ThrowsAsync<NotFoundException>(() => Service().GetOwnAsync(u.Id, year));
    }

    // ── Partien am Brett ────────────────────────────────────────────────────────────────────────

    private void LeagueGame(int round, int forfeit = 0, string? home = Fide, double? score = 1) => _db.LeagueGames.Add(new LeagueGame
    {
        Tnr = 10, Round = round, HomeFide = home, AwayFide = "7654321", Forfeit = forfeit, HomeScore = score, Result = "1 - 0",
    });

    private void Tournament(string id, string name, DateOnly end, int? games, TournamentSpeed speed = TournamentSpeed.Standard, int rounds = 5)
    {
        _db.PlayerTournamentResults.Add(new PlayerTournamentResult { PlayerKey = $"fide:{Fide}", ChessResultsId = id, TournamentName = name, EndDate = end, GamesPlayed = games, Rounds = rounds,
            GamesJson = games is null ? null : PlayerTournamentGame.ToJson(Enumerable.Range(1, games.Value).Select(n => new PlayerTournamentGame(n, $"Gegner{(char)('a' + n)} X", "w", 1, end.AddDays(1 - n)))),
            Snr = 7, CardFetchedAt = end.ToDateTime(default).AddDays(1), CardVersion = TournamentHistoryService.CurrentCardVersion });
        _db.TournamentTimeControls.Add(new TournamentTimeControl { ChessResultsId = id, Speed = speed });
    }

    /// <summary>Alte Karten zählen spielfreie Runden („not paired“) mit: sie gelten nicht und werden nachgeholt.</summary>
    [Fact]
    public async Task BoardGames_CardWithOldGamesRule_IsNotCounted_ButRequested()
    {
        var u = await UserAsync();
        Tournament("101", "Open", new(Year, 5, 25), 5, TournamentSpeed.Standard);
        Tournament("102", "Stadtmeisterschaft", new(Year, 8, 2), 3, TournamentSpeed.Standard);
        _db.PlayerTournamentResults.Local.Single(r => r.ChessResultsId == "101").CardVersion = TournamentHistoryService.CurrentCardVersion - 1;

        Assert.Equal(3, (await ReviewAsync(u.Id)).Games.Tournament);
        var profile = await _db.UserProfiles.SingleAsync();
        var due = await YearReviewBoardGames.OutdatedCardsAsync(_db, profile, new YearReviewPeriod(Year, null, _now), _now, default);
        Assert.Equal("101", Assert.Single(due).ChessResultsId);
        Assert.True(await Service().RequestExternalAsync(u.Id, Year, null));
    }

    [Fact]
    public async Task BoardGames_League_ByRoundDate_WithoutForfeits()
    {
        var u = await UserAsync();
        _db.LeagueRounds.AddRange(
            new LeagueRound { Tnr = 10, Round = 1, Date = new(Year - 1, 12, 14) }, new LeagueRound { Tnr = 10, Round = 2, Date = new(Year, 1, 11) },
            new LeagueRound { Tnr = 10, Round = 3, Date = new(Year, 2, 1) }, new LeagueRound { Tnr = 10, Round = 4, Date = new(Year, 3, 1) },
            new LeagueRound { Tnr = 10, Round = 5, Date = new(Year, 3, 8) });
        LeagueGame(1);                    // Vorjahr
        LeagueGame(2);
        LeagueGame(3, forfeit: 1);        // kampflos
        LeagueGame(4, score: null);       // noch nicht gespielt
        LeagueGame(5, home: "999");       // jemand anderer
        Assert.Equal((1, 0), Games(await ReviewAsync(u.Id)));
    }

    [Fact]
    public async Task BoardGames_Tournaments_OnlyClassical_NoLeagueTwice()
    {
        var u = await UserAsync();
        _db.LeagueTournaments.Add(new LeagueTournament { Tnr = 10, Name = "Landesliga" });
        Tournament("10", "Landesliga", new(Year, 4, 1), 6);                                // schon als Liga gezählt
        Tournament("20", "Stadtopen", new(Year, 5, 1), 5);
        Tournament("21", "Schnellschach", new(Year, 5, 2), 7, TournamentSpeed.Rapid);
        Tournament("22", "Blitz", new(Year, 5, 3), 9, TournamentSpeed.Blitz);
        Tournament("23", "Nie gespielt", new(Year, 5, 4), null);
        Tournament("24", "Vorjahr", new(Year - 1, 12, 30), 5);
        Assert.Equal((0, 5), Games(await ReviewAsync(u.Id)));
    }

    [Fact]
    public async Task BoardGames_AcrossNewYear_CountsRoundsOfTheYear()
    {
        var u = await UserAsync();
        Tournament("30", "Weihnachtsopen", new(Year, 1, 2), 5);      // 29.12. bis 2.1.
        var r = await ReviewAsync(u.Id);
        Assert.Equal((0, 2), Games(r));
        Assert.Equal(2 * 14400, r.Time.ClassicalSeconds);
    }

    [Fact]
    public async Task PlayedTime_OnlineAndByHand_IsThreeSources_NotOffline_WithoutAnHour()
    {
        var u = await UserAsync();
        foreach (var (speed, seconds) in new[] { (GameSpeed.Blitz, 600), (GameSpeed.Rapid, 1200), (GameSpeed.Classical, 3600) })
            _db.OnlineGameTimes.Add(new OnlineGameTime { UserId = u.Id, Platform = "lichess", Batch = new(Year, 6, 1), Day = new(Year, 6, 1), Speed = speed, Seconds = seconds, Games = 1 });
        _db.ManualActivities.Add(new ManualActivity { UserId = u.Id, Date = new(Year, 6, 2), Kind = ManualActivityKind.Blitz, Amount = 96 });
        var r = await ReviewAsync(u.Id);
        Assert.Equal((600 + 5760L, 1200L, 3600L, 0L), (r.Time.BlitzSeconds, r.Time.RapidSeconds, r.Time.ClassicalSeconds, r.Time.OfflineSeconds));
        Assert.Equal(11160, r.Time.TotalSeconds);
        Assert.All(r.HourMinutes, m => Assert.Equal(0, m));

        (await _db.UserProfiles.SingleAsync(p => p.UserId == u.Id)).CountOnlineGames = false;   // Schalter: nur die Partien online
        Assert.Equal(5760, (await ReviewAsync(u.Id)).Time.TotalSeconds);
    }

    [Fact]
    public async Task Lessons_AreTheirOwnSource_AndReplaceCoachingOfTheSameDay()
    {
        var u = await UserAsync();
        _db.TrainingLessons.Add(new TrainingLesson { UserId = u.Id, Date = new(Year, 6, 23), VideoFile = "a.mp4", DurationSec = 3721 });
        _db.ManualActivities.Add(new ManualActivity { UserId = u.Id, Date = new(Year, 6, 23), Kind = ManualActivityKind.Coaching, Amount = 60 });
        _db.ManualActivities.Add(new ManualActivity { UserId = u.Id, Date = new(Year, 7, 27), Kind = ManualActivityKind.OfflineStudy, Amount = 75 });
        var r = await ReviewAsync(u.Id);
        Assert.Equal((3721L, 4500L, 8221L), (r.Time.LessonSeconds, r.Time.OfflineSeconds, r.Time.TotalSeconds));
        Assert.Equal(2, r.Days.Count);
    }

    private static (int, int) Games(YearReviewDto r) => (r.Games.League, r.Games.Tournament);

    // ── bester Sieg ─────────────────────────────────────────────────────────────────────────────

    private const string Mate = "1. f3 e5 2. g4 Qh4# 0-1";

    private SavedGame Saved(int userId, string white, string black, int? whiteElo, int? blackElo, string result, DateTime? at = null, string? ownerSide = null,
        string source = "pgn", string tags = "")
    {
        var id = _next++;
        var g = new SavedGame
        {
            Id = id, UserId = userId, Source = source, White = white, Black = black, WhiteElo = whiteElo, BlackElo = blackElo, Result = result,
            PlayedAt = at ?? Utc(6, 1, 0), OwnerSide = ownerSide, ShareToken = $"t{id}",
            Pgn = $"[Event \"Open\"]\n[White \"{white}\"]\n[Black \"{black}\"]\n{tags}[Result \"{result}\"]\n\n{Mate.Replace("0-1", result)}\n",
        };
        _db.SavedGames.Add(g);
        return g;
    }

    [Fact]
    public async Task BestWin_HighestRatedOpponent_FromOwnSide_WithTitleAndFinalPosition()
    {
        var u = await UserAsync();
        Saved(u.Id, "Berger, Bert", "Ackermann, Anna", 2100, 1900, "0-1");
        Saved(u.Id, "Gruber, Georg", "Ackermann, Anna", 2300, 1900, "0-1", tags: "[WhiteTitle \"IM\"]\n");
        Saved(u.Id, "Huber, Hans", "Ackermann, Anna", 2500, 1900, "1-0");            // verloren
        Saved(u.Id, "Maier, Max", "Novak, Nina", 2600, 2550, "0-1");                  // fremde Partie
        Saved(u.Id, "Egger, Eva", "Ackermann, Anna", 2700, 1900, "0-1", Utc(6, 1, 0, 0, Year - 1));

        var w = (await ReviewAsync(u.Id)).BestWin!;

        Assert.Equal(("Gruber, Georg", "IM", 2300, false), (w.Opponent, w.OpponentTitle, w.OpponentRating, w.OwnWhite));
        Assert.Equal(1900, w.OwnRating);
        Assert.StartsWith("rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR", w.Fen);
        Assert.Equal(("d8h4", 2, "Open"), (w.LastMove, w.Moves, w.Event));
    }

    [Fact]
    public async Task BestWin_TitleFromLeagueGame_AndUserChoice()
    {
        var u = await UserAsync();
        _db.LeagueGames.Add(new LeagueGame { Id = 900, Tnr = 10, Round = 1, HomeColor = "w", HomeTitle = "FM", AwayTitle = null, Result = "0 - 1" });
        _db.LeagueClubGames.Add(new LeagueClubGame { Id = 800, White = "Gruber, Georg", Black = "Ackermann, Anna", Result = "0-1", LeagueGameId = 900, LeagueTnr = 10, LeagueRound = 1 });
        Saved(u.Id, "Gruber, Georg", "Ackermann, Anna", 2200, 1900, "0-1").LeagueClubGameId = 800;
        var other = Saved(u.Id, "Ackermann, Anna", "Berger, Bert", 1900, 2000, "1-0");
        var lost = Saved(u.Id, "Ackermann, Anna", "Egger, Eva", 1900, 2000, "0-1");
        Assert.Equal("FM", (await ReviewAsync(u.Id)).BestWin!.OpponentTitle);

        var options = await Service().WinOptionsAsync(u.Id, Year);
        Assert.Equal(["Gruber, Georg", "Berger, Bert"], options.Select(o => o.Opponent));

        var own = await Service().SaveSettingsAsync(u.Id, Year, new YearReviewSettingsDto { BestWinGameId = other.Id, BestWinTitle = "gm", HideOpponent = true });
        Assert.Equal((null, "GM", 2000), (own.Review.BestWin!.Opponent, own.Review.BestWin.OpponentTitle, own.Review.BestWin.OpponentRating));

        await Assert.ThrowsAsync<DomainValidationException>(() => Service().SaveSettingsAsync(u.Id, Year, new YearReviewSettingsDto { BestWinGameId = lost.Id }));
        await Assert.ThrowsAsync<DomainValidationException>(() => Service().SaveSettingsAsync(u.Id, Year, new YearReviewSettingsDto { BestWinTitle = "König" }));
    }

    // ── öffentlicher Link ───────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task Share_OffByDefault_OnGivesToken_OffKillsItAtOnce_EvenWhenCached()
    {
        var u = await UserAsync();
        var s = Service(new MemoryCache(new MemoryCacheOptions()));
        Assert.Null((await s.GetOwnAsync(u.Id, Year)).ShareToken);

        var token = await s.SetSharedAsync(u.Id, Year, true);
        Assert.Equal(token, await s.SetSharedAsync(u.Id, Year, true));
        Assert.Equal("anna", (await s.GetSharedAsync(token!))!.Name);
        Assert.Null(await s.GetSharedAsync(token![..^1]));

        Assert.Null(await s.SetSharedAsync(u.Id, Year, false));
        Assert.Null(await s.GetSharedAsync(token));
        Assert.NotEqual(token, await s.SetSharedAsync(u.Id, Year, true));
    }

    [Fact]
    public async Task Share_DeletedAccount_IsGone()
    {
        var u = await UserAsync();
        var token = await Service().SetSharedAsync(u.Id, Year, true);
        u.DeletedAt = _now;
        await _db.SaveChangesAsync();
        Assert.Null(await Service().GetSharedAsync(token!));
    }

    [Fact]
    public async Task Controller_ReadsOnlyOwnReview_AndPublicRouteHidesCaching()
    {
        var (a, b) = (await UserAsync(), await UserAsync("bert", "222"));
        await Service().SaveSettingsAsync(a.Id, Year, new YearReviewSettingsDto { ExtraOfflineMinutes = 60 });
        YearReviewController As(int id) => new(Service())
        {
            ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext { User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, $"{id}")], "t")) } },
        };
        var foreign = Assert.IsType<OwnYearReviewDto>(Assert.IsType<OkObjectResult>((await As(b.Id).Get(Year, default)).Result).Value);
        Assert.Equal(("bert", 0L), (foreign.Review.Name, foreign.Review.Time.TotalSeconds));

        var shared = As(b.Id);
        Assert.IsType<NotFoundResult>((await shared.Shared("unbekannt", default)).Result);
        Assert.Equal("no-store", shared.Response.Headers.CacheControl);
    }

    [Fact]
    public async Task LinkPreview_OnlyWhileShared_WithoutHiddenName()
    {
        var u = await UserAsync();
        Saved(u.Id, "Gruber, Georg", "Ackermann, Anna", 2300, 1900, "0-1");
        await _db.SaveChangesAsync();
        Assert.Equal(("year", "abc"), OgMetaService.ParsePath("/year/abc"));
        var s = Service();
        await s.SaveSettingsAsync(u.Id, Year, new YearReviewSettingsDto { HideOpponent = true });
        var token = await s.SetSharedAsync(u.Id, Year, true);
        var card = OgMetaService.YearReviewCard((await s.GetSharedAsync(token!))!);
        Assert.Equal("Chess year 2025", card.Kicker);
        Assert.DoesNotContain(card.Lines, l => l.Contains("Gruber"));
        Assert.Contains("Best win: opponent (2300)", card.Lines);

        var og = new OgMetaService(null!, null!, null!, null!, _db, new TestLogger<OgMetaService>(), yearReviews: s);
        Assert.NotNull(await og.ResolveBoardAsync("year", token!));
        await s.SetSharedAsync(u.Id, Year, false);
        Assert.Null(await og.ResolveBoardAsync("year", token!));
    }

    // ── Abruf von außen ─────────────────────────────────────────────────────────────────────────

    private sealed class Http(Func<HttpRequestMessage, HttpResponseMessage> answer) : HttpMessageHandler, IHttpClientFactory
    {
        public readonly List<string> Urls = [];
        public HttpClient CreateClient(string name) => new(this, disposeHandler: false);
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage r, CancellationToken ct)
        {
            Urls.Add(r.RequestUri!.ToString());
            return Task.FromResult(answer(r));
        }
    }

    private static HttpResponseMessage Ok(string body) => new(HttpStatusCode.OK) { Content = new StringContent(body) };
    private static long Unix(DateTime t) => new DateTimeOffset(t).ToUnixTimeSeconds();

    private static HttpResponseMessage Answer(HttpRequestMessage r)
    {
        var url = r.RequestUri!.ToString();
        if (url.Contains("fide.com"))   // die echte Antwort beginnt mit einem BOM
            return Ok((char)0xFEFF + """[{"date_2":"2024-Dec","rating":"1700"},{"date_2":"2025-Jan","rating":"1800"},{"date_2":"2025-May","rating":"1850"},{"date_2":"2025-Jun","rating":"1840"}]""");
        if (url.EndsWith("/archives"))
            return Ok("""{"archives":["https://api.chess.com/pub/player/anna_c/games/2024/12","https://api.chess.com/pub/player/anna_c/games/2025/02"]}""");
        if (url.EndsWith("/2025/02"))
        {
            object G(string cls, bool rated, string rules, int rating) => new { time_class = cls, rated, rules, end_time = Unix(Utc(2, 5)),
                white = new { username = "Anna_C", rating }, black = new { username = "x", rating = 1 } };
            return Ok(JsonSerializer.Serialize(new { games = new[] { G("rapid", true, "chess", 1500), G("blitz", true, "chess", 1),
                G("rapid", false, "chess", 1), G("rapid", true, "chess960", 1), G("rapid", true, "chess", 1510) } }));
        }
        string L(DateTime at, int rating, int ratingDiff) => JsonSerializer.Serialize(new { variant = "standard", speed = "rapid", rated = true, createdAt = Unix(at) * 1000,
            players = new { white = new { user = new { name = "x" }, rating = 1 }, black = new { user = new { name = "Anna_L" }, rating, ratingDiff } } });
        return Ok(string.Join('\n', L(Utc(12, 31, 12, 0, Year - 1), 1, 1), L(Utc(3, 1), 2000, 8), L(Utc(3, 2), 2008, -6), ""));
    }

    [Fact]
    public async Task External_FetchesRatedRapidOfTheYear_OnlyOnRequest_ThenRests()
    {
        var u = await UserAsync(chessCom: "Anna_C", lichess: "anna_l");
        var http = new Http(Answer);
        var external = new YearReviewExternal(_db, http, new TestLogger<YearReviewExternal>());
        Assert.Equal(0, await external.ProcessPendingAsync(_now, 5, default));

        Assert.True(await Service().RequestExternalAsync(u.Id, Year, "Europe/Berlin"));
        Assert.Equal(1, await external.ProcessPendingAsync(_now, 5, default));

        var own = await Service().GetOwnAsync(u.Id, Year);
        Assert.False(own.ExternalPending);
        Assert.Equal((2, 2), (own.Review.Games.ChessCom, own.Review.Games.Lichess));
        var ratings = own.Review.Ratings.ToDictionary(r => r.Source);
        Assert.Equal((1840, 1850, new DateOnly(Year, 5, 1), 3), (ratings["fide"].Current, ratings["fide"].Peak, ratings["fide"].PeakDate, ratings["fide"].Points.Count));
        Assert.Equal((1510, 1), (ratings["chesscom"].Current, ratings["chesscom"].Points.Count));
        Assert.Equal((2002, 2008), (ratings["lichess"].Current, ratings["lichess"].Peak));
        Assert.DoesNotContain(http.Urls, x => x.EndsWith("/2024/12"));

        // Binnen 24 h nicht noch einmal; danach schon; im Folgejahr genau einmal.
        Assert.False(await Service().RequestExternalAsync(u.Id, Year, null));
        _now = _now.AddHours(25);
        Assert.True(await Service().RequestExternalAsync(u.Id, Year, null));
        _now = Utc(1, 3, year: Year + 1);
        await external.ProcessPendingAsync(_now, 5, default);
        _now = _now.AddDays(100);
        Assert.False(await Service().RequestExternalAsync(u.Id, Year, null));
    }

    [Fact]
    public async Task External_OneSiteDown_KeepsTheOthersAndTheOldValues()
    {
        var u = await UserAsync(lichess: "anna_l");
        var down = false;
        var external = new YearReviewExternal(_db, new Http(r => down && r.RequestUri!.Host == "lichess.org" ? new(HttpStatusCode.BadGateway) : Answer(r)), new TestLogger<YearReviewExternal>());
        await Service().RequestExternalAsync(u.Id, Year, null);
        await external.ProcessPendingAsync(_now, 5, default);
        (down, _now) = (true, _now.AddHours(25));
        await Service().RequestExternalAsync(u.Id, Year, null);
        await external.ProcessPendingAsync(_now, 5, default);

        var own = await Service().GetOwnAsync(u.Id, Year);
        Assert.Equal(["lichess"], own.ExternalFailed);
        Assert.Equal(2, own.Review.Games.Lichess);
        Assert.Equal(2, own.Review.Ratings.Count);

        // Anderes Konto im Profil: die alten Werte gelten nicht mehr.
        (await _db.UserProfiles.FirstAsync(p => p.UserId == u.Id)).LichessUsername = "jemand";
        await _db.SaveChangesAsync();
        Assert.Null((await Service().GetOwnAsync(u.Id, Year)).Review.Games.Lichess);
    }

    [Fact]
    public async Task External_RateLimited_StaysQueued()
    {
        var u = await UserAsync(fide: null, lichess: "anna_l");
        var external = new YearReviewExternal(_db, new Http(_ => throw new LeagueOnlineSync.RateLimitedException("lichess")), new TestLogger<YearReviewExternal>());
        await Service().RequestExternalAsync(u.Id, Year, null);
        Assert.Equal(0, await external.ProcessPendingAsync(_now, 5, default));
        Assert.True((await Service().GetOwnAsync(u.Id, Year)).ExternalPending);
    }
}
