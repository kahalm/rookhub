using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Puzzles;
using RookHub.Api.DTOs.Puzzles;

namespace RookHub.Api.Tests.Puzzles;

public class EndlessProgressServiceTests : IDisposable
{
    private readonly AppDbContext _db;
    private readonly EndlessProgressService _service;
    private readonly CapturingLogger<EndlessProgressService> _logger = new();

    public EndlessProgressServiceTests()
    {
        var options = new DbContextOptionsBuilder<AppDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options;
        _db = new AppDbContext(options);
        _service = new EndlessProgressService(_db, _logger);
    }

    public void Dispose() => _db.Dispose();

    private async Task<int> CreateUserAsync(string username = "testuser")
    {
        var user = new AppUser
        {
            Username = username,
            Email = $"{username}@example.com",
            PasswordHash = "hash",
            Profile = new UserProfile()
        };
        _db.AppUsers.Add(user);
        await _db.SaveChangesAsync();
        return user.Id;
    }

    private SaveEndlessProgressDto MakeProgressDto(int highscore = 0, string? activeGame = null) => new()
    {
        StartElo = 700,
        Themes = "fork pin",
        FasttrackThreshold1 = 1100,
        FasttrackThreshold2 = 1500,
        StockfishDepth = 16,
        Highscore = highscore,
        ActiveGameState = activeGame
    };

    private RecordEndlessSessionDto MakeSessionDto(long timestamp = 1000, int maxRating = 1200) => new()
    {
        Timestamp = timestamp,
        TotalSolved = 10,
        MaxRating = maxRating,
        DurationSeconds = 300,
        ConfigJson = "{\"startElo\":700}",
        MistakeAtRatings = "780,920"
    };

    // --- Per-Puzzle-Logging der Session (Start-/Lösungszeit) ---

    private static RecordEndlessSessionDto SessionWithPuzzles() => new()
    {
        Timestamp = 1,
        TotalSolved = 1,
        MaxRating = 1600,
        DurationSeconds = 17,
        Puzzles =
        {
            new EndlessSessionPuzzleDto { PuzzleId = 10, LichessId = "abc", Rating = 1500, Solved = true,  StartedAt = 1_700_000_000_000, EndedAt = 1_700_000_012_000 },
            new EndlessSessionPuzzleDto { PuzzleId = 11, LichessId = "def", Rating = 1600, Solved = false, StartedAt = 1_700_000_020_000, EndedAt = 1_700_000_025_000 },
        }
    };

    [Fact]
    public async Task RecordSessionAsync_WithPuzzles_LogsEachPuzzleWithStartAndSolveTime()
    {
        var logger = new TestLogger<EndlessProgressService>();
        var service = new EndlessProgressService(_db, logger);

        await service.RecordSessionAsync(42, SessionWithPuzzles());

        var logs = logger.Messages.Where(m => m.Contains("EndlessPuzzleAttempt")).ToList();
        Assert.Equal(2, logs.Count);
        Assert.Contains(logs, m => m.Contains("User 42") && m.Contains("endless-puzzle 10") && m.Contains("solved")
            && m.Contains("StartedAt=") && m.Contains("SolvedAt=") && m.Contains("in 12s"));
        Assert.Contains(logs, m => m.Contains("endless-puzzle 11") && m.Contains("failed") && m.Contains("in 5s"));
    }

    [Fact]
    public async Task RecordAnonymousSessionAsync_WithPuzzles_LogsOnlyTheSummaryEvent()
    {
        // A2-010: ein anonymer Aufruf schrieb je mitgeschicktem Puzzle ein EndlessPuzzleAttempt-Event
        // (bis 2000) — mit 30 Aufrufen/min/IP ~30 000 frei erfundene ES-Dokumente je Minute. Anonym bleibt
        // nur das Summen-Event; die Puzzles werden trotzdem gespeichert.
        var logger = new TestLogger<EndlessProgressService>();
        var service = new EndlessProgressService(_db, logger);
        var dto = SessionWithPuzzles();
        dto.Puzzles.AddRange(Enumerable.Range(0, 1100).Select(i => new EndlessSessionPuzzleDto
        { PuzzleId = 100 + i, LichessId = "x", Rating = 1500, Solved = true, StartedAt = 1_700_000_100_000 + i, EndedAt = 1_700_000_200_000 + i }));

        await service.RecordAnonymousSessionAsync("00000000-0000-0000-0000-000000000001", dto);

        Assert.DoesNotContain(logger.Messages, m => m.Contains("EndlessPuzzleAttempt"));
        Assert.Single(logger.Messages, m => m.StartsWith("EndlessSessionCompleted: Anonymous"));
        Assert.NotNull((await _db.EndlessSessions.SingleAsync()).PuzzleAttemptsJson);
    }

    [Fact]
    public async Task RecordSessionAsync_ResumedPuzzlesWithoutStartTime_ArePersistedButNotLogged()
    {
        // F2-001: nach dem Fortsetzen rekonstruiert das Frontend die bisherigen Puzzles mit StartedAt = 0.
        // Sie gehören in den gespeicherten Lauf (Detail-Ansicht), aber nicht mit 1970er-Zeitstempel ins Log.
        var userId = await CreateUserAsync();
        var logger = new TestLogger<EndlessProgressService>();
        var service = new EndlessProgressService(_db, logger);
        var dto = SessionWithPuzzles();
        dto.Puzzles.Insert(0, new EndlessSessionPuzzleDto { PuzzleId = 9, LichessId = "old", Rating = 1400, Solved = true, StartedAt = 0, EndedAt = 0 });

        var session = await service.RecordSessionAsync(userId, dto);

        var logs = logger.Messages.Where(m => m.Contains("EndlessPuzzleAttempt")).ToList();
        Assert.Equal(2, logs.Count);
        Assert.DoesNotContain(logs, m => m.Contains("endless-puzzle 9"));
        Assert.DoesNotContain(logs, m => m.Contains("1970"));
        var detail = await service.GetSessionDetailAsync(userId, session.Id);
        Assert.NotNull(detail);
        Assert.Equal(new[] { 9, 10, 11 }, detail!.Puzzles.Select(p => p.PuzzleId));
    }

    // --- Session-Detail (History-Klick) ---

