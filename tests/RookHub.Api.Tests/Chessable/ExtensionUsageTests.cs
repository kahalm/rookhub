using System.Security.Claims;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Abstractions;
using Microsoft.AspNetCore.Mvc.Controllers;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Controllers.Chessable;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Chessable;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Filters;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Accounts;
using RookHub.Api.Services.Chessable;
using RookHub.Api.Services.Courses;
using RookHub.Api.Services.Repertoires;
using RookHub.Api.Services.Social;

namespace RookHub.Api.Tests.Chessable;

/// <summary>RepCheck-Nutzungstrichter + Abschiedsseite (1.181.0).</summary>
public class ExtensionUsageTests : IDisposable
{
    private readonly AppDbContext _db;
    private readonly ApiTokenService _tokens;
    private static readonly DateTime T0 = new(2026, 12, 1, 10, 0, 0, DateTimeKind.Utc);
    private const string Install = "0b9c3f7e-1d2a-4c5b-9e8f-112233445566";

    public ExtensionUsageTests()
    {
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        _tokens = new ApiTokenService(_db, NullLogger<ApiTokenService>.Instance);
        ExtensionUsage.ResetDayCache();
    }

    public void Dispose() => _db.Dispose();

    private async Task<AppUser> UserAsync(string name, bool guest = false)
    {
        var u = new AppUser { Username = name, PasswordHash = "h", IsGuest = guest };
        _db.AppUsers.Add(u);
        await _db.SaveChangesAsync();
        return u;
    }

