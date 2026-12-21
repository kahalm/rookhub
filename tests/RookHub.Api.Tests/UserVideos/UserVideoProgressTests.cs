using System.Security.Claims;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using RookHub.Api.Controllers.UserVideos;
using RookHub.Api.Data;
using RookHub.Api.DTOs.UserVideos;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Ebooks;
using RookHub.Api.Services.UserVideos;

namespace RookHub.Api.Tests.UserVideos;

/// <summary>
/// Abspielstand gesicherter Videos (1.187.0): Stelle merken, „gesehen“ ab Ende bzw. 90 % (bleibt beim erneuten Ansehen),
/// als ungesehen markieren, nur eigene Videos, auch Gastprofile (Ausweis ?t=), Stand in Liste und Detail.
/// </summary>
public sealed class UserVideoProgressTests : IDisposable
{
    private readonly AppDbContext _db;
    private readonly UserVideoPaths _paths;

    public UserVideoProgressTests()
    {
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        _paths = new UserVideoPaths(Options.Create(new UserVideoOptions { Root = Path.GetTempPath(), MinFreeBytes = 0 }), Options.Create(new EbookOptions()));
    }

    public void Dispose() => _db.Dispose();

    private UserVideoProgressService Sut() => new(_db);

    private async Task<AppUser> UserAsync(string name, bool guest = false)
    {
        var u = new AppUser { Username = name, Email = name + "@example.org", PasswordHash = "x", IsGuest = guest };
        _db.AppUsers.Add(u);
        await _db.SaveChangesAsync();
        return u;
    }

    private async Task<UserVideo> VideoAsync(AppUser u, string vimeo = "1037656602", double duration = 600)
    {
        var f = new VideoFile { Source = "chessly", VimeoId = vimeo, FileName = "files/chessly/" + vimeo + ".mp4", DurationSec = duration };
        _db.VideoFiles.Add(f);
        await _db.SaveChangesAsync();
        var v = new UserVideo { UserId = u.Id, VideoFileId = f.Id, Source = "chessly", VimeoId = vimeo, Title = "Lektion", CourseId = "c1" };
        _db.UserVideos.Add(v);
        await _db.SaveChangesAsync();
        return v;
    }

    [Fact]
    public async Task SaveAsync_RemembersPosition_NotWatchedBelow90Percent()
    {
        var u = await UserAsync("anna");
        var v = await VideoAsync(u);

        var dto = await Sut().SaveAsync(u.Id, v.Id, new UserVideoProgressInputDto { PositionSec = 754.3, DurationSec = 1000 }, default);

        Assert.Equal(754.3, dto.PositionSec);
        Assert.Equal(1000, dto.DurationSec);
        Assert.False(dto.Watched);
        Assert.Null(dto.WatchedAt);
    }

    [Fact]
    public async Task SaveAsync_At90Percent_Watched_StaysWatchedWhenRewatching()
    {
        var u = await UserAsync("anna");
        var v = await VideoAsync(u, duration: 600);

        var first = await Sut().SaveAsync(u.Id, v.Id, new UserVideoProgressInputDto { PositionSec = 540 }, default);   // Länge aus der Datei
        Assert.True(first.Watched);
        var again = await Sut().SaveAsync(u.Id, v.Id, new UserVideoProgressInputDto { PositionSec = 12, DurationSec = 600 }, default);

        Assert.True(again.Watched);
        Assert.Equal(first.WatchedAt, again.WatchedAt);
        Assert.Equal(12, again.PositionSec);
        Assert.Equal(1, await _db.UserVideoProgress.CountAsync());
    }

    [Fact]
    public async Task SaveAsync_Ended_WatchedAtEnd_PositionClampedToDuration()
    {
        var u = await UserAsync("anna");
        var v = await VideoAsync(u, duration: 600);

        var ended = await Sut().SaveAsync(u.Id, v.Id, new UserVideoProgressInputDto { PositionSec = 100, DurationSec = 300, Ended = true }, default);
        Assert.True(ended.Watched);
        Assert.Equal(300, ended.PositionSec);

        var past = await Sut().SaveAsync(u.Id, v.Id, new UserVideoProgressInputDto { PositionSec = 9999, DurationSec = 300 }, default);
        Assert.Equal(300, past.PositionSec);
    }

    [Theory]
    [InlineData(-1, null)]
    [InlineData(double.NaN, null)]
    [InlineData(10, double.PositiveInfinity)]
    public async Task SaveAsync_InvalidNumbers_ValidationError(double pos, double? dur)
    {
        var u = await UserAsync("anna");
        var v = await VideoAsync(u);
        await Assert.ThrowsAsync<DomainValidationException>(() =>
            Sut().SaveAsync(u.Id, v.Id, new UserVideoProgressInputDto { PositionSec = pos, DurationSec = dur }, default));
    }

