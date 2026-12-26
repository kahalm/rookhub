using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Controllers;
using RookHub.Api.Data;
using RookHub.Api.DTOs;
using RookHub.Api.Models;
using RookHub.Api.Services;
using Xunit;
using RookHub.Api.Services.Puzzles;
using RookHub.Api.Controllers.Puzzles;
using RookHub.Api.DTOs.Puzzles;

namespace RookHub.Api.Tests.Puzzles;

public class LeaderboardServiceTests : IDisposable
{
    private readonly AppDbContext _db;
    private readonly LeaderboardService _service;

    public LeaderboardServiceTests()
    {
        var options = new DbContextOptionsBuilder<AppDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options;
        _db = new AppDbContext(options);
        _service = new LeaderboardService(_db);
    }

    public void Dispose() => _db.Dispose();

    private async Task<AppUser> CreateUserAsync(string username, string? discordId = null)
    {
        var u = new AppUser
        {
            Username = username,
            Email = $"{username}@test.com",
            PasswordHash = "hash",
            Profile = new UserProfile
            {
                DisplayName = username,
                DiscordId = discordId,
                DiscordUsername = discordId != null ? username + "#disc" : null,
            },
        };
        _db.AppUsers.Add(u);
        await _db.SaveChangesAsync();
        return u;
    }

    private void AddPuzzleSolve(int userId, int puzzleId, bool solved, DateTime at)
        => _db.PuzzleAttempts.Add(new PuzzleAttempt { UserId = userId, PuzzleId = puzzleId, Solved = solved, AttemptedAt = at });

    private void AddEndlessRun(int userId, DateTime createdAt)
        => _db.EndlessSessions.Add(new EndlessSession { UserId = userId, CreatedAt = createdAt, TotalSolved = 5, MaxRating = 1500 });

    // Quelle der Kategorie „Kurs-Linien" ist das APPEND-ONLY Versuchs-Log, nicht die löschbare
    // Fortschritts-Menge `CoursePuzzleResults` (ein Kurs-Reset nahm sonst Punkte zurück).
    private void AddCourseLine(int userId, int bookPuzzleId, DateTime solvedAt, bool solved = true)
        => _db.CourseAttempts.Add(new CourseAttempt
        {
            UserId = userId, BookId = 1, BookPuzzleId = bookPuzzleId, Solved = solved, AttemptedAt = solvedAt,
        });

    private void AddDaily(DateOnly date, int bookPuzzleId)
        => _db.DailyPuzzles.Add(new DailyPuzzle { Date = date, BookPuzzleId = bookPuzzleId });

    private void AddBookSolve(int userId, int bookPuzzleId, bool solved, DateTime at)
        => _db.BookPuzzleAttempts.Add(new BookPuzzleAttempt { UserId = userId, BookPuzzleId = bookPuzzleId, Solved = solved, AttemptedAt = at });

    private void AddWeeklySolve(int userId, int weeklyPostId, int puzzleIndex, bool solved, DateTime at)
        => _db.WeeklyPostAttempts.Add(new WeeklyPostAttempt { UserId = userId, WeeklyPostId = weeklyPostId, PuzzleIndex = puzzleIndex, Solved = solved, AttemptedAt = at });

    [Fact]
    public async Task GetAsync_CountsUniquePuzzles_OrdersByCountDesc()
    {
        var anna = await CreateUserAsync("anna", discordId: "111");
        var ben = await CreateUserAsync("ben");
        var now = DateTime.UtcNow;

        // anna: 3 einzigartige Puzzles (Puzzle 10 doppelt gelöst → zählt nur einmal).
        AddPuzzleSolve(anna.Id, 10, true, now);
        AddPuzzleSolve(anna.Id, 10, true, now);
        AddPuzzleSolve(anna.Id, 11, true, now);
        AddPuzzleSolve(anna.Id, 12, true, now);
        // ben: 1 gelöstes Puzzle + 1 nicht gelöstes (zählt nicht).
        AddPuzzleSolve(ben.Id, 10, true, now);
        AddPuzzleSolve(ben.Id, 13, false, now);
        await _db.SaveChangesAsync();

        var res = await _service.GetAsync("alltime", viewerId: 0);

        Assert.Equal("alltime", res.Period);
        Assert.Equal(2, res.Puzzles.Count);
        Assert.Equal("anna", res.Puzzles[0].Name);
        Assert.Equal(3, res.Puzzles[0].Count);          // einzigartig, nicht 4
        Assert.Equal("ben", res.Puzzles[1].Name);
        Assert.Equal(1, res.Puzzles[1].Count);
    }