    [Fact]
    public async Task GetSessionDetail_ReturnsPersistedPuzzleAttempts()
    {
        var userId = await CreateUserAsync();
        var recorded = await _service.RecordSessionAsync(userId, SessionWithPuzzles());

        var detail = await _service.GetSessionDetailAsync(userId, recorded.Id);

        Assert.NotNull(detail);
        Assert.Equal(2, detail!.Puzzles.Count);
        Assert.Equal(10, detail.Puzzles[0].PuzzleId);
        Assert.True(detail.Puzzles[0].Solved);
        Assert.Equal(11, detail.Puzzles[1].PuzzleId);
        Assert.False(detail.Puzzles[1].Solved);
        Assert.Equal(1600, detail.Puzzles[1].Rating);
    }

    [Fact]
    public async Task GetSessionDetail_OtherUsersSession_ReturnsNull()
    {
        var owner = await CreateUserAsync("owner");
        var stranger = await CreateUserAsync("stranger");
        var recorded = await _service.RecordSessionAsync(owner, SessionWithPuzzles());

        var detail = await _service.GetSessionDetailAsync(stranger, recorded.Id);

        Assert.Null(detail);
    }

    [Fact]
    public async Task GetSessionDetail_NoPuzzlesPersisted_ReturnsEmptyList()
    {
        var userId = await CreateUserAsync();
        var recorded = await _service.RecordSessionAsync(userId, MakeSessionDto());

        var detail = await _service.GetSessionDetailAsync(userId, recorded.Id);

        Assert.NotNull(detail);
        Assert.Empty(detail!.Puzzles);
        Assert.Equal("780,920", detail.MistakeAtRatings);
    }

    // --- Progress Tests ---

    [Fact]
    public async Task GetProgress_NoData_ReturnsNull()
    {
        var userId = await CreateUserAsync();
        var result = await _service.GetSyncDataAsync(userId);
        Assert.Null(result.Progress);
        Assert.Empty(result.Sessions);
    }

    [Fact]
    public async Task SaveProgress_CreatesNew()
    {
        var userId = await CreateUserAsync();
        var dto = MakeProgressDto(highscore: 1500);

        var result = await _service.SaveProgressAsync(userId, dto);

        Assert.Equal(700, result.StartElo);
        Assert.Equal("fork pin", result.Themes);
        Assert.Equal(1100, result.FasttrackThreshold1);
        Assert.Equal(1500, result.Highscore);
        Assert.Single(await _db.EndlessProgresses.ToListAsync());
    }

    [Fact]
    public async Task SaveProgress_UpdatesExisting()
    {
        var userId = await CreateUserAsync();
        await _service.SaveProgressAsync(userId, MakeProgressDto(highscore: 1000));

        var updated = await _service.SaveProgressAsync(userId, MakeProgressDto(highscore: 2000));

        Assert.Equal(2000, updated.Highscore);
        Assert.Single(await _db.EndlessProgresses.ToListAsync());
    }

    [Fact]
    public async Task SaveProgress_StoresActiveGameState()
    {
        var userId = await CreateUserAsync();
        var gameState = "{\"lives\":2,\"solved\":5,\"level\":5}";

        var result = await _service.SaveProgressAsync(userId, MakeProgressDto(activeGame: gameState));

        Assert.Equal(gameState, result.ActiveGameState);
    }

    [Fact]
    public async Task SaveProgress_ClearsActiveGame_WhenNull()
    {
        var userId = await CreateUserAsync();
        await _service.SaveProgressAsync(userId, MakeProgressDto(activeGame: "{\"lives\":3}"));

        var result = await _service.SaveProgressAsync(userId, MakeProgressDto(activeGame: null));

        Assert.Null(result.ActiveGameState);
    }

    // --- Session Tests ---

    [Fact]
    public async Task RecordSession_CreatesRecord()
    {
        var userId = await CreateUserAsync();
        var dto = MakeSessionDto();

        var result = await _service.RecordSessionAsync(userId, dto);

        Assert.Equal(1000, result.Timestamp);
        Assert.Equal(10, result.TotalSolved);
        Assert.Equal(1200, result.MaxRating);
        Assert.Single(await _db.EndlessSessions.ToListAsync());
    }

    [Fact]
    public async Task RecordSession_ReturnsSessionWithId()
    {
        var userId = await CreateUserAsync();
        var dto = MakeSessionDto();

        var result = await _service.RecordSessionAsync(userId, dto);

        Assert.True(result.Id > 0);
        var dbSession = await _db.EndlessSessions.FindAsync(result.Id);
        Assert.NotNull(dbSession);
        Assert.Equal(dto.TotalSolved, dbSession.TotalSolved);
    }

    [Fact]
    public async Task RecordSession_PersistsSeedAndChainPuzzleIds()
    {
        var userId = await CreateUserAsync();
        var dto = MakeSessionDto();
        dto.Seed = "seed-abc-123";
        dto.ChainPuzzleIds = "100,101,102";

        var result = await _service.RecordSessionAsync(userId, dto);

        Assert.Equal("seed-abc-123", result.Seed);
        Assert.Equal("100,101,102", result.ChainPuzzleIds);
        var db = await _db.EndlessSessions.FindAsync(result.Id);
        Assert.NotNull(db);
        Assert.Equal("seed-abc-123", db!.Seed);
        Assert.Equal("100,101,102", db.ChainPuzzleIds);
    }

    [Fact]
    public async Task RecordSession_LogsEndlessSessionCompletedWithStats()
    {
        var userId = await CreateUserAsync();
        var dto = MakeSessionDto(maxRating: 1500);

        await _service.RecordSessionAsync(userId, dto);

        // Kibana wertet messageTemplate "EndlessSessionCompleted" + fields.UserId/TotalSolved/MaxRating aus.
        var ev = Assert.Single(_logger.Events, e => e.Message.Contains("EndlessSessionCompleted"));
        Assert.Equal(userId, Assert.IsType<int>(ev.State["UserId"]));
        Assert.Equal(dto.TotalSolved, Assert.IsType<int>(ev.State["TotalSolved"]));
        Assert.Equal(1500, Assert.IsType<int>(ev.State["MaxRating"]));
    }

