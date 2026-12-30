using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Courses;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Courses;
using RookHub.Api.Services.Social;
using Xunit;

namespace RookHub.Api.IntegrationTests;

/// <summary>
/// Woodpecker-Training gegen echtes MariaDB: die Abfragen des Dienstes (korrelierte Unterabfragen „noch nicht im
/// Satz“, Gruppierung je Zyklus mit bedingtem Zählen, Lesereihenfolge) wertet InMemory klaglos im Speicher aus —
/// ob MySQL sie übersetzt, zeigt sich nur hier. Dazu der Restrict-FK auf BookPuzzle: Linien löschen muss über
/// <see cref="BookPuzzleDependents"/> durchgehen.
/// </summary>
public class WoodpeckerSqlTests(WoodpeckerFixture fixture) : IAsyncLifetime, IClassFixture<WoodpeckerFixture>
{
    private sealed class Clock : TimeProvider
    {
        public DateTime Now = new(2026, 10, 14, 12, 0, 0, DateTimeKind.Utc);
        public override DateTimeOffset GetUtcNow() => new(Now);
    }

    private AppDbContext _db = null!;
    private readonly Clock _clock = new();

    public async Task InitializeAsync()
    {
        await fixture.ResetAsync();
        var options = new DbContextOptionsBuilder<AppDbContext>()
            .UseMySql(fixture.Schema.ConnectionString, DbServerVersion.Current)
            .Options;
        _db = new AppDbContext(options);
    }

    public async Task DisposeAsync()
    {
        if (_db is not null) await _db.DisposeAsync();
    }

    private async Task<(int UserId, int BookId, List<int> Ids)> SeedAsync(int count)
    {
        var user = new AppUser { Username = "wp" + Guid.NewGuid().ToString("N")[..6], Email = $"{Guid.NewGuid():N}@t.local", PasswordHash = "x" };
        _db.AppUsers.Add(user);
        await _db.SaveChangesAsync();
        var book = new Book { FileName = "wp.pgn", DisplayName = "WP", OwnerUserId = user.Id, Source = new BookSource() };
        _db.Books.Add(book);
        await _db.SaveChangesAsync();
        var ids = new List<int>();
        for (var i = 0; i < count + 1; i++)
        {
            var bp = new BookPuzzle
            {
                BookId = book.Id, BookFileName = book.FileName, Round = (i + 1).ToString(),
                LineId = Guid.NewGuid().ToString("N"), Fen = "8/8/8/8/8/8/8/K6k w - - 0 1", Moves = "a1a2",
                IsInfoOnly = i == count,   // eine Erklärlinie, die nie in den Satz darf
            };
            _db.BookPuzzles.Add(bp);
            await _db.SaveChangesAsync();
            if (i < count) ids.Add(bp.Id);
        }
        return (user.Id, book.Id, ids);
    }

    /// <summary>Bestenliste: Union über Zyklen und Recaps, ohne schon gezählte Kurs-Linien — als ein Befehl auf MariaDB.</summary>
    [MySqlFact]
    public async Task Leaderboard_CountsWoodpeckerTasksOnce_OnMariaDb()
    {
        var (userId, bookId, ids) = await SeedAsync(3);
        var now = DateTime.UtcNow;
        var plan = new WoodpeckerPlan { UserId = userId, Name = "wp", CreatedAt = now };
        _db.WoodpeckerPlans.Add(plan);
        await _db.SaveChangesAsync();
        foreach (var cycle in new[] { 1, 2 })
            foreach (var id in ids.Take(2))
                _db.WoodpeckerAttempts.Add(new WoodpeckerAttempt { PlanId = plan.Id, Cycle = cycle, BookId = bookId, BookPuzzleId = id, Solved = true, AttemptedAt = now });
        _db.WoodpeckerRecaps.Add(new WoodpeckerRecap
        {
            PlanId = plan.Id, Number = 1, StartedAt = now,
            Attempts =
            {
                new WoodpeckerRecapAttempt { BookId = bookId, BookPuzzleId = ids[0], Solved = true, AttemptedAt = now },
                new WoodpeckerRecapAttempt { BookId = bookId, BookPuzzleId = ids[2], Solved = true, AttemptedAt = now },
            },
        });
        _db.CourseAttempts.Add(new CourseAttempt { UserId = userId, BookId = bookId, BookPuzzleId = ids[1], Solved = true, AttemptedAt = now });
        await _db.SaveChangesAsync();

        foreach (var period in RookHub.Api.Services.Puzzles.LeaderboardService.Periods)
        {
            var res = await new RookHub.Api.Services.Puzzles.LeaderboardService(_db).GetAsync(period, userId);
            Assert.Equal(2, Assert.Single(res.Puzzles).Count);
            Assert.Equal(1, Assert.Single(res.CourseLines).Count);
        }
    }

