using System.Security.Claims;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Abstractions;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Authorization;
using RookHub.Api.Controllers.Chessable;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Accounts;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Accounts;
using RookHub.Api.Services.Chessable;
using RookHub.Api.Services.Courses;
using RookHub.Api.Services.Repertoires;
using RookHub.Api.Services.Social;
using RookHub.Api.Tests.Accounts;

namespace RookHub.Api.Tests.Chessable;

/// <summary>Gast-Endpunkte der Extension-API (1.171.0): whoami, Übernahme, „PGN herunterladen", Gast-Sperre.</summary>
public class ExtensionGuestControllerTests : IDisposable
{
    private readonly AppDbContext _db;
    private readonly ApiTokenService _tokens;
    private readonly ChessableImportService _chessable;
    private readonly ExternalCourseImportService _external;
    private readonly GuestAccountService _guests;
    private readonly ExtensionGuestController _controller;

    private const string CoursePgn = "[Event \"Kurs\"]\n[White \"A\"]\n[Black \"B\"]\n[Result \"*\"]\n\n1. e4 e5 2. Nf3 *\n";

    public ExtensionGuestControllerTests()
    {
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        _tokens = new ApiTokenService(_db, NullLogger<ApiTokenService>.Instance);
        var repertoires = TestServices.Repertoire(_db);
        var encryption = new EncryptionService(new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["Encryption:Key"] = "TestEncryptionKey32CharsLong!!!!" }).Build());
        var proxy = new ChessableProxyService(new HttpClient(new Unreachable()) { BaseAddress = new Uri("http://pc:8080") });
        var queue = new NoOpBackgroundTaskQueue();
        _chessable = new ChessableImportService(_db, encryption, proxy, repertoires, new PgnImportService(_db), queue,
            new NotificationService(_db), new ChessableBearerBreaker(_db, queue, NullLogger<ChessableBearerBreaker>.Instance),
            new ChessableRateLimiter(_db, new ConfigurationBuilder().Build()), NullLogger<ChessableImportService>.Instance);
        _external = new ExternalCourseImportService(_db, repertoires, new PgnImportService(_db));
        _guests = new GuestAccountService(_db, _tokens, _chessable, _external, repertoires, NullLogger<GuestAccountService>.Instance);
        _controller = new ExtensionGuestController(_guests, _db, _external);
    }

    private sealed class Unreachable : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
            => throw new HttpRequestException("Connection refused");
    }

    public void Dispose() => _db.Dispose();

    private static ClaimsPrincipal Principal(int userId, bool guest)
    {
        var claims = new List<Claim> { new(ClaimTypes.NameIdentifier, userId.ToString()), new("scope", "extension") };
        if (guest) claims.Add(new Claim(ApiTokenAuthenticationHandler.GuestClaim, "1"));
        return new ClaimsPrincipal(new ClaimsIdentity(claims, "Test"));
    }

    private void SetUser(int userId, bool guest = false) =>
        _controller.ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext { User = Principal(userId, guest) } };

    private async Task<(int Id, string Token)> GuestAsync()
    {
        var g = await _guests.CreateAsync(null);
        return ((await _tokens.FindValidAsync(g.Token))!.UserId, g.Token);
    }

    private async Task<int> RealAsync()
    {
        var u = new AppUser { Username = "echt", PasswordHash = "h" };
        _db.AppUsers.Add(u);
        await _db.SaveChangesAsync();
        return u.Id;
    }

    [Fact]
    public async Task CreateGuest_ReturnsToken()
    {
        var res = await _controller.CreateGuest(new GuestCreateInputDto { Client = "chrome" }, default);
        var dto = Assert.IsType<GuestCreatedDto>(Assert.IsType<OkObjectResult>(res.Result).Value);
        Assert.True(dto.Guest);
        Assert.StartsWith("rkh_", dto.Token);
    }

    [Fact]
    public async Task WhoAmI_ReportsGuest()
    {
        var (id, _) = await GuestAsync();
        SetUser(id, guest: true);
        var dto = Assert.IsType<ExtensionWhoAmIDto>(Assert.IsType<OkObjectResult>((await _controller.WhoAmI(default)).Result).Value);
        Assert.True(dto.Guest);
        Assert.StartsWith("gast-", dto.Username);
    }

    [Fact]
    public async Task MergeGuest_FromGuestToken_Forbidden_FromRealAccount_Ok()
    {
        var (_, guestToken) = await GuestAsync();
        var (otherGuest, _) = await GuestAsync();
        SetUser(otherGuest, guest: true);
        var forbidden = Assert.IsType<ObjectResult>((await _controller.MergeGuest(new GuestMergeInputDto { GuestToken = guestToken }, default)).Result);
        Assert.Equal(403, forbidden.StatusCode);

        var real = await RealAsync();
        SetUser(real);
        var ok = Assert.IsType<OkObjectResult>((await _controller.MergeGuest(new GuestMergeInputDto { GuestToken = guestToken }, default)).Result);
        Assert.True(Assert.IsType<GuestMergeResultDto>(ok.Value).Merged);

        var bad = Assert.IsType<BadRequestObjectResult>((await _controller.MergeGuest(new GuestMergeInputDto { GuestToken = guestToken }, default)).Result);
        Assert.Contains(GuestAccountService.ErrGuestTokenInvalid, System.Text.Json.JsonSerializer.Serialize(bad.Value));
    }

    [Fact]
    public async Task CoursePgn_ExternalCourse_ReturnsFileWithName()
    {
        var (id, _) = await GuestAsync();
        await _external.ImportAsync(id, new ExternalCourseImportInputDto { Source = "chessiverse", CourseId = "london", CourseName = "London System: Basics", Pgn = CoursePgn });
        SetUser(id, guest: true);

        var file = Assert.IsType<FileContentResult>(await _controller.CoursePgn("chessiverse", "london", default));
        Assert.Equal("application/x-chess-pgn", file.ContentType);
        Assert.Equal("London_System-_Basics.pgn", file.FileDownloadName);
        Assert.Equal(CoursePgn, System.Text.Encoding.UTF8.GetString(file.FileContents));
    }

    [Fact]
    public async Task CoursePgn_ExternalCourseAsCourse_LinesAndTree()
    {
        var (id, _) = await GuestAsync();
        var pgn = RookHub.Api.Tests.Repertoires.ExternalCourseImportCourseTargetTests.Pgn3Games;
        await _external.ImportAsync(id, RookHub.Api.Tests.Repertoires.ExternalCourseImportCourseTargetTests.Input(pgn));
        SetUser(id, guest: true);

        var lines = Assert.IsType<FileContentResult>(await _controller.CoursePgn("chessly", "fd553528-dcac-4f4f-a735-774502af7612", default));
        Assert.Equal("Tactics_Masterclass.pgn", lines.FileDownloadName);
        Assert.Equal(pgn, System.Text.Encoding.UTF8.GetString(lines.FileContents));

        var tree = Assert.IsType<FileContentResult>(await _controller.CoursePgn("chessly", "fd553528-dcac-4f4f-a735-774502af7612", default, "tree"));
        Assert.Equal("Tactics_Masterclass_tree.pgn", tree.FileDownloadName);
        var text = System.Text.Encoding.UTF8.GetString(tree.FileContents);
        Assert.Contains("6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1", text);
        Assert.Contains("Rd8#", text);
        Assert.Contains("Bb5", text);
        Assert.Contains("Nc3", text);
    }

    [Fact]
    public async Task CoursePgn_ChessableRepertoireOrBook()
    {
        var id = await RealAsync();
        SetUser(id);
        await _chessable.AppendLiveAsync(id, "4711", GuestAccountServiceTests.Line("100"), "Repertoire-Kurs", "repertoire");
        await _chessable.AppendLiveAsync(id, "4712", GuestAccountServiceTests.Line("200"), "Buch-Kurs", "book");

        var rep = Assert.IsType<FileContentResult>(await _controller.CoursePgn("chessable", "4711", default));
        Assert.Contains("ChessableOid \"100\"", System.Text.Encoding.UTF8.GetString(rep.FileContents));
        var book = Assert.IsType<FileContentResult>(await _controller.CoursePgn("chessable", "4712", default));
        Assert.Contains("Nf3", System.Text.Encoding.UTF8.GetString(book.FileContents));
        // Live-Anhängen legt keinen Import-Satz an → Ersatzname statt des Dateinamens chessable-u{id}-{bid}.
        Assert.Equal("Chessable_4712.pgn", book.FileDownloadName);
    }

    [Fact]
    public async Task CoursePgn_FormatTree_MergesLines()
    {
        var id = await RealAsync();
        SetUser(id);
        var lines = CoursePgn + "\n" + CoursePgn.Replace("2. Nf3", "2. Nc3");
        await _external.ImportAsync(id, new ExternalCourseImportInputDto { Source = "chesscom", CourseId = "kurs", CourseName = "Kurs", Pgn = lines });

        var asLines = Assert.IsType<FileContentResult>(await _controller.CoursePgn("chesscom", "kurs", default, "lines"));
        Assert.Equal(lines, System.Text.Encoding.UTF8.GetString(asLines.FileContents));
        var tree = Assert.IsType<FileContentResult>(await _controller.CoursePgn("chesscom", "kurs", default, "tree"));
        Assert.Equal("Kurs_tree.pgn", tree.FileDownloadName);
        Assert.Contains("2. Nf3 (2. Nc3)", System.Text.Encoding.UTF8.GetString(tree.FileContents));
        Assert.IsType<BadRequestObjectResult>(await _controller.CoursePgn("chesscom", "kurs", default, "zip"));

        // scope=chapter (1.175.0): je Kapitel ([Black]) ein Baum; eigener Dateiname; unbekannter scope → 400
        var perChapter = Assert.IsType<FileContentResult>(await _controller.CoursePgn("chesscom", "kurs", default, "tree", "chapter"));
        Assert.Equal("Kurs_chapters_tree.pgn", perChapter.FileDownloadName);
        Assert.Contains("2. Nf3 (2. Nc3)", System.Text.Encoding.UTF8.GetString(perChapter.FileContents));
        Assert.IsType<BadRequestObjectResult>(await _controller.CoursePgn("chesscom", "kurs", default, "tree", "x"));
    }

    [Fact]
    public async Task CoursePgn_NothingStored_404_BadInput_400()
    {
        var id = await RealAsync();
        SetUser(id);
        var missing = Assert.IsType<NotFoundObjectResult>(await _controller.CoursePgn("chessable", "999", default));
        // „nicht importiert“ ist am Code erkennbar — ein nackter 404 heißt für RepCheck „RookHub zu alt“.
        Assert.Contains("not_imported", System.Text.Json.JsonSerializer.Serialize(missing.Value));
        Assert.IsType<NotFoundObjectResult>(await _controller.CoursePgn("chesscom", "kurs", default));
        Assert.IsType<BadRequestObjectResult>(await _controller.CoursePgn("chessable", "abc", default));
        Assert.IsType<BadRequestObjectResult>(await _controller.CoursePgn("lichess", "x", default));
    }

    [Theory]
    [InlineData("Caro-Kann: Main Line", "Caro-Kann-_Main_Line.pgn")]
    [InlineData("", "course.pgn")]
    [InlineData("../../etc/passwd", "etc-passwd.pgn")]
    public void DownloadName_IsSafe(string name, string expected)
        => Assert.Equal(expected, ExtensionGuestController.DownloadName(name));

    [Fact]
    public void RequireRealAccount_BlocksGuests_LetsAccountsThrough()
    {
        var filter = new RequireRealAccountAttribute();
        ActionExecutingContext Ctx(ClaimsPrincipal user) => new(
            new ActionContext(new DefaultHttpContext { User = user }, new RouteData(), new ActionDescriptor()),
            new List<IFilterMetadata>(), new Dictionary<string, object?>(), new object());

        var guest = Ctx(Principal(1, guest: true));
        filter.OnActionExecuting(guest);
        var res = Assert.IsType<ObjectResult>(guest.Result);
        Assert.Equal(403, res.StatusCode);
        Assert.Contains(RequireRealAccountAttribute.ErrorCode, System.Text.Json.JsonSerializer.Serialize(res.Value));

        var real = Ctx(Principal(2, guest: false));
        filter.OnActionExecuting(real);
        Assert.Null(real.Result);
    }

    [Fact]
    public void ShareAndGameEndpoints_OpenForGuests_Since1179()
    {
        // Bis 1.178 trugen sie [RequireRealAccount]; seit 1.179.0 dürfen Gäste alles (Vorgabe des Users 20.12.2026).
        foreach (var name in new[] { "SaveGame", "ShareLine", "KnownGames", "AnalyzeSavedGame" })
        {
            var m = typeof(ExtensionController).GetMethod(name)!;
            Assert.Empty(m.GetCustomAttributes(typeof(RequireRealAccountAttribute), false));
        }
    }
}