    [Fact]
    public async Task RecordSession_DoesNotTrimForAuthenticatedUsers()
    {
        var userId = await CreateUserAsync();
        for (int i = 0; i < 52; i++)
        {
            await _service.RecordSessionAsync(userId, MakeSessionDto(timestamp: i));
        }

        var count = await _db.EndlessSessions.CountAsync(s => s.UserId == userId);
        Assert.Equal(52, count);
    }

    [Fact]
    public async Task GetSessions_OrderedByTimestamp()
    {
        var userId = await CreateUserAsync();
        await _service.RecordSessionAsync(userId, MakeSessionDto(timestamp: 100));
        await _service.RecordSessionAsync(userId, MakeSessionDto(timestamp: 300));
        await _service.RecordSessionAsync(userId, MakeSessionDto(timestamp: 200));

        var result = await _service.GetSyncDataAsync(userId);

        Assert.Equal(3, result.Sessions.Count);
        Assert.Equal(300, result.Sessions[0].Timestamp);
        Assert.Equal(200, result.Sessions[1].Timestamp);
        Assert.Equal(100, result.Sessions[2].Timestamp);
    }

    // --- Anonymous Tests ---

    [Fact]
    public async Task GetAnonymousProgress_ReturnsNull_WhenUnknown()
    {
        var result = await _service.GetAnonymousSyncDataAsync("unknown-session");
        Assert.Null(result.Progress);
        Assert.Empty(result.Sessions);
    }

    [Fact]
    public async Task SaveAnonymousProgress_CreatesRecord()
    {
        var result = await _service.SaveAnonymousProgressAsync("sess-123", MakeProgressDto(highscore: 900));

        Assert.Equal(900, result.Highscore);
        var progress = await _db.EndlessProgresses.FirstAsync();
        Assert.Equal("sess-123", progress.AnonymousSessionId);
        Assert.Null(progress.UserId);
    }

    [Fact]
    public async Task RecordAnonymousSession_StoresSessionId()
    {
        var result = await _service.RecordAnonymousSessionAsync("sess-456", MakeSessionDto());

        var session = await _db.EndlessSessions.FirstAsync();
        Assert.Equal("sess-456", session.AnonymousSessionId);
        Assert.Null(session.UserId);
    }

    // --- Claim Tests ---

    [Fact]
    public async Task ClaimSession_TransfersProgress()
    {
        var userId = await CreateUserAsync();
        await _service.SaveAnonymousProgressAsync("anon-1", MakeProgressDto(highscore: 1200));

        var transferred = await _service.ClaimSessionAsync(userId, "anon-1");

        var userProgress = await _db.EndlessProgresses.FirstOrDefaultAsync(p => p.UserId == userId);
        Assert.NotNull(userProgress);
        Assert.Equal(1200, userProgress.Highscore);
        Assert.Equal(700, userProgress.StartElo);

        var anonProgress = await _db.EndlessProgresses.FirstOrDefaultAsync(p => p.AnonymousSessionId == "anon-1");
        Assert.Null(anonProgress);
    }

    [Fact]
    public async Task ClaimSession_MergesHighscore_TakesMax()
    {
        var userId = await CreateUserAsync();
        await _service.SaveProgressAsync(userId, MakeProgressDto(highscore: 1500));
        await _service.SaveAnonymousProgressAsync("anon-2", MakeProgressDto(highscore: 1200));

        await _service.ClaimSessionAsync(userId, "anon-2");

        var userProgress = await _db.EndlessProgresses.FirstAsync(p => p.UserId == userId);
        Assert.Equal(1500, userProgress.Highscore);
    }

    [Fact]
    public async Task ClaimSession_TransfersSessions()
    {
        var userId = await CreateUserAsync();
        await _service.RecordAnonymousSessionAsync("anon-3", MakeSessionDto(timestamp: 100));
        await _service.RecordAnonymousSessionAsync("anon-3", MakeSessionDto(timestamp: 200));

        var transferred = await _service.ClaimSessionAsync(userId, "anon-3");

        Assert.Equal(2, transferred);
        var userSessions = await _db.EndlessSessions.Where(s => s.UserId == userId).ToListAsync();
        Assert.Equal(2, userSessions.Count);
        Assert.All(userSessions, s => Assert.Null(s.AnonymousSessionId));
    }

    [Fact]
    public async Task ClaimSession_ReturnsZero_WhenNoData()
    {
        var userId = await CreateUserAsync();
        var transferred = await _service.ClaimSessionAsync(userId, "nonexistent");
        Assert.Equal(0, transferred);
    }

    [Fact]
    public async Task ClaimSession_KeepsUserConfig_WhenExists()
    {
        var userId = await CreateUserAsync();
        var userDto = MakeProgressDto(highscore: 800);
        userDto.StartElo = 500;
        await _service.SaveProgressAsync(userId, userDto);

        var anonDto = MakeProgressDto(highscore: 600);
        anonDto.StartElo = 900;
        await _service.SaveAnonymousProgressAsync("anon-4", anonDto);

        await _service.ClaimSessionAsync(userId, "anon-4");

        var userProgress = await _db.EndlessProgresses.FirstAsync(p => p.UserId == userId);
        Assert.Equal(500, userProgress.StartElo); // User config preserved
        Assert.Equal(800, userProgress.Highscore); // max(800, 600) = 800
    }

    [Fact]
    public async Task ClaimSession_TransfersActiveGame_WhenUserHasNone()
    {
        var userId = await CreateUserAsync();
        await _service.SaveProgressAsync(userId, MakeProgressDto(activeGame: null));
        await _service.SaveAnonymousProgressAsync("anon-5", MakeProgressDto(activeGame: "{\"lives\":2}"));

        await _service.ClaimSessionAsync(userId, "anon-5");

        var userProgress = await _db.EndlessProgresses.FirstAsync(p => p.UserId == userId);
        Assert.Equal("{\"lives\":2}", userProgress.ActiveGameState);
    }

    // --- Bulk Import Tests ---

    [Fact]
    public async Task BulkImport_CreatesMultiple()
    {
        var userId = await CreateUserAsync();
        var sessions = new List<RecordEndlessSessionDto>
        {
            MakeSessionDto(timestamp: 100),
            MakeSessionDto(timestamp: 200),
            MakeSessionDto(timestamp: 300)
        };

        var count = await _service.BulkImportSessionsAsync(userId, sessions);

        Assert.Equal(3, count);
        Assert.Equal(3, await _db.EndlessSessions.CountAsync());
    }