    /// <summary>Die Bestenliste gibt nur den Anzeigenamen heraus, keine Discord-Kennung (Codereview 2026-09-29,
    /// N9-007): die Oberfläche zeigt nur den Namen, sonst war jede Liste eine Zuordnung Name ↔ Discord-Konto.</summary>
    [Fact]
    public async Task GetAsync_Entries_CarryNoDiscordIdentity()
    {
        var anna = await CreateUserAsync("anna", discordId: "4711000");
        AddPuzzleSolve(anna.Id, 10, true, DateTime.UtcNow);
        await _db.SaveChangesAsync();

        var res = await _service.GetAsync("alltime", viewerId: 0);

        var json = JsonSerializer.Serialize(res, new JsonSerializerOptions(JsonSerializerDefaults.Web));
        Assert.Contains("\"name\":\"anna\"", json);
        Assert.DoesNotContain("discord", json, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("4711000", json);
    }

    [Fact]
    public async Task Controller_CapsTop_AtMaxTop()
    {
        var now = DateTime.UtcNow;
        for (var i = 0; i < LeaderboardController.MaxTop + 10; i++)
        {
            var u = await CreateUserAsync($"spieler{i:D2}");
            AddPuzzleSolve(u.Id, 10, true, now);
        }
        await _db.SaveChangesAsync();
        var controller = new LeaderboardController(_service)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, "990001")], "Test")),
                },
            },
        };

        var ok = Assert.IsType<OkObjectResult>(await controller.Get("alltime", top: 500, around: 0));

        Assert.Equal(LeaderboardController.MaxTop, Assert.IsType<LeaderboardsDto>(ok.Value).Puzzles.Count);
    }

    [Fact]
    public async Task GetAsync_WeeklyPostSolves_CountIntoPuzzlesCategory()
    {
        var anna = await CreateUserAsync("anna");
        var ben = await CreateUserAsync("ben");
        var now = DateTime.UtcNow;
        // anna: 1 Standard-Puzzle + 2 gelöste Wochenpost-Puzzles = 3 in der Kategorie „Puzzles".
        AddPuzzleSolve(anna.Id, 10, true, now);
        AddWeeklySolve(anna.Id, weeklyPostId: 1, puzzleIndex: 0, solved: true, now);
        AddWeeklySolve(anna.Id, weeklyPostId: 1, puzzleIndex: 1, solved: true, now);
        AddWeeklySolve(anna.Id, weeklyPostId: 1, puzzleIndex: 2, solved: false, now); // nicht gelöst → zählt nicht
        // ben: nur ein gelöstes Wochenpost-Puzzle → kommt ohne Standard-Versuch in die Kategorie.
        AddWeeklySolve(ben.Id, weeklyPostId: 1, puzzleIndex: 0, solved: true, now);
        await _db.SaveChangesAsync();

        var res = await _service.GetAsync("alltime", viewerId: 0);

        Assert.Equal(2, res.Puzzles.Count);
        Assert.Equal("anna", res.Puzzles[0].Name);
        Assert.Equal(3, res.Puzzles[0].Count);
        Assert.Equal("ben", res.Puzzles[1].Name);
        Assert.Equal(1, res.Puzzles[1].Count);
    }

    [Fact]
    public async Task GetAsync_IgnoresAnonymousAttempts()
    {
        var anna = await CreateUserAsync("anna");
        var now = DateTime.UtcNow;
        AddPuzzleSolve(anna.Id, 1, true, now);
        _db.PuzzleAttempts.Add(new PuzzleAttempt { UserId = null, AnonymousSessionId = "anon", PuzzleId = 2, Solved = true, AttemptedAt = now });
        await _db.SaveChangesAsync();

        var res = await _service.GetAsync("alltime", viewerId: 0);
        Assert.Single(res.Puzzles);
        Assert.Equal("anna", res.Puzzles[0].Name);
        Assert.Equal(1, res.Puzzles[0].Count);
    }

    [Fact]
    public async Task GetAsync_WeeklyWindow_ExcludesOlderSolves_AlltimeIncludesThem()
    {
        var anna = await CreateUserAsync("anna");
        var now = DateTime.UtcNow;
        AddPuzzleSolve(anna.Id, 1, true, now);                  // diese Woche
        AddPuzzleSolve(anna.Id, 2, true, now.AddDays(-10));     // vor 10 Tagen → garantiert vor Wochenstart (Montag)
        await _db.SaveChangesAsync();

        var weekly = await _service.GetAsync("weekly", viewerId: 0);
        Assert.Single(weekly.Puzzles);
        Assert.Equal(1, weekly.Puzzles[0].Count);               // nur das aus dieser Woche

        var alltime = await _service.GetAsync("alltime", viewerId: 0);
        Assert.Equal(2, alltime.Puzzles[0].Count);              // beide
    }

    [Fact]
    public async Task GetAsync_CountsEndlessRunsAndCourseLines()
    {
        var anna = await CreateUserAsync("anna");
        var ben = await CreateUserAsync("ben");
        var now = DateTime.UtcNow;

        AddEndlessRun(anna.Id, now);
        AddEndlessRun(anna.Id, now);
        AddEndlessRun(ben.Id, now);

        AddCourseLine(anna.Id, 100, now);
        AddCourseLine(ben.Id, 100, now);
        AddCourseLine(ben.Id, 101, now);
        await _db.SaveChangesAsync();

        var res = await _service.GetAsync("alltime", viewerId: 0);

        Assert.Equal(2, res.EndlessRuns[0].Count);              // anna: 2 Läufe
        Assert.Equal("anna", res.EndlessRuns[0].Name);
        Assert.Equal("ben", res.CourseLines[0].Name);           // ben: 2 Linien führt
        Assert.Equal(2, res.CourseLines[0].Count);
    }

    [Fact]
    public async Task GetAsync_GuestProfile_IsLeftOutOfEveryCategory_RanksStayWithoutGap()
    {
        // Gastprofile (RepCheck ohne Konto) heißen „gast-<Kennung>" und belegten sonst einen Platz in der Liste.
        var guest = await CreateUserAsync("gast-0123456789");
        guest.IsGuest = true;
        var anna = await CreateUserAsync("anna");
        var now = DateTime.UtcNow;
        AddDaily(DateOnly.FromDateTime(now), 500);

        foreach (var (user, times) in new[] { (guest, 3), (anna, 1) })
        {
            for (var i = 0; i < times; i++)
            {
                AddPuzzleSolve(user.Id, 1 + i, true, now);
                AddEndlessRun(user.Id, now);
                AddCourseLine(user.Id, 100 + i, now);
            }
            AddWeeklySolve(user.Id, 1, 0, true, now);
            AddBookSolve(user.Id, 500, true, now);
        }
        await _db.SaveChangesAsync();

        var res = await _service.GetAsync("alltime", viewerId: anna.Id);

        foreach (var list in new[] { res.Puzzles, res.EndlessRuns, res.CourseLines, res.DailyPuzzles })
        {
            var only = Assert.Single(list);
            Assert.Equal("anna", only.Name);
            Assert.Equal(1, only.Rank);
            Assert.True(only.IsMe);
        }
    }

    [Fact]
    public async Task GetAsync_CourseLines_SurviveProgressReset_AndCountEachLineOnce()
    {
        // Frühere Quelle war `CoursePuzzleResults` — eine Menge, die Kurs-Reset, Kapitel-Reset und
        // Buchlöschung leeren. Wer seinen Kurs von vorn begann, verlor rückwirkend seinen Platz.
        var anna = await CreateUserAsync("anna");
        var now = DateTime.UtcNow;

        AddCourseLine(anna.Id, 100, now);
        AddCourseLine(anna.Id, 100, now.AddMinutes(-5));          // Wiederholung derselben Linie
        AddCourseLine(anna.Id, 101, now, solved: false);           // Fehlversuch zählt nicht
        _db.CoursePuzzleResults.Add(new CoursePuzzleResult
        {
            UserId = anna.Id, BookId = 1, BookPuzzleId = 100, SolvedAt = now,
        });
        await _db.SaveChangesAsync();

        // Der Reset räumt die Fortschritts-Menge ab — das Log bleibt.
        _db.CoursePuzzleResults.RemoveRange(_db.CoursePuzzleResults);
        await _db.SaveChangesAsync();

        var res = await _service.GetAsync("alltime", viewerId: 0);

        Assert.Equal(1, res.CourseLines[0].Count);                 // eine einzigartige gelöste Linie
        Assert.Equal("anna", res.CourseLines[0].Name);
    }

    [Fact]
    public async Task GetAsync_CountsUniqueSolvedDailyPuzzles_OnlyDailyOnes()
    {
        var anna = await CreateUserAsync("anna");
        var ben = await CreateUserAsync("ben");
        var now = DateTime.UtcNow;
        var today = DateOnly.FromDateTime(now);

        // Buch-Puzzles 100 + 101 sind Tagespuzzles; 999 ist KEIN Tagespuzzle.
        AddDaily(today, 100);
        AddDaily(today.AddDays(-1), 101);

        // anna: 100 zweimal gelöst (zählt einmal) + 101 AM Daily-Tag gelöst → 2 einzigartige Dailies.
        AddBookSolve(anna.Id, 100, true, now);
        AddBookSolve(anna.Id, 100, true, now);
        AddBookSolve(anna.Id, 101, true, now.AddDays(-1));
        // ben: 100 gelöst (1 Daily) + 999 gelöst (kein Daily → zählt nicht) + 101 nur versucht (nicht gelöst).
        AddBookSolve(ben.Id, 100, true, now);
        AddBookSolve(ben.Id, 999, true, now);
        AddBookSolve(ben.Id, 101, false, now.AddDays(-1));
        await _db.SaveChangesAsync();

        var res = await _service.GetAsync("alltime", viewerId: 0);

        Assert.Equal(2, res.DailyPuzzles.Count);
        Assert.Equal("anna", res.DailyPuzzles[0].Name);
        Assert.Equal(2, res.DailyPuzzles[0].Count);
        Assert.Equal("ben", res.DailyPuzzles[1].Name);
        Assert.Equal(1, res.DailyPuzzles[1].Count);   // nur das Daily, nicht 999
    }

    [Fact]
    public async Task GetAsync_DailyPuzzles_SolvesOutsideTheDailyDate_DoNotCount()
    {
        // Regression: gezählt wurde JEDER gelöste Versuch an einem Puzzle, das irgendwann Daily
        // war — Buch-Löser (Zufallsmodus/geteilter Link, Tage später) sammelten so „Tagespuzzle"-
        // Credit im Leaderboard, ohne je ein Daily geöffnet zu haben.
        var carl = await CreateUserAsync("carl");
        var now = DateTime.UtcNow;
        var today = DateOnly.FromDateTime(now);

        AddDaily(today.AddDays(-10), 200);            // Puzzle 200 war vor 10 Tagen das Daily
        AddBookSolve(carl.Id, 200, true, now);        // carl löst es HEUTE im Buch
        await _db.SaveChangesAsync();

        var res = await _service.GetAsync("alltime", viewerId: 0);

        Assert.Empty(res.DailyPuzzles);               // kein Daily-Credit für den Buch-Solve
    }

    private async Task<int> AddPlanAsync(int userId)
    {
        var plan = new WoodpeckerPlan { UserId = userId, Name = "wp" };
        _db.WoodpeckerPlans.Add(plan);
        await _db.SaveChangesAsync();
        return plan.Id;
    }

    private void AddWoodpecker(int planId, int cycle, int bookPuzzleId, DateTime at, bool solved = true)
        => _db.WoodpeckerAttempts.Add(new WoodpeckerAttempt
        {
            PlanId = planId, Cycle = cycle, BookId = 1, BookPuzzleId = bookPuzzleId, Solved = solved, AttemptedAt = at,
        });

    [Fact]
    public async Task GetAsync_Woodpecker_CountsEachTaskOnce_AcrossCyclesPlansAndRecaps()
    {
        var anna = await CreateUserAsync("anna");
        var ben = await CreateUserAsync("ben");
        var now = DateTime.UtcNow;
        var (a1, a2, b1) = (await AddPlanAsync(anna.Id), await AddPlanAsync(anna.Id), await AddPlanAsync(ben.Id));

        AddPuzzleSolve(anna.Id, 300, true, now);             // Standard-Puzzle gleicher Id: eigene Zählung → 1
        AddWoodpecker(a1, 1, 300, now);                      // drei Zyklen + zweites Training + Recap → 1
        AddWoodpecker(a1, 2, 300, now);
        AddWoodpecker(a1, 3, 300, now);
        AddWoodpecker(a2, 1, 300, now);
        AddWoodpecker(a1, 1, 301, now, solved: false);       // nur verfehlt → 0
        AddWoodpecker(b1, 1, 300, now);                      // anderer Nutzer zählt für sich
        _db.WoodpeckerRecaps.Add(new WoodpeckerRecap
        {
            PlanId = a1, Number = 1, StartedAt = now,
            Attempts =
            {
                new WoodpeckerRecapAttempt { BookId = 1, BookPuzzleId = 300, Solved = true, AttemptedAt = now },
                new WoodpeckerRecapAttempt { BookId = 1, BookPuzzleId = 302, Solved = true, AttemptedAt = now },   // nur im Recap → 1
                new WoodpeckerRecapAttempt { BookId = 1, BookPuzzleId = 303, Solved = false, AttemptedAt = now },
            },
        });
        await _db.SaveChangesAsync();

        var res = await _service.GetAsync("alltime", viewerId: 0);

        Assert.Equal(3, res.Puzzles.Single(e => e.Name == "anna").Count);
        Assert.Equal(1, res.Puzzles.Single(e => e.Name == "ben").Count);
        Assert.Empty(res.CourseLines);
    }

    [Fact]
    public async Task GetAsync_Woodpecker_RespectsWindow_AndSkipsTasksAlreadyCountedAsCourseLine()
    {
        var anna = await CreateUserAsync("anna");
        var plan = await AddPlanAsync(anna.Id);
        var now = DateTime.UtcNow;
        var old = now.AddDays(-20);

        AddWoodpecker(plan, 1, 400, old);                    // außerhalb der Woche
        AddWoodpecker(plan, 2, 401, now);
        AddCourseLine(anna.Id, 401, now);                    // schon Kurs-Linie → nicht doppelt
        AddWoodpecker(plan, 2, 402, now);
        AddCourseLine(anna.Id, 402, old);                    // Kurs-Linie nur im Monat, nicht in der Woche
        AddWoodpecker(plan, 2, 403, now);
        AddCourseLine(anna.Id, 403, now, solved: false);     // verfehlte Linie zählt nirgends → Woodpecker zählt
        await _db.SaveChangesAsync();

        var weekly = await _service.GetAsync("weekly", viewerId: 0);
        Assert.Equal(2, Assert.Single(weekly.Puzzles).Count);       // 402, 403
        Assert.Equal(1, Assert.Single(weekly.CourseLines).Count);   // 401

        var monthly = await _service.GetAsync("monthly", viewerId: 0);
        Assert.Equal(2, Assert.Single(monthly.Puzzles).Count);      // 400, 403
        Assert.Equal(2, Assert.Single(monthly.CourseLines).Count);  // 401, 402
    }

    [Fact]
    public void WindowStart_ComputesRollingWindows()
    {
        // Mittwoch, 2026-06-17 12:00 UTC
        var now = new DateTime(2026, 6, 17, 12, 0, 0, DateTimeKind.Utc);
        // weekly = letzte 7 Tage (heute + 6 vorherige) → 2026-06-11 00:00 UTC
        Assert.Equal(new DateTime(2026, 6, 11), LeaderboardService.WindowStart("weekly", now));
        // monthly = letzte 31 Tage (heute + 30 vorherige) → 2026-05-18 00:00 UTC
        Assert.Equal(new DateTime(2026, 5, 18), LeaderboardService.WindowStart("monthly", now));
        Assert.Equal(DateTime.MinValue, LeaderboardService.WindowStart("alltime", now));
    }

    [Fact]
    public async Task GetAsync_SetsTrueRankAndMarksViewer()
    {
        var anna = await CreateUserAsync("anna");
        var ben = await CreateUserAsync("ben");
        var now = DateTime.UtcNow;
        AddPuzzleSolve(anna.Id, 1, true, now);
        AddPuzzleSolve(anna.Id, 2, true, now);   // anna 2 → Rang 1
        AddPuzzleSolve(ben.Id, 1, true, now);    // ben 1 → Rang 2
        await _db.SaveChangesAsync();

        var res = await _service.GetAsync("alltime", viewerId: ben.Id);

        Assert.Equal(1, res.Puzzles[0].Rank);
        Assert.False(res.Puzzles[0].IsMe);       // anna
        Assert.Equal(2, res.Puzzles[1].Rank);
        Assert.True(res.Puzzles[1].IsMe);        // ben = Viewer
    }

    [Fact]
    public async Task GetAsync_ReturnsTop5PlusViewerWindow_WithGap()
    {
        var now = DateTime.UtcNow;
        var users = new List<AppUser>();
        for (var i = 1; i <= 11; i++)
        {
            var u = await CreateUserAsync($"u{i:D2}");
            users.Add(u);
            var count = 12 - i;                  // u01=11 … u11=1 → echte Ränge 1..11
            for (var j = 0; j < count; j++)
                AddPuzzleSolve(u.Id, i * 100 + j, true, now);
        }
        await _db.SaveChangesAsync();

        var viewer = users[8];                   // u09 → Rang 9
        var res = await _service.GetAsync("alltime", viewerId: viewer.Id, top: 5, around: 2);

        var ranks = res.Puzzles.Select(e => e.Rank).ToList();
        // Top 5 (Ränge 1–5) + Fenster ±2 um Rang 9 (Ränge 7–11); Rang 6 fällt raus → Lücke.
        Assert.Equal(new[] { 1, 2, 3, 4, 5, 7, 8, 9, 10, 11 }, ranks);
        Assert.DoesNotContain(6, ranks);
        Assert.True(res.Puzzles.Single(e => e.Rank == 9).IsMe);
        Assert.Equal("u09", res.Puzzles.Single(e => e.IsMe).Name);
    }
}
