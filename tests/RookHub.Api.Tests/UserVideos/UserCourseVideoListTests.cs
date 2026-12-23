using System.Net;
using System.Net.Http.Json;
using System.Reflection;
using Microsoft.AspNetCore.Authorization;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Controllers.UserVideos;
using RookHub.Api.Data;
using RookHub.Api.DTOs.UserVideos;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Chessable;
using RookHub.Api.Services.UserVideos;

namespace RookHub.Api.Tests.UserVideos;

/// <summary>
/// Video-Listen der Kurse (1.190.0): strikt je Konto, Zusammenführen beim erneuten Holen, Gesamtzahl, Gastübernahme und die
/// Übernahme aus dem geteilten Kurs-Cache — nur bei nachweislich eigenem Abruf.
/// </summary>
public sealed class UserCourseVideoListTests : IDisposable
{
    private const string Bid = "19145";
    private static readonly DateTime Cached = new(2026, 6, 15, 13, 2, 52, DateTimeKind.Utc);

    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
    private readonly CacheStub _piratechess = new();

    public void Dispose() => _db.Dispose();

    private UserCourseVideoListService Lists() => new(_db, Numbers());
    private CourseVideoNumberStore Numbers() => new(_db, Microsoft.Extensions.Logging.Abstractions.NullLogger<CourseVideoNumberStore>.Instance);
    private UserCourseVideoCacheService Cache() => new(_db,
        new ChessableProxyService(new HttpClient(_piratechess) { BaseAddress = new Uri("http://pc:8080") }), Lists(), Numbers());