    [Fact]
    public async Task BulkImport_PersistsPuzzleAttempts_LikeRecordSession()
    {
        // Regression: die Bulk-Import-Kopie des Session-Initialisierers ließ PuzzleAttemptsJson
        // still weg — mitgeschickte Puzzle-Versuche gingen (nur) beim Import verloren und die
        // Detail-Ansicht importierter Läufe blieb leer. Jetzt EINE BuildSession-Factory.
        var userId = await CreateUserAsync();
        var dto = MakeSessionDto(timestamp: 100);
        dto.Puzzles = new List<EndlessSessionPuzzleDto>
        {
            new() { PuzzleId = 7, LichessId = "abc", Rating = 1500, Solved = true },
        };

        await _service.BulkImportSessionsAsync(userId, new List<RecordEndlessSessionDto> { dto });

        var session = await _db.EndlessSessions.SingleAsync();
        Assert.NotNull(session.PuzzleAttemptsJson);
        Assert.Contains("abc", session.PuzzleAttemptsJson);
    }

    [Fact]
    public async Task BulkImport_DoesNotTrimForAuthenticatedUsers()
    {
        var userId = await CreateUserAsync();
        var sessions = Enumerable.Range(0, 55)
            .Select(i => MakeSessionDto(timestamp: i))
            .ToList();

        await _service.BulkImportSessionsAsync(userId, sessions);

        Assert.Equal(55, await _db.EndlessSessions.CountAsync(s => s.UserId == userId));
    }

    [Fact]
    public async Task RecordAnonymousSession_StillTrimsToMax50()
    {
        for (int i = 0; i < 52; i++)
        {
            await _service.RecordAnonymousSessionAsync("anon-trim", MakeSessionDto(timestamp: i));
        }

        var count = await _db.EndlessSessions.CountAsync(s => s.AnonymousSessionId == "anon-trim");
        Assert.Equal(50, count);
    }

    // --- Gesamtdeckel der anonymen Senke (A2-001) ---
    //
    // Die Session-Id ist ein frei waehlbares Feld des offenen Endpoints: ein Skript nahm je Aufruf eine
    // neue UUID, jede legte eine eigene Zeile an (Spielstand LONGTEXT) — ohne Gesamtdeckel lief die
    // gemeinsame Datenbank voll. Die echten Deckel (zehntausende Zeilen) sind hier klein gestellt.

    private EndlessProgressService CappedService(int progressCap = int.MaxValue, int sessionCap = int.MaxValue)
        => new(_db, _logger) { AnonymousProgressRowsCap = progressCap, AnonymousSessionRowsCap = sessionCap };

    [Fact]
    public async Task SaveAnonymousProgress_AtTotalCap_RejectsNewSessionId_ButUpdatesExisting()
    {
        var service = CappedService(progressCap: 2);
        await service.SaveAnonymousProgressAsync("00000000-0000-0000-0000-00000000000a", MakeProgressDto(highscore: 1));
        await service.SaveAnonymousProgressAsync("00000000-0000-0000-0000-00000000000b", MakeProgressDto(highscore: 2));

        // NEUE Session-Id jenseits des Deckels → abgewiesen, keine Zeile.
        await Assert.ThrowsAsync<AnonymousEndlessStorageFullException>(() =>
            service.SaveAnonymousProgressAsync("00000000-0000-0000-0000-00000000000c", MakeProgressDto(highscore: 3)));
        Assert.Equal(2, await _db.EndlessProgresses.CountAsync(p => p.UserId == null));
        Assert.Contains(_logger.Events, e => e.Level == Microsoft.Extensions.Logging.LogLevel.Warning
            && e.Message.StartsWith("EndlessAnonymousStorageFull: EndlessProgresses"));

        // BESTEHENDE Session-Id → Update bleibt erlaubt.
        var updated = await service.SaveAnonymousProgressAsync("00000000-0000-0000-0000-00000000000a", MakeProgressDto(highscore: 9));
        Assert.Equal(9, updated.Highscore);
    }

    [Fact]
    public async Task SaveProgress_ForAccount_IgnoresAnonymousCap()
    {
        var userId = await CreateUserAsync();
        var service = CappedService(progressCap: 0);

        var result = await service.SaveProgressAsync(userId, MakeProgressDto(highscore: 5));

        Assert.Equal(5, result.Highscore);
    }

    [Fact]
    public async Task RecordAnonymousSession_AtTotalCap_Rejected_AccountStillRecords()
    {
        var userId = await CreateUserAsync();
        var service = CappedService(sessionCap: 2);
        await service.RecordAnonymousSessionAsync("00000000-0000-0000-0000-00000000000d", MakeSessionDto(timestamp: 1));
        await service.RecordAnonymousSessionAsync("00000000-0000-0000-0000-00000000000e", MakeSessionDto(timestamp: 2));

        await Assert.ThrowsAsync<AnonymousEndlessStorageFullException>(() =>
            service.RecordAnonymousSessionAsync("00000000-0000-0000-0000-00000000000f", MakeSessionDto(timestamp: 3)));
        Assert.Equal(2, await _db.EndlessSessions.CountAsync(s => s.UserId == null));

        // Konten bleiben unbegrenzt.
        await service.RecordSessionAsync(userId, MakeSessionDto(timestamp: 4));
        Assert.Equal(1, await _db.EndlessSessions.CountAsync(s => s.UserId == userId));
    }

    [Fact]
    public async Task BulkImportAnonymous_ExceedingTotalCap_RejectsWholeBatch()
    {
        var service = CappedService(sessionCap: 3);
        await service.RecordAnonymousSessionAsync("00000000-0000-0000-0000-000000000010", MakeSessionDto(timestamp: 1));
        var batch = Enumerable.Range(0, 3).Select(i => MakeSessionDto(timestamp: 10 + i)).ToList();

        await Assert.ThrowsAsync<AnonymousEndlessStorageFullException>(() =>
            service.BulkImportAnonymousSessionsAsync("00000000-0000-0000-0000-000000000011", batch));
        Assert.Equal(1, await _db.EndlessSessions.CountAsync(s => s.UserId == null));

        // Was noch passt, geht durch.
        Assert.Equal(2, await service.BulkImportAnonymousSessionsAsync("00000000-0000-0000-0000-000000000011", batch.Take(2).ToList()));
    }

