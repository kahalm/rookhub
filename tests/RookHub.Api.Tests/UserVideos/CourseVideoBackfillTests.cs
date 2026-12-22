using System.Net;
using System.Net.Http.Json;
using System.Reflection;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using RookHub.Api.Authorization;
using RookHub.Api.Controllers.UserVideos;
using RookHub.Api.Data;
using RookHub.Api.DTOs.UserVideos;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Chessable;
using RookHub.Api.Services.UserVideos;

namespace RookHub.Api.Tests.UserVideos;

/// <summary>Fülllauf der gemeinsamen Kursvideo-Ablage (1.196.0): Probe, Wiederholung, Fortsetzen, Störungen, keine Kennungen nach außen.</summary>
public sealed class CourseVideoBackfillTests : IDisposable
{
    private readonly string _name = Guid.NewGuid().ToString();
    private readonly PirateStub _pirate = new();
    private readonly LogSink _log = new();
    private readonly ServiceProvider _sp;
    private CourseVideoBackfill _run;

    public CourseVideoBackfillTests()
    {
        var s = new ServiceCollection();
        s.AddLogging(b => b.AddProvider(_log));
        s.AddDbContext<AppDbContext>(o => o.UseInMemoryDatabase(_name));
        s.AddScoped(_ => new ChessableProxyService(new HttpClient(_pirate, disposeHandler: false) { BaseAddress = new Uri("http://pc:8080") }));
        s.AddScoped<CourseVideoNumberStore>();
        s.AddScoped<UserCourseVideoListService>();
        _sp = s.BuildServiceProvider();
        _run = NewRun();
    }

    public void Dispose() => _sp.Dispose();

    private CourseVideoBackfill NewRun() => new(_sp.GetRequiredService<IServiceScopeFactory>(), _sp.GetRequiredService<ILogger<CourseVideoBackfill>>());

