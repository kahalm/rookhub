using System.Security.Claims;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Controllers.UserVideos;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Chessable;
using RookHub.Api.DTOs.UserVideos;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Chessable;
using RookHub.Api.Services.Social;

namespace RookHub.Api.Tests.UserVideos;

/// <summary>Pausier-Schutz von RepCheck (≥ 1.88.6): unerwartete Anbieter-Antworten beim „Videos sichern“ — Log immer, Admin-Nachricht
/// nur bei „blocked“ und höchstens 1× je Nutzer in 24 h; der Endpunkt prüft Quelle, Abrufart und Vimeo-Id.</summary>
public class VideoUnexpectedResponseTests : IDisposable
{
    private readonly AppDbContext _db;
    private readonly CapturingLogger<ChessableResponseAlertService> _log = new();
    private readonly ChessableResponseAlertService _service;

    public VideoUnexpectedResponseTests()
    {
        var options = new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options;
        _db = new AppDbContext(options);
        _service = new ChessableResponseAlertService(_db, new AdminMessageService(_db, new NotificationService(_db)), _log);
        _db.AppUsers.Add(new AppUser { Id = 1, Username = "admin", PasswordHash = "x", IsAdmin = true });
        _db.AppUsers.Add(new AppUser { Id = 7, Username = "felix", PasswordHash = "x" });
        _db.SaveChanges();
    }

    public void Dispose() => _db.Dispose();

    private static VideoUnexpectedResponseInputDto Meldung(bool blocked = true, int status = 403, string reason = "http") => new()
    {
        Source = "chessable", Endpoint = "vimeo", VimeoId = "1133955738", CourseId = "207313", Host = "vod-adaptive-ak.vimeocdn.com",
        Url = "https://vod-adaptive-ak.vimeocdn.com/exp=…~acl=…~hmac=…/a.mp4", Status = status, Reason = reason, ContentType = "text/html",
        Blocked = blocked, Snippet = "<html>Forbidden</html>", ExtensionVersion = "1.88.6", Browser = "chrome",
    };

    [Fact]
    public async Task ReportVideoAsync_Blocked_LogsAndSendsOneAdminMessagePerDay()
    {
        var r1 = await _service.ReportVideoAsync(7, Meldung());
        var r2 = await _service.ReportVideoAsync(7, Meldung(status: 429));
        Assert.Equal(new ChessableUnexpectedResponseResultDto(true, true), r1);
        Assert.True(r2.AdminNotified);
        Assert.Equal(2, _log.Events.Count(e => e.Message.Contains("VideoProviderUnexpectedResponse")));
        var nachrichten = await _db.AdminMessages.Where(m => m.UserId == 7 && !m.FromAdmin).ToListAsync();
        var n = Assert.Single(nachrichten);
        Assert.StartsWith(ChessableResponseAlertService.VideoBlockedMessagePrefix, n.Body);
        Assert.Contains("Vimeo 1133955738", n.Body);
        Assert.Contains("HTTP 403", n.Body);
    }

    [Fact]
    public async Task ReportVideoAsync_NotBlocked_OnlyLogs()
    {
        var r = await _service.ReportVideoAsync(7, Meldung(blocked: false, status: 404));
        Assert.Equal(new ChessableUnexpectedResponseResultDto(false, false), r);
        Assert.Single(_log.Events, e => e.Message.Contains("VideoProviderUnexpectedResponse"));
        Assert.False(await _db.AdminMessages.AnyAsync());
    }

    private static ExtensionVideosController Controller()
    {
        var c = new ExtensionVideosController(null!, null!, null!, null!);
        c.ControllerContext = new ControllerContext
        {
            HttpContext = new DefaultHttpContext { User = new ClaimsPrincipal(new ClaimsIdentity(new[] { new Claim(ClaimTypes.NameIdentifier, "7") }, "test")) },
        };
        return c;
    }

    [Theory]
    [InlineData("chessly", "course", "", true)]
    [InlineData("Chessable", null, "123", true)]
    [InlineData("chesscom", "vimeo", "123", false)]
    [InlineData("chessly", "getList", "123", false)]
    [InlineData("chessly", "vimeo", "12a", false)]
    public async Task UnexpectedResponse_ValidatesSourceEndpointAndVimeoId(string source, string? endpoint, string vimeoId, bool ok)
    {
        var dto = Meldung(blocked: false);
        dto.Source = source; dto.Endpoint = endpoint; dto.VimeoId = vimeoId;
        var res = await Controller().UnexpectedResponse(dto, _service, CancellationToken.None);
        if (ok) Assert.IsType<OkObjectResult>(res);
        else Assert.IsType<BadRequestObjectResult>(res);
    }

    [Fact]
    public void Lists_AreLiteral()
    {
        Assert.Equal(new[] { "chessable", "chessly" }, ExtensionVideosController.UnexpectedSources.Order());
        Assert.Equal(new[] { "course", "vimeo" }, ExtensionVideosController.UnexpectedEndpoints.Order());
    }
}
