using System.Security.Claims;
using System.Text;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.Controllers.Repertoires;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Courses;
using RookHub.Api.Services.Repertoires;

namespace RookHub.Api.Tests.Repertoires;

/// <summary>„Eigene Änderungen sperren“: gesperrt sind die Wege des Nutzers, nicht die Kurswege.</summary>
public class RepertoireOwnEditsLockTests : IDisposable
{
    private const string Pgn = "[Event \"Italienisch\"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4 *\n";
    private static readonly DateTime Old = new(2020, 1, 1, 0, 0, 0, DateTimeKind.Utc);

    private readonly AppDbContext _db;
    private readonly RepertoireService _service;
    private readonly RepertoireController _controller;

    public RepertoireOwnEditsLockTests()
    {
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        var cache = new MemoryCache(new MemoryCacheOptions());
        _service = TestServices.Repertoire(_db, cache);
        _controller = new RepertoireController(_service, ReprocessTestHelper.Build(_db), new RecordingReprocessLauncher(),
            new RepertoireTrainingService(_db), new SharedLineService(_db),
            new RepertoirePositionLookupService(new RepertoireLineSource(_db, cache), _db, new RepertoirePositionIndexer(_db)),
            new FlashcardMarkService(_db), new RepertoireSimilarityService(new RepertoireLineSource(_db, cache)),
            TestServices.Conversion(_db, repertoire: _service));
    }

    public void Dispose() => _db.Dispose();

    private async Task<int> UserAsync(string name)
    {
        var user = new AppUser { Username = name, Email = $"{name}@test.com", PasswordHash = "x" };
        _db.AppUsers.Add(user);
        await _db.SaveChangesAsync();
        return user.Id;
    }

    private async Task<(Repertoire Rep, RepertoireFile File)> RepertoireAsync(int userId, bool locked)
    {
        var rep = new Repertoire
        {
            UserId = userId, Name = "Italienisch", Description = "Weiß", ChessableCourseId = "1",
            OwnEditsLocked = locked, UpdatedAt = Old,
        };
        var file = new RepertoireFile { Repertoire = rep, FileName = "a.pgn", PgnContent = Pgn, FileSize = Pgn.Length };
        _db.RepertoireFiles.Add(file);
        await _db.SaveChangesAsync();
        return (rep, file);
    }

