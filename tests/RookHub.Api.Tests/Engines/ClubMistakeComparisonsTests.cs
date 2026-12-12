using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Accounts;
using RookHub.Api.Services.Engines;
using RookHub.Api.Services.League;
using RookHub.Api.Tests.Games;

namespace RookHub.Api.Tests.Engines;

/// <summary>Zugvergleiche zu den Fehlern einer Vereinspartie (0.908.0): anlegen beim endgültigen Ende der Hauptanalyse,
/// gedeckelt als Stapel-Hintergrundarbeit starten, nachtragen, lesen nur über die Partie, weg mit der Analyse.</summary>
public class ClubMistakeComparisonsTests : IDisposable
{
    private const int House = 5;
    private const int ClubGame = 990201;
    private readonly AppDbContext _db;
    private readonly AnalysisJobService _jobs;
    private readonly MoveComparisonService _svc;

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

    public ClubMistakeComparisonsTests()
    {
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        _jobs = new AnalysisJobService(_db, new FakeControl());
        _svc = new MoveComparisonService(_db, _jobs, new NoLlm(), new MoveComparisonExplainJobs(),
            new ServiceCollection().BuildServiceProvider().GetRequiredService<IServiceScopeFactory>(),
            NullLogger<MoveComparisonService>.Instance);
        var encryption = new EncryptionService(new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Encryption:Key"] = "TestEncryptionKey32CharsLong!!!!",
        }).Build());
        _db.AppUsers.Add(new AppUser { Id = House, Username = "house", PasswordHash = "x", IsAdmin = true });
        _db.LichessEngineCredentials.Add(new LichessEngineCredential
        {
            UserId = House, EncryptedToken = encryption.Encrypt("lip_tok"), BackgroundEngineIds = "eei_bg",
        });
        _db.LeagueClubs.Add(new LeagueClub { Id = 990301, Name = "SK A", TeamPrefix = "A", AnonName = "A" });
        _db.LeagueClubs.Add(new LeagueClub { Id = 990302, Name = "SK B", TeamPrefix = "B", AnonName = "B" });
        _db.LeagueClubGames.Add(new LeagueClubGame { Id = ClubGame, ClubId = 990301, Year = 2026, White = "W", Black = "S", Result = "1-0",
            Plies = 6, Pgn = "1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 1-0", MovesHash = "x" });
        _db.SaveChanges();
    }

    public void Dispose() => _db.Dispose();

    private ClubMistakeComparisons Club(int maxActive = 1, MoveComparisonService? svc = null) => new(_db, svc ?? _svc, NullLogger<ClubMistakeComparisons>.Instance,
        new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["ClubMistakeComparisons:MaxActive"] = maxActive.ToString(),
        }).Build());

    /// <summary>Die kleine Partie aus <see cref="GameMistakeSelectionTests"/> als Analyse (Kandidaten aus Sicht der Seite am Zug):
    /// Fehler bei Halbzug 2 (2.Qh5) und 5 (3…Nf6), 3.Bc4 hat einen unspielbaren „Bestzug".</summary>
    private async Task<GameAnalysis> AnalysisAsync(int id = 990101, string? engineId = null, GameAnalysisStatus status = GameAnalysisStatus.Done,
        DateTime? finished = null)
    {
        string Cand(string uci, int whiteCp, bool white) => $"[{{\"uci\":\"{uci}\",\"cp\":{(white ? whiteCp : -whiteCp)}}}]";
        var plies = GameMistakeSelectionTests.Plies();
        var positions = plies.Select(p => new GameAnalysisPosition
        {
            Ply = p.Ply, Fen = GameMistakeSelectionTests.Fens[p.Ply], GameMoveUci = GameMistakeSelectionTests.Ucis[p.Ply], Depth = 20,
            CandidatesJson = Cand(p.BestUci!, p.Cp!.Value, p.Ply % 2 == 0),
        }).ToList();
        positions.Add(new GameAnalysisPosition { Ply = 6, Fen = GameMistakeSelectionTests.Fens[6], GameMoveUci = "", Depth = 20,
            CandidatesJson = "[{\"uci\":\"h5f7\",\"mate\":1}]" });
        var a = new GameAnalysis
        {
            Id = id, UserId = House, Pgn = "", StartFen = "", Origin = GameAnalysisOrigin.Club, LeagueClubGameId = ClubGame,
            EngineId = engineId, Status = status, PlyCount = 6, White = "W", Black = "S", Positions = positions,
            FinishedAt = finished ?? DateTime.UtcNow,
        };
        _db.GameAnalyses.Add(a);
        await _db.SaveChangesAsync();
        return a;
    }

    [Fact]
    public async Task Enqueue_OneWaitingComparisonPerMistake_Depth30_German_Idempotent()
    {
        var a = await AnalysisAsync();
        Assert.Equal(2, await ClubMistakeComparisons.EnqueueAsync(_db, a));

        var rows = await _db.MoveComparisons.Include(c => c.Lines).OrderBy(c => c.Ply).ToListAsync();
        Assert.Equal([2, 5], rows.Select(r => r.Ply!.Value));
        Assert.All(rows, r =>
        {
            Assert.Equal(MoveComparisonStatus.Waiting, r.Status);
            Assert.Equal(30, r.Depth);
            Assert.Equal("de", r.Language);
            Assert.Equal(House, r.UserId);
            Assert.Equal(a.Id, r.GameAnalysisId);
        });
        Assert.Equal(["g1f3", "d1h5"], rows[0].Lines.OrderBy(l => l.Ordinal).Select(l => l.CandidateUci));   // [bester, Partiezug]
        Assert.Empty(_db.AnalysisJobs);   // noch kein Auftrag — die Pumpe startet gedeckelt
        Assert.NotNull(a.MistakeComparisonsAt);

        Assert.Equal(0, await ClubMistakeComparisons.EnqueueAsync(_db, a));
        a.MistakeComparisonsAt = null;   // auch ohne Marke: je Halbzug höchstens einer
        Assert.Equal(0, await ClubMistakeComparisons.EnqueueAsync(_db, a));
        Assert.Equal(2, await _db.MoveComparisons.CountAsync());
    }

    [Fact]
    public async Task Enqueue_NotForLc0_OrUnfinished()
    {
        var lc0 = await AnalysisAsync(990102, engineId: "eei_lc0");
        var running = await AnalysisAsync(990103, status: GameAnalysisStatus.Running);
        Assert.Equal(0, await ClubMistakeComparisons.EnqueueAsync(_db, lc0));
        Assert.Equal(0, await ClubMistakeComparisons.EnqueueAsync(_db, running));
        Assert.Empty(_db.MoveComparisons);
    }

    [Fact]
    public async Task Tick_BackfillsThenStartsAtMostMaxActive_AsBatchBackground_OutsideUserLimits()
    {
        await AnalysisAsync();   // fertig, aber nie eingereiht (Altbestand)
        await Club().TickAsync();

        var rows = await _db.MoveComparisons.OrderBy(c => c.Ply).ToListAsync();
        Assert.Equal(2, rows.Count);
        Assert.Equal(MoveComparisonStatus.Candidates, rows[0].Status);
        Assert.Equal(MoveComparisonStatus.Waiting, rows[1].Status);
        var jobs = await _db.AnalysisJobs.ToListAsync();
        Assert.Equal(2, jobs.Count);   // bester Zug + Partiezug
        Assert.All(jobs, j => { Assert.True(j.Background); Assert.True(j.Batch); Assert.Equal(30, j.TargetDepth); Assert.Equal(JobPriority.ClubNew, j.Priority); });

        // Für das Haus-Konto unsichtbar und ohne Wirkung auf seine Deckel.
        Assert.Empty(await _svc.ListAsync(House));
        Assert.Equal(0, (await _svc.StatusAsync(House)).OpenComparisons);
        Assert.Null(await _svc.GetAsync(House, rows[0].Id));
        Assert.False(await _svc.DeleteAsync(House, rows[0].Id));

        await Club().TickAsync();   // eins läuft schon — der zweite wartet
        Assert.Equal(MoveComparisonStatus.Waiting, (await _db.MoveComparisons.FindAsync(rows[1].Id))!.Status);
    }

    [Fact]
    public async Task Tick_RookHubGrossOnline_WithoutSummary_StaysBatchBackground()
    {
        // 1.148.0 (Umbau von 1.145.0): Nachträge/Massenläufe bleiben Stapel-Hintergrundarbeit, auch wenn „RookHub Gross" an ist.
        var svc = await GrossOnlineAsync();
        await AnalysisAsync();
        await Club(svc: svc).TickAsync();

        var jobs = await _db.AnalysisJobs.ToListAsync();
        Assert.Equal(2, jobs.Count);
        Assert.All(jobs, j =>
        {
            Assert.Equal("eei_bg", j.EngineId);
            Assert.True(j.Background);
            Assert.True(j.Batch);
        });
    }

    [Fact]
    public async Task Tick_RookHubGrossOnline_SummaryWaiting_RunsForegroundOnGross()
    {
        var svc = await GrossOnlineAsync();
        await AnalysisAsync();
        _db.ClubGameSummaries.Add(new ClubGameSummary { ClubGameId = ClubGame, Status = ClubGameSummaryStatus.Requested, RequestedAt = DateTime.UtcNow });
        await _db.SaveChangesAsync();
        await Club(svc: svc).TickAsync();

        var jobs = await _db.AnalysisJobs.ToListAsync();
        Assert.NotEmpty(jobs);
        Assert.All(jobs, j =>
        {
            Assert.Equal("rhe_gross0000001", j.EngineId);
            Assert.False(j.Background);
            Assert.False(j.Batch);
            Assert.Equal(JobPriority.Interactive, j.Priority);
            Assert.Equal(30, j.TargetDepth);
        });
    }

    [Fact]
    public async Task Tick_SummaryWaiting_GrossLiveBusy_FallsBackToBackground_NotBatch()
    {
        var tracker = new EngineActivityTracker();
        tracker.Begin(House, "rhe_gross0000001");   // Live-Analyse rechnet auf Gross
        var svc = await GrossOnlineAsync(tracker: tracker);
        await AnalysisAsync();
        _db.ClubGameSummaries.Add(new ClubGameSummary { ClubGameId = ClubGame, Status = ClubGameSummaryStatus.Requested, RequestedAt = DateTime.UtcNow });
        await _db.SaveChangesAsync();
        await Club(svc: svc).TickAsync();

        var jobs = await _db.AnalysisJobs.ToListAsync();
        Assert.NotEmpty(jobs);
        Assert.All(jobs, j => { Assert.Equal("eei_bg", j.EngineId); Assert.True(j.Background); Assert.False(j.Batch); Assert.Equal(JobPriority.Waiting, j.Priority); });
    }

    [Fact]
    public async Task Tick_SummaryWaiting_GrossQueueFull_FallsBackToBackground()
    {
        var svc = await GrossOnlineAsync(maxQueued: 2);
        for (var i = 0; i < 2; i++)
            _db.AnalysisJobs.Add(new AnalysisJob { UserId = House, Fen = GameMistakeSelectionTests.Fens[0], EngineId = "rhe_gross0000001",
                TargetDepth = 20, MultiPv = 1, Status = AnalysisJobStatus.Queued });
        await AnalysisAsync();
        _db.ClubGameSummaries.Add(new ClubGameSummary { ClubGameId = ClubGame, Status = ClubGameSummaryStatus.Requested, RequestedAt = DateTime.UtcNow });
        await _db.SaveChangesAsync();
        await Club(svc: svc).TickAsync();

        var created = await _db.AnalysisJobs.Where(j => j.Title == MoveComparisonService.JobTitle).ToListAsync();
        Assert.NotEmpty(created);
        Assert.All(created, j => Assert.Equal("eei_bg", j.EngineId));
    }

    [Theory]
    [InlineData(false, false, true)]   // selbst angelegt (keine Partie-Analyse)
    [InlineData(true, true, true)]     // Zusammenfassung wartet
    [InlineData(true, false, false)]   // Nachtrag / Massenlauf
    public void WantsForeground_OnlyWhenSomeoneWaits(bool fromAnalysis, bool wanted, bool expected)
        => Assert.Equal(expected, MoveComparisonEngine.WantsForeground(fromAnalysis, wanted));

    private async Task<MoveComparisonService> GrossOnlineAsync(EngineActivityTracker? tracker = null, int? maxQueued = null)
    {
        _db.ExternalEngineRegistrations.Add(new ExternalEngineRegistration
        {
            Id = "rhe_gross0000001", UserId = House, Name = MoveComparisonEngine.DefaultEngineName, ClientSecret = "s",
            ProviderSelector = "p", LastSeenAt = DateTime.UtcNow,
        });
        (await _db.LichessEngineCredentials.SingleAsync(c => c.UserId == House)).ShareAsHouseEngine = true;
        await _db.SaveChangesAsync();
        var cfg = new Dictionary<string, string?>();
        if (maxQueued is int m) cfg[MoveComparisonEngine.MaxQueuedKey] = m.ToString();
        return new MoveComparisonService(_db, _jobs, new NoLlm(), new MoveComparisonExplainJobs(),
            new ServiceCollection().BuildServiceProvider().GetRequiredService<IServiceScopeFactory>(),
            NullLogger<MoveComparisonService>.Instance, config: new ConfigurationBuilder().AddInMemoryCollection(cfg).Build(), tracker: tracker);
    }

    // ── Früher starten (1.148.0) ───────────────────────────────────────────────────────────────────────────

    /// <summary>Analyse im Stand „erster Durchgang fertig, Vertiefung läuft"; <paramref name="refined"/> = vertiefte Halbzüge.</summary>
    private async Task<GameAnalysis> RefiningAsync(params int[] refined)
    {
        var a = await AnalysisAsync();
        a.RefineDepth = 30;
        foreach (var p in a.Positions) p.Refined = refined.Contains(p.Ply);
        await _db.SaveChangesAsync();
        return a;
    }

    [Fact]
    public async Task EnqueueEarly_OnlyMistakesWhoseNeighbourhoodIsRefined_NotPlanned()
    {
        var a = await RefiningAsync(1, 2, 3);   // Fehler bei 2 steht fest, Fehler bei 5 noch nicht

        Assert.Equal(1, await ClubMistakeComparisons.EnqueueEarlyAsync(_db, a));
        var row = await _db.MoveComparisons.SingleAsync();
        Assert.Equal(2, row.Ply);
        Assert.Equal(MoveComparisonStatus.Waiting, row.Status);
        Assert.Null(a.MistakeComparisonsAt);   // die Liste gilt noch nicht als geplant — die Zusammenfassung wartet weiter

        Assert.Equal(0, await ClubMistakeComparisons.EnqueueEarlyAsync(_db, a));   // keine Doppelten
        Assert.Equal(1, await _db.MoveComparisons.CountAsync());
    }

    [Fact]
    public async Task EnqueueEarly_NotBeforeFirstPassOrAfterRefine()
    {
        var a = await RefiningAsync(1, 2, 3);
        a.RefinedAt = DateTime.UtcNow;   // Vertiefung fertig: das endgültige Anlegen ist zuständig
        Assert.Equal(0, await ClubMistakeComparisons.EnqueueEarlyAsync(_db, a));
        a.RefinedAt = null; a.Status = GameAnalysisStatus.Running;
        Assert.Equal(0, await ClubMistakeComparisons.EnqueueEarlyAsync(_db, a));
        Assert.Empty(_db.MoveComparisons);
    }

    [Fact]
    public async Task Enqueue_AfterEarly_AddsTheRest_KeepsEarly_NoDuplicates()
    {
        var a = await RefiningAsync(1, 2, 3);
        await ClubMistakeComparisons.EnqueueEarlyAsync(_db, a);
        var early = await _db.MoveComparisons.SingleAsync();
        foreach (var p in a.Positions) p.Refined = true;
        a.RefinedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync();

        Assert.Equal(1, await ClubMistakeComparisons.EnqueueAsync(_db, a, jobs: _jobs));
        var rows = await _db.MoveComparisons.OrderBy(c => c.Ply).ToListAsync();
        Assert.Equal([2, 5], rows.Select(r => r.Ply!.Value));
        Assert.Equal(early.Id, rows[0].Id);
        Assert.NotNull(a.MistakeComparisonsAt);
    }

    [Fact]
    public async Task Enqueue_DropsEarlyComparisonNoLongerSelected_WithItsJobs()
    {
        var a = await RefiningAsync(1, 2, 3);
        // Ein früh angelegter Vergleich zu einem Halbzug, der nach der ganzen Vertiefung kein Fehler mehr ist (Halbzug 1),
        // samt laufendem Auftrag.
        var job = new AnalysisJob { UserId = House, Fen = GameMistakeSelectionTests.Fens[1], EngineId = "eei_bg", TargetDepth = 30,
            MultiPv = 3, Status = AnalysisJobStatus.Running, Title = MoveComparisonService.JobTitle };
        _db.AnalysisJobs.Add(job);
        await _db.SaveChangesAsync();
        var stale = new MoveComparison { UserId = House, GameAnalysisId = a.Id, Ply = 1, Fen = GameMistakeSelectionTests.Fens[1], Depth = 30,
            Language = "de", Status = MoveComparisonStatus.Candidates, CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow };
        stale.Lines.Add(new MoveComparisonLine { Kind = MoveComparisonLineKind.Candidate, CandidateUci = "e7e5", Ordinal = 0, Fen = "x", AnalysisJobId = job.Id });
        stale.Lines.Add(new MoveComparisonLine { Kind = MoveComparisonLineKind.Candidate, CandidateUci = "c7c5", Ordinal = 1, Fen = "y" });
        _db.MoveComparisons.Add(stale);
        await _db.SaveChangesAsync();
        foreach (var p in a.Positions) p.Refined = true;
        a.RefinedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync();

        await ClubMistakeComparisons.EnqueueAsync(_db, a, jobs: _jobs);

        Assert.Equal([2, 5], (await _db.MoveComparisons.OrderBy(c => c.Ply).ToListAsync()).Select(r => r.Ply!.Value));
        Assert.False(await _db.AnalysisJobs.AnyAsync(j => j.Id == job.Id));   // kein verwaister Auftrag
        Assert.False(await _db.MoveComparisonLines.AnyAsync(l => l.MoveComparisonId == stale.Id));
    }

    [Fact]
    public void Settled_NeedsPlyAndNeighboursRefined()
    {
        var positions = Enumerable.Range(0, 7).Select(i => new GameAnalysisPosition { Ply = i, Refined = i is 1 or 2 or 3 }).ToList();
        Assert.True(ClubMistakeComparisons.Settled(positions, 2));
        Assert.False(ClubMistakeComparisons.Settled(positions, 3));   // 4 noch nicht vertieft
        Assert.False(ClubMistakeComparisons.Settled(positions.Where(p => p.Ply < 3).ToList(), 2));   // ohne Stellung danach
    }

    [Fact]
    public async Task Start_NewestFinishedAnalysisFirst()
    {
        var old = await AnalysisAsync(990104, finished: DateTime.UtcNow.AddDays(-3));
        var fresh = await AnalysisAsync(990105, finished: DateTime.UtcNow);
        await ClubMistakeComparisons.EnqueueAsync(_db, old);
        await ClubMistakeComparisons.EnqueueAsync(_db, fresh);
        await Club().TickAsync();
        var started = await _db.MoveComparisons.SingleAsync(c => c.Status == MoveComparisonStatus.Candidates);
        Assert.Equal(fresh.Id, started.GameAnalysisId);
        Assert.Equal(2, started.Ply);
    }

    [Fact]
    public async Task Start_SummaryRequested_GoesFirst_PastTheCap_NotAsBatch()
    {
        const int otherGame = 990202;
        _db.LeagueClubGames.Add(new LeagueClubGame { Id = otherGame, ClubId = 990301, Year = 2026, White = "W", Black = "S",
            Result = "1-0", Plies = 6, Pgn = "1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 1-0", MovesHash = "y" });
        await _db.SaveChangesAsync();
        var fresh = await AnalysisAsync(990106, finished: DateTime.UtcNow);
        var old = await AnalysisAsync(990107, finished: DateTime.UtcNow.AddDays(-3));
        old.LeagueClubGameId = otherGame;
        await _db.SaveChangesAsync();
        await ClubMistakeComparisons.EnqueueAsync(_db, fresh);
        await ClubMistakeComparisons.EnqueueAsync(_db, old);

        await Club().TickAsync();   // ohne Zusammenfassung: die jüngste Analyse, als Stapel
        Assert.Equal(fresh.Id, (await _db.MoveComparisons.SingleAsync(c => c.Status == MoveComparisonStatus.Candidates)).GameAnalysisId);

        _db.ClubGameSummaries.Add(new ClubGameSummary { ClubGameId = otherGame, Status = ClubGameSummaryStatus.Requested, RequestedAt = DateTime.UtcNow });
        await _db.SaveChangesAsync();
        await Club().TickAsync();   // Deckel voll — die angeforderte Partie startet trotzdem, alle ihre Fehler

        var urgent = await _db.MoveComparisons.Where(c => c.GameAnalysisId == old.Id).ToListAsync();
        Assert.All(urgent, c => Assert.Equal(MoveComparisonStatus.Candidates, c.Status));
        var urgentJobs = await _db.MoveComparisonLines.Where(l => l.Comparison!.GameAnalysisId == old.Id && l.AnalysisJobId != null)
            .Select(l => l.AnalysisJobId!.Value).ToListAsync();
        Assert.NotEmpty(urgentJobs);
        Assert.All(await _db.AnalysisJobs.Where(j => urgentJobs.Contains(j.Id)).ToListAsync(), j => { Assert.True(j.Background); Assert.False(j.Batch); Assert.Equal(JobPriority.Waiting, j.Priority); });
        Assert.Equal(MoveComparisonStatus.Waiting, (await _db.MoveComparisons.SingleAsync(c => c.GameAnalysisId == fresh.Id && c.Ply == 5)).Status);
    }

    [Fact]
    public async Task DeleteForAnalysis_RemovesRowsAndJobs_ResetsMarker()
    {
        var a = await AnalysisAsync();
        await ClubMistakeComparisons.EnqueueAsync(_db, a);
        await Club().TickAsync();
        Assert.NotEmpty(_db.AnalysisJobs);

        Assert.Equal(2, await ClubMistakeComparisons.DeleteForAnalysisAsync(_db, _jobs, a));
        await _db.SaveChangesAsync();
        Assert.Empty(_db.MoveComparisons);
        Assert.Empty(_db.MoveComparisonLines);
        Assert.Empty(_db.AnalysisJobs);
        Assert.Null(a.MistakeComparisonsAt);
    }

    [Fact]
    public async Task Read_OnlyThroughTheClubOfTheGame()
    {
        var a = await AnalysisAsync();
        await ClubMistakeComparisons.EnqueueAsync(_db, a);
        var reader = new ClubGameComparisons(_db, _svc);
        var own = await _db.LeagueClubs.FindAsync(990301);
        var other = await _db.LeagueClubs.FindAsync(990302);

        var list = await reader.ForGameAsync(own!, ClubGame);
        Assert.NotNull(list);
        Assert.Equal([2, 5], list!.Select(x => x.Ply));
        Assert.Equal("d1h5", list[0].PlayedUci);
        Assert.Equal("g1f3", list[0].AnalysisBestUci);
        Assert.Equal("waiting", list[0].Comparison.Status);
        Assert.NotNull(await reader.GetAsync(own!, ClubGame, list[0].Comparison.Id));

        Assert.Null(await reader.ForGameAsync(other!, ClubGame));
        Assert.Null(await reader.GetAsync(other!, ClubGame, list[0].Comparison.Id));
        Assert.Null(await reader.ForGameAsync(own!, 424242));
    }

    // ── Antwort nach dem besten Zug: noch derselbe Zug? (Befund Partie 236) ──────────────────────────

    [Theory]
    // Nach dem schwächeren Zug schlägt Nxd7 einen Läufer, nach dem besten steht d7 leer → verworfen.
    [InlineData("4k3/3b4/8/4N3/8/8/8/4K3 w - - 0 1", "4k3/8/8/4N3/8/8/8/4K3 w - - 0 1", "e5d7", false)]
    // Ein stiller Zug bleibt still → gilt.
    [InlineData("4k3/8/8/4N3/8/8/8/4K3 w - - 0 1", "4k3/8/8/4N3/8/8/8/4K3 w - - 0 1", "e5f7", true)]
    // Still dort, schlägt hier → gilt (genau das kann der Grund sein).
    [InlineData("4k3/8/8/4N3/8/8/8/4K3 w - - 0 1", "4k3/3b4/8/4N3/8/8/8/4K3 w - - 0 1", "e5d7", true)]
    // Andere Figur auf dem Startfeld → verworfen.
    [InlineData("4k3/8/8/4N3/8/8/8/4K3 w - - 0 1", "4k3/8/8/4B3/8/8/8/4K3 w - - 0 1", "e5d6", false)]
    // En passant schlägt auch ohne Figur auf dem Zielfeld.
    [InlineData("4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1", "4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1", "e5d6", true)]
    public void ReplyTransfers_Rule(string weakFen, string bestFen, string uci, bool expected)
        => Assert.Equal(expected, MoveComparisonBoard.ReplyTransfers(weakFen, bestFen, uci));
}
