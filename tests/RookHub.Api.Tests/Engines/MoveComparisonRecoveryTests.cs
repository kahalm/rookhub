using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Engines;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Accounts;
using RookHub.Api.Services.Engines;

namespace RookHub.Api.Tests.Engines;

/// <summary>Zugvergleiche bleiben nicht liegen: was sich nicht starten oder nicht einreihen lässt, wird mit Abstand erneut
/// versucht und endet nach einer festen Zahl von Versuchen mit Grund; die übrigen laufen derweil weiter.</summary>
public class MoveComparisonRecoveryTests : IDisposable
{
    private const string START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
    private const int Owner = 5;

    private readonly Hook _hook = new();
    private readonly AppDbContext _db;
    private readonly AnalysisJobService _jobs;
    private readonly MoveComparisonService _svc;
    private readonly EncryptionService _encryption;
    private readonly MoveComparisonExplainJobs _running = new();

    private sealed class FakeControl : IAnalysisJobControl
    {
        public void Interrupt(int jobId) { }
        public void PreemptBackground(string engineId) { }
    }

    private sealed class NoLlm : IClaudeJsonClient
    {
        public bool IsConfigured => false;
        public bool IsLocal => false;
        public string TranslationModel => "none";
        public Task<string?> GenerateHintsJsonAsync(string system, string userPrompt, CancellationToken ct = default) => Task.FromResult<string?>(null);
        public Task<string?> TranslateCommentsJsonAsync(string system, string userPrompt, CancellationToken ct = default) => Task.FromResult<string?>(null);
        public Task<string?> CompleteJsonAsync(string purpose, string system, string userPrompt, JsonNode schema, int maxTokens, CancellationToken ct = default)
            => Task.FromResult<string?>(null);
    }

    /// <summary>Eingriff rund um jedes Speichern.</summary>
    private sealed class Hook : SaveChangesInterceptor
    {
        public Action<AppDbContext>? Before { get; set; }
        public override ValueTask<InterceptionResult<int>> SavingChangesAsync(DbContextEventData eventData, InterceptionResult<int> result,
            CancellationToken cancellationToken = default)
        {
            Before?.Invoke((AppDbContext)eventData.Context!);
            return base.SavingChangesAsync(eventData, result, cancellationToken);
        }
    }