    [MySqlFact]
    public async Task FullCycle_TranslatesOnMariaDb()
    {
        var (userId, bookId, ids) = await SeedAsync(4);
        var start = _clock.Now.AddHours(-5);
        _db.CourseAttempts.Add(new CourseAttempt
        {
            UserId = userId, BookId = bookId, BookPuzzleId = ids[1], Solved = true, TimeSeconds = 12, HintsUsed = 1, AttemptedAt = start.AddHours(1),
        });
        await _db.SaveChangesAsync();
        var service = new WoodpeckerService(_db, _clock);

        var plan = await service.CreateAsync(userId, false, new CreateWoodpeckerPlanDto { BookIds = { bookId }, StartedAt = start });
        Assert.Equal(1, plan.SetSize);   // aus dem Kurs übernommen
        Assert.Equal(4, plan.AvailableCount);

        // Zyklus 1 in Lesereihenfolge, ohne die schon übernommene Aufgabe.
        var next = await service.GetNextAsync(userId, plan.Id);
        Assert.Equal(ids[0], next.Puzzle!.Id);
        await service.RecordAttemptAsync(userId, plan.Id, new RecordWoodpeckerAttemptDto { BookPuzzleId = ids[0], Solved = false, TimeSeconds = 30, HintsUsed = 2 });
        next = await service.GetNextAsync(userId, plan.Id);
        Assert.Equal(ids[2], next.Puzzle!.Id);

        var dto = await service.FinishSetAsync(userId, plan.Id);
        Assert.Equal(2, dto.SetSize);
        Assert.Equal(2, dto.Cycles[0].Attempted);
        Assert.Equal(1, dto.Cycles[0].Solved);
        Assert.Equal(42, dto.Cycles[0].TimeSeconds);
        // Bedingtes Zählen mit Tipp (0.956.0): beide Versuche mit Tipp, gelöst nur der übernommene Kurs-Versuch.
        Assert.Equal(2, dto.Cycles[0].Hinted);
        Assert.Equal(1, dto.Cycles[0].SolvedWithHint);

        _clock.Now = _clock.Now.AddDays(1).AddMinutes(1);
        Assert.False(dto.Cycles[0].ColorsSwapped);
        Assert.True((await service.UpdateSwapAsync(userId, plan.Id, true)).NextSwapColors);
        dto = await service.StartNextCycleAsync(userId, plan.Id);
        Assert.Equal(2, dto.CurrentCycle);
        _db.ChangeTracker.Clear();
        Assert.True((await service.GetAsync(userId, plan.Id)).Cycles[1].ColorsSwapped);   // aus der Datenbank gelesen
        var seen = new List<int>();
        for (var i = 0; i < 2; i++)
        {
            next = await service.GetNextAsync(userId, plan.Id);
            seen.Add(next.Puzzle!.Id);
            await service.RecordAttemptAsync(userId, plan.Id, new RecordWoodpeckerAttemptDto { BookPuzzleId = next.Puzzle.Id, Solved = true, TimeSeconds = 5 });
        }
        Assert.Equal(new[] { ids[0], ids[1] }, seen.OrderBy(x => x));
        dto = await service.GetAsync(userId, plan.Id);
        Assert.Equal("completed", dto.Status);
        Assert.Equal(0, dto.Cycles[1].Hinted);
        Assert.Equal(0, dto.Cycles[1].SolvedWithHint);
        Assert.Single(await service.ListAsync(userId));
    }

