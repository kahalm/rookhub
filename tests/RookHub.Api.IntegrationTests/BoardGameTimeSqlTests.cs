using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.Games;
using RookHub.Api.Services.Social;
using Xunit;

namespace RookHub.Api.IntegrationTests;

public sealed class BoardGameTimeFixture() : MariaDbClassFixture("bgt", withApp: false);

/// <summary>Partien am Brett als Trainingszeit gegen echtes MariaDB: Auswahlabfrage, eigene Angabe und die Migration (Nachtrag der
/// Herkunft, zweimal ausführbar).</summary>
public class BoardGameTimeSqlTests(BoardGameTimeFixture fixture) : IAsyncLifetime, IClassFixture<BoardGameTimeFixture>
{
    private AppDbContext _db = null!;

    public async Task InitializeAsync()
    {
        await fixture.ResetAsync();
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseMySql(fixture.Schema.ConnectionString, DbServerVersion.Current).Options);
    }

    public async Task DisposeAsync()
    {
        if (_db is not null) await _db.DisposeAsync();
    }

    [MySqlFact]
    public async Task OwnGames_FromSheetAndClubCopy_CountOnTheirDay_AndTheMigrationKeepsTheOrigin()
    {
        var day = DateTime.UtcNow.Date.AddDays(-3);
        var user = new AppUser
        {
            Username = "bgt", Email = "bgt@t.local", PasswordHash = "x",
            Profile = new UserProfile { FirstName = "Anna", LastName = "Ackermann", FideId = "1234567" },
        };
        _db.AppUsers.Add(user);
        _db.LeagueClubs.Add(new LeagueClub { Id = 1, Name = "SK Testdorf", TeamPrefix = "Testdorf", AnonName = "Testdorf" });
        var club = new LeagueClubGame { ClubId = 1, White = "Verein", WhiteRealFide = "1234567", Black = "Berger", MovesHash = "bgt1", LeagueTnr = 990011, LeagueRound = 2 };
        _db.LeagueClubGames.Add(club);
        _db.LeagueRounds.Add(new LeagueRound { Tnr = 990011, Round = 2, Date = DateOnly.FromDateTime(day) });
        _db.TournamentTimeControls.Add(new TournamentTimeControl { ChessResultsId = "990011", TimeControlText = "90 min + 30 sec", Speed = TournamentSpeed.Standard });
        _db.PlayerTournamentResults.Add(new PlayerTournamentResult { PlayerKey = "fide:1234567", ChessResultsId = "990012", TournamentName = "T", EndDate = DateOnly.FromDateTime(day) });
        await _db.SaveChangesAsync();
        var scan = new ScoresheetScan { UserId = user.Id };
        _db.ScoresheetScans.Add(scan);
        await _db.SaveChangesAsync();
        _db.ScoresheetScanArchives.Add(new ScoresheetScanArchive { ScoresheetScanId = scan.Id, Page = 1, LeagueClubGameId = club.Id, ArchivedAt = day, ExpiresAt = day.AddYears(1) });
        var copy = new SavedGame { UserId = user.Id, Source = "pgn", White = "Ackermann", Black = "Berger", Pgn = "1. e4 e5 *", LeagueClubGameId = club.Id, ShareToken = "bgt1" };
        var sheet = new SavedGame { UserId = user.Id, Source = "scoresheet", White = "Huber", Black = "Ackermann", OwnerSide = "black", Pgn = "1. d4 d5 *", PlayedAt = day, ShareToken = "bgt2" };
        _db.SavedGames.AddRange(copy, sheet);
        await _db.SaveChangesAsync();

        var service = new BoardGameTimeService(_db);
        Assert.Equal(2 * 14400, (await service.ListAsync(user.Id)).Sum(g => g.Seconds));
        Assert.Equal(300 * 60, (await service.SetAsync(user.Id, sheet.Id, 300))!.Seconds);
        Assert.Equal(14400 + 300 * 60, (await new TrainingGoalService(_db).GetTrackerAsync(user.Id, 4)).BreakdownBySource.ClassicalSeconds);

        // Migration ein zweites Mal: Spalten da, Herkunft der Kopie nachgetragen.
        var migrations = _db.GetService<IMigrationsAssembly>();
        var type = migrations.Migrations.Single(m => m.Key.EndsWith("_BoardGameTrainingTime")).Value;
        var commands = _db.GetService<IMigrationsSqlGenerator>().Generate(migrations.CreateMigration(type, _db.Database.ProviderName!).UpOperations);
        foreach (var c in commands) await _db.Database.ExecuteSqlRawAsync(c.CommandText);
        Assert.Equal([(copy.Id, true), (sheet.Id, false)],
            (await _db.SavedGames.AsNoTracking().OrderBy(g => g.Id).Select(g => new { g.Id, g.FromScoresheet }).ToListAsync()).Select(g => (g.Id, g.FromScoresheet)));
    }

    [MySqlFact]
    public async Task PlayedRounds_AndLessons_CountOnTheirDay_AndTheMigrationRunsTwice()
    {
        var day = DateOnly.FromDateTime(DateTime.UtcNow).AddDays(-5);
        var user = new AppUser
        {
            Username = "bgr", Email = "bgr@t.local", PasswordHash = "x",
            Profile = new UserProfile { FirstName = "Anna", LastName = "Ackermann", FideId = "1234567" },
        };
        _db.AppUsers.Add(user);
        _db.LeagueTournaments.Add(new LeagueTournament { Tnr = 990021, Name = "TMM Landesliga" });
        _db.LeagueRounds.Add(new LeagueRound { Tnr = 990021, Round = 2, Date = day });
        _db.LeagueGames.Add(new LeagueGame { Tnr = 990021, Round = 2, HomePlayer = "Ackermann, Anna", AwayPlayer = "Berger, Bernd", HomeFide = "1234567", HomeColor = "w", HomeScore = 1, AwayScore = 0, Result = "1 - 0" });
        _db.TournamentTimeControls.Add(new TournamentTimeControl { ChessResultsId = "990022", Speed = TournamentSpeed.Standard });
        _db.PlayerTournamentResults.Add(new PlayerTournamentResult
        {
            PlayerKey = "fide:1234567", ChessResultsId = "990022", TournamentName = "Stadtmeisterschaft", EndDate = day.AddDays(2), CardVersion = RookHub.Api.Services.Tournaments.TournamentHistoryService.CurrentCardVersion,
            GamesJson = PlayerTournamentGame.ToJson([new(1, "Ölmüller Ödön", "w", 0.5m, day.AddDays(1)), new(2, "Huber Hans", "b", 1, day.AddDays(2))]),
        });
        await _db.SaveChangesAsync();
        _db.SavedGames.Add(new SavedGame { UserId = user.Id, Source = "pgn", White = "Huber, Hans", Black = "Ackermann, Anna", Result = "0-1", Pgn = "[Event \"Stadtmeisterschaft\"]\n\n1. e4 e5 0-1", ShareToken = "bgr1" });
        _db.TrainingLessons.Add(new TrainingLesson { UserId = user.Id, Date = day, VideoFile = "a.mp4", DurationSec = 3700 });
        _db.TrainingLessons.Add(new TrainingLesson { UserId = user.Id, Date = day, VideoFile = "a.mp4", DurationSec = 3700, Part = TrainingLessonParts.General });
        await _db.SaveChangesAsync();

        Assert.Equal([day.AddDays(2), day.AddDays(1), day], (await new BoardGameTimeService(_db).ListAsync(user.Id)).Select(g => g.Date!.Value));
        var tracker = await new TrainingGoalService(_db).GetTrackerAsync(user.Id, 4);
        Assert.Equal((3 * 14400, 3700), (tracker.BreakdownBySource.ClassicalSeconds, tracker.BreakdownBySource.LessonSeconds));

        var migrations = _db.GetService<IMigrationsAssembly>();
        var type = migrations.Migrations.Single(m => m.Key.EndsWith("_BoardGameRounds")).Value;
        var commands = _db.GetService<IMigrationsSqlGenerator>().Generate(migrations.CreateMigration(type, _db.Database.ProviderName!).UpOperations);
        foreach (var c in commands) await _db.Database.ExecuteSqlRawAsync(c.CommandText);
    }

    [MySqlFact]
    public async Task RctDays_AreStoredOncePerDay_AndTheMigrationRunsTwice()
    {
        var user = new AppUser { Username = "rct", Email = "rct@t.local", PasswordHash = "x", IsAdmin = true };
        _db.AppUsers.Add(user);
        await _db.SaveChangesAsync();
        var config = new Microsoft.Extensions.Configuration.ConfigurationBuilder().Build();
        var service = new RookHub.Api.Services.Accounts.RctTrainingService(_db, new RookHub.Api.Services.Accounts.RctConnectService(_db,
            new RookHub.Api.Services.Accounts.RctConnectCodeStore(TimeProvider.System), config,
            Microsoft.Extensions.Logging.Abstractions.NullLogger<RookHub.Api.Services.Accounts.RctConnectService>.Instance));
        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        foreach (var seconds in new[] { 600, 600, 900, 700 })
            Assert.Empty((await service.StoreAsync([new(user.Id, today, seconds)], default)).IgnoredUsers);
        Assert.Equal(900, (await _db.RctTrainingDays.AsNoTracking().SingleAsync()).Seconds);
        Assert.Equal(900, (await new TrainingGoalService(_db).GetTrackerAsync(user.Id, 1)).BreakdownBySource.RctSeconds);

        var migrations = _db.GetService<IMigrationsAssembly>();
        var type = migrations.Migrations.Single(m => m.Key.EndsWith("_RctTrainingDays")).Value;
        foreach (var c in _db.GetService<IMigrationsSqlGenerator>().Generate(migrations.CreateMigration(type, _db.Database.ProviderName!).UpOperations))
            await _db.Database.ExecuteSqlRawAsync(c.CommandText);
        Assert.Equal(1, await _db.RctTrainingDays.CountAsync());
    }
}