    private void SignIn(int userId) => _controller.ControllerContext = new ControllerContext
    {
        HttpContext = new DefaultHttpContext
        {
            User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, userId.ToString())], "Test")),
        },
    };

    private static FormFile Upload()
    {
        var bytes = Encoding.UTF8.GetBytes(Pgn);
        return new FormFile(new MemoryStream(bytes), 0, bytes.Length, "file", "b.pgn");
    }

    private static MemoryStream Stream() => new(Encoding.UTF8.GetBytes(Pgn));

    [Fact]
    public async Task Create_NewRepertoire_IsNotLocked()
    {
        var user = await UserAsync("owner");
        var dto = await _service.CreateAsync(user, new CreateRepertoireDto { Name = "Neu" });
        Assert.False(dto.OwnEditsLocked);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Update_OnlyTheLock_KeepsUpdatedAt(bool locked)
    {
        var user = await UserAsync("owner");
        var (rep, _) = await RepertoireAsync(user, !locked);

        var dto = await _service.UpdateAsync(rep.Id, user, new UpdateRepertoireDto { OwnEditsLocked = locked });

        Assert.Equal(locked, dto.OwnEditsLocked);
        Assert.Equal(Old, dto.UpdatedAt);
        var stored = await _db.Repertoires.AsNoTracking().SingleAsync(r => r.Id == rep.Id);
        Assert.Equal((locked, Old), (stored.OwnEditsLocked, stored.UpdatedAt));
    }

    [Fact]
    public async Task Update_LockWithUnchangedFields_KeepsUpdatedAt()
    {
        var user = await UserAsync("owner");
        var (rep, _) = await RepertoireAsync(user, false);

        var dto = await _service.UpdateAsync(rep.Id, user, new UpdateRepertoireDto
        {
            Name = rep.Name, Description = rep.Description, IsPublic = rep.IsPublic, Kind = rep.Kind,
            UseForExtension = rep.UseForExtension, ChessableCourseId = "1", UpdateChessableCourseId = true, OwnEditsLocked = true,
        });

        Assert.True(dto.OwnEditsLocked);
        Assert.Equal(Old, dto.UpdatedAt);
    }

    [Fact]
    public async Task Update_LockTogetherWithAChange_MovesUpdatedAt()
    {
        var user = await UserAsync("owner");
        var (rep, _) = await RepertoireAsync(user, false);

        var dto = await _service.UpdateAsync(rep.Id, user, new UpdateRepertoireDto { Name = "Spanisch", OwnEditsLocked = true });

        Assert.True(dto.UpdatedAt > Old);
    }

    [Fact]
    public async Task Update_WithoutTheLockField_KeepsTheLockAndMovesUpdatedAt()
    {
        var user = await UserAsync("owner");
        var (rep, _) = await RepertoireAsync(user, true);

        var dto = await _service.UpdateAsync(rep.Id, user, new UpdateRepertoireDto { Name = rep.Name });

        Assert.True(dto.OwnEditsLocked);
        Assert.True(dto.UpdatedAt > Old);
    }

    [Fact]
    public async Task ListAndDetail_CarryTheLock_SharedCopyDoesNot()
    {
        var owner = await UserAsync("owner");
        var friend = await UserAsync("friend");
        var (rep, _) = await RepertoireAsync(owner, true);
        _db.RepertoireShares.Add(new RepertoireShare { RepertoireId = rep.Id, OwnerId = owner, RecipientId = friend });
        await _db.SaveChangesAsync();

        Assert.True(Assert.Single(await _service.GetAllAsync(owner)).OwnEditsLocked);
        Assert.True((await _service.GetByIdAsync(rep.Id, owner)).OwnEditsLocked);
        Assert.False(Assert.Single(await _service.GetAllAsync(friend)).OwnEditsLocked);
        Assert.False((await _service.GetByIdAsync(rep.Id, friend)).OwnEditsLocked);
    }

    [Fact]
    public async Task UploadFile_Locked_Is409WithCodeAndStoresNothing()
    {
        var user = await UserAsync("owner");
        var (rep, _) = await RepertoireAsync(user, true);
        SignIn(user);

        var ex = await Assert.ThrowsAsync<ConflictException>(() => _controller.UploadFile(rep.Id, Upload()));

        Assert.Equal("own_edits_locked", ex.Code);
        Assert.Equal(1, await _db.RepertoireFiles.CountAsync());
    }

    [Fact]
    public async Task DeleteFile_Locked_Is409WithCodeAndKeepsTheFile()
    {
        var user = await UserAsync("owner");
        var (rep, file) = await RepertoireAsync(user, true);
        SignIn(user);

        var ex = await Assert.ThrowsAsync<ConflictException>(() => _controller.DeleteFile(rep.Id, file.Id));

        Assert.Equal("own_edits_locked", ex.Code);
        Assert.Equal(1, await _db.RepertoireFiles.CountAsync());
    }

    [Fact]
    public async Task UploadAndDelete_SomeoneElsesLockedRepertoire_Stay404()
    {
        var owner = await UserAsync("owner");
        var (rep, file) = await RepertoireAsync(owner, true);
        SignIn(await UserAsync("other"));

        await Assert.ThrowsAsync<NotFoundException>(() => _controller.UploadFile(rep.Id, Upload()));
        await Assert.ThrowsAsync<NotFoundException>(() => _controller.DeleteFile(rep.Id, file.Id));
    }

    [Fact]
    public async Task UploadAndDelete_Unlocked_Work()
    {
        var user = await UserAsync("owner");
        var (rep, file) = await RepertoireAsync(user, false);
        SignIn(user);

        Assert.IsType<OkObjectResult>((await _controller.UploadFile(rep.Id, Upload())).Result);
        Assert.IsType<NoContentResult>(await _controller.DeleteFile(rep.Id, file.Id));
    }

    [Fact]
    public async Task ServiceUploadAndDelete_Locked_StillWork_ForCourseUpdates()
    {
        var user = await UserAsync("owner");
        var (rep, file) = await RepertoireAsync(user, true);

        await _service.UploadFileAsync(rep.Id, user, "b.pgn", Stream());
        await _service.DeleteFileAsync(rep.Id, file.Id, user);

        Assert.Equal("b.pgn", (await _db.RepertoireFiles.AsNoTracking().SingleAsync()).FileName);
    }

    [Fact]
    public async Task Delete_WholeRepertoire_Locked_StillWorks()
    {
        var user = await UserAsync("owner");
        var (rep, _) = await RepertoireAsync(user, true);
        SignIn(user);

        Assert.IsType<NoContentResult>(await _controller.Delete(rep.Id));
        Assert.Empty(_db.Repertoires);
    }
}