    /// <summary>0.958.0: Anlegen mit <c>archiveCurrent</c> = Sperre auf die Nutzerzeile + Archivieren + Anlegen in EINER
    /// Transaktion — mit <c>EnableRetryOnFailure</c> wie in der Anwendung, damit die Execution-Strategy greift
    /// (ohne sie würfe <c>BeginTransactionAsync</c>). Danach sind archivierte Pläne nur lesbar und RefreshAsync fasst sie
    /// nicht an.</summary>
    [MySqlFact]
    public async Task CreateWithArchiveCurrent_OneTransaction_OnMariaDb()
    {
        var (userId, bookId, ids) = await SeedAsync(3);
        await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>()
            .UseMySql(fixture.Schema.ConnectionString, DbServerVersion.Current, o => o.EnableRetryOnFailure())
            .Options);
        var service = new WoodpeckerService(db, _clock);

        var first = await service.CreateAsync(userId, false, new CreateWoodpeckerPlanDto { BookIds = { bookId } });
        await service.RecordAttemptAsync(userId, first.Id, new RecordWoodpeckerAttemptDto { BookPuzzleId = ids[0], Solved = true, TimeSeconds = 5 });
        var ex = await Assert.ThrowsAsync<RookHub.Api.Exceptions.ConflictException>(() =>
            service.CreateAsync(userId, false, new CreateWoodpeckerPlanDto { BookIds = { bookId } }));
        Assert.Equal("woodpecker_active_exists", ex.Code);

        _clock.Now = _clock.Now.AddHours(1);
        var second = await service.CreateAsync(userId, false,
            new CreateWoodpeckerPlanDto { BookIds = { bookId }, ArchiveCurrent = true });

        db.ChangeTracker.Clear();
        var rows = await db.WoodpeckerPlans.Where(p => p.UserId == userId).OrderBy(p => p.Id).ToListAsync();
        Assert.Equal(2, rows.Count);
        Assert.NotNull(rows[0].ArchivedAt);
        Assert.Null(rows[1].ArchivedAt);
        Assert.Equal(second.Id, rows[1].Id);