    private GuestAccountService Guests()
    {
        var repertoires = TestServices.Repertoire(_db);
        var encryption = new EncryptionService(new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["Encryption:Key"] = "TestEncryptionKey32CharsLong!!!!" }).Build());
        var proxy = new ChessableProxyService(new HttpClient(new Unreachable()) { BaseAddress = new Uri("http://pc:8080") });
        var queue = new NoOpBackgroundTaskQueue();
        var chessable = new ChessableImportService(_db, encryption, proxy, repertoires, new PgnImportService(_db), queue,
            new NotificationService(_db), new ChessableBearerBreaker(_db, queue, NullLogger<ChessableBearerBreaker>.Instance),
            new ChessableRateLimiter(_db, new ConfigurationBuilder().Build()), NullLogger<ChessableImportService>.Instance);
        var external = new ExternalCourseImportService(_db, repertoires, new PgnImportService(_db));
        return new GuestAccountService(_db, _tokens, chessable, external, repertoires, NullLogger<GuestAccountService>.Instance);
    }

    private sealed class Unreachable : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
            => throw new HttpRequestException("Connection refused");
    }

    [Fact]
    public async Task TokenCreate_RepCheckName_MarksConnectedOnceWithBrowser_OtherTokensIgnored()
    {
        var u = await UserAsync("a");
        var other = await UserAsync("b");
        await _tokens.CreateAsync(u.Id, "RepCheck (Firefox)", "extension", null);
        var first = (await _db.ExtensionMilestones.SingleAsync(m => m.UserId == u.Id)).ConnectedAt;
        await _tokens.CreateAsync(u.Id, "RepCheck (Chrome)", "extension", null);
        await _tokens.CreateAsync(other.Id, "Mein Skript", "extension", null);

        var m = await _db.ExtensionMilestones.SingleAsync();
        Assert.Equal(u.Id, m.UserId);
        Assert.Equal(first, m.ConnectedAt);
        Assert.Equal("firefox", m.Browser);
    }

    [Theory]
    [InlineData("RepCheck (Chrome)", "chrome")]
    [InlineData("RepCheck-Gast (Firefox)", "firefox")]
    [InlineData("RepCheck (Edge)", "edge")]
    [InlineData("RepCheck (Opera)", "other")]
    [InlineData("RepCheck", null)]
    public void Browser_FromTokenName(string name, string? expected)
        => Assert.Equal(expected, ExtensionUsage.NormalizeBrowser(ExtensionUsage.BrowserPart(name)));

    [Fact]
    public async Task Record_OneDayRowPerDay_FirstTimestampWins()
    {
        var u = await UserAsync("a");
        await ExtensionUsage.RecordAsync(_db, u.Id, ExtensionMilestoneKind.AnalyzeAttempt, T0);
        await ExtensionUsage.RecordAsync(_db, u.Id, null, T0.AddHours(2));
        await ExtensionUsage.RecordAsync(_db, u.Id, ExtensionMilestoneKind.Analyze, T0.AddHours(3));
        await ExtensionUsage.RecordAsync(_db, u.Id, ExtensionMilestoneKind.Analyze, T0.AddDays(1));
        ExtensionUsage.ResetDayCache();
        await ExtensionUsage.RecordAsync(_db, u.Id, null, T0.AddHours(5)); // Neustart: Tag schon in der DB

        Assert.Equal(2, await _db.ExtensionActivityDays.CountAsync(d => d.UserId == u.Id));
        var m = await _db.ExtensionMilestones.SingleAsync();
        Assert.Equal(T0, m.ConnectedAt);
        Assert.Equal(T0, m.AnalyzeAttemptAt);
        Assert.Equal(T0.AddHours(3), m.AnalyzeAt);
        Assert.Null(m.SavedGameAt);
    }

    [Fact]
    public void Filter_KindFor_LiteralMapping()
    {
        var none = new Dictionary<string, object?>();
        Assert.Equal(ExtensionMilestoneKind.AnalyzeAttempt, ExtensionUsageFilter.KindFor("AnalyzeGame", none,
            new OkObjectResult(new AnalyzeGameResponseDto { Code = AnalyzeGameResponseDto.CodeNoRepertoire })));
        Assert.Equal(ExtensionMilestoneKind.Analyze, ExtensionUsageFilter.KindFor("AnalyzeGame", none,
            new OkObjectResult(new AnalyzeGameResponseDto())));
        Assert.Equal(ExtensionMilestoneKind.Marked, ExtensionUsageFilter.KindFor("SetUseForExtension",
            new Dictionary<string, object?> { ["dto"] = new ExtensionUseForExtensionInputDto { UseForExtension = true } }, null));
        Assert.Null(ExtensionUsageFilter.KindFor("SetUseForExtension",
            new Dictionary<string, object?> { ["dto"] = new ExtensionUseForExtensionInputDto { UseForExtension = false } }, null));
        Assert.Equal(ExtensionMilestoneKind.CourseImport, ExtensionUsageFilter.KindFor("ImportExternalCourse", none, null));
        Assert.Equal(ExtensionMilestoneKind.CourseImport, ExtensionUsageFilter.KindFor("ChessableIngestLive", none, null));
        Assert.Equal(ExtensionMilestoneKind.SavedGame, ExtensionUsageFilter.KindFor("SaveGame", none, null));
        Assert.Equal(ExtensionMilestoneKind.Training, ExtensionUsageFilter.KindFor("RecordTrainingActivity", none, null));
        Assert.Null(ExtensionUsageFilter.KindFor("GetRepertoires", none, null));
    }

    private async Task RunFilterAsync(int userId, bool tokenScope, IActionResult result, string action = "SaveGame")
    {
        var claims = new List<Claim> { new(ClaimTypes.NameIdentifier, userId.ToString()) };
        if (tokenScope) claims.Add(new Claim("scope", "extension"));
        var http = new DefaultHttpContext { User = new ClaimsPrincipal(new ClaimsIdentity(claims, "t")) };
        var actx = new ActionContext(http, new RouteData(), new ControllerActionDescriptor { ActionName = action });
        var executing = new ActionExecutingContext(actx, new List<IFilterMetadata>(), new Dictionary<string, object?>(), new object());
        var filter = new ExtensionUsageFilter(_db, NullLogger<ExtensionUsageFilter>.Instance);
        await filter.OnActionExecutionAsync(executing, () =>
            Task.FromResult(new ActionExecutedContext(actx, new List<IFilterMetadata>(), new object()) { Result = result }));
    }

    [Fact]
    public async Task Filter_RecordsOnlyTokenCallsWith2xx()
    {
        var u = await UserAsync("a");
        await RunFilterAsync(u.Id, tokenScope: false, new OkResult());          // Web-App (JWT): zählt nicht
        await RunFilterAsync(u.Id, tokenScope: true, new BadRequestResult());   // Fehler: zählt nicht
        Assert.Empty(await _db.ExtensionMilestones.ToListAsync());

        await RunFilterAsync(u.Id, tokenScope: true, new OkObjectResult(new { }));
        var m = await _db.ExtensionMilestones.SingleAsync();
        Assert.NotNull(m.SavedGameAt);
        Assert.Single(await _db.ExtensionActivityDays.ToListAsync());
    }

    [Fact]
    public async Task Guest_WithInstallId_LinksInstall_Merge_KeepsEarlierAndMovesDays()
    {
        var guests = Guests();
        var guest = await guests.CreateAsync("firefox", default, Install);
        var guestId = (await _db.AppUsers.SingleAsync(x => x.Username == guest.Username)).Id;
        Assert.Equal(guestId, (await _db.ExtensionInstalls.SingleAsync()).UserId);
        await ExtensionUsage.RecordAsync(_db, guestId, ExtensionMilestoneKind.Analyze, T0);
        await ExtensionUsage.RecordAsync(_db, guestId, null, T0.AddDays(2));

        var real = await UserAsync("echt");
        await ExtensionUsage.RecordAsync(_db, real.Id, ExtensionMilestoneKind.Analyze, T0.AddDays(5));
        await ExtensionUsage.RecordAsync(_db, real.Id, ExtensionMilestoneKind.SavedGame, T0.AddDays(5));

        await guests.MergeAsync(real.Id, guest.Token);

        Assert.Null(await _db.ExtensionMilestones.FirstOrDefaultAsync(m => m.UserId == guestId));
        var m = await _db.ExtensionMilestones.SingleAsync(x => x.UserId == real.Id);
        Assert.Equal(T0, m.AnalyzeAt);                 // früherer Zeitpunkt des Gasts gewinnt
        Assert.Equal(T0.AddDays(5), m.SavedGameAt);
        Assert.Equal("firefox", m.Browser);
        Assert.Equal(3, await _db.ExtensionActivityDays.CountAsync(d => d.UserId == real.Id));
        Assert.Equal(real.Id, (await _db.ExtensionInstalls.SingleAsync()).UserId);
    }

    [Fact]
    public async Task RegisterInstall_InvalidId_Rejected_ValidId_Rehangs()
    {
        var a = await UserAsync("a");
        var b = await UserAsync("b");
        Assert.False(await ExtensionUsage.RegisterInstallAsync(_db, a.Id, "nicht-uuid", "1.0", "chrome", T0));
        Assert.True(await ExtensionUsage.RegisterInstallAsync(_db, a.Id, Install.ToUpperInvariant(), "1.86.0", "Chrome", T0));
        Assert.True(await ExtensionUsage.RegisterInstallAsync(_db, b.Id, Install, "1.86.1", null, T0.AddDays(1)));
        var row = await _db.ExtensionInstalls.SingleAsync();
        Assert.Equal(Install, row.InstallId);
        Assert.Equal(b.Id, row.UserId);
        Assert.Equal("1.86.1", row.Version);
        Assert.Equal("chrome", row.Browser);
        Assert.Equal(T0, row.FirstSeenAt);
    }

    [Fact]
    public async Task Uninstall_VisitThenReason_OneRow_SanitizedAndMarksInstall()
    {
        var a = await UserAsync("a");
        await ExtensionUsage.RegisterInstallAsync(_db, a.Id, Install, "1.86.0", "chrome", T0);
        var controller = new RepCheckFarewellController(_db);

        Assert.IsType<NoContentResult>(await controller.Uninstall(new RepCheckUninstallInputDto
            { InstallId = Install, Version = "1.86.0", Browser = "chrome", Lang = "de" }, default));
        Assert.IsType<NoContentResult>(await controller.Uninstall(new RepCheckUninstallInputDto
            { InstallId = Install, Reason = "NO_REPERTOIRE", Text = new string('x', 700), Lang = "<script>" }, default));
        await controller.Uninstall(new RepCheckUninstallInputDto { Reason = "frei erfunden", Text = "  " }, default);

        var rows = await _db.ExtensionUninstallFeedbacks.OrderBy(f => f.Id).ToListAsync();
        Assert.Equal(2, rows.Count);
        Assert.Equal("no_repertoire", rows[0].Reason);
        Assert.Equal(ExtensionUsage.MaxFeedbackText, rows[0].Text!.Length);
        Assert.Equal("de", rows[0].Lang);
        Assert.Equal("1.86.0", rows[0].Version);
        Assert.Null(rows[1].Reason);
        Assert.Null(rows[1].Text);
        Assert.NotNull((await _db.ExtensionInstalls.SingleAsync()).UninstalledAt);
    }

    /// <summary>Dev 25.12.2026: zwei gleichzeitige Meldungen derselben Installation → 500 „Duplicate entry … IX_ExtensionInstalls_InstallId“.</summary>
    [Fact]
    public async Task Uninstall_ParallelInsertOfSameInstall_RetriesAndKeepsFeedback()
    {
        var dbName = Guid.NewGuid().ToString();
        AppDbContext NewDb(params Microsoft.EntityFrameworkCore.Diagnostics.IInterceptor[] interceptors) => new(
            new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(dbName).AddInterceptors(interceptors).Options);
        var parallel = new BeforeSaveInterceptor(
            db => db.ChangeTracker.Entries<ExtensionInstall>().Any(e => e.State == EntityState.Added),
            async () =>
            {
                await using var other = NewDb();
                await ExtensionUsage.RecordUninstallAsync(other, new RepCheckUninstallInputDto { InstallId = Install, Version = "1.86.0" }, T0);
                throw new DbUpdateException("save failed", new InvalidOperationException("Duplicate entry for key 'IX_ExtensionInstalls_InstallId'"));
            });

        await using (var db = NewDb(parallel))
            await ExtensionUsage.RecordUninstallAsync(db, new RepCheckUninstallInputDto { InstallId = Install, Reason = "bug", Text = "ging nicht" }, T0.AddSeconds(1));

        await using var check = NewDb();
        Assert.Equal(T0, (await check.ExtensionInstalls.SingleAsync()).UninstalledAt);
        var row = await check.ExtensionUninstallFeedbacks.SingleAsync();
        Assert.Equal(("bug", "ging nicht", "1.86.0"), (row.Reason, row.Text, row.Version));
    }

    [Fact]
    public async Task Funnel_CohortStagesDerivedValuesFiltersAndReasons()
    {
        var acc = await UserAsync("konto");
        var guest = await UserAsync("gast", guest: true);
        var old = await UserAsync("alt");
        _db.ExtensionMilestones.AddRange(
            new ExtensionMilestone { UserId = acc.Id, ConnectedAt = T0, Browser = "chrome", AnalyzeAt = T0.AddHours(1), AnalyzeAttemptAt = T0.AddHours(1) },
            new ExtensionMilestone { UserId = guest.Id, ConnectedAt = T0.AddDays(1), Browser = "firefox" },
            new ExtensionMilestone { UserId = old.Id, ConnectedAt = T0.AddDays(-200), Browser = "chrome" });
        // Abgeleitet: Repertoire markiert (vor der Verbindung angelegt → Verbindungszeitpunkt), Plattform-Partie, Trainingszeit.
        _db.Repertoires.Add(new Repertoire { UserId = acc.Id, Name = "R", UseForExtension = true, CreatedAt = T0.AddDays(-3) });
        _db.SavedGames.Add(new SavedGame { UserId = acc.Id, Source = "lichess", Pgn = "*", CreatedAt = T0.AddDays(8) });
        _db.ChessableActivities.Add(new ChessableActivity { UserId = guest.Id, AttemptedAt = T0.AddDays(1).AddHours(1) });
        _db.ExtensionActivityDays.Add(new ExtensionActivityDay { UserId = acc.Id, Day = DateOnly.FromDateTime(T0) });
        _db.ExtensionInstalls.Add(new ExtensionInstall { InstallId = Install, UserId = guest.Id, UninstalledAt = T0.AddDays(3) });
        _db.ExtensionUninstallFeedbacks.AddRange(
            new ExtensionUninstallFeedback { InstallId = Install, Reason = "bug", Text = "ging nicht", CreatedAt = T0.AddDays(3), Browser = "firefox" },
            new ExtensionUninstallFeedback { Reason = "bug", CreatedAt = T0.AddDays(4), Browser = "chrome" },
            new ExtensionUninstallFeedback { CreatedAt = T0.AddDays(4) });
        await _db.SaveChangesAsync();

        var sut = new RepCheckFunnelService(_db);
        var from = DateOnly.FromDateTime(T0.AddDays(-10));
        var to = DateOnly.FromDateTime(T0.AddDays(20));
        var all = await sut.GetAsync(from, to, "all", "all", T0.AddDays(20));

        int Stage(RepCheckFunnelDto d, string key) => d.Stages.Single(s => s.Key == key).Count;
        Assert.Equal(RepCheckFunnelService.StageKeys, all.Stages.Select(s => s.Key));
        Assert.Equal(2, all.Total);                       // „alt“ liegt vor dem Zeitraum
        Assert.Equal(1, Stage(all, "marked"));
        Assert.Equal(1, Stage(all, "analyze"));
        Assert.Equal(1, Stage(all, "savedGame"));
        Assert.Equal(1, Stage(all, "training"));
        Assert.Equal(1, Stage(all, "active7"));          // Partie am Tag 8 = Aktivität
        Assert.Equal(0, Stage(all, "active30"));
        Assert.Equal(1, Stage(all, "uninstalled"));
        var konto = all.Users.Single(u => u.UserId == acc.Id);
        Assert.Equal(T0, konto.MarkedAt);
        Assert.Equal(2, konto.ActiveDays);
        Assert.Equal(2, all.Reasons.Single(r => r.Reason == "bug").Count);
        Assert.Equal(2, all.Feedback.Count);             // der reine Besuch ohne Grund/Text fehlt in der Liste
        Assert.True(all.Feedback.Single(f => f.Text == "ging nicht").Linked);

        var guestsOnly = await sut.GetAsync(from, to, "guest", "all", T0.AddDays(20));
        Assert.Equal(guest.Id, Assert.Single(guestsOnly.Users).UserId);
        var chrome = await sut.GetAsync(from, to, "all", "chrome", T0.AddDays(20));
        Assert.Equal(acc.Id, Assert.Single(chrome.Users).UserId);
        Assert.Single(chrome.Feedback);
    }

    [Fact]
    public async Task Prune_RemovesOldDaysFeedbackAndUnlinkedInstalls()
    {
        var a = await UserAsync("a");
        var now = T0.AddDays(500);
        _db.ExtensionActivityDays.AddRange(new ExtensionActivityDay { UserId = a.Id, Day = DateOnly.FromDateTime(T0) },
            new ExtensionActivityDay { UserId = a.Id, Day = DateOnly.FromDateTime(now) });
        _db.ExtensionUninstallFeedbacks.AddRange(new ExtensionUninstallFeedback { CreatedAt = T0, UpdatedAt = T0 },
            new ExtensionUninstallFeedback { CreatedAt = now, UpdatedAt = now });
        _db.ExtensionInstalls.AddRange(new ExtensionInstall { InstallId = "x1", LastSeenAt = T0 },
            new ExtensionInstall { InstallId = "x2", LastSeenAt = T0, UserId = a.Id });
        await _db.SaveChangesAsync();

        Assert.Equal(3, await ExtensionUsage.PruneAsync(_db, now));
        Assert.Single(await _db.ExtensionActivityDays.ToListAsync());
        Assert.Single(await _db.ExtensionUninstallFeedbacks.ToListAsync());
        Assert.Equal("x2", (await _db.ExtensionInstalls.SingleAsync()).InstallId);
    }

    /// <summary>Höchstzahl je Tabelle: die ältesten gehen, Installationen mit Konto bleiben.</summary>
    [Fact]
    public async Task Prune_KeepsAtMostTheCap_OldestFirst()
    {
        var a = await UserAsync("a");
        var now = T0.AddDays(30);
        for (var i = 0; i < 25; i++)
        {
            _db.ExtensionUninstallFeedbacks.Add(new ExtensionUninstallFeedback { CreatedAt = T0, UpdatedAt = T0.AddHours(25 - i), Text = $"f{i}" });
            _db.ExtensionInstalls.Add(new ExtensionInstall { InstallId = $"i{i}", LastSeenAt = T0.AddHours(i) });
        }
        _db.ExtensionInstalls.Add(new ExtensionInstall { InstallId = "konto", LastSeenAt = T0, UserId = a.Id });
        await _db.SaveChangesAsync();
        Assert.Equal(40, await ExtensionUsage.PruneAsync(_db, now, new RetentionOptions { AnonymousCap = 5 }, chunkSize: 3));
        Assert.Equal(["f0", "f1", "f2", "f3", "f4"], await _db.ExtensionUninstallFeedbacks.OrderByDescending(f => f.UpdatedAt).Select(f => f.Text).ToListAsync());
        Assert.Equal(["i20", "i21", "i22", "i23", "i24", "konto"], await _db.ExtensionInstalls.OrderBy(i => i.InstallId).Select(i => i.InstallId).ToListAsync());
    }

    /// <summary>Gezählt wird alles, gelistet nur die jüngsten Rückmeldungen.</summary>
    [Fact]
    public async Task Funnel_CountsAllReasons_ListsOnlyTheNewest()
    {
        for (var i = 0; i < 230; i++)
            _db.ExtensionUninstallFeedbacks.Add(new ExtensionUninstallFeedback { CreatedAt = T0.AddDays(1), UpdatedAt = T0.AddDays(1), Reason = "bug", Browser = i % 2 == 0 ? null : "chrome" });
        await _db.SaveChangesAsync();
        var sut = new RepCheckFunnelService(_db);
        var all = await sut.GetAsync(DateOnly.FromDateTime(T0), DateOnly.FromDateTime(T0.AddDays(5)), "all", "all", T0.AddDays(20));
        Assert.Equal(230, all.Reasons.Single().Count);
        Assert.Equal(200, all.Feedback.Count);
        var other = await sut.GetAsync(DateOnly.FromDateTime(T0), DateOnly.FromDateTime(T0.AddDays(5)), "all", "other", T0.AddDays(20));
        Assert.Equal(115, other.Reasons.Single().Count);
    }

    /// <summary>Der Token ist das Ergebnis, der Trichter nur Statistik: eine schon vorhandene Meilenstein-Zeile hält ihn nicht auf.</summary>
    [Fact]
    public async Task CreateToken_WhenTheMilestoneRowAlreadyExists_StillReturnsTheToken()
    {
        await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString())
            .AddInterceptors(new RejectAddedInterceptor(e => e is ExtensionMilestone)).Options);
        var user = new AppUser { Username = "doppelt", PasswordHash = "h" };
        db.AppUsers.Add(user);
        await db.SaveChangesAsync();

        var created = await new ApiTokenService(db, NullLogger<ApiTokenService>.Instance)
            .CreateAsync(user.Id, "RepCheck (Chrome)", ApiTokenService.DefaultScope, null);

        Assert.NotEmpty(created.RawToken);
        await db.SaveChangesAsync();   // nichts Halbes bleibt im Kontext hängen
        Assert.True(await ExtensionUsage.RegisterInstallAsync(db, user.Id, Install, "1.95.0", "chrome", T0));
        await db.SaveChangesAsync();
    }
}