    [Fact]
    public void AnonymousCaps_DefaultToTheDocumentedTotals()
    {
        Assert.Equal(EndlessProgressService.MaxAnonymousProgressRowsTotal, _service.AnonymousProgressRowsCap);
        Assert.Equal(EndlessProgressService.MaxAnonymousSessionRowsTotal, _service.AnonymousSessionRowsCap);
    }

    // --- History Tests ---

    [Fact]
    public async Task GetSessionHistory_ReturnsEmpty_WhenNoSessions()
    {
        var userId = await CreateUserAsync();
        var result = await _service.GetSessionHistoryAsync(userId, 1, 20);

        Assert.Empty(result.Items);
        Assert.Equal(0, result.TotalCount);
        Assert.Equal(1, result.Page);
        Assert.Equal(20, result.PageSize);
    }

    [Fact]
    public async Task GetSessionHistory_ReturnsPaginatedResults()
    {
        var userId = await CreateUserAsync();
        for (int i = 0; i < 25; i++)
        {
            await _service.RecordSessionAsync(userId, MakeSessionDto(timestamp: i, maxRating: 1000 + i));
        }

        // Page 1 with pageSize 10
        var page1 = await _service.GetSessionHistoryAsync(userId, 1, 10);
        Assert.Equal(10, page1.Items.Count);
        Assert.Equal(25, page1.TotalCount);
        Assert.Equal(1, page1.Page);
        Assert.Equal(10, page1.PageSize);
        // Ordered desc by timestamp — first item should be timestamp 24
        Assert.Equal(24, page1.Items[0].Timestamp);

        // Page 3 with pageSize 10 — only 5 items left
        var page3 = await _service.GetSessionHistoryAsync(userId, 3, 10);
        Assert.Equal(5, page3.Items.Count);
        Assert.Equal(25, page3.TotalCount);
    }

    [Fact]
    public async Task GetSessionHistory_ClampsPageSize()
    {
        var userId = await CreateUserAsync();
        await _service.RecordSessionAsync(userId, MakeSessionDto());

        var result = await _service.GetSessionHistoryAsync(userId, 1, 200);

        Assert.Equal(100, result.PageSize);
    }

    [Fact]
    public async Task GetSessionHistory_DoesNotReturnOtherUsersData()
    {
        var userId1 = await CreateUserAsync("user1");
        var userId2 = await CreateUserAsync("user2");
        await _service.RecordSessionAsync(userId1, MakeSessionDto(timestamp: 100));
        await _service.RecordSessionAsync(userId2, MakeSessionDto(timestamp: 200));

        var result = await _service.GetSessionHistoryAsync(userId1, 1, 20);

        Assert.Single(result.Items);
        Assert.Equal(100, result.Items[0].Timestamp);
    }

    // --- Archive Tests ---

    [Fact]
    public async Task ArchiveSessions_SetsFlag()
    {
        var userId = await CreateUserAsync();
        var s1 = await _service.RecordSessionAsync(userId, MakeSessionDto(timestamp: 100));
        var s2 = await _service.RecordSessionAsync(userId, MakeSessionDto(timestamp: 200));

        var updated = await _service.ArchiveSessionsAsync(userId, new List<int> { s1.Id, s2.Id }, true);

        Assert.Equal(2, updated);
        var sessions = await _db.EndlessSessions.Where(s => s.UserId == userId).ToListAsync();
        Assert.All(sessions, s => Assert.True(s.IsArchived));
    }

    [Fact]
    public async Task ArchiveSessions_DoesNotAffectOtherUsers()
    {
        var userId1 = await CreateUserAsync("user1");
        var userId2 = await CreateUserAsync("user2");
        var s1 = await _service.RecordSessionAsync(userId1, MakeSessionDto(timestamp: 100));
        var s2 = await _service.RecordSessionAsync(userId2, MakeSessionDto(timestamp: 200));

        var updated = await _service.ArchiveSessionsAsync(userId1, new List<int> { s1.Id, s2.Id }, true);

        Assert.Equal(1, updated);
        var otherSession = await _db.EndlessSessions.FirstAsync(s => s.UserId == userId2);
        Assert.False(otherSession.IsArchived);
    }

    [Fact]
    public async Task GetSyncData_ExcludesArchivedSessions()
    {
        var userId = await CreateUserAsync();
        var s1 = await _service.RecordSessionAsync(userId, MakeSessionDto(timestamp: 100));
        await _service.RecordSessionAsync(userId, MakeSessionDto(timestamp: 200));
        await _service.ArchiveSessionsAsync(userId, new List<int> { s1.Id }, true);

        var result = await _service.GetSyncDataAsync(userId);

        Assert.Single(result.Sessions);
        Assert.Equal(200, result.Sessions[0].Timestamp);
    }

    [Fact]
    public async Task GetSessionHistory_FiltersByArchived()
    {
        var userId = await CreateUserAsync();
        var s1 = await _service.RecordSessionAsync(userId, MakeSessionDto(timestamp: 100));
        await _service.RecordSessionAsync(userId, MakeSessionDto(timestamp: 200));
        await _service.ArchiveSessionsAsync(userId, new List<int> { s1.Id }, true);

        // All sessions (no filter)
        var all = await _service.GetSessionHistoryAsync(userId, 1, 20);
        Assert.Equal(2, all.TotalCount);

        // Only active
        var active = await _service.GetSessionHistoryAsync(userId, 1, 20, archived: false);
        Assert.Single(active.Items);
        Assert.Equal(200, active.Items[0].Timestamp);

        // Only archived
        var archived = await _service.GetSessionHistoryAsync(userId, 1, 20, archived: true);
        Assert.Single(archived.Items);
        Assert.Equal(100, archived.Items[0].Timestamp);
        Assert.True(archived.Items[0].IsArchived);
    }

    [Fact]
    public async Task UnarchiveSessions_ClearsFlag()
    {
        var userId = await CreateUserAsync();
        var s1 = await _service.RecordSessionAsync(userId, MakeSessionDto(timestamp: 100));
        await _service.ArchiveSessionsAsync(userId, new List<int> { s1.Id }, true);

        // Verify archived
        var session = await _db.EndlessSessions.FirstAsync(s => s.Id == s1.Id);
        Assert.True(session.IsArchived);

        // Unarchive
        await _service.ArchiveSessionsAsync(userId, new List<int> { s1.Id }, false);

        session = await _db.EndlessSessions.FirstAsync(s => s.Id == s1.Id);
        Assert.False(session.IsArchived);

        // Should appear in sync data again
        var syncData = await _service.GetSyncDataAsync(userId);
        Assert.Single(syncData.Sessions);
    }