    private sealed class PirateStub : HttpMessageHandler
    {
        public readonly SortedDictionary<string, object?> Courses = new(StringComparer.Ordinal);
        public readonly List<string> Paths = [];
        public HashSet<string> Broken = [];
        public HttpStatusCode? All;
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage r, CancellationToken ct)
        {
            var path = r.RequestUri!.AbsolutePath;
            Assert.Equal(HttpMethod.Get, r.Method);
            Paths.Add(path);
            if (path == "/api/chessable/direct/courses/cached") return Ok(new { bids = Courses.Keys });
            var bid = path.Split('/')[^2];
            if (All is { } code) return Task.FromResult(new HttpResponseMessage(code));
            if (Broken.Contains(bid)) return Task.FromResult(new HttpResponseMessage(HttpStatusCode.InternalServerError));
            return Ok(Courses[bid] ?? new { found = false });
        }
        private static Task<HttpResponseMessage> Ok(object body)
            => Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = JsonContent.Create(body) });
    }

    private sealed class LogSink : ILoggerProvider, ILogger
    {
        public readonly List<string> Lines = [];
        public ILogger CreateLogger(string c) => this;
        public IDisposable? BeginScope<TState>(TState s) where TState : notnull => null;
        public bool IsEnabled(LogLevel l) => true;
        public void Log<TState>(LogLevel l, EventId id, TState s, Exception? e, Func<TState, Exception?, string> f) { lock (Lines) Lines.Add(f(s, e) + e); }
        public void Dispose() { }
    }

    private static object Course(params (string Chapter, string? Vimeo, double Min, double End)[] ch) => new
    {
        found = true, cachedAt = DateTime.UtcNow, courseName = "K", owned = true,
        chapters = ch.Select((c, i) => new { chapterId = c.Chapter, title = "T", no = i + 1, vimeoId = c.Vimeo, durationSec = c.Min * 60,
            markers = new[] { new { id = "1", title = "a", startSec = 0.0, endSec = c.End } } }).ToArray(),
    };

    /// <summary>100: Einleitung (für alle gleich) + Vorschau; 200: nur lange Videos, ungeklärt; 300: ohne Video.</summary>
    private void Seed()
    {
        _pirate.Courses["100"] = Course(("0", "500005", 3, 170), ("1", "100001", 5, 2380));
        _pirate.Courses["200"] = Course(("1", "900001", 40, 2380), ("2", "900002", 30, 1790));
        _pirate.Courses["300"] = Course(("1", null, 0, 0));
    }

    private async Task<CourseVideoBackfillDto> FinishAsync(int max = 50)
    {
        for (var i = 0; i < max && (await _run.StatusAsync(default)).State == "running"; i++) await _run.StepAsync(default);
        return await _run.StatusAsync(default);
    }

    private async Task<List<CourseVideoNumber>> RowsAsync()
    {
        await using var scope = _sp.CreateAsyncScope();
        return await scope.ServiceProvider.GetRequiredService<AppDbContext>().CourseVideoNumbers.AsNoTracking().OrderBy(n => n.CourseId).ThenBy(n => n.ChapterId).ToListAsync();
    }

    private static (int?, int, int, int, int, int, int, int) Numbers(CourseVideoBackfillDto d)
        => (d.Total, d.Checked, d.WithVideos, d.Slots, d.Full, d.Preview, d.Unresolved, d.Errors);

    [Fact]
    public async Task DryRun_ReportsTheSameNumbers_ButWritesNothing_RealRunWrites_RepeatChangesNothing()
    {
        Seed();
        Assert.Equal("idle", (await _run.StatusAsync(default)).State);
        await _run.StepAsync(default);
        Assert.Empty(_pirate.Paths);   // ohne Start passiert nichts

        await _run.StartAsync(dryRun: true, restart: false, default);
        var dry = await FinishAsync();
        Assert.Equal(("done", true), (dry.State, dry.DryRun));
        Assert.Equal((3, 3, 2, 4, 1, 2, 2, 0), Numbers(dry));
        Assert.Empty(await RowsAsync());

        await _run.StartAsync(dryRun: false, restart: false, default);
        Assert.Equal(Numbers(dry), Numbers(await FinishAsync()));
        var rows = await RowsAsync();
        Assert.Equal([("500005", "500005"), ("100001", null), (null, null), (null, null)], rows.Select(r => (r.PreviewVimeoId, r.FullVimeoId)));

        await _run.StartAsync(dryRun: false, restart: false, default);
        Assert.Equal(Numbers(dry), Numbers(await FinishAsync()));
        Assert.Equal(rows.Select(r => (r.Id, r.Version, r.CandidatesJson)), (await RowsAsync()).Select(r => (r.Id, r.Version, r.CandidatesJson)));
        Assert.All(_pirate.Paths, p => Assert.True(p.EndsWith("/courses/cached") || p.EndsWith("/videos")));   // nur Cache-Endpunkte
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task StoredLists_AreIncluded_CountedOnce_AndCompleteTheCache(bool dryRun)
    {
        Seed();
        await using (var scope = _sp.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var u = new AppUser { Username = "geheimname", PasswordHash = "x" };
            db.AppUsers.Add(u);
            await db.SaveChangesAsync();
            db.UserCourseVideoLists.AddRange(
                new UserCourseVideoList { UserId = u.Id, Source = "chessable", CourseId = "100", ChaptersJson = """[{"chapterId":"1","seen":true}]""", ItemsJson = """[{"chapterId":"1","vimeoId":"900009","durationSec":2400}]""" },
                new UserCourseVideoList { UserId = u.Id, Source = "chessly", CourseId = "abc", ChaptersJson = """[{"chapterId":"x","seen":true}]""", ItemsJson = """[{"chapterId":"x","lessonId":"l","vimeoId":"700001"}]""" });
            await db.SaveChangesAsync();
        }
        for (var i = 0; i < 2; i++)
        {
            await _run.StartAsync(dryRun, restart: true, default);
            Assert.Equal((4, 4, 3, 5, 2, 2, 3, 0), Numbers(await FinishAsync()));
        }
        var rows = await RowsAsync();
        if (dryRun) { Assert.Empty(rows); return; }
        var one = rows.Single(r => r.CourseId == "100" && r.ChapterId == "1");
        Assert.Equal(("100001", "900009"), (one.PreviewVimeoId, one.FullVimeoId));
        Assert.Contains("\"id\":\"900009\",\"facts\":{\"n\":1", one.CandidatesJson);
    }

    [Fact]
    public async Task OnlyOneRun_StopKeepsPosition_StartContinues_RestartBeginsAnew()
    {
        Seed();
        var c = new AdminCourseVideoBackfillController(_run);
        await c.Start(dryRun: false);
        await Assert.ThrowsAsync<ConflictException>(() => c.Start(dryRun: true));
        await _run.StepAsync(default);
        var stopped = await _run.StopAsync(default);
        Assert.Equal(("stopped", "cancelled", 1), (stopped.State, stopped.StopReason, stopped.Checked));
        await _run.StepAsync(default);
        Assert.Equal(1, (await _run.StatusAsync(default)).Checked);

        await _run.StartAsync(dryRun: false, restart: false, default);
        Assert.Equal(3, (await FinishAsync()).Checked);
        Assert.Single(_pirate.Paths, p => p.Contains("/100/"));

        await _run.StartAsync(dryRun: false, restart: false, default);
        await _run.StepAsync(default);
        await _run.StopAsync(default);
        Assert.Equal(0, (await _run.StartAsync(dryRun: false, restart: true, default))!.Checked);
    }

    [Fact]
    public async Task ApiRestart_ContinuesByItself()
    {
        Seed();
        await _run.StartAsync(dryRun: false, restart: false, default);
        await _run.StepAsync(default);
        _run = NewRun();
        var end = await FinishAsync();
        Assert.Equal(("done", 3), (end.State, end.Checked));
        Assert.Single(_pirate.Paths, p => p.Contains("/100/"));
    }

    [Fact]
    public async Task SingleFailure_IsCounted_CacheOutage_StopsAndContinuesWhereItBroke()
    {
        Seed();
        _pirate.Courses["250"] = null;   // im Cache, aber nicht lesbar
        _pirate.Broken = ["200"];
        await _run.StartAsync(dryRun: false, restart: false, default);
        var d = await FinishAsync();
        Assert.Equal(("done", 4, 1, 1), (d.State, d.Checked, d.Errors, d.Unreadable));
        Assert.Equal(["200"], d.FailedCourses);

        for (var i = 400; i < 410; i++) _pirate.Courses[i.ToString()] = Course(("1", "900001", 40, 2380));
        _pirate.Broken = [.. Enumerable.Range(402, 8).Select(i => i.ToString())];
        await _run.StartAsync(dryRun: false, restart: true, default);
        d = await FinishAsync();
        Assert.Equal(("stopped", "cache_unreachable", 6, 0), (d.State, d.StopReason, d.Checked, d.Errors));
        _pirate.Broken = [];
        await _run.StartAsync(dryRun: false, restart: false, default);
        d = await FinishAsync();
        Assert.Equal(("done", 14, 0), (d.State, d.Checked, d.Errors));
    }

    [Fact]
    public async Task OldPiratechess_StopsAtOnce()
    {
        Seed();
        _pirate.All = HttpStatusCode.NotFound;
        await _run.StartAsync(dryRun: true, restart: false, default);
        var d = await FinishAsync();
        Assert.Equal(("stopped", "cache_outdated", 0), (d.State, d.StopReason, d.Checked));
    }

    [Fact]
    public async Task StatusStateAndLogs_CarryNoVimeoNumbersOrNames()
    {
        await StoredLists_AreIncluded_CountedOnce_AndCompleteTheCache(dryRun: false);
        _pirate.Broken = ["100"];
        await _run.StartAsync(dryRun: false, restart: true, default);
        await FinishAsync();
        await using var scope = _sp.CreateAsyncScope();
        var stored = (await scope.ServiceProvider.GetRequiredService<AppDbContext>().SystemSettings.SingleAsync()).Value;
        Assert.InRange(stored.Length, 1, 2000);
        var text = JsonSerializer.Serialize(await _run.StatusAsync(default)) + stored + string.Join('\n', _log.Lines);
        Assert.Contains("nicht verarbeitet", text);
        foreach (var secret in new[] { "500005", "100001", "900001", "900002", "900009", "700001", "geheimname" }) Assert.DoesNotContain(secret, text);
    }

    [Fact]
    public void Endpoints_AreAdminOnly()
    {
        var type = typeof(AdminCourseVideoBackfillController);
        Assert.Contains(Permissions.AdminOnly, type.GetCustomAttribute<HasPermissionAttribute>()!.Policy);
        foreach (var m in new[] { "Status", "Start", "Stop" }) Assert.NotNull(type.GetMethod(m)!.GetCustomAttribute<DenyWhileImpersonatingAttribute>());
    }
}