    private sealed class CacheStub : HttpMessageHandler
    {
        public int Calls;
        public HttpStatusCode Status = HttpStatusCode.OK;
        public object Body = CourseBody();
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Calls++;
            Assert.Equal($"/api/chessable/direct/course/{Bid}/videos", request.RequestUri!.AbsolutePath);
            return Task.FromResult(new HttpResponseMessage(Status) { Content = JsonContent.Create(Body) });
        }
    }

    private static object CourseBody(double markerEnd = 900, bool? owned = true) => new
    {
        found = true, cachedAt = Cached, courseName = "Kurs", owned,
        chapters = new object[]
        {
            new { chapterId = "0", title = "A", no = 1, vimeoId = "1133948494", durationSec = 1200.0, markers = new[] { new { id = "7", title = "V", startSec = 10.0, endSec = (double?)markerEnd } } },
            new { chapterId = "1", title = "B", no = 2, vimeoId = (string?)null, durationSec = (double?)null, markers = Array.Empty<object>() },
        },
    };

    private async Task<int> UserAsync(string name, bool guest = false)
    {
        var u = new AppUser { Username = name, Email = name + "@example.org", PasswordHash = "x", IsGuest = guest };
        _db.AppUsers.Add(u);
        await _db.SaveChangesAsync();
        return u.Id;
    }

    private static CourseVideoChapterDto Ch(string id, bool seen = true) => new() { ChapterId = id, ChapterTitle = "K" + id, Seen = seen };
    private static CourseVideoItemDto V(string chapter, string? vimeo, string? lesson = null) => new() { ChapterId = chapter, VimeoId = vimeo, LessonId = lesson, Title = "T" };
    private static CourseVideoListInputDto Input(CourseVideoChapterDto[] chapters, params CourseVideoItemDto[] items)
        => new() { Source = "chessable", CourseId = Bid, CourseTitle = "Kurs", Chapters = [.. chapters], Items = [.. items] };

    private async Task ImportAsync(int userId, Action<ChessableImport>? change = null)
    {
        var i = new ChessableImport
        {
            UserId = userId, Bid = Bid, Target = "book", Status = ChessableImportStatus.Completed,
            CreatedAt = Cached.AddMinutes(-40), StartedAt = Cached.AddMinutes(-30), CompletedAt = Cached.AddSeconds(3),
        };
        change?.Invoke(i);
        _db.ChessableImports.Add(i);
        await _db.SaveChangesAsync();
    }

    // ---------------------------------------------------------------- Speichern

    [Fact]
    public async Task Save_AllChaptersSeen_Complete_RoundTrips()
    {
        var u = await UserAsync("anna");
        var saved = await Lists().SaveAsync(u, Input([Ch("1"), Ch("2")], V("1", "111111")), default);

        Assert.True(saved.Complete);
        Assert.Equal(1, saved.VideoCount);
        var list = await Lists().GetAsync(u, "chessable", Bid, default);
        Assert.True(list is { Found: true, Complete: true, CourseTitle: "Kurs" });
        Assert.Equal("111111", Assert.Single(list.Items).VimeoId);
    }

    [Fact]
    public async Task Get_OtherAccount_NeverSeesTheList()
    {
        var (a, b) = (await UserAsync("anna"), await UserAsync("bert"));
        await Lists().SaveAsync(a, Input([Ch("1")], V("1", "111111")), default);

        var foreign = await Lists().GetAsync(b, "chessable", Bid, default);
        Assert.False(foreign.Found);
        Assert.Empty(foreign.Items);
        Assert.Empty(await Lists().WithTotalsAsync(b, "chessable", [], default));
        await Lists().SaveAsync(b, Input([Ch("9")], V("9", "999999")), default);
        Assert.Equal("111111", Assert.Single((await Lists().GetAsync(a, "chessable", Bid, default)).Items).VimeoId);
    }

    [Fact]
    public async Task Save_Again_RemovesGoneVideosAndChapters_KeepsUnseenChapters_LeavesSavedVideosAlone()
    {
        var u = await UserAsync("anna");
        var f = new VideoFile { Source = "chessable", VimeoId = "111111", FileName = "f.mp4" };
        _db.UserVideos.Add(new UserVideo { UserId = u, Source = "chessable", VimeoId = "111111", CourseId = Bid, Title = "x", File = f });
        await _db.SaveChangesAsync();
        await Lists().SaveAsync(u, Input([Ch("1"), Ch("2"), Ch("3")], V("1", "111111"), V("2", "222222"), V("3", "333333")), default);

        // Kapitel 1 hat kein Video mehr, 3 ist weg, 2 wurde diesmal nicht gelesen.
        var saved = await Lists().SaveAsync(u, Input([Ch("1"), Ch("2", seen: false)]), default);

        Assert.True(saved.Complete);
        Assert.Equal("222222", Assert.Single((await Lists().GetAsync(u, "chessable", Bid, default)).Items).VimeoId);
        Assert.Equal(1, await _db.UserVideos.CountAsync());
        Assert.Equal(1, await _db.VideoFiles.CountAsync());
    }

    [Fact]
    public async Task Save_LessonWithoutNumber_Incomplete_ButKeepsKnownNumber()
    {
        var u = await UserAsync("anna");
        Assert.False((await Lists().SaveAsync(u, Input([Ch("1")], V("1", null, "l1")), default)).Complete);
        Assert.True((await Lists().SaveAsync(u, Input([Ch("1")], V("1", "111111", "l1")), default)).Complete);
        Assert.True((await Lists().SaveAsync(u, Input([Ch("1")], V("1", null, "l1")), default)).Complete);
    }

    [Fact]
    public async Task Save_InvalidInput_Rejected()
    {
        var u = await UserAsync("anna");
        await Assert.ThrowsAsync<DomainValidationException>(() => Lists().SaveAsync(u, Input([]), default));
        await Assert.ThrowsAsync<DomainValidationException>(() => Lists().SaveAsync(u, Input([Ch("1"), Ch("1")]), default));
        await Assert.ThrowsAsync<DomainValidationException>(() => Lists().SaveAsync(u, Input([Ch("1")], V("1", "abc")), default));
        await Assert.ThrowsAsync<DomainValidationException>(() => Lists().SaveAsync(u,
            Input([Ch("1")], Enumerable.Repeat(V("1", "111111"), UserVideoLimits.MaxListItems + 1).ToArray()), default));
        await Assert.ThrowsAsync<DomainValidationException>(() => Lists().GetAsync(u, "youtube", Bid, default));
        Assert.Equal(0, await _db.UserCourseVideoLists.CountAsync());
    }

    [Fact]
    public async Task WithTotals_OnlyCompleteLists_AlsoCoursesWithoutSavedVideo()
    {
        var u = await UserAsync("anna");
        await Lists().SaveAsync(u, Input([Ch("1"), Ch("2")], V("1", "111111"), V("2", "222222")), default);
        var partial = Input([Ch("1", seen: false)]);
        partial.CourseId = "777";
        await Lists().SaveAsync(u, partial, default);

        Assert.Equal([new UserVideoCourseCountDto(Bid, 1, 2)], await Lists().WithTotalsAsync(u, "chessable", [new(Bid, 1)], default));
        Assert.Equal([new UserVideoCourseCountDto("777", 3), new UserVideoCourseCountDto(Bid, 0, 2)],
            await Lists().WithTotalsAsync(u, "chessable", [new("777", 3)], default));
    }

    // ---------------------------------------------------------------- Gast → Konto

    [Fact]
    public async Task MoveGuestLists_MovesAndResolvesConflicts()
    {
        var (guest, target) = (await UserAsync("gast", true), await UserAsync("anna"));
        await Lists().SaveAsync(guest, Input([Ch("1")], V("1", "111111")), default);            // vollständig
        await Lists().SaveAsync(target, Input([Ch("1", seen: false)]), default);                 // unvollständig, neuer
        var only = Input([Ch("1")]); only.CourseId = "777";
        await Lists().SaveAsync(guest, only, default);

        Assert.Equal(2, await UserCourseVideoListService.MoveGuestListsAsync(_db, guest, target, default));
        await _db.SaveChangesAsync();

        Assert.Equal(0, await _db.UserCourseVideoLists.CountAsync(l => l.UserId == guest));
        Assert.True((await Lists().GetAsync(target, "chessable", Bid, default)).Complete);
        Assert.True((await Lists().GetAsync(target, "chessable", "777", default)).Found);
    }

    // ---------------------------------------------------------------- Kurs-Cache

    [Fact]
    public async Task Fill_OwnFetch_TakesPartialList_NeverComplete()
    {
        var u = await UserAsync("anna");
        await ImportAsync(u);

        var list = await Cache().GetFilledAsync(u, "chessable", Bid, default);

        Assert.True(list.Found);
        Assert.False(list.Complete);
        Assert.All(list.Chapters, c => Assert.False(c.Seen));
        var item = Assert.Single(list.Items);
        Assert.Equal(("1133948494", 1200.0, 10.0), (item.VimeoId, item.DurationSec!.Value, Assert.Single(item.Markers!).StartSec!.Value));
        Assert.Empty(await Lists().WithTotalsAsync(u, "chessable", [], default));   // Teilbestand nennt keine Gesamtzahl
    }

    [Fact]
    public async Task Fill_GuessedCourseNumber_NothingAndNoLookup()
    {
        var (owner, guesser) = (await UserAsync("anna"), await UserAsync("bert"));
        await ImportAsync(owner);

        Assert.False((await Cache().GetFilledAsync(guesser, "chessable", Bid, default)).Found);
        Assert.Equal(0, _piratechess.Calls);
    }

    [Fact]
    public async Task Fill_SharedOrSubscribedRepertoire_IsNoProof()
    {
        var (owner, reader) = (await UserAsync("anna"), await UserAsync("bert"));
        await ImportAsync(owner);
        _db.Repertoires.Add(new Repertoire { UserId = reader, Name = "Kopie", ChessableCourseId = Bid });
        await _db.SaveChangesAsync();

        Assert.False((await Cache().GetFilledAsync(reader, "chessable", Bid, default)).Found);
        Assert.Equal(0, _piratechess.Calls);
    }

    [Fact]
    public async Task Fill_FetchedWithForeignAccess_ServedFromCache_OrNotFinished_Nothing()
    {
        var (u, other) = (await UserAsync("anna"), await UserAsync("bert"));
        await ImportAsync(u, i => i.BearerUserId = other);
        await ImportAsync(u, i => i.FullyCached = true);
        await ImportAsync(u, i => { i.Status = ChessableImportStatus.Failed; });

        Assert.False((await Cache().GetFilledAsync(u, "chessable", Bid, default)).Found);
        Assert.Equal(0, _piratechess.Calls);
    }

    [Theory]
    [InlineData(-120, -60)]     // Import war vor dem Cache-Eintrag fertig
    [InlineData(10, 60)]        // begann erst danach
    [InlineData(-30, 60)]       // endete viel später: der Eintrag kann von woanders stammen
    public async Task Fill_CacheEntryNotFromOwnImport_Nothing(int startMin, int endMin)
    {
        var u = await UserAsync("anna");
        await ImportAsync(u, i => (i.StartedAt, i.CompletedAt) = (Cached.AddMinutes(startMin), Cached.AddMinutes(endMin)));

        Assert.False((await Cache().GetFilledAsync(u, "chessable", Bid, default)).Found);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Fill_OtherImportInTheSameWindow_Ambiguous_Nothing(bool stillRunning)
    {
        var (u, other) = (await UserAsync("anna"), await UserAsync("bert"));
        await ImportAsync(u);
        await ImportAsync(other, i =>
        {
            if (stillRunning) (i.Status, i.CompletedAt) = (ChessableImportStatus.Running, null);
        });

        Assert.False((await Cache().GetFilledAsync(u, "chessable", Bid, default)).Found);
    }

    [Fact]
    public async Task Fill_NotOwnedOrPreviewClips_Nothing()
    {
        var u = await UserAsync("anna");
        await ImportAsync(u);
        _piratechess.Body = CourseBody(owned: false);
        Assert.False((await Cache().GetFilledAsync(u, "chessable", Bid, default)).Found);
        _piratechess.Body = CourseBody(markerEnd: 3161);   // Abschnitt weit hinter der Länge: nur Vorschau-Video im Cache
        Assert.False((await Cache().GetFilledAsync(u, "chessable", Bid, default)).Found);
    }

    [Theory]
    [InlineData(HttpStatusCode.NotFound)]              // piratechess ohne den Endpunkt
    [InlineData(HttpStatusCode.InternalServerError)]
    public async Task Fill_PiratechessUnavailable_JustReturnsTheStoredState(HttpStatusCode status)
    {
        var u = await UserAsync("anna");
        await ImportAsync(u);
        _piratechess.Status = status;
        Assert.False((await Cache().GetFilledAsync(u, "chessable", Bid, default)).Found);
    }

    [Fact]
    public async Task Fill_StoredStateWins_CompleteListAsksNobody()
    {
        var u = await UserAsync("anna");
        await ImportAsync(u);
        await Lists().SaveAsync(u, Input([Ch("0"), Ch("1", seen: false)], V("0", "555555")), default);
        Assert.Equal("555555", Assert.Single((await Cache().GetFilledAsync(u, "chessable", Bid, default)).Items).VimeoId);
        Assert.Equal(1, _piratechess.Calls);

        await Lists().SaveAsync(u, Input([Ch("0"), Ch("1")], V("0", "555555")), default);
        Assert.True((await Cache().GetFilledAsync(u, "chessable", Bid, default)).Complete);
        Assert.Equal(1, _piratechess.Calls);
    }

    // ---------------------------------------------------------------- Zugriffsschutz am Endpunkt

    [Theory]
    [InlineData(nameof(ExtensionVideosController.CourseList))]
    [InlineData(nameof(ExtensionVideosController.SaveCourseList))]
    public void Endpoints_RequireLogin(string action)
    {
        var type = typeof(ExtensionVideosController);
        Assert.NotNull(type.GetCustomAttribute<AuthorizeAttribute>());
        Assert.Null(type.GetMethod(action)!.GetCustomAttribute<AllowAnonymousAttribute>());
    }

    /// <summary>Die Liste verlässt den Server nur über diese beiden Dienste — nicht über Teilen-Links, Kursseiten oder Exporte.</summary>
    [Fact]
    public void ListTable_IsOnlyUsedByItsOwnServices()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !Directory.Exists(Path.Combine(dir.FullName, "src", "api", "RookHub.Api"))) dir = dir.Parent;
        var root = Path.Combine(dir!.FullName, "src", "api", "RookHub.Api");
        var users = new[] { "Services", "Controllers" }
            .SelectMany(d => Directory.EnumerateFiles(Path.Combine(root, d), "*.cs", SearchOption.AllDirectories))
            .Where(f => File.ReadAllText(f).Contains("UserCourseVideoLists"))
            .Select(Path.GetFileName).Order().ToArray();
        Assert.Equal(["UserCourseVideoListService.cs", "UserVideoDataEraser.cs"], users);
    }
}
