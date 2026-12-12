using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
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

/// <summary>Zugvergleiche rechnen immer auf „RookHub Gross" als normaler Auftrag (1.145.0, Wunsch 2026-12-12: „mach zugvergleich
/// immer auf rookhub groß (nicht hintergrund)"); ist die Maschine aus, wie bisher auf den Hintergrund-Engines.</summary>
public class MoveComparisonEngineTests : IDisposable
{
    private const string START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
    private const int House = 5;
    private const string Gross = "rhe_gross0000001";
    private const string GrossBg = "rhe_grossbg00001";

    private readonly AppDbContext _db;
    private readonly EncryptionService _encryption;
    private readonly AnalysisJobService _jobs;

    private sealed class FakeControl : IAnalysisJobControl
    {
        public List<string> Preempted { get; } = new();
        public void Interrupt(int jobId) { }
        public void PreemptBackground(string engineId) => Preempted.Add(engineId);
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

    public MoveComparisonEngineTests()
    {
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        _encryption = new EncryptionService(new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Encryption:Key"] = "TestEncryptionKey32CharsLong!!!!",
        }).Build());
        _jobs = new AnalysisJobService(_db, new FakeControl());
        _db.AppUsers.Add(new AppUser { Id = House, Username = "haus", PasswordHash = "x", IsAdmin = true });
        _db.LichessEngineCredentials.Add(new LichessEngineCredential
        {
            UserId = House, EncryptedToken = "", BackgroundEngineIds = GrossBg, ShareAsHouseEngine = true,
        });
        _db.SaveChanges();
    }

    public void Dispose() => _db.Dispose();

    private MoveComparisonService Svc(string? engineName = null, bool withConfig = true) => new(_db, _jobs, new NoLlm(),
        new MoveComparisonExplainJobs(), new ServiceCollection().BuildServiceProvider().GetRequiredService<IServiceScopeFactory>(),
        NullLogger<MoveComparisonService>.Instance,
        config: withConfig
            ? new ConfigurationBuilder().AddInMemoryCollection(engineName is null ? [] : new Dictionary<string, string?>
            {
                [MoveComparisonEngine.ConfigKey] = engineName,
            }).Build()
            : null);

    private void Register(string id, string name, int owner, DateTime? lastSeen)
    {
        _db.ExternalEngineRegistrations.Add(new ExternalEngineRegistration
        {
            Id = id, UserId = owner, Name = name, ClientSecret = "s", ProviderSelector = id, LastSeenAt = lastSeen,
        });
        _db.SaveChanges();
    }

    private void RegisterHouseEngines(DateTime? grossSeen)
    {
        Register(Gross, MoveComparisonEngine.DefaultEngineName, House, grossSeen);
        Register(GrossBg, "RookHub Gross Hintergrund", House, DateTime.UtcNow);
    }

    private Task CompareAsync(MoveComparisonService svc, int user)
        => svc.CreateAsync(user, new CreateMoveComparisonRequest { Fen = START, Moves = ["e2e4", "d2d4"], Depth = 22, Lang = "de" });

    [Fact]
    public async Task Create_GrossOnline_AllJobsForegroundOnGross_Interactive()
    {
        RegisterHouseEngines(DateTime.UtcNow);
        await CompareAsync(Svc(), House);

        var jobs = await _db.AnalysisJobs.AsNoTracking().ToListAsync();
        Assert.Equal(2, jobs.Count);
        Assert.All(jobs, j =>
        {
            Assert.Equal(Gross, j.EngineId);
            Assert.False(j.Background);
            Assert.False(j.Batch);
            Assert.Equal(JobPriority.Interactive, j.Priority);
            Assert.Equal(MoveComparisonService.JobTitle, j.Title);
            Assert.Null(j.EngineOwnerUserId);   // eigene Maschine
        });
    }

    [Fact]
    public async Task Create_OtherUser_UsesSharedHouseGross_WithHouseAsEngineOwner()
    {
        RegisterHouseEngines(DateTime.UtcNow);
        _db.AppUsers.Add(new AppUser { Id = 9, Username = "gast", PasswordHash = "x" });
        await _db.SaveChangesAsync();

        await CompareAsync(Svc(), 9);

        var jobs = await _db.AnalysisJobs.AsNoTracking().ToListAsync();
        Assert.Equal(2, jobs.Count);
        Assert.All(jobs, j =>
        {
            Assert.Equal(9, j.UserId);
            Assert.Equal(Gross, j.EngineId);
            Assert.Equal(House, j.EngineOwnerUserId);
            Assert.False(j.Background);
        });
    }

    [Fact]
    public async Task Create_GrossOffline_FallsBackToBackgroundEngines()
    {
        RegisterHouseEngines(DateTime.UtcNow - EngineBrokerOffline - TimeSpan.FromMinutes(1));
        await CompareAsync(Svc(), House);

        Assert.All(await _db.AnalysisJobs.AsNoTracking().ToListAsync(), j => Assert.Equal(GrossBg, j.EngineId));
    }

    private static TimeSpan EngineBrokerOffline => RookHub.Api.Services.EngineBroker.EngineAvailability.OfflineAfter;

    [Fact]
    public async Task Create_HouseEngineNotShared_OtherUserKeepsOldRouting()
    {
        RegisterHouseEngines(DateTime.UtcNow);
        _db.AppUsers.Add(new AppUser { Id = 9, Username = "eigen", PasswordHash = "x" });
        _db.LichessEngineCredentials.Add(new LichessEngineCredential { UserId = 9, EncryptedToken = "", BackgroundEngineIds = "rhe_own000000001" });
        (await _db.LichessEngineCredentials.SingleAsync(c => c.UserId == House)).ShareAsHouseEngine = false;
        await _db.SaveChangesAsync();

        await CompareAsync(Svc(), 9);

        Assert.All(await _db.AnalysisJobs.AsNoTracking().ToListAsync(), j => Assert.Equal("rhe_own000000001", j.EngineId));
    }

    [Theory]
    [InlineData(" ")]           // abgeschaltet
    [InlineData("Gibt es nicht")]
    public async Task Create_NameEmptyOrUnknown_KeepsBackgroundRouting(string name)
    {
        RegisterHouseEngines(DateTime.UtcNow);
        await CompareAsync(Svc(name), House);

        Assert.All(await _db.AnalysisJobs.AsNoTracking().ToListAsync(), j => Assert.Equal(GrossBg, j.EngineId));
    }

    [Fact]
    public async Task Create_ConfiguredName_PicksThatEngine()
    {
        RegisterHouseEngines(DateTime.UtcNow);
        Register("rhe_pc0000000001", "RookHub PC", House, DateTime.UtcNow);
        await CompareAsync(Svc("RookHub PC"), House);

        Assert.All(await _db.AnalysisJobs.AsNoTracking().ToListAsync(), j => Assert.Equal("rhe_pc0000000001", j.EngineId));
    }

    [Fact]
    public void NameFrom_DefaultIsRookHubGross()
    {
        Assert.Equal("RookHub Gross", MoveComparisonEngine.NameFrom(new ConfigurationBuilder().Build()));
        Assert.Null(MoveComparisonEngine.NameFrom(new ConfigurationBuilder().AddInMemoryCollection(
            new Dictionary<string, string?> { [MoveComparisonEngine.ConfigKey] = "" }).Build()));
    }
}
