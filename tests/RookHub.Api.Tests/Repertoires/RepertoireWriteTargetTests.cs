using System.Security.Claims;
using System.Text.Json;
using System.Text.Json.Serialization;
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

/// <summary>Schreibziel je Farbe: je Nutzer und Farbe höchstens ein Repertoire, ohne UpdatedAt zu ändern.</summary>
public class RepertoireWriteTargetTests : IDisposable
{
    private static readonly DateTime Old = new(2020, 1, 1, 0, 0, 0, DateTimeKind.Utc);
    private static readonly JsonSerializerOptions Wire =
        new(JsonSerializerDefaults.Web) { Converters = { new JsonStringEnumConverter() } };   // wie ControllersSetup

    private readonly AppDbContext _db;
    private readonly RepertoireService _service;
    private readonly RepertoireWriteTargetService _targets;
    private readonly RepertoireController _controller;

    public RepertoireWriteTargetTests()
    {
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        var cache = new MemoryCache(new MemoryCacheOptions());
        _service = TestServices.Repertoire(_db, cache);
        _targets = new RepertoireWriteTargetService(_db);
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

    private async Task<int> RepertoireAsync(int userId, string name = "Italienisch",
        RepertoireWriteTarget target = RepertoireWriteTarget.None, bool locked = false, string? opponentJson = null)
    {
        var rep = new Repertoire
        {
            UserId = userId, Name = name, WriteTarget = target, OwnEditsLocked = locked, OpponentJson = opponentJson, UpdatedAt = Old,
        };
        _db.Repertoires.Add(rep);
        await _db.SaveChangesAsync();
        return rep.Id;
    }

    private Task<Repertoire> StoredAsync(int id) => _db.Repertoires.AsNoTracking().SingleAsync(r => r.Id == id);

    private void SignIn(int userId) => _controller.ControllerContext = new ControllerContext
    {
        HttpContext = new DefaultHttpContext
        {
            User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, userId.ToString())], "Test")),
        },
    };

    [Theory]
    [InlineData("none", RepertoireWriteTarget.None)]
    [InlineData("w", RepertoireWriteTarget.White)]
    [InlineData("b", RepertoireWriteTarget.Black)]
    [InlineData("both", RepertoireWriteTarget.Both)]
    public void JsonValues_AreLiteral_BothWays(string wire, RepertoireWriteTarget value)
    {
        Assert.Equal($"\"{wire}\"", JsonSerializer.Serialize(value, Wire));
        Assert.Equal(value, JsonSerializer.Deserialize<SetWriteTargetDto>($"{{\"color\":\"{wire}\"}}", Wire)!.Color);
        Assert.Contains($"\"writeTarget\":\"{wire}\"", JsonSerializer.Serialize(new RepertoireDto { WriteTarget = value }, Wire));
    }

    [Theory]
    [InlineData(RepertoireWriteTarget.White, RepertoireWriteTarget.White, RepertoireWriteTarget.None)]
    [InlineData(RepertoireWriteTarget.White, RepertoireWriteTarget.Black, RepertoireWriteTarget.White)]
    [InlineData(RepertoireWriteTarget.Both, RepertoireWriteTarget.White, RepertoireWriteTarget.Black)]
    [InlineData(RepertoireWriteTarget.Both, RepertoireWriteTarget.Black, RepertoireWriteTarget.White)]
    [InlineData(RepertoireWriteTarget.White, RepertoireWriteTarget.Both, RepertoireWriteTarget.None)]
    [InlineData(RepertoireWriteTarget.Black, RepertoireWriteTarget.None, RepertoireWriteTarget.Black)]
    public async Task Set_TakesOnlyTheColourAwayFromTheOldTarget_AndKeepsUpdatedAt(
        RepertoireWriteTarget before, RepertoireWriteTarget chosen, RepertoireWriteTarget oldAfter)
    {
        var user = await UserAsync("owner");
        var old = await RepertoireAsync(user, "Alt", before);
        var next = await RepertoireAsync(user, "Neu");

        await _targets.SetAsync(user, next, chosen);

        var a = await StoredAsync(old);
        var b = await StoredAsync(next);
        Assert.Equal((oldAfter, Old), (a.WriteTarget, a.UpdatedAt));
        Assert.Equal((chosen, Old), (b.WriteTarget, b.UpdatedAt));
    }

    [Fact]
    public async Task Set_ReplacesTheValueOfTheSameRepertoire_AndLeavesOtherUsersAlone()
    {
        var user = await UserAsync("owner");
        var other = await UserAsync("other");
        var mine = await RepertoireAsync(user, target: RepertoireWriteTarget.Both);
        var theirs = await RepertoireAsync(other, target: RepertoireWriteTarget.Both);

        await _targets.SetAsync(user, mine, RepertoireWriteTarget.White);

        Assert.Equal(RepertoireWriteTarget.White, (await StoredAsync(mine)).WriteTarget);
        Assert.Equal(RepertoireWriteTarget.Both, (await StoredAsync(theirs)).WriteTarget);
    }

    [Fact]
    public async Task Put_ForeignSharedOrUnknown_Is404()
    {
        var owner = await UserAsync("owner");
        var friend = await UserAsync("friend");
        var rep = await RepertoireAsync(owner);
        _db.RepertoireShares.Add(new RepertoireShare { RepertoireId = rep, OwnerId = owner, RecipientId = friend });
        await _db.SaveChangesAsync();
        SignIn(friend);

        await Assert.ThrowsAsync<NotFoundException>(() => Put(rep, RepertoireWriteTarget.White));
        await Assert.ThrowsAsync<NotFoundException>(() => Put(rep + 100, RepertoireWriteTarget.White));
        Assert.Equal(RepertoireWriteTarget.None, (await StoredAsync(rep)).WriteTarget);
    }

    private Task<IActionResult> Put(int id, RepertoireWriteTarget? color) =>
        _controller.SetWriteTarget(id, new SetWriteTargetDto { Color = color }, _targets, default);

    [Theory]
    [InlineData("Prep: Huber 2026", null)]
    [InlineData("Gegner", "{\"opponent\":\"prep:42\",\"name\":\"Huber\",\"color\":\"w\",\"params\":{}}")]
    public async Task Put_Preparation_Is400WithCode_ButCanStillBeCleared(string name, string? opponentJson)
    {
        var user = await UserAsync("owner");
        var rep = await RepertoireAsync(user, name, opponentJson: opponentJson);
        SignIn(user);

        var ex = await Assert.ThrowsAsync<DomainValidationException>(() => Put(rep, RepertoireWriteTarget.White));

        Assert.Equal("write_target_prep", ex.Code);
        Assert.IsType<NoContentResult>(await Put(rep, RepertoireWriteTarget.None));
    }

    [Fact]
    public async Task Put_Locked_Is409WithCode()
    {
        var user = await UserAsync("owner");
        var rep = await RepertoireAsync(user, locked: true);
        SignIn(user);

        var ex = await Assert.ThrowsAsync<ConflictException>(() => Put(rep, RepertoireWriteTarget.White));

        Assert.Equal("own_edits_locked", ex.Code);
        Assert.Equal(RepertoireWriteTarget.None, (await StoredAsync(rep)).WriteTarget);
    }

    [Fact]
    public async Task Put_UnknownNumber_Is400()
    {
        var user = await UserAsync("owner");
        var rep = await RepertoireAsync(user);
        SignIn(user);

        await Assert.ThrowsAsync<DomainValidationException>(() => Put(rep, (RepertoireWriteTarget)7));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("Spanisch")]
    public async Task Update_Lock_ClearsTheWriteTarget_AndOnlyARealChangeMovesUpdatedAt(string? newName)
    {
        var user = await UserAsync("owner");
        var rep = await RepertoireAsync(user, target: RepertoireWriteTarget.Both);

        var dto = await _service.UpdateAsync(rep, user, new UpdateRepertoireDto { Name = newName, OwnEditsLocked = true });

        Assert.Equal(RepertoireWriteTarget.None, dto.WriteTarget);
        var stored = await StoredAsync(rep);
        Assert.Equal(RepertoireWriteTarget.None, stored.WriteTarget);
        Assert.Equal(newName is null, stored.UpdatedAt == Old);
    }

    [Fact]
    public async Task Update_Unlock_KeepsTheWriteTarget()
    {
        var user = await UserAsync("owner");
        var rep = await RepertoireAsync(user, target: RepertoireWriteTarget.White);

        var dto = await _service.UpdateAsync(rep, user, new UpdateRepertoireDto { OwnEditsLocked = false });

        Assert.Equal(RepertoireWriteTarget.White, dto.WriteTarget);
    }

    [Fact]
    public async Task ListAndDetail_CarryTheTarget_SharedCopyDoesNot()
    {
        var owner = await UserAsync("owner");
        var friend = await UserAsync("friend");
        var rep = await RepertoireAsync(owner, target: RepertoireWriteTarget.Black);
        _db.RepertoireShares.Add(new RepertoireShare { RepertoireId = rep, OwnerId = owner, RecipientId = friend });
        await _db.SaveChangesAsync();

        Assert.Equal(RepertoireWriteTarget.Black, Assert.Single(await _service.GetAllAsync(owner)).WriteTarget);
        Assert.Equal(RepertoireWriteTarget.Black, (await _service.GetByIdAsync(rep, owner)).WriteTarget);
        Assert.Equal(RepertoireWriteTarget.None, Assert.Single(await _service.GetAllAsync(friend)).WriteTarget);
        Assert.Equal(RepertoireWriteTarget.None, (await _service.GetByIdAsync(rep, friend)).WriteTarget);
    }
}
