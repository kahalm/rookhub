using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Controllers.UserVideos;
using RookHub.Api.Data;
using RookHub.Api.DTOs.UserVideos;
using RookHub.Api.Models;
using RookHub.Api.Services.Chessable;
using RookHub.Api.Services.UserVideos;

namespace RookHub.Api.Tests.UserVideos;

/// <summary>
/// Gemeinsame Ablage der Vorschau- und vollen Kennungen (1.196.0): Einordnung unabhängig von der Reihenfolge, kein Verdrängen durch
/// eine einzelne Meldung, keine volle Kennung in Antworten an fremde Konten. Alle Kennungen sind erfunden.
/// </summary>
public sealed class CourseVideoNumberTests : IDisposable
{
    private const string Bid = "4711";
    private const string Preview = "100001", Full = "900001", Intro = "500005", Fake = "666666";

    private readonly string _name = Guid.NewGuid().ToString();
    private readonly AppDbContext _db;
    private int _users;

    public CourseVideoNumberTests() => _db = NewDb();
    public void Dispose() => _db.Dispose();

    private AppDbContext NewDb() => new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(_name).Options);
    private static CourseVideoNumberStore Numbers(AppDbContext db) => new(db, NullLogger<CourseVideoNumberStore>.Instance);
    private static UserCourseVideoListService Lists(AppDbContext db) => new(db, Numbers(db));

    private async Task<int> UserAsync(bool guest = false)
    {
        var u = new AppUser { Username = "u" + ++_users, PasswordHash = "x", IsGuest = guest };
        _db.AppUsers.Add(u);
        await _db.SaveChangesAsync();
        return u.Id;
    }

    /// <summary>Video am Kapitel; <paramref name="end"/> = Ende des letzten Abschnitts.</summary>
    private static CourseVideoItemDto V(string chapter, string vimeo, double? min = null, double? end = null, string? lesson = null) => new()
    {
        ChapterId = chapter, LessonId = lesson, VimeoId = vimeo, DurationSec = min * 60,
        Markers = end is null ? null : [new() { Id = "1", Title = "a", StartSec = 0, EndSec = 60 }, new() { Id = "2", Title = "b", StartSec = 60, EndSec = end }],
    };

    private async Task ReportAsync(int user, params CourseVideoItemDto[] items)
    {
        await using var db = NewDb();
        await Lists(db).SaveAsync(user, new CourseVideoListInputDto
        {
            Source = "chessable", CourseId = Bid,
            Chapters = [.. items.Select(i => i.ChapterId).Distinct().Select(c => new CourseVideoChapterDto { ChapterId = c, Seen = true })],
            Items = [.. items],
        }, default);
    }

    private async Task<CourseVideoNumber> SlotAsync(string chapter = "1", string lesson = "")
    {
        await using var db = NewDb();
        return await db.CourseVideoNumbers.AsNoTracking().SingleAsync(n => n.ChapterId == chapter && n.LessonId == lesson);
    }

    private async Task AssertSlotAsync(string? preview, string? full, string chapter = "1", string lesson = "")
    {
        var s = await SlotAsync(chapter, lesson);
        Assert.Equal((preview, full), (s.PreviewVimeoId, s.FullVimeoId));
    }

    // ---------------------------------------------------------------- Einordnung

    [Theory]
    [InlineData(true, true)]
    [InlineData(true, false)]
    [InlineData(false, true)]
    [InlineData(false, false)]
    public async Task PreviewAndFull_AnyOrder_SameResult(bool previewFirst, bool overhang)
    {
        var (without, with) = (await UserAsync(), await UserAsync());
        var p = V("1", Preview, 5, overhang ? 2380 : null);
        var f = V("1", Full, 40, 2380);
        if (previewFirst) { await ReportAsync(without, p); await ReportAsync(with, f); }
        else { await ReportAsync(with, f); await ReportAsync(without, p); }

        await AssertSlotAsync(Preview, Full);
        var s = await SlotAsync();
        Assert.Equal((300.0, 2400.0), (s.PreviewDurationSec, s.FullDurationSec));
    }

    [Fact]
    public async Task EveryOrderOfFourReports_SameResult()
    {
        CourseVideoItemDto[][] reports =
        [
            [V("0", Intro, 3, 170), V("1", Preview, 5, 2380)],
            [V("0", Intro, 3, 170), V("1", Full, 40, 2380)],
            [V("1", Preview, 5)],
            [V("0", Intro, 3), V("1", Full, 40)],
        ];
        var results = new HashSet<string>();
        foreach (var order in Permutations([0, 1, 2, 3]))
        {
            await using (var db = NewDb()) await db.Database.EnsureDeletedAsync();
            _db.ChangeTracker.Clear();
            foreach (var i in order) await ReportAsync(await UserAsync(), reports[i]);
            var (intro, one) = (await SlotAsync("0"), await SlotAsync("1"));
            results.Add(string.Join("|", intro.PreviewVimeoId, intro.FullVimeoId, intro.PreviewDurationSec, one.PreviewVimeoId, one.FullVimeoId,
                one.PreviewDurationSec, one.FullDurationSec));
        }
        Assert.Equal($"{Intro}|{Intro}|180|{Preview}|{Full}|300|2400", Assert.Single(results));
    }

    private static IEnumerable<int[]> Permutations(int[] v)
        => v.Length == 1 ? [v] : v.SelectMany(x => Permutations([.. v.Where(y => y != x)]).Select(r => (int[])[x, .. r]));

    [Fact]
    public async Task SameNumberForEveryone_WithoutMarkers_NeedsBothSides()
    {
        var (without, with) = (await UserAsync(), await UserAsync());
        await ReportAsync(without, V("0", Intro, 3), V("1", Preview, 5, 2380));
        await AssertSlotAsync(null, null, "0");
        // Vollständige Meldung ohne Vorschau, zwei andere Videos in voller Länge.
        await ReportAsync(with, V("0", Intro, 3), V("1", Full, 40, 2380), V("2", "900002", 30, 1790));
        await AssertSlotAsync(Intro, Intro, "0");
        await AssertSlotAsync(Preview, Full);
        await AssertSlotAsync(null, null, "2");
    }

    [Fact]
    public async Task NoEvidence_StaysOpen_ButIsKept()
    {
        await ReportAsync(await UserAsync(), V("1", Full, 40), V("2", Preview));
        await AssertSlotAsync(null, null);
        await AssertSlotAsync(null, null, "2");
        Assert.Contains(Full, (await SlotAsync()).CandidatesJson);

        // Eine Minute Unterschied ist Rundung, kein Beleg.
        await ReportAsync(await UserAsync(), V("1", "900009", 41));
        await AssertSlotAsync(null, null);
    }

    [Fact]
    public async Task MissingLesson_IsOneSlot_LessonsAreSeparate_AmbiguousChapterIsSkipped()
    {
        var u = await UserAsync();
        await ReportAsync(u, V("1", Preview, 5, 2380), V("2", "100002", 5, 2000, "a"), V("2", "100003", 5, 2000, "b"), V("3", "100004", 5), V("3", "100005", 60));
        await ReportAsync(await UserAsync(), V("1", Full, 40));

        await using var db = NewDb();
        Assert.Equal([("1", ""), ("2", "a"), ("2", "b")],
            (await db.CourseVideoNumbers.OrderBy(n => n.ChapterId).ThenBy(n => n.LessonId).ToListAsync()).Select(n => (n.ChapterId, n.LessonId)));
        await AssertSlotAsync(Preview, Full);
        await AssertSlotAsync("100002", null, "2", "a");
    }

    // ---------------------------------------------------------------- Missbrauch

    [Fact]
    public async Task SingleInventedReport_NeverDisplacesFilledColumns_TwoAccountsDo()
    {
        await ReportAsync(await UserAsync(), V("1", Preview, 5, 2380));
        await ReportAsync(await UserAsync(), V("1", Full, 40, 2380));
        var evil = await UserAsync();
        for (var i = 0; i < 3; i++)
        {
            await ReportAsync(evil, V("1", Fake, 900));                 // „noch länger“
            await ReportAsync(evil, V("1", "666667", 1, 5000));         // „Vorschau“
            await ReportAsync(evil, V("1", Full, 1, 5000));             // die volle als Vorschau hinstellen
            await ReportAsync(evil, V("1", Preview, 900));              // die Vorschau als lang hinstellen
        }
        await AssertSlotAsync(Preview, Full);
        var s = await SlotAsync();
        Assert.Equal((300.0, 60.0), (s.PreviewDurationSec, s.FullDurationSec));   // Dauer bei Gleichstand: die kürzere

        // Der Anbieter hat das Video ersetzt: weicht erst, wenn mehr Konten das Neue belegen (Full haben zwei gemeldet).
        var fresh = V("1", "900002", 42, 2500);
        await ReportAsync(await UserAsync(), fresh);
        await ReportAsync(await UserAsync(), fresh);
        await AssertSlotAsync(Preview, Full);
        await ReportAsync(await UserAsync(), fresh);
        await AssertSlotAsync(Preview, "900002");
    }

    [Fact]
    public async Task RepeatedReports_CountOnce_GuestsDoNotCount()
    {
        var u = await UserAsync();
        for (var i = 0; i < 3; i++) await ReportAsync(u, V("1", Full, 40, 2380));
        for (var i = 0; i < 3; i++) await ReportAsync(await UserAsync(guest: true), V("1", Full, 40, 2380));
        var c = Assert.Single(JsonSerializer.Deserialize<List<CourseVideoNumberRules.Candidate>>((await SlotAsync()).CandidatesJson, JsonSerializerOptions.Web)!);
        Assert.Equal(1, c.Facts["n"]);
        Assert.Equal(1, c.Facts["d:2400"]);
    }

    [Fact]
    public async Task ManyInventedNumbers_AreCapped_RealOneStillGetsIn()
    {
        var guest = await UserAsync(guest: true);
        for (var i = 0; i < 20; i++) await ReportAsync(guest, V("1", (700000 + i).ToString(), 1));
        var evil = await UserAsync();
        for (var i = 0; i < 20; i++) await ReportAsync(evil, V("1", (800000 + i).ToString(), 1));
        await ReportAsync(await UserAsync(), V("1", Full, 40, 2380));

        var list = JsonSerializer.Deserialize<List<CourseVideoNumberRules.Candidate>>((await SlotAsync()).CandidatesJson, JsonSerializerOptions.Web)!;
        Assert.Equal(CourseVideoNumberRules.MaxCandidates, list.Count);
        Assert.Equal(CourseVideoNumberRules.MaxNumbersPerAccount, list.Count(c => c.Id.StartsWith('8')));
        Assert.Contains(list, c => c.Id == Full);
    }

    // Gleichzeitige Meldungen: QueryTranslationTests.CourseVideoNumbers_… gegen echte MariaDB (InMemory rollt ein gescheitertes Speichern nicht zurück).

    // ---------------------------------------------------------------- Kurs-Cache und Sichtbarkeit

    private sealed class CacheStub(object body) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
            => Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = JsonContent.Create(body) });
    }

    private UserCourseVideoCacheService Cache(AppDbContext db, string vimeo, double min, double end) => new(db, new ChessableProxyService(new HttpClient(new CacheStub(new
    {
        found = true, cachedAt = new DateTime(2026, 6, 15, 13, 0, 0, DateTimeKind.Utc), courseName = "K", owned = true,
        chapters = new[] { new { chapterId = "1", title = "A", no = 1, vimeoId = vimeo, durationSec = min * 60, markers = new[] { new { id = "1", title = "a", startSec = 0.0, endSec = end } } } },
    })) { BaseAddress = new Uri("http://pc:8080") }), Lists(db), Numbers(db));

    /// <summary>Eigener Import, der den Cache-Eintrag NICHT erzeugt hat: gelesen wird, ausgegeben nichts.</summary>
    private async Task ImportAsync(int user)
    {
        var t = new DateTime(2026, 7, 1, 0, 0, 0, DateTimeKind.Utc);
        _db.ChessableImports.Add(new ChessableImport { UserId = user, Bid = Bid, Target = "book", Status = ChessableImportStatus.Completed, CreatedAt = t, StartedAt = t, CompletedAt = t.AddMinutes(5) });
        await _db.SaveChangesAsync();
    }

    [Fact]
    public async Task CourseCache_FillsTheStore_WithoutCountingAsAccount()
    {
        var u = await UserAsync();
        await ImportAsync(u);
        await ReportAsync(await UserAsync(), V("1", Full, 40));
        for (var i = 0; i < 2; i++)
        {
            await using var db = NewDb();
            Assert.False((await Cache(db, Preview, 5, 2380).GetFilledAsync(u, "chessable", Bid, default)).Found);
        }
        await AssertSlotAsync(Preview, Full);
        var list = JsonSerializer.Deserialize<List<CourseVideoNumberRules.Candidate>>((await SlotAsync()).CandidatesJson, JsonSerializerOptions.Web)!;
        Assert.Equal(0, list.Single(c => c.Id == Preview).Facts["n"]);
    }

    [Fact]
    public async Task FullNumber_AppearsInNoAnswerToAnotherAccount()
    {
        var (with, without) = (await UserAsync(), await UserAsync());
        await ReportAsync(with, V("1", Full, 40, 2380));
        await ImportAsync(without);

        await using var db = NewDb();
        var c = new ExtensionVideosController(null!, null!, null!, null!)
        {
            ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext
            {
                User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, without.ToString())], "t")),
            } },
        };
        var cache = Cache(db, Full, 40, 2380);
        var answers = new List<object?>
        {
            await c.CourseList("chessable", Bid, true, Lists(db), cache, default),
            await c.SaveCourseList(new() { Source = "chessable", CourseId = Bid, Chapters = [new() { ChapterId = "1", Seen = true }], Items = [V("1", Preview, 5, 2380)] }, Lists(db), default),
            await c.CourseList("chessable", Bid, false, Lists(db), cache, default),
            await c.CourseList("chessable", Bid, true, Lists(db), cache, default),
            await Lists(db).WithTotalsAsync(without, "chessable", [], default),
        };
        var json = JsonSerializer.Serialize(answers.Select(a => a?.GetType().GetProperty("Result")?.GetValue(a) is ObjectResult o ? o.Value : a));
        await AssertSlotAsync(Preview, Full);   // intern bekannt …
        Assert.Contains(Preview, json);
        Assert.DoesNotContain(Full, json);      // … aber nie ausgegeben
    }

    /// <summary>Die Ablage hat genau einen Nutzer, und der gibt nichts heraus.</summary>
    [Fact]
    public void Store_IsTheOnlyUser_AndHasNoPublicMembers()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !Directory.Exists(Path.Combine(dir.FullName, "src", "api", "RookHub.Api"))) dir = dir.Parent;
        var root = Path.Combine(dir!.FullName, "src", "api", "RookHub.Api");
        string[] Users(string text) => [.. new[] { "Services", "Controllers", "DTOs" }
            .SelectMany(d => Directory.EnumerateFiles(Path.Combine(root, d), "*.cs", SearchOption.AllDirectories))
            .Where(f => File.ReadAllText(f).Contains(text)).Select(f => Path.GetFileName(f)!).Order()];
        Assert.Equal(["CourseVideoNumberStore.cs"], Users("CourseVideoNumbers"));
        Assert.Equal(["CourseVideoNumberStore.cs", "UserVideoDataEraser.cs"], Users("UserCourseVideoReports"));
        Assert.Empty(Users("FullVimeoId").Except(["CourseVideoNumberStore.cs"]));
        Assert.Empty(typeof(CourseVideoNumberStore).GetMethods(System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.Instance
            | System.Reflection.BindingFlags.Static | System.Reflection.BindingFlags.DeclaredOnly));
    }
}