    // ===== EIN Rumpf fuer Konto und anonyme Sitzung (EndlessOwner) ==============================
    // Vorher stand jede der vier Fragen zweimal da. Beim Zusammenlegen ist die scharfe Kante das
    // PRAEDIKAT: ein `p.UserId == owner.UserId` traefe bei einem anonymen Besitzer `p.UserId == null`
    // — also JEDE anonyme Zeile statt genau einer. Diese Tests nageln die Trennung fest.

    [Fact]
    public async Task AnonymousOwner_DoesNotSeeAnotherAnonymousSessionsProgress()
    {
        await _service.SaveAnonymousProgressAsync("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", MakeProgressDto(highscore: 11));
        await _service.SaveAnonymousProgressAsync("bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", MakeProgressDto(highscore: 22));

        var a = await _service.GetAnonymousSyncDataAsync("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
        var b = await _service.GetAnonymousSyncDataAsync("bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb");

        Assert.Equal(11, a.Progress!.Highscore);
        Assert.Equal(22, b.Progress!.Highscore);
    }

    [Fact]
    public async Task AnonymousAndUserProgress_StayApart()
    {
        var userId = await CreateUserAsync();
        await _service.SaveProgressAsync(userId, MakeProgressDto(highscore: 100));
        await _service.SaveAnonymousProgressAsync("cccccccccccccccccccccccccccccccc", MakeProgressDto(highscore: 7));

        var vomKonto = await _service.GetSyncDataAsync(userId);
        var anonym = await _service.GetAnonymousSyncDataAsync("cccccccccccccccccccccccccccccccc");

        Assert.Equal(100, vomKonto.Progress!.Highscore);
        Assert.Equal(7, anonym.Progress!.Highscore);
    }

    [Fact]
    public async Task AnonymousOwner_WithoutOwnProgress_GetsNothing_NotSomeoneElses()
    {
        await _service.SaveAnonymousProgressAsync("dddddddddddddddddddddddddddddddd", MakeProgressDto(highscore: 5));
        var userId = await CreateUserAsync();
        await _service.SaveProgressAsync(userId, MakeProgressDto(highscore: 9));

        var leer = await _service.GetAnonymousSyncDataAsync("eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee");

        Assert.Null(leer.Progress);
        Assert.Empty(leer.Sessions);
    }

    [Fact]
    public async Task ArchivedSessions_AreHiddenForBothOwnerKinds()
    {
        // Der Archiv-Filter galt frueher NUR fuer Konten. Archivieren kann zwar ohnehin nur ein Konto,
        // aber die Regel gilt jetzt fuer beide Arten — und das soll so bleiben.
        var userId = await CreateUserAsync();
        await _service.RecordSessionAsync(userId, MakeSessionDto());
        await _service.RecordAnonymousSessionAsync("ffffffffffffffffffffffffffffffff", MakeSessionDto());

        foreach (var s in await _db.EndlessSessions.ToListAsync()) s.IsArchived = true;
        await _db.SaveChangesAsync();

        Assert.Empty((await _service.GetSyncDataAsync(userId)).Sessions);
        Assert.Empty((await _service.GetAnonymousSyncDataAsync("ffffffffffffffffffffffffffffffff")).Sessions);
    }

    [Fact]
    public async Task OwnerAdapters_HitTheSameBody()
    {
        // Die acht alten Namen sind Ein-Zeilen-Adapter — sie muessen dasselbe liefern wie der
        // Owner-Aufruf, sonst waere der zweite Weg zurueck.
        var userId = await CreateUserAsync();
        await _service.SaveProgressAsync(EndlessOwner.ForUser(userId), MakeProgressDto(highscore: 42));

        var ueberAdapter = await _service.GetSyncDataAsync(userId);
        var ueberOwner = await _service.GetSyncDataAsync(EndlessOwner.ForUser(userId));

        Assert.Equal(42, ueberAdapter.Progress!.Highscore);
        Assert.Equal(ueberAdapter.Progress!.Highscore, ueberOwner.Progress!.Highscore);
    }

    [Fact]
    public async Task SaveProgress_WorstTags_RoundTrips_NullKeepsStored()
    {
        var userId = await CreateUserAsync();
        var dto = MakeProgressDto(highscore: 10);
        dto.WorstTags = true;
        await _service.SaveProgressAsync(userId, dto);
        var older = MakeProgressDto(highscore: 10);   // älterer Client ohne das Feld
        await _service.SaveProgressAsync(userId, older);
        var sync = await _service.GetSyncDataAsync(EndlessOwner.ForUser(userId));
        Assert.True(sync.Progress!.WorstTags);
        var off = MakeProgressDto(highscore: 10);
        off.WorstTags = false;
        await _service.SaveProgressAsync(userId, off);
        Assert.False((await _service.GetSyncDataAsync(EndlessOwner.ForUser(userId))).Progress!.WorstTags);
    }

    // --- Endlos auf Zeit (1.049.0): eigene Bestwerte, nicht in der klassischen Historie ---

    private RecordEndlessSessionDto MakeTimedSessionDto(int timeLimit, int solved, int maxRating, long timestamp = 2000, bool archive = false) => new()
    {
        Timestamp = timestamp,
        TotalSolved = solved,
        MaxRating = maxRating,
        DurationSeconds = timeLimit,
        ConfigJson = "{\"startElo\":600,\"timed\":true}",
        MistakeAtRatings = "",
        TimeLimitSeconds = timeLimit
    };

    [Fact]
    public async Task RecordSessionAsync_Timed_StoresTimeLimitAndReturnsIt()
    {
        var userId = await CreateUserAsync();
        var dto = await _service.RecordSessionAsync(userId, MakeTimedSessionDto(180, 21, 1400));

        Assert.Equal(180, dto.TimeLimitSeconds);
        Assert.Equal(180, (await _db.EndlessSessions.SingleAsync()).TimeLimitSeconds);
        var detail = await _service.GetSessionDetailAsync(userId, dto.Id);
        Assert.Equal(180, detail!.TimeLimitSeconds);
    }

    [Fact]
    public async Task GetSyncDataAsync_TimedRuns_NotInSessionsButAsBestPerTimeLimit()
    {
        var userId = await CreateUserAsync();
        await _service.RecordSessionAsync(userId, MakeSessionDto(timestamp: 1000, maxRating: 1800));
        await _service.RecordSessionAsync(userId, MakeTimedSessionDto(180, 21, 1400, timestamp: 2000));
        await _service.RecordSessionAsync(userId, MakeTimedSessionDto(180, 25, 1350, timestamp: 3000));
        await _service.RecordSessionAsync(userId, MakeTimedSessionDto(300, 30, 1700, timestamp: 4000));

        var sync = await _service.GetSyncDataAsync(userId);

        // Klassische Historie (Grundlage der adaptiven Kurve) bleibt unvermischt.
        var only = Assert.Single(sync.Sessions);
        Assert.Null(only.TimeLimitSeconds);
        Assert.Equal(1800, only.MaxRating);

        Assert.Equal(new[] { 180, 300 }, sync.TimedBests.Select(b => b.TimeLimitSeconds));
        var three = sync.TimedBests[0];
        Assert.Equal(25, three.BestSolved);
        Assert.Equal(1400, three.BestMaxRating);
        Assert.Equal(2, three.Runs);
        Assert.Equal(30, sync.TimedBests[1].BestSolved);
    }

    [Fact]
    public async Task GetSyncDataAsync_ArchivedTimedRun_NotCountedInBest()
    {
        var userId = await CreateUserAsync();
        var high = await _service.RecordSessionAsync(userId, MakeTimedSessionDto(180, 40, 2000));
        await _service.RecordSessionAsync(userId, MakeTimedSessionDto(180, 12, 1100, timestamp: 3000));
        await _service.ArchiveSessionsAsync(userId, new List<int> { high.Id }, true);

        var best = Assert.Single((await _service.GetSyncDataAsync(userId)).TimedBests);
        Assert.Equal(12, best.BestSolved);
        Assert.Equal(1, best.Runs);
    }

    [Fact]
    public async Task GetAnonymousSyncDataAsync_TimedBests_OnlyOwnSession()
    {
        await _service.RecordAnonymousSessionAsync("anon-a", MakeTimedSessionDto(180, 9, 900));
        await _service.RecordAnonymousSessionAsync("anon-b", MakeTimedSessionDto(180, 30, 1600));

        var best = Assert.Single((await _service.GetAnonymousSyncDataAsync("anon-a")).TimedBests);
        Assert.Equal(9, best.BestSolved);
        Assert.Empty((await _service.GetAnonymousSyncDataAsync("anon-a")).Sessions);
    }

    [Theory]
    [InlineData(59, false)]
    [InlineData(60, true)]
    [InlineData(1800, true)]
    [InlineData(1801, false)]
    public void RecordEndlessSessionDto_TimeLimit_ValidatedRange(int seconds, bool valid)
    {
        var dto = MakeTimedSessionDto(seconds, 1, 800);
        var results = new List<System.ComponentModel.DataAnnotations.ValidationResult>();
        var ok = System.ComponentModel.DataAnnotations.Validator.TryValidateObject(
            dto, new System.ComponentModel.DataAnnotations.ValidationContext(dto), results, validateAllProperties: true);
        Assert.Equal(valid, ok);
    }

    // --- Zeitgutschrift je gelöstem Puzzle (1.065.0) ---

    [Fact]
    public async Task RecordSessionAsync_TimedWithIncrement_StoresAndReturnsIncrement()
    {
        var userId = await CreateUserAsync();
        var input = MakeTimedSessionDto(180, 21, 1400);
        input.TimeIncrementSeconds = 5;
        var dto = await _service.RecordSessionAsync(userId, input);

        Assert.Equal(5, dto.TimeIncrementSeconds);
        Assert.Equal(5, (await _db.EndlessSessions.SingleAsync()).TimeIncrementSeconds);
        var detail = await _service.GetSessionDetailAsync(userId, dto.Id);
        Assert.Equal(5, detail!.TimeIncrementSeconds);
    }

    [Fact]
    public async Task RecordSessionAsync_OldClientWithoutIncrement_StoresZero()
    {
        var userId = await CreateUserAsync();
        var dto = await _service.RecordSessionAsync(userId, MakeTimedSessionDto(180, 21, 1400));
        Assert.Equal(0, dto.TimeIncrementSeconds);
    }

    [Fact]
    public async Task RecordSessionAsync_ClassicRunWithIncrement_IgnoresIncrement()
    {
        var userId = await CreateUserAsync();
        var input = MakeSessionDto(timestamp: 1000, maxRating: 1800);
        input.TimeIncrementSeconds = 5;
        var dto = await _service.RecordSessionAsync(userId, input);
        Assert.Equal(0, dto.TimeIncrementSeconds);
    }

    [Fact]
    public async Task GetSyncDataAsync_TimedBests_SeparatePerTimeLimitAndIncrement()
    {
        var userId = await CreateUserAsync();
        await _service.RecordSessionAsync(userId, MakeTimedSessionDto(180, 20, 1400, timestamp: 2000));
        var withInc = MakeTimedSessionDto(180, 35, 1900, timestamp: 3000);
        withInc.TimeIncrementSeconds = 5;
        await _service.RecordSessionAsync(userId, withInc);
        var withInc2 = MakeTimedSessionDto(180, 30, 1800, timestamp: 4000);
        withInc2.TimeIncrementSeconds = 5;
        await _service.RecordSessionAsync(userId, withInc2);

        var bests = (await _service.GetSyncDataAsync(userId)).TimedBests;

        Assert.Equal(2, bests.Count);
        Assert.Equal((180, 0), (bests[0].TimeLimitSeconds, bests[0].TimeIncrementSeconds));
        Assert.Equal(20, bests[0].BestSolved);
        Assert.Equal((180, 5), (bests[1].TimeLimitSeconds, bests[1].TimeIncrementSeconds));
        Assert.Equal(35, bests[1].BestSolved);
        Assert.Equal(2, bests[1].Runs);
    }

    [Theory]
    [InlineData(-1, false)]
    [InlineData(0, true)]
    [InlineData(60, true)]
    [InlineData(61, false)]
    public void RecordEndlessSessionDto_TimeIncrement_ValidatedRange(int seconds, bool valid)
    {
        var dto = MakeTimedSessionDto(180, 1, 800);
        dto.TimeIncrementSeconds = seconds;
        var results = new List<System.ComponentModel.DataAnnotations.ValidationResult>();
        var ok = System.ComponentModel.DataAnnotations.Validator.TryValidateObject(
            dto, new System.ComponentModel.DataAnnotations.ValidationContext(dto), results, validateAllProperties: true);
        Assert.Equal(valid, ok);
    }

    // --- Bronstein-Delay als Art der Zeitgutschrift (1.092.0) ---

    [Theory]
    [InlineData("delay", 5, "delay")]
    [InlineData("DELAY", 5, "delay")]
    [InlineData("bonus", 5, "bonus")]
    [InlineData(null, 5, "bonus")]        // älterer Client
    [InlineData("quatsch", 5, "bonus")]   // unbekannt → nie 400
    [InlineData("delay", 0, "bonus")]     // ohne Gutschrift gibt es nichts zu unterscheiden
    public async Task RecordSessionAsync_TimeIncrementMode_Normalized(string? mode, int increment, string expected)
    {
        var userId = await CreateUserAsync();
        var input = MakeTimedSessionDto(180, 21, 1400);
        input.TimeIncrementSeconds = increment;
        input.TimeIncrementMode = mode;
        var dto = await _service.RecordSessionAsync(userId, input);

        Assert.Equal(expected, dto.TimeIncrementMode);
        Assert.Equal(expected, (await _db.EndlessSessions.SingleAsync()).TimeIncrementMode);
        Assert.Equal(expected, (await _service.GetSessionDetailAsync(userId, dto.Id))!.TimeIncrementMode);
    }

    [Fact]
    public async Task RecordSessionAsync_ClassicRunWithDelay_StoresBonus()
    {
        var userId = await CreateUserAsync();
        var input = MakeSessionDto(timestamp: 1000, maxRating: 1800);
        input.TimeIncrementSeconds = 5;
        input.TimeIncrementMode = "delay";
        Assert.Equal("bonus", (await _service.RecordSessionAsync(userId, input)).TimeIncrementMode);
    }

    [Fact]
    public async Task GetSyncDataAsync_TimedBests_SeparateBonusAndDelay()
    {
        var userId = await CreateUserAsync();
        var bonus = MakeTimedSessionDto(180, 35, 1900, timestamp: 2000);
        bonus.TimeIncrementSeconds = 5;
        await _service.RecordSessionAsync(userId, bonus);
        var delay = MakeTimedSessionDto(180, 22, 1500, timestamp: 3000);
        delay.TimeIncrementSeconds = 5;
        delay.TimeIncrementMode = "delay";
        await _service.RecordSessionAsync(userId, delay);

        var bests = (await _service.GetSyncDataAsync(userId)).TimedBests;

        Assert.Equal(2, bests.Count);
        Assert.Equal((180, 5, "bonus", 35), (bests[0].TimeLimitSeconds, bests[0].TimeIncrementSeconds, bests[0].TimeIncrementMode, bests[0].BestSolved));
        Assert.Equal((180, 5, "delay", 22), (bests[1].TimeLimitSeconds, bests[1].TimeIncrementSeconds, bests[1].TimeIncrementMode, bests[1].BestSolved));
    }

    // --- Offenes Puzzle am Laufende (1.086.0, „Fehler nachspielen“) ---

    [Fact]
    public async Task GetSessionDetail_UnfinishedPuzzle_ReturnedWithRatingAndNotAsAttempt()
    {
        var userId = await CreateUserAsync();
        _db.Puzzles.Add(new Puzzle { Id = 990412, LichessId = "open1", Fen = "8/8/8/8/8/8/8/8 w - - 0 1", Moves = "e2e4", Rating = 1720 });
        await _db.SaveChangesAsync();
        var input = SessionWithPuzzles();
        input.UnfinishedPuzzleId = 990412;

        var recorded = await _service.RecordSessionAsync(userId, input);
        var detail = await _service.GetSessionDetailAsync(userId, recorded.Id);

        Assert.Equal(990412, (await _db.EndlessSessions.SingleAsync()).UnfinishedPuzzleId);
        Assert.NotNull(detail!.UnfinishedPuzzle);
        Assert.Equal(990412, detail.UnfinishedPuzzle!.PuzzleId);
        Assert.Equal("open1", detail.UnfinishedPuzzle.LichessId);
        Assert.Equal(1720, detail.UnfinishedPuzzle.Rating);
        Assert.False(detail.UnfinishedPuzzle.Solved);
        Assert.DoesNotContain(detail.Puzzles, p => p.PuzzleId == 990412);   // zählt nicht als Versuch
    }

    [Fact]
    public async Task GetSessionDetail_WithoutUnfinishedPuzzle_OrPuzzleGone_ReturnsNull()
    {
        var userId = await CreateUserAsync();
        var none = await _service.RecordSessionAsync(userId, SessionWithPuzzles());
        var gone = SessionWithPuzzles();
        gone.UnfinishedPuzzleId = 990413;   // nicht (mehr) im Bestand
        var goneRec = await _service.RecordSessionAsync(userId, gone);

        Assert.Null((await _service.GetSessionDetailAsync(userId, none.Id))!.UnfinishedPuzzle);
        Assert.Null((await _service.GetSessionDetailAsync(userId, goneRec.Id))!.UnfinishedPuzzle);
    }

    [Theory]
    [InlineData(null, true)]
    [InlineData(1, true)]
    [InlineData(0, false)]
    [InlineData(-5, false)]
    public void RecordDto_UnfinishedPuzzleId_Validation(int? id, bool valid)
    {
        var dto = MakeSessionDto();
        dto.UnfinishedPuzzleId = id;
        var results = new List<System.ComponentModel.DataAnnotations.ValidationResult>();
        var ok = System.ComponentModel.DataAnnotations.Validator.TryValidateObject(
            dto, new System.ComponentModel.DataAnnotations.ValidationContext(dto), results, validateAllProperties: true);
        Assert.Equal(valid, ok);
    }
}