    [Fact]
    public async Task SaveAndClear_ForeignVideo_NotFound()
    {
        var owner = await UserAsync("anna");
        var other = await UserAsync("bert");
        var v = await VideoAsync(owner);

        await Assert.ThrowsAsync<NotFoundException>(() => Sut().SaveAsync(other.Id, v.Id, new UserVideoProgressInputDto { PositionSec = 5 }, default));
        await Assert.ThrowsAsync<NotFoundException>(() => Sut().ClearAsync(other.Id, v.Id, default));
        Assert.Empty(_db.UserVideoProgress);
    }

    [Fact]
    public async Task ClearAsync_MarksUnwatched_Idempotent()
    {
        var u = await UserAsync("anna");
        var v = await VideoAsync(u);
        await Sut().SaveAsync(u.Id, v.Id, new UserVideoProgressInputDto { PositionSec = 600, Ended = true }, default);

        await Sut().ClearAsync(u.Id, v.Id, default);
        await Sut().ClearAsync(u.Id, v.Id, default);

        Assert.Empty(_db.UserVideoProgress);
    }

    [Fact]
    public async Task ListAndGet_CarryOwnProgress()
    {
        var u = await UserAsync("anna");
        var v1 = await VideoAsync(u, "1");
        var v2 = await VideoAsync(u, "2");
        await Sut().SaveAsync(u.Id, v1.Id, new UserVideoProgressInputDto { PositionSec = 60, DurationSec = 600 }, default);
        var videos = new UserVideoService(_db, _paths);

        var list = await videos.ListAsync(u.Id, null, null, default);
        Assert.Equal(60, list.Single(x => x.Id == v1.Id).Progress!.PositionSec);
        Assert.Null(list.Single(x => x.Id == v2.Id).Progress);
        Assert.Equal(60, (await videos.GetAsync(u.Id, v1.Id, default)).Video.Progress!.PositionSec);
    }

    [Fact]
    public async Task DeleteVideo_RemovesOnlyItsProgress()
    {
        var u = await UserAsync("anna");
        var v1 = await VideoAsync(u, "1");
        var v2 = await VideoAsync(u, "2");
        await Sut().SaveAsync(u.Id, v1.Id, new UserVideoProgressInputDto { PositionSec = 60 }, default);
        await Sut().SaveAsync(u.Id, v2.Id, new UserVideoProgressInputDto { PositionSec = 60 }, default);

        await new UserVideoService(_db, _paths).DeleteAsync(u.Id, v1.Id, default);
        Assert.Equal([v2.Id], await _db.UserVideoProgress.Select(p => p.UserVideoId).ToListAsync());
    }

    [Fact]
    public async Task Controller_GuestWithAccessToken_CanSaveProgress_WithoutLogin()
    {
        var guest = await UserAsync("gast-1", guest: true);
        var v = await VideoAsync(guest);
        var tokens = new UserVideoAccessTokens(new EphemeralDataProtectionProvider());
        var controller = new UserVideosController(new UserVideoService(_db, _paths), tokens, _db, Sut())
        {
            ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext { User = new ClaimsPrincipal(new ClaimsIdentity()) } },
        };

        var denied = await controller.SaveProgress(v.Id, new UserVideoProgressInputDto { PositionSec = 30 }, "kaputt", default);
        Assert.IsType<UnauthorizedResult>(denied.Result);

        var ok = await controller.SaveProgress(v.Id, new UserVideoProgressInputDto { PositionSec = 30, DurationSec = 600 }, tokens.Issue(guest.Id).Token, default);
        var dto = Assert.IsType<UserVideoProgressDto>(Assert.IsType<OkObjectResult>(ok.Result).Value);
        Assert.Equal(30, dto.PositionSec);
    }

    [Fact]
    public async Task Controller_LoggedInGuest_ClearsProgress()
    {
        var guest = await UserAsync("gast-2", guest: true);
        var v = await VideoAsync(guest);
        await Sut().SaveAsync(guest.Id, v.Id, new UserVideoProgressInputDto { PositionSec = 600, Ended = true }, default);
        var controller = new UserVideosController(new UserVideoService(_db, _paths), new UserVideoAccessTokens(new EphemeralDataProtectionProvider()), _db, Sut())
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, guest.Id.ToString())], "test")),
                },
            },
        };

        Assert.IsType<NoContentResult>(await controller.ClearProgress(v.Id, default));
        Assert.Empty(_db.UserVideoProgress);
    }
}