    public MoveComparisonRecoveryTests()
    {
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString())
            .AddInterceptors(_hook).Options);
        _encryption = new EncryptionService(new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Encryption:Key"] = "TestEncryptionKey32CharsLong!!!!",
        }).Build());
        _jobs = new AnalysisJobService(_db, new FakeControl());
        _svc = new MoveComparisonService(_db, _jobs, new NoLlm(), _running,
            new ServiceCollection().BuildServiceProvider().GetRequiredService<IServiceScopeFactory>(),
            NullLogger<MoveComparisonService>.Instance);
        AddUser(Owner, "eei_bg");
    }

    public void Dispose() => _db.Dispose();

    private void AddUser(int id, string? engine, bool shared = false)
    {
        _db.AppUsers.Add(new AppUser { Id = id, Username = $"u{id}", PasswordHash = "x", IsAdmin = engine is not null });
        if (engine is not null)
            _db.LichessEngineCredentials.Add(new LichessEngineCredential
            {
                UserId = id, EncryptedToken = _encryption.Encrypt("lip_tok"), BackgroundEngineIds = engine, ShareAsHouseEngine = shared,
            });
        _db.SaveChanges();
    }

    private ClubMistakeComparisons Club() => new(_db, _svc, NullLogger<ClubMistakeComparisons>.Instance);

    /// <summary>Ein wartender Vergleich einer Vereinspartie; ohne <paramref name="fen"/> rechenbar.</summary>
    private async Task<int> WaitingAsync(int analysisId, DateTime finished, int userId = Owner, int? engineOwner = null, string? fen = null)
    {
        _db.GameAnalyses.Add(new GameAnalysis
        {
            Id = analysisId, UserId = userId, Pgn = "", StartFen = "", Origin = GameAnalysisOrigin.Club, Status = GameAnalysisStatus.Done,
            FinishedAt = finished, MistakeComparisonsAt = finished,
        });
        var c = Comparison(MoveComparisonStatus.Waiting, DateTime.UtcNow, userId, engineOwner, fen);
        c.GameAnalysisId = analysisId;
        c.Ply = 0;
        _db.MoveComparisons.Add(c);
        await _db.SaveChangesAsync();
        return c.Id;
    }

    private static MoveComparison Comparison(MoveComparisonStatus status, DateTime updated, int userId = Owner, int? engineOwner = null, string? fen = null) => new()
    {
        UserId = userId, EngineOwnerUserId = engineOwner, Fen = START, Depth = 22, Language = "de", Status = status,
        Source = MoveComparisonSource.Engine, CreatedAt = updated, UpdatedAt = updated,
        Lines =
        [
            new() { Kind = MoveComparisonLineKind.Candidate, CandidateUci = "e2e4", Ordinal = 0, Fen = fen ?? MoveComparisonBoard.PlayUci(START, "e2e4")! },
            new() { Kind = MoveComparisonLineKind.Candidate, CandidateUci = "d2d4", Ordinal = 1, Fen = fen ?? MoveComparisonBoard.PlayUci(START, "d2d4")! },
        ],
    };

    private Task<MoveComparison> RowAsync(int id) => _db.MoveComparisons.AsNoTracking().Include(c => c.Lines).SingleAsync(c => c.Id == id);

    /// <summary>So tun, als läge der letzte Versuch weit zurück.</summary>
    private async Task AgeAsync(int id)
    {
        (await _db.MoveComparisons.SingleAsync(c => c.Id == id)).UpdatedAt = DateTime.UtcNow.AddHours(-1);
        await _db.SaveChangesAsync();
    }

    /// <summary>Jedes Speichern, das einen solchen Eintrag ändert, scheitert. → Zahl der Versuche.</summary>
    private Func<int> FailSaving<T>(Func<T, bool> which) where T : class
    {
        var tries = 0;
        _hook.Before = db =>
        {
            if (!db.ChangeTracker.Entries<T>().Any(e => e.State == EntityState.Modified && which(e.Entity))) return;
            tries++;
            throw new DbUpdateException("save", new InvalidOperationException("Data too long"));
        };
        return () => tries;
    }

    /// <summary>Die Uhr der Pausen vorstellen.</summary>
    private void Later(TimeSpan by)
    {
        var now = _running.Retries.UtcNow() + by;
        _running.Retries.UtcNow = () => now;
    }

    // ── Wartende Vergleiche der Vereinspartien ─────────────────────────────────────────────────────

    [Fact]
    public async Task Waiting_OneThatCannotStart_IsSkipped_AndTheNextOneStarts()
    {
        var broken = await WaitingAsync(990701, DateTime.UtcNow, fen: "kein FEN");
        var good = await WaitingAsync(990702, DateTime.UtcNow.AddDays(-1));

        await Club().TickAsync();

        var row = await RowAsync(broken);
        Assert.Equal(MoveComparisonStatus.Waiting, row.Status);
        Assert.Contains("Invalid FEN", row.Error);
        Assert.Equal(MoveComparisonStatus.Candidates, (await RowAsync(good)).Status);
    }

    [Fact]
    public async Task Waiting_IsRetriedWithAPause_AndFailsWithTheReasonAfterTheLastAttempt()
    {
        var broken = await WaitingAsync(990703, DateTime.UtcNow, fen: "kein FEN");
        await Club().TickAsync();
        var first = await RowAsync(broken);
        await Club().TickAsync();   // Pause noch nicht um
        Assert.Equal((first.Error, first.UpdatedAt), ((await RowAsync(broken)).Error, (await RowAsync(broken)).UpdatedAt));

        for (var i = 0; i < 50 && (await RowAsync(broken)).Status == MoveComparisonStatus.Waiting; i++)
        {
            await AgeAsync(broken);
            await Club().TickAsync();
        }
        var row = await RowAsync(broken);
        Assert.Equal(MoveComparisonStatus.Failed, row.Status);
        Assert.Contains("Invalid FEN", row.Error);
        Assert.NotNull(row.FinishedAt);
        Assert.Empty(_db.AnalysisJobs);
    }

    [Fact]
    public async Task Waiting_LongForAnEngine_OneOtherFailure_IsNotTheLastAttempt()
    {
        var id = await WaitingAsync(990709, DateTime.UtcNow, fen: "kein FEN");
        (await _db.MoveComparisons.SingleAsync(c => c.Id == id)).Error = "Attempt 100: No background engine";
        await AgeAsync(id);

        await Club().TickAsync();
        var row = await RowAsync(id);
        Assert.Equal(MoveComparisonStatus.Waiting, row.Status);
        Assert.Contains("Invalid FEN", row.Error);
    }

    [Fact]
    public async Task Waiting_WhoseNoteCannotBeSaved_PausesToo_AndTheNextOneStarts()
    {
        var broken = await WaitingAsync(990710, DateTime.UtcNow, fen: "kein FEN");
        var good = await WaitingAsync(990711, DateTime.UtcNow.AddDays(-1));
        var tries = FailSaving<MoveComparison>(c => c.Id == broken);

        await Club().TickAsync();
        Assert.Equal(MoveComparisonStatus.Candidates, (await RowAsync(good)).Status);
        (await _db.MoveComparisons.SingleAsync(c => c.Id == good)).Status = MoveComparisonStatus.Done;   // der Platz ist wieder frei
        await _db.SaveChangesAsync();
        await Club().TickAsync();
        Assert.Equal(1, tries());
        Later(TimeSpan.FromMinutes(3));
        await Club().TickAsync();
        Assert.Equal(2, tries());
    }

    // ── Nachtrag und Abgleich ──────────────────────────────────────────────────────────────────────

    /// <summary>Fertige Analysen ohne Vergleiche, die erste davon zu einer eigenen Partie mit angeforderter Zusammenfassung.</summary>
    private async Task BackfillAsync(int own, params int[] club)
    {
        _db.LeagueClubs.Add(new LeagueClub { Id = 990733, Name = "SK A", TeamPrefix = "A", AnonName = "A" });
        _db.LeagueClubGames.Add(new LeagueClubGame { Id = 990734, ClubId = 990733, Year = 2026, White = "W", Black = "S", Result = "1-0",
            Plies = 0, Pgn = "1-0", MovesHash = "x" });
        _db.GameAnalyses.Add(new GameAnalysis { Id = own, UserId = Owner, Pgn = "", StartFen = START, Status = GameAnalysisStatus.Done });
        _db.SavedGames.Add(new SavedGame { Id = 990735, UserId = Owner, Pgn = "1. e4 e5", GameAnalysisId = own });
        _db.OwnGameSummaries.Add(new OwnGameSummary { SavedGameId = 990735, Status = ClubGameSummaryStatus.Requested, RequestedAt = DateTime.UtcNow });
        foreach (var id in club)
            _db.GameAnalyses.Add(new GameAnalysis { Id = id, UserId = Owner, Pgn = "", StartFen = START, Origin = GameAnalysisOrigin.Club,
                Status = GameAnalysisStatus.Done, LeagueClubGameId = 990734, FinishedAt = DateTime.UtcNow });
        await _db.SaveChangesAsync();
    }

    private async Task<bool> PlannedAsync(int analysis) =>
        (await _db.GameAnalyses.AsNoTracking().SingleAsync(a => a.Id == analysis)).MistakeComparisonsAt != null;

    [Fact]
    public async Task Backfill_OneThatKeepsFailing_PausesAndDoesNotHoldUpTheOthers()
    {
        await BackfillAsync(990740, 990741, 990742);
        var tries = FailSaving<GameAnalysis>(a => a.Id == 990740);

        for (var i = 0; i < 30; i++) await Club().TickAsync();

        Assert.True(await PlannedAsync(990741));
        Assert.True(await PlannedAsync(990742));
        Assert.Equal(1, tries());
        Later(TimeSpan.FromMinutes(3));
        for (var i = 0; i < 10; i++) await Club().TickAsync();
        Assert.Equal(2, tries());

        // Lässt sich die Analyse wieder speichern, holt der Nachtrag sie nach.
        _hook.Before = null;
        Later(TimeSpan.FromHours(2));
        await Club().TickAsync();
        Assert.True(await PlannedAsync(990740));
    }

    [Fact]
    public async Task Backfill_GivesUpAfterTheLastAttempt_AndCountsAsPlanned()
    {
        await BackfillAsync(990743);
        // Scheitert am Anlegen, nicht an der Analyse: das Lesen ihrer Stellungen wirft.
        _db.GameAnalysisPositions.Add(new GameAnalysisPosition { GameAnalysisId = 990743, Ply = 0, Fen = START, GameMoveUci = "e2e4", CandidatesJson = "[]" });
        await _db.SaveChangesAsync();
        var tries = 0;
        _hook.Before = db =>
        {
            // Der Nachtrag hat die Stellungen geladen, das Aufgeben nicht.
            if (!db.ChangeTracker.Entries<GameAnalysisPosition>().Any()) return;
            tries++;
            throw new DbUpdateException("save", new InvalidOperationException("Data too long"));
        };

        for (var i = 0; i < 12; i++)
        {
            await Club().TickAsync();
            Later(TimeSpan.FromHours(2) * (i + 1));
        }
        Assert.Equal(MoveComparisonRetries.Max, tries);
        Assert.True(await PlannedAsync(990743));
    }

    [Fact]
    public async Task Check_OneThatKeepsFailing_PausesAndDoesNotHoldUpTheOthers()
    {
        var broken = await WaitingAsync(990744, DateTime.UtcNow);
        var good = await WaitingAsync(990745, DateTime.UtcNow);
        foreach (var c in _db.MoveComparisons) c.Source = null;
        await _db.SaveChangesAsync();
        var tries = FailSaving<MoveComparison>(c => c.Id == broken);

        for (var i = 0; i < 20; i++) await Club().ApplyAnalysisToUncheckedAsync(default);
        Assert.Equal(MoveComparisonSource.Engine, (await RowAsync(good)).Source);
        Assert.Null((await RowAsync(broken)).Source);
        Assert.Equal(1, tries());

        _hook.Before = null;
        Later(TimeSpan.FromMinutes(3));
        await Club().ApplyAnalysisToUncheckedAsync(default);
        Assert.Equal(MoveComparisonSource.Engine, (await RowAsync(broken)).Source);
    }

    [Fact]
    public async Task Check_GivesUpAfterTheLastAttempt_AndIsComputedWithoutTheAnalysis()
    {
        var id = await WaitingAsync(990746, DateTime.UtcNow);
        (await _db.MoveComparisons.SingleAsync(c => c.Id == id)).Source = null;
        await _db.SaveChangesAsync();
        var tries = 0;
        _hook.Before = db =>
        {
            // Der Abgleich hat die Zeilen geladen, das Aufgeben nicht.
            if (!db.ChangeTracker.Entries<MoveComparisonLine>().Any()) return;
            tries++;
            throw new DbUpdateException("save", new InvalidOperationException("Data too long"));
        };
        for (var i = 0; i < 12; i++)
        {
            await Club().ApplyAnalysisToUncheckedAsync(default);
            Later(TimeSpan.FromHours(2) * (i + 1));
        }
        Assert.Equal(MoveComparisonRetries.Max, tries);
        var row = await RowAsync(id);
        Assert.Equal((MoveComparisonSource.Engine, MoveComparisonStatus.Waiting), (row.Source!.Value, row.Status));
    }

    [Fact]
    public async Task Waiting_OwnerWithoutEngine_OrHouseEngineNotShared_DoesNotHoldUpOtherOwners()
    {
        AddUser(6, engine: null);
        AddUser(7, "eei_haus", shared: false);
        AddUser(8, engine: null);
        var noEngine = await WaitingAsync(990704, DateTime.UtcNow, userId: 6);
        var notShared = await WaitingAsync(990705, DateTime.UtcNow.AddHours(-1), userId: 8, engineOwner: 7);
        var good = await WaitingAsync(990706, DateTime.UtcNow.AddDays(-1));

        await Club().TickAsync();

        Assert.Equal(MoveComparisonStatus.Candidates, (await RowAsync(good)).Status);
        foreach (var id in new[] { noEngine, notShared })
        {
            var row = await RowAsync(id);
            Assert.Equal(MoveComparisonStatus.Waiting, row.Status);
            Assert.False(string.IsNullOrEmpty(row.Error));
        }

        // Die Freigabe kommt wieder: der Vergleich startet, der Vermerk ist weg.
        (await _db.LichessEngineCredentials.SingleAsync(e => e.UserId == 7)).ShareAsHouseEngine = true;
        (await _db.MoveComparisons.SingleAsync(c => c.Id == good)).Status = MoveComparisonStatus.Done;
        await _db.SaveChangesAsync();
        await AgeAsync(notShared);
        await Club().TickAsync();
        Assert.Equal((MoveComparisonStatus.Candidates, null), ((await RowAsync(notShared)).Status, (await RowAsync(notShared)).Error));
    }

    [Fact]
    public async Task Waiting_OneWithANote_DoesNotHoldUpTheBackfillOfOtherOwners()
    {
        AddUser(6, engine: null);
        await WaitingAsync(990707, DateTime.UtcNow, userId: 6);
        _db.LeagueClubs.Add(new LeagueClub { Id = 990731, Name = "SK A", TeamPrefix = "A", AnonName = "A" });
        _db.LeagueClubGames.Add(new LeagueClubGame { Id = 990732, ClubId = 990731, Year = 2026, White = "W", Black = "S", Result = "1-0",
            Plies = 0, Pgn = "1-0", MovesHash = "x" });
        _db.GameAnalyses.Add(new GameAnalysis
        {
            Id = 990708, UserId = Owner, Pgn = "", StartFen = START, Origin = GameAnalysisOrigin.Club, Status = GameAnalysisStatus.Done,
            LeagueClubGameId = 990732, FinishedAt = DateTime.UtcNow,
        });
        await _db.SaveChangesAsync();

        await Club().TickAsync();
        await Club().TickAsync();

        Assert.NotNull((await _db.GameAnalyses.AsNoTracking().SingleAsync(a => a.Id == 990708)).MistakeComparisonsAt);
    }

    // ── Vergleiche ohne Aufträge ───────────────────────────────────────────────────────────────────

    [Fact]
    public async Task Open_WithoutJobs_IsQueuedAgainAfterThePause()
    {
        var fresh = Comparison(MoveComparisonStatus.Candidates, DateTime.UtcNow);
        var old = Comparison(MoveComparisonStatus.Candidates, DateTime.UtcNow.AddHours(-1));
        _db.MoveComparisons.AddRange(fresh, old);
        await _db.SaveChangesAsync();

        await _svc.PumpAllAsync();

        Assert.All((await RowAsync(fresh.Id)).Lines, l => Assert.Null(l.AnalysisJobId));   // wird vielleicht gerade angelegt
        var row = await RowAsync(old.Id);
        Assert.All(row.Lines, l => Assert.NotNull(l.AnalysisJobId));
        Assert.Null(row.Error);
        Assert.Equal(2, await _db.AnalysisJobs.CountAsync());
        Assert.All(await _db.AnalysisJobs.ToListAsync(), j => Assert.Equal(MoveComparisonService.CandidateLines, j.MultiPv));
    }

    [Fact]
    public async Task Open_WithoutJobs_ThatCannotBeQueued_FailsWithTheReason()
    {
        AddUser(6, engine: null);
        var c = Comparison(MoveComparisonStatus.Candidates, DateTime.UtcNow.AddHours(-1), userId: 6);
        _db.MoveComparisons.Add(c);
        await _db.SaveChangesAsync();

        await _svc.PumpAllAsync();
        Assert.Equal(MoveComparisonStatus.Candidates, (await RowAsync(c.Id)).Status);
        for (var i = 0; i < 20 && (await RowAsync(c.Id)).Status == MoveComparisonStatus.Candidates; i++)
        {
            await AgeAsync(c.Id);
            await _svc.PumpAllAsync();
        }

        var row = await RowAsync(c.Id);
        Assert.Equal(MoveComparisonStatus.Failed, row.Status);
        Assert.Contains("No background engine", row.Error);
        Assert.NotNull(row.FinishedAt);
        Assert.Empty(_db.AnalysisJobs);
    }

    [Fact]
    public async Task Create_CancelledBetweenTheJobs_LeavesNothingBehind()
    {
        using var cts = new CancellationTokenSource();
        _hook.Before = db =>
        {
            if (db.ChangeTracker.Entries<AnalysisJob>().Any(e => e.State == EntityState.Added)) cts.Cancel();   // während des ersten Auftrags
        };
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => _svc.CreateAsync(Owner,
            new CreateMoveComparisonRequest { Fen = START, Moves = ["e2e4", "d2d4", "c2c4"], Depth = 22 }, cts.Token));
        _db.ChangeTracker.Clear();
        Assert.Empty(await _db.MoveComparisons.ToListAsync());
        Assert.Empty(await _db.AnalysisJobs.ToListAsync());
    }

    [Fact]
    public async Task Create_DatabaseErrorOnAJob_LeavesNothingBehind()
    {
        var jobs = 0;
        _hook.Before = db =>
        {
            if (db.ChangeTracker.Entries<AnalysisJob>().Any(e => e.State == EntityState.Added) && ++jobs == 2)
                throw new DbUpdateException("save", new InvalidOperationException("Lock wait timeout"));
        };
        await Assert.ThrowsAsync<DbUpdateException>(() => _svc.CreateAsync(Owner,
            new CreateMoveComparisonRequest { Fen = START, Moves = ["e2e4", "d2d4"], Depth = 22 }));
        _db.ChangeTracker.Clear();
        Assert.Empty(await _db.MoveComparisons.ToListAsync());
        Assert.Empty(await _db.AnalysisJobs.ToListAsync());
    }

    [Fact]
    public async Task Replies_InterruptedWhileQueueing_AreQueuedLater()
    {
        static string Pv(int cp, string moves) => $"{{\"depth\":22,\"time\":1,\"nodes\":1,\"pvs\":[{{\"depth\":22,\"cp\":{cp},\"moves\":[{string.Join(',', moves.Split(' ').Select(m => $"\"{m}\""))}]}}]}}";
        var c = Comparison(MoveComparisonStatus.Candidates, DateTime.UtcNow);
        (c.Lines[0].State, c.Lines[0].ResultJson) = (MoveComparisonLineState.Done, Pv(40, "e7e5 g1f3"));
        (c.Lines[1].State, c.Lines[1].ResultJson) = (MoveComparisonLineState.Done, Pv(10, "g8f6 c2c4"));
        _db.MoveComparisons.Add(c);
        await _db.SaveChangesAsync();
        _hook.Before = db =>
        {
            if (db.ChangeTracker.Entries<AnalysisJob>().Any(e => e.State == EntityState.Added))
                throw new DbUpdateException("save", new InvalidOperationException("Lock wait timeout"));
        };
        await _svc.PumpAllAsync();
        var row = await RowAsync(c.Id);
        Assert.Equal(MoveComparisonStatus.Replies, row.Status);
        Assert.Contains(row.Lines, l => l.Kind == MoveComparisonLineKind.Reply && l.State == MoveComparisonLineState.Pending);

        _hook.Before = null;
        await AgeAsync(c.Id);
        await _svc.PumpAllAsync();
        row = await RowAsync(c.Id);
        Assert.All(row.Lines.Where(l => l.State == MoveComparisonLineState.Pending), l => Assert.NotNull(l.AnalysisJobId));
        Assert.Equal(1, (await _db.AnalysisJobs.SingleAsync()).MultiPv);
    }

    /// <summary>Ein Vergleich, der auf die Engine wartet: je Kandidat ein laufender Auftrag.</summary>
    private async Task<MoveComparison> RunningAsync()
    {
        var c = Comparison(MoveComparisonStatus.Candidates, DateTime.UtcNow);
        _db.MoveComparisons.Add(c);
        await _db.SaveChangesAsync();
        foreach (var line in c.Lines) line.AnalysisJobId = await JobAsync(line.Fen);
        await _db.SaveChangesAsync();
        return c;
    }

    private async Task<int> JobAsync(string fen)
    {
        var job = new AnalysisJob { UserId = Owner, Fen = fen, TargetDepth = 22, MultiPv = 1, Status = AnalysisJobStatus.Queued, CreatedAt = DateTime.UtcNow };
        _db.AnalysisJobs.Add(job);
        await _db.SaveChangesAsync();
        return job.Id;
    }

    [Fact]
    public async Task Pump_SingleFailuresWithGoodRunsInBetween_DoNotAddUp()
    {
        var c = await RunningAsync();
        for (var round = 0; round < 2 * MoveComparisonAttempts.MaxPump; round++)
        {
            // Ein fertiger Auftrag, dessen Ergebnis sich einmal nicht speichern lässt …
            var line = (await _db.MoveComparisons.Include(x => x.Lines).SingleAsync(x => x.Id == c.Id)).Lines.OrderBy(l => l.Ordinal).First();
            (line.State, line.AnalysisJobId) = (MoveComparisonLineState.Pending, await JobAsync(line.Fen));
            (await _db.AnalysisJobs.SingleAsync(j => j.Id == line.AnalysisJobId)).Status = AnalysisJobStatus.Failed;
            await _db.SaveChangesAsync();
            var failed = false;
            _hook.Before = db =>
            {
                if (failed || !db.ChangeTracker.Entries<AnalysisJob>().Any(e => e.State == EntityState.Deleted)) return;
                failed = true;
                throw new DbUpdateException("save", new InvalidOperationException("Lock wait timeout"));
            };
            await _svc.PumpAllAsync();
            Assert.True(failed);
            Assert.StartsWith("Attempt 1:", (await RowAsync(c.Id)).Error);

            // … und danach wieder gute Durchläufe.
            await AgeAsync(c.Id);
            await _svc.PumpAllAsync();
            var row = await RowAsync(c.Id);
            Assert.Equal((MoveComparisonStatus.Candidates, null), (row.Status, row.Error));
        }
    }

    [Fact]
    public async Task Pump_GoodRunWithoutProgress_ClearsTheNote_ButNotWhileALineHasNoJob()
    {
        var c = await RunningAsync();
        c.Error = "Attempt 4: DbUpdateException";
        await AgeAsync(c.Id);
        await _svc.PumpAllAsync();
        Assert.Null((await RowAsync(c.Id)).Error);

        // Kein Auftrag und die Frist zum Nachreihen noch nicht um: hier steht der nächste Anlauf erst bevor.
        c = await _db.MoveComparisons.Include(x => x.Lines).SingleAsync(x => x.Id == c.Id);
        (c.Error, c.UpdatedAt, c.Lines[0].AnalysisJobId) = ("Attempt 4: No background engine", DateTime.UtcNow, null);
        await _db.SaveChangesAsync();
        await _svc.PumpOneAsync(c.Id);
        Assert.Equal("Attempt 4: No background engine", (await RowAsync(c.Id)).Error);
    }

    [Fact]
    public async Task Pump_OneWhoseNoteCannotBeSaved_PausesToo()
    {
        var c = Comparison(MoveComparisonStatus.Replies, DateTime.UtcNow);
        foreach (var l in c.Lines) l.State = MoveComparisonLineState.Done;
        _db.MoveComparisons.Add(c);
        await _db.SaveChangesAsync();
        var tries = FailSaving<MoveComparison>(x => x.Id == c.Id);
        await _svc.PumpAllAsync();
        var perRun = tries();
        for (var i = 0; i < 10; i++) await _svc.PumpAllAsync();
        Assert.Equal(perRun, tries());
        Later(TimeSpan.FromMinutes(3));
        await _svc.PumpAllAsync();
        Assert.Equal(2 * perRun, tries());
        _hook.Before = null;
        Later(TimeSpan.FromMinutes(10));
        await _svc.PumpAllAsync();
        Assert.Equal(MoveComparisonStatus.Done, (await RowAsync(c.Id)).Status);
    }

    [Fact]
    public async Task Pump_OneThatKeepsFailing_DoesNotStopTheOthers_AndEndsWithTheReason()
    {
        MoveComparison Ready()
        {
            var c = Comparison(MoveComparisonStatus.Replies, DateTime.UtcNow);
            foreach (var l in c.Lines) l.State = MoveComparisonLineState.Done;
            return c;
        }
        var broken = Ready();
        var good = Ready();
        _db.MoveComparisons.Add(broken);
        await _db.SaveChangesAsync();
        _db.MoveComparisons.Add(good);
        await _db.SaveChangesAsync();
        _hook.Before = db =>
        {
            if (db.ChangeTracker.Entries<MoveComparison>().Any(e => e.Entity.Id == broken.Id && e.Entity.Status == MoveComparisonStatus.Done))
                throw new DbUpdateException("save", new InvalidOperationException("Data too long"));
        };

        await _svc.PumpAllAsync();
        Assert.Equal(MoveComparisonStatus.Done, (await RowAsync(good.Id)).Status);

        for (var i = 0; i < 20 && (await RowAsync(broken.Id)).Status == MoveComparisonStatus.Replies; i++)
        {
            await AgeAsync(broken.Id);
            await _svc.PumpAllAsync();
        }
        var row = await RowAsync(broken.Id);
        Assert.Equal(MoveComparisonStatus.Failed, row.Status);
        Assert.False(string.IsNullOrEmpty(row.Error));
    }
}
