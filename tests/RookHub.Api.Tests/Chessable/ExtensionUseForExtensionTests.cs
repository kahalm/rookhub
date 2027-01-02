using System.Security.Claims;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Authorization;
using RookHub.Api.Controllers.Chessable;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Chessable;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Accounts;
using RookHub.Api.Services.Chessable;
using RookHub.Api.Services.Courses;
using RookHub.Api.Services.Repertoires;
using RookHub.Api.Services.Social;

namespace RookHub.Api.Tests.Chessable;

/// <summary>
/// RepCheck für neue Nutzer und Gäste (1.179.0): neue Repertoires direkt prüfbar (useForExtension beim Anlegen),
/// Leerzustand (code no_repertoire, repertoires?all=true, PUT use-for-extension) und Gäste ohne Sperre.
/// </summary>
public class ExtensionUseForExtensionTests : IDisposable
{
    private readonly AppDbContext _db;
    private readonly RepertoireService _repertoires;
    private readonly ExternalCourseImportService _external;
    private readonly ExtensionController _controller;

    private const string Line = "[Event \"Kurs\"]\n[White \"A\"]\n[Black \"B\"]\n[Result \"*\"]\n\n1. e4 e5 2. Nf3 *\n";

    /// <summary>piratechess-Parser: liefert je Aufruf eine Linie aus der Grundstellung.</summary>
    private sealed class ParseStub : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            if (request.RequestUri?.AbsolutePath != "/api/chessable/direct/course/parse")
                throw new HttpRequestException("Connection refused");
            var json = System.Text.Json.JsonSerializer.Serialize(new { pgn = Line, name = "Course", lineCount = 1 });
            return Task.FromResult(new HttpResponseMessage(System.Net.HttpStatusCode.OK)
            {
                Content = new StringContent(json, System.Text.Encoding.UTF8, "application/json"),
            });
        }
    }

    public ExtensionUseForExtensionTests()
    {
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        var analyze = new RepertoireAnalyzeService(_db, new MemoryCache(new MemoryCacheOptions()));
        _repertoires = TestServices.Repertoire(_db, analyze: analyze);
        var encryption = new EncryptionService(new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["Encryption:Key"] = "TestEncryptionKey32CharsLong!!!!" }).Build());
        var proxy = new ChessableProxyService(new HttpClient(new ParseStub()) { BaseAddress = new Uri("http://pc:8080") });
        var queue = new NoOpBackgroundTaskQueue();
        var chessable = new ChessableImportService(_db, encryption, proxy, _repertoires, new PgnImportService(_db), queue,
            new NotificationService(_db), new ChessableBearerBreaker(_db, queue, NullLogger<ChessableBearerBreaker>.Instance),
            new ChessableRateLimiter(_db, new ConfigurationBuilder().Build()), NullLogger<ChessableImportService>.Instance);
        _external = new ExternalCourseImportService(_db, _repertoires, new PgnImportService(_db));
        _controller = new ExtensionController(_repertoires, analyze, new TrainingGoalService(_db), new RememberedPositionService(_db),
            TestServices.SavedGames(_db), new SharedLineService(_db), proxy, chessable, new ChessableIngestSessionStore(),
            new ChessableTrainedLineService(_db, new RepertoireTrainingService(_db)), new ChessableProblemMoveService(_db),
            new ChessableReviewLineService(_db, new PgnImportService(_db)), new ChessableSessionMoveService(_db),
            NullLogger<ExtensionController>.Instance);
    }

    public void Dispose() => _db.Dispose();

    private async Task<int> UserAsync(string name = "neu", bool guest = false)
    {
        var u = new AppUser { Username = name, PasswordHash = "h", IsGuest = guest };
        _db.AppUsers.Add(u);
        await _db.SaveChangesAsync();
        var claims = new List<Claim> { new(ClaimTypes.NameIdentifier, u.Id.ToString()), new("scope", "extension") };
        if (guest) claims.Add(new Claim(ApiTokenAuthenticationHandler.GuestClaim, "1"));
        _controller.ControllerContext = new ControllerContext
        {
            HttpContext = new DefaultHttpContext { User = new ClaimsPrincipal(new ClaimsIdentity(claims, "Test")) },
        };
        return u.Id;
    }

    private static ChessableIngestChapter Chapter() => new("{\"list\":{\"name\":\"Ch\",\"data\":[]}}", new List<string> { "{\"game\":{\"bid\":4711}}" });

    private async Task<IActionResult?> PutAsync(int id, ExtensionUseForExtensionInputDto dto)
        => (await _controller.SetUseForExtension(id, dto)).Result;

    private async Task<AnalyzeGameResponseDto> AnalyzeAsync()
    {
        var res = await _controller.AnalyzeGame(new AnalyzeGameRequestDto { Moves = new() { "e4", "e5", "Nf3" } });
        return Assert.IsType<AnalyzeGameResponseDto>(Assert.IsType<OkObjectResult>(res.Result).Value);
    }

    [Fact]
    public async Task CourseImport_UseForExtension_MarksOnlyANewOpeningRepertoire()
    {
        var userId = await UserAsync();
        await _external.ImportAsync(userId, new ExternalCourseImportInputDto
            { Source = "chessiverse", CourseId = "london", CourseName = "London", Pgn = Line, UseForExtension = true });
        await _external.ImportAsync(userId, new ExternalCourseImportInputDto
            { Source = "chessly", CourseId = "endspiel", CourseName = "Endspiel", Kind = "endgame", Pgn = Line, UseForExtension = true });

        var reps = await _db.Repertoires.OrderBy(r => r.Id).ToListAsync();
        Assert.True(reps[0].UseForExtension && reps[0].UseForPreparation);    // Eröffnung, neu → markiert
        Assert.False(reps[1].UseForExtension);   // Endspiel → nie
        var analysis = await AnalyzeAsync();
        Assert.Null(analysis.Code);
        Assert.Equal(-1, analysis.Deviation);
    }

    [Fact]
    public async Task CourseImport_WithoutField_StaysOff_AndAnUpdateNeverMarks()
    {
        var userId = await UserAsync();
        await _external.ImportAsync(userId, new ExternalCourseImportInputDto { Source = "chessiverse", CourseId = "london", Pgn = Line });
        Assert.False((await _db.Repertoires.SingleAsync()).UseForExtension);

        await _external.ImportAsync(userId, new ExternalCourseImportInputDto
            { Source = "chessiverse", CourseId = "london", Pgn = Line.Replace("2. Nf3", "2. Nc3"), UseForExtension = true });
        Assert.False((await _db.Repertoires.SingleAsync()).UseForExtension);
    }

    [Fact]
    public async Task ChessableLive_UseForExtension_MarksTheNewRepertoire_NotOnLaterAppends()
    {
        var userId = await UserAsync();
        Assert.IsType<OkObjectResult>(await _controller.ChessableIngestLive(
            new ChessableLiveIngestRequest("4711", "repertoire", "Kurs", new() { Chapter() }, UseForExtension: true), default));
        Assert.True((await _db.Repertoires.SingleAsync()).UseForExtension);

        // Später von Hand ausgeschaltet: ein weiteres Anhängen schaltet es nicht wieder ein.
        Assert.IsType<OkObjectResult>(await PutAsync((await _db.Repertoires.SingleAsync()).Id,
            new ExtensionUseForExtensionInputDto { UseForExtension = false }));
        Assert.IsType<OkObjectResult>(await _controller.ChessableIngestLive(
            new ChessableLiveIngestRequest("4711", "repertoire", "Kurs", new() { Chapter() }, UseForExtension: true), default));
        Assert.False((await _db.Repertoires.AsNoTracking().SingleAsync()).UseForExtension);
    }

    [Fact]
    public async Task ChessableIngest_WithoutField_StaysOff_ChunkWithField_Marks()
    {
        var userId = await UserAsync();
        Assert.IsType<OkObjectResult>(await _controller.ChessableIngest(
            new ChessableIngestRequest("4711", "repertoire", "Kurs", new() { Chapter() }), default));
        Assert.False((await _db.Repertoires.SingleAsync()).UseForExtension);

        Assert.IsType<OkObjectResult>(await _controller.ChessableIngestChunk(
            new ChessableIngestChunkRequest("sess-ufe", "4712", "repertoire", "Kurs 2", Chapter(), true, UseForExtension: true), default));
        var second = await _db.Repertoires.SingleAsync(r => r.ChessableCourseId == "4712");
        Assert.True(second.UseForExtension);
        Assert.Equal(userId, second.UserId);
    }

    [Fact]
    public async Task AnalyzeGame_WithoutMarkedRepertoire_SaysNoRepertoire_UntilOneIsSwitchedOn()
    {
        var userId = await UserAsync(guest: true);   // Gäste prüfen wie Konten (1.179.0)
        Assert.Equal(AnalyzeGameResponseDto.CodeNoRepertoire, (await AnalyzeAsync()).Code);

        await _external.ImportAsync(userId, new ExternalCourseImportInputDto { Source = "chessiverse", CourseId = "london", CourseName = "London", Pgn = Line });
        Assert.Equal(AnalyzeGameResponseDto.CodeNoRepertoire, (await AnalyzeAsync()).Code);

        var list = Assert.IsType<List<ExtensionRepertoireDto>>(Assert.IsType<OkObjectResult>((await _controller.GetRepertoires()).Result).Value);
        Assert.Empty(list);
        var all = Assert.IsType<List<ExtensionRepertoireDto>>(
            Assert.IsType<OkObjectResult>((await _controller.GetRepertoires(all: true)).Result).Value);
        var entry = Assert.Single(all);
        Assert.False(entry.UseForExtension);

        var ok = Assert.IsType<OkObjectResult>(await PutAsync(entry.Id, new ExtensionUseForExtensionInputDto { UseForExtension = true }));
        Assert.True(Assert.IsType<ExtensionUseForExtensionDto>(ok.Value).UseForExtension);
        var analysis = await AnalyzeAsync();   // Positions-Set ist verworfen, das Repertoire zählt sofort
        Assert.Null(analysis.Code);
        Assert.Equal(1, analysis.RepertoireFileCount);
        Assert.True(Assert.Single(Assert.IsType<List<ExtensionRepertoireDto>>(
            Assert.IsType<OkObjectResult>((await _controller.GetRepertoires()).Result).Value)).UseForExtension);
    }

    [Fact]
    public async Task SetUseForExtension_ForeignRepertoire_404_MissingValue_400()
    {
        var owner = await UserAsync("besitzer");
        await _external.ImportAsync(owner, new ExternalCourseImportInputDto { Source = "chessiverse", CourseId = "london", Pgn = Line });
        var repId = (await _db.Repertoires.SingleAsync()).Id;
        await UserAsync("fremd");
        Assert.IsType<NotFoundObjectResult>(await PutAsync(repId, new ExtensionUseForExtensionInputDto { UseForExtension = true }));
        Assert.IsType<BadRequestObjectResult>(await PutAsync(repId, new ExtensionUseForExtensionInputDto()));
        Assert.False((await _db.Repertoires.AsNoTracking().SingleAsync()).UseForExtension);
    }

    [Fact]
    public void NoExtensionEndpoint_BlocksGuests()
    {
        // „Gäste dürfen vorerst alles" (User, 20.12.2026): kein Endpunkt der Extension-Fläche trägt die Gast-Sperre mehr.
        foreach (var type in new[] { typeof(ExtensionController), typeof(ExtensionGuestController) })
        {
            Assert.Empty(type.GetCustomAttributes(typeof(RequireRealAccountAttribute), true));
            foreach (var m in type.GetMethods())
                Assert.Empty(m.GetCustomAttributes(typeof(RequireRealAccountAttribute), true));
        }
    }

    [Fact]
    public async Task Guest_CanSaveAGame_AndShareALine()
    {
        await UserAsync(guest: true);
        var saved = await _controller.SaveGame(new RookHub.Api.DTOs.Games.SaveGameInputDto
            { Source = "lichess", Moves = new() { "e4", "e5" }, ExternalId = "abcdefgh" });
        Assert.IsType<OkObjectResult>(saved.Result);
        var shared = await _controller.ShareLine(new ShareExtensionLineInputDto { Moves = new() { "e4", "e5" } }, default);
        Assert.IsType<OkObjectResult>(shared.Result);
    }
}