        _clock.Now = _clock.Now.AddDays(40);   // Frist von Zyklus 1 des archivierten weit vorbei
        var list = await service.ListAsync(userId);
        var archived = list.Single(p => p.Id == first.Id);
        Assert.Equal("archived", archived.Status);
        Assert.Null(archived.Cycles[0].FinishedAt);
        Assert.Equal(1, archived.SetSize);
        await Assert.ThrowsAsync<RookHub.Api.Exceptions.ConflictException>(() => service.GetNextAsync(userId, first.Id));
        await Assert.ThrowsAsync<RookHub.Api.Exceptions.ConflictException>(() => service.UnarchiveAsync(userId, first.Id));
        await service.ArchiveAsync(userId, second.Id);
        Assert.Null((await service.UnarchiveAsync(userId, first.Id)).ArchivedAt);
    }

    /// <summary>„Fester Satz“: Anlegen (Sammlung + Satz in einer Transaktion), Kurs-Import, vorzeitiges Ende, Linie löschen.</summary>
    [MySqlFact]
    public async Task FixedSet_TranslatesOnMariaDb()
    {
        var (userId, bookId, ids) = await SeedAsync(4);
        var start = _clock.Now.AddDays(-5);
        _db.CourseAttempts.Add(new CourseAttempt { UserId = userId, BookId = bookId, BookPuzzleId = ids[1], Solved = true, TimeSeconds = 12, AttemptedAt = start.AddHours(1) });
        await _db.SaveChangesAsync();
        await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>()
            .UseMySql(fixture.Schema.ConnectionString, DbServerVersion.Current, o => o.EnableRetryOnFailure()).Options);
        var service = new WoodpeckerService(db, _clock);
        var plan = await service.CreateAsync(userId, false,
            new CreateWoodpeckerPlanDto { Sources = new() { new WoodpeckerSourceDto { BookId = bookId, Chapters = new() { "" } } }, StartedAt = start });
        Assert.Equal((4, 1), (plan.SetSize, plan.Cycles[0].Attempted));
        Assert.Equal(ids[0], (await service.GetNextAsync(userId, plan.Id)).Puzzle!.Id);
        await service.RecordAttemptAsync(userId, plan.Id, new RecordWoodpeckerAttemptDto { BookPuzzleId = ids[0], Solved = true, TimeSeconds = 5, Cycle = 1 });
        plan = await service.FinishSetAsync(userId, plan.Id);
        Assert.Equal((2, 4, 3), (plan.SetSize, plan.AvailableCount, plan.NextTargetDays));

        // Recaps auf demselben Plan (als fertig markiert).
        await db.WoodpeckerPlans.Where(p => p.Id == plan.Id).ExecuteUpdateAsync(u => u.SetProperty(p => p.CompletedAt, _clock.Now));
        db.ChangeTracker.Clear();
        var recap = (await service.StartRecapAsync(userId, plan.Id)).Recaps.Single();
        var first = (await service.GetRecapNextAsync(userId, plan.Id, recap.Id)).Puzzle!.Id;
        await service.RecordRecapAttemptAsync(userId, plan.Id, recap.Id, new RecordWoodpeckerAttemptDto { BookPuzzleId = first, Solved = true, TimeSeconds = 3 });
        Assert.Equal(1, (await service.GetRecapsAsync(userId, plan.Id)).Single().VersusCycle!.Count);
        Assert.NotNull((await service.FinishRecapAsync(userId, plan.Id, recap.Id)).Recaps.Single().FinishedAt);

        await BookPuzzleDependents.RemoveForLinesAsync(db, db.BookPuzzles.Where(bp => bp.Id == ids[3]).Select(bp => bp.Id));
        db.BookPuzzles.Remove((await db.BookPuzzles.FindAsync(ids[3]))!);
        await db.SaveChangesAsync();
        Assert.Equal(3, await db.WoodpeckerCollectionItems.CountAsync());
        await db.WoodpeckerCollections.ExecuteDeleteAsync();   // Training bleibt
        Assert.Equal(2, (await service.GetAsync(userId, plan.Id)).SetSize);
    }

    [MySqlFact]
    public async Task Challenge_TranslatesOnMariaDb()
    {
        var (anna, bookId, _) = await SeedAsync(3);
        var ben = new AppUser { Username = "ben" + Guid.NewGuid().ToString("N")[..6], Email = $"{Guid.NewGuid():N}@t.local", PasswordHash = "x" };
        _db.AppUsers.Add(ben);
        await _db.SaveChangesAsync();
        _db.Friendships.Add(new Friendship { RequesterId = anna, AddresseeId = ben.Id, Status = FriendshipStatus.Accepted });
        await _db.SaveChangesAsync();
        await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>()
            .UseMySql(fixture.Schema.ConnectionString, DbServerVersion.Current, o => o.EnableRetryOnFailure()).Options);
        var service = new WoodpeckerService(db, _clock);
        var bell = new NotificationService(db);
        var challenges = new WoodpeckerChallengeService(db, service, new FriendService(db, bell), bell, _clock);

        var c = await service.CreateCollectionAsync(anna, false, new() { Sources = new() { new() { BookId = bookId } } });
        Assert.Equal((3, 3), (c.Count, c.Playable));
        Assert.Equal(1, (await challenges.InviteAsync(anna, false, c.Id, new() { Title = "Duell", UserIds = { ben.Id } })).Sent);
        var invite = Assert.Single((await challenges.OverviewAsync(ben.Id)).Invites);
        Assert.Equal(3, invite.Count);
        var theirs = await challenges.AcceptAsync(ben.Id, invite.Id, false);
        var mine = await service.CreateAsync(anna, false, new CreateWoodpeckerPlanDto { CollectionId = c.Id });
        foreach (var (user, plan) in new[] { (anna, mine.Id), (ben.Id, theirs.Id) })
            await service.RecordAttemptAsync(user, plan, new RecordWoodpeckerAttemptDto
                { BookPuzzleId = (await service.GetNextAsync(user, plan)).Puzzle!.Id, Solved = true, TimeSeconds = 5 });
        Assert.Equal(1, (await challenges.GetAsync(anna, invite.Id)).Members[1].Cycles[0].VersusMe!.Count);
        Assert.Equal(2, Assert.Single((await challenges.OverviewAsync(ben.Id)).Running).Members);

        await service.DeleteAsync(ben.Id, theirs.Id);
        await service.DeleteCollectionAsync(anna, c.Id);
        Assert.Empty((await challenges.GetAsync(anna, invite.Id)).Members[1].Cycles);
        await challenges.LeaveAsync(anna, invite.Id);
        await challenges.LeaveAsync(ben.Id, invite.Id);
        Assert.Equal(0, await db.WoodpeckerChallenges.CountAsync());
    }

    [MySqlFact]
    public async Task DeletingLines_ClearsSetAndAttempts_ThroughDependents()
    {
        var (userId, bookId, ids) = await SeedAsync(2);
        var service = new WoodpeckerService(_db, _clock);
        var plan = await service.CreateAsync(userId, false, new CreateWoodpeckerPlanDto { BookIds = { bookId } });
        await service.RecordAttemptAsync(userId, plan.Id, new RecordWoodpeckerAttemptDto { BookPuzzleId = ids[0], Solved = true, TimeSeconds = 5 });

        var lineIds = _db.BookPuzzles.Where(bp => bp.Id == ids[0]).Select(bp => bp.Id);
        await BookPuzzleDependents.RemoveForLinesAsync(_db, lineIds);
        _db.BookPuzzles.RemoveRange(await _db.BookPuzzles.Where(bp => bp.Id == ids[0]).ToListAsync());
        await _db.SaveChangesAsync();   // ohne Abräumen: FK-Fehler (Restrict)

        Assert.Equal(0, await _db.WoodpeckerSetItems.CountAsync());
        Assert.Equal(0, await _db.WoodpeckerAttempts.CountAsync());
    }

    [MySqlFact]
    public async Task DeletingPlan_RemovesChildren()
    {
        var (userId, bookId, ids) = await SeedAsync(2);
        var service = new WoodpeckerService(_db, _clock);
        var plan = await service.CreateAsync(userId, false, new CreateWoodpeckerPlanDto { BookIds = { bookId } });
        await service.RecordAttemptAsync(userId, plan.Id, new RecordWoodpeckerAttemptDto { BookPuzzleId = ids[0], Solved = true, TimeSeconds = 5 });
        await service.DeleteAsync(userId, plan.Id);
        Assert.Equal(0, await _db.WoodpeckerPlans.CountAsync());
        Assert.Equal(0, await _db.WoodpeckerCycles.CountAsync());
        Assert.Equal(0, await _db.WoodpeckerPlanBooks.CountAsync());
    }

    /// <summary>0.993.0: „heute bearbeitet“ (<c>TodayAttempted</c>) ist eine Zählabfrage mit Zeitvergleich auf
    /// <c>AttemptedAt</c> (datetime(6), UTC) — die Grenze ist die lokale Mitternacht des Betrachters. Versuche um
    /// 13.10. 21:59 und 22:00 UTC sowie 14.10. 12:00 UTC: UTC-Tag → 1, UTC+2 (Tag ab 13.10. 22:00 UTC) → 2.</summary>
    [MySqlFact]
    public async Task TodayAttempted_TranslatesOnMariaDb_CountsFromLocalMidnight()
    {
        var (userId, bookId, ids) = await SeedAsync(4);
        var service = new WoodpeckerService(_db, _clock);
        _clock.Now = new DateTime(2026, 10, 13, 21, 0, 0, DateTimeKind.Utc);
        var plan = await service.CreateAsync(userId, false, new CreateWoodpeckerPlanDto { BookIds = { bookId } });
        _clock.Now = new DateTime(2026, 10, 13, 21, 59, 0, DateTimeKind.Utc);
        await service.RecordAttemptAsync(userId, plan.Id, new RecordWoodpeckerAttemptDto { BookPuzzleId = ids[0], Solved = true, TimeSeconds = 5 });
        _clock.Now = new DateTime(2026, 10, 13, 22, 0, 0, DateTimeKind.Utc);
        await service.RecordAttemptAsync(userId, plan.Id, new RecordWoodpeckerAttemptDto { BookPuzzleId = ids[1], Solved = false, TimeSeconds = 5 });
        _clock.Now = new DateTime(2026, 10, 14, 12, 0, 0, DateTimeKind.Utc);
        var last = await service.RecordAttemptAsync(userId, plan.Id,
            new RecordWoodpeckerAttemptDto { BookPuzzleId = ids[2], Solved = true, TimeSeconds = 5 }, utcOffsetMinutes: 120);

        Assert.Equal(2, last.TodayAttempted);
        Assert.Equal(1, (await service.GetAsync(userId, plan.Id)).TodayAttempted);
        Assert.Equal(2, (await service.ListAsync(userId, utcOffsetMinutes: 120)).Single().TodayAttempted);
        Assert.Equal(3, (await service.GetNextAsync(userId, plan.Id, utcOffsetMinutes: -780)).Plan.TodayAttempted);
    }

    /// <summary>0.957.0: <c>GET stats</c> lädt die Versuche des Plans in einer Abfrage (Projektion in einen Record) und
    /// die Bezeichnungen der Sorgenkinder über <c>Contains</c> — beides muss MariaDB übersetzen.</summary>
    [MySqlFact]
    public async Task Stats_TranslatesOnMariaDb_ComparesSamePuzzles()
    {
        var (userId, bookId, ids) = await SeedAsync(3);
        var service = new WoodpeckerService(_db, _clock);
        var plan = await service.CreateAsync(userId, false, new CreateWoodpeckerPlanDto { BookIds = { bookId } });
        await service.RecordAttemptAsync(userId, plan.Id, new RecordWoodpeckerAttemptDto { BookPuzzleId = ids[0], Solved = true, TimeSeconds = 120 });
        await service.RecordAttemptAsync(userId, plan.Id, new RecordWoodpeckerAttemptDto { BookPuzzleId = ids[1], Solved = false, TimeSeconds = 80 });
        await service.FinishSetAsync(userId, plan.Id);
        _clock.Now = _clock.Now.AddDays(1).AddMinutes(1);
        await service.StartNextCycleAsync(userId, plan.Id);
        await service.RecordAttemptAsync(userId, plan.Id, new RecordWoodpeckerAttemptDto { BookPuzzleId = ids[0], Solved = true, TimeSeconds = 60, HintsUsed = 1 });

        var stats = await service.GetStatsAsync(userId, plan.Id, 60);
        Assert.Equal(2, stats.CurrentCycle);
        Assert.Equal(2, stats.SetSize);
        var same = stats.Cycles[0].SameAsNow!;
        Assert.Equal(1, same.Count);
        Assert.Equal(60, same.SecondsNow);
        Assert.Equal(120, same.SecondsThen);
        Assert.Equal(200, stats.Cycles[0].TimeSeconds);
        Assert.Equal(1, stats.Cycles[1].Hinted);
        Assert.Single(stats.Days);
        Assert.Equal(ids[0], stats.Slowest.Single().BookPuzzleId);
        Assert.Equal(120, stats.Slowest[0].SecondsPrev);
    }

    /// <summary>1.114.0: „Ab hier gelöst“ speichern, umwerten, löschen — und die Migration ein zweites Mal (abgebrochener
    /// Start: Schema schon da, Historie nicht).</summary>
    [MySqlFact]
    public async Task SolvePoint_SavesAndRegrades_MigrationIsIdempotent()
    {
        var (userId, bookId, ids) = await SeedAsync(2);
        var service = new WoodpeckerService(_db, _clock);
        var plan = await service.CreateAsync(userId, false, new CreateWoodpeckerPlanDto { BookIds = { bookId } });
        await service.RecordAttemptAsync(userId, plan.Id, new RecordWoodpeckerAttemptDto { BookPuzzleId = ids[0], Solved = false, TimeSeconds = 50 });
        var line = (await _db.BookPuzzles.FindAsync(ids[0]))!;
        line.StartPly = -1;   // der Löser zieht ab moves[0]
        await _db.SaveChangesAsync();
        var length = line.Moves.Split(' ').Length;
        var open = new WoodpeckerOpenAttemptDto { Cycle = 1, TimeSeconds = 50, Solved = true, SolvedSeconds = 20 };
        var dto = await service.SetSolvePointAsync(userId, plan.Id, ids[0], new SetWoodpeckerSolvePointDto { MoveCount = length, Attempt = open });
        Assert.Equal((1, 20), (dto.Plan.Cycles[0].Solved, dto.Plan.Cycles[0].TimeSeconds));
        Assert.Equal(1, await _db.WoodpeckerSolvePoints.CountAsync());

        await _db.Database.ExecuteSqlRawAsync("DELETE FROM `__EFMigrationsHistory` WHERE `MigrationId` LIKE '%_WoodpeckerSolvePoints'");
        await _db.Database.MigrateAsync();
        Assert.Equal(1, await _db.WoodpeckerSolvePoints.CountAsync());

        await new BookAdminService(_db).DeleteBookAsync(bookId);
        Assert.Equal(0, await _db.WoodpeckerSolvePoints.CountAsync());
    }
}
