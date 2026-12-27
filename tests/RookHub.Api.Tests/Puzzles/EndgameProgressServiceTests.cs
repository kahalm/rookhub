using System.Reflection;
using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Controllers.Puzzles;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Puzzles;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Puzzles;

namespace RookHub.Api.Tests.Puzzles;

/// <summary>Endspieltrainer im Konto: Zähler je Gerät, Einstellungen, Grenzen. Gleichzeitigkeit: EndgameProgressSqlTests.</summary>
public class EndgameProgressServiceTests : IDisposable
{
    private const string Phone = "11111111-1111-1111-1111-111111111111", Desktop = "22222222-2222-2222-2222-222222222222";

    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
    private readonly EndgameProgressService _service;

    public EndgameProgressServiceTests() => _service = new EndgameProgressService(_db);

    public void Dispose() => _db.Dispose();

    private async Task<int> UserAsync(string name = "anna")
    {
        var u = new AppUser { Username = name, PasswordHash = "x" };
        _db.AppUsers.Add(u);
        await _db.SaveChangesAsync();
        return u.Id;
    }

    private static SaveEndgameProgressDto Dto(string device, params (string Key, int Solved, int? Best)[] progress) => new()
    {
        DeviceId = device, Progress = progress.ToDictionary(p => p.Key, p => new EndgameCountDto { Solved = p.Solved, Best = p.Best }),
    };

    private static SaveEndgameProgressDto Settings((string, string)[]? changed = null, (string, string)[]? initial = null, string device = Phone, int seq = 1) => new()
    {
        DeviceId = device, Changed = (changed ?? []).ToDictionary(c => c.Item1, c => new EndgameChangeDto { Value = c.Item2, Seq = seq }), Initial = (initial ?? []).ToDictionary(c => c.Item1, c => c.Item2),
    };

    [Fact]
    public async Task Sync_TwoDevices_CountSeparately_AndRepeatingChangesNothing()
    {
        var user = await UserAsync();
        await _service.SyncAsync(user, Dto(Phone, ("queen", 3, 2), ("rook", 1, null)));
        for (var i = 0; i < 3; i++) await _service.SyncAsync(user, Dto(Desktop, ("queen", 4, 5)));

        var onPhone = await _service.SyncAsync(user, Dto(Phone));
        Assert.Equal((3, 2), (onPhone.Own["queen"].Solved, onPhone.Own["queen"].Best));
        Assert.Equal((4, 5), (onPhone.Others["queen"].Solved, onPhone.Others["queen"].Best));
        Assert.Null(onPhone.Own["rook"].Best);
        Assert.False(onPhone.Others.ContainsKey("rook"));

        var all = await _service.GetAsync(user);
        Assert.Empty(all.Own);
        Assert.Equal((7, 2), (all.Others["queen"].Solved, all.Others["queen"].Best));
    }

    [Fact]
    public async Task Sync_OutdatedState_NeverLowersTheCounters()
    {
        var user = await UserAsync();
        await _service.SyncAsync(user, Dto(Phone, ("queen", 5, 1)));
        var after = await _service.SyncAsync(user, Dto(Phone, ("queen", 2, 4)));
        Assert.Equal((5, 1), (after.Own["queen"].Solved, after.Own["queen"].Best));
        after = await _service.SyncAsync(user, Dto(Phone, ("queen", 6, null)));
        Assert.Equal((6, 1), (after.Own["queen"].Solved, after.Own["queen"].Best));
    }

    [Fact]
    public async Task Sync_ChangedSettingWins_InitialOnlyFillsAGap()
    {
        var user = await UserAsync();
        await _service.SyncAsync(user, Settings(initial: [("hard", "on"), ("strength", "easy")]));
        var after = await _service.SyncAsync(user, Settings(changed: [("hard", "off")], initial: [("strength", "strong"), ("hard", "on"), ("tip", "on")]));
        Assert.Equal(new Dictionary<string, string> { ["hard"] = "off", ["strength"] = "easy", ["tip"] = "on" }, after.Settings);
    }

    [Fact]
    public async Task Sync_RepeatedOrOvertakenChange_DoesNotOverwriteTheNewerOneOfAnotherDevice()
    {
        var user = await UserAsync();
        Assert.Equal(3, (await _service.SyncAsync(user, Settings(changed: [("hard", "on")], seq: 3))).Seq);
        await _service.SyncAsync(user, Settings(changed: [("hard", "off")], device: Desktop, seq: 1));

        // Die Antwort ging verloren: dasselbe noch einmal, diesmal mit einer wirklich neuen Änderung daneben.
        var repeat = Settings(changed: [("hard", "on"), ("tip", "on")], seq: 3);
        repeat.Changed["tip"].Seq = 4;
        var after = await _service.SyncAsync(user, repeat);
        Assert.Equal(new Dictionary<string, string> { ["hard"] = "off", ["tip"] = "on" }, after.Settings);
        Assert.Equal(4, after.Seq);

        after = await _service.SyncAsync(user, Settings(changed: [("tip", "off")], seq: 2));
        Assert.Equal(("on", 4), (after.Settings["tip"], after.Seq));
        Assert.Equal("off", (await _service.SyncAsync(user, Settings(changed: [("tip", "off")], seq: 5))).Settings["tip"]);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(EndgameProgressService.MaxSeq + 1)]
    public async Task Sync_InvalidSeq_IsRejected(int seq)
    {
        var user = await UserAsync();
        await Assert.ThrowsAsync<DomainValidationException>(() => _service.SyncAsync(user, Settings(changed: [("hard", "on")], seq: seq)));
    }

    [Fact]
    public async Task Sync_DeletedAccount_GetsNothingBack()
    {
        var user = await UserAsync();
        _db.AppUsers.Single().DeletedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync();
        await Assert.ThrowsAsync<NotFoundException>(() => _service.SyncAsync(user, Dto(Phone, ("queen", 1, 0))));
        Assert.Empty(_db.EndgameProgresses);
    }

    [Fact]
    public async Task Sync_KeysOfANewerVersion_AreKept()
    {
        var user = await UserAsync();
        await _service.SyncAsync(user, Settings(changed: [("future-switch:x", "seven")]));
        await _service.SyncAsync(user, Dto(Phone, ("future-theme", 1, 0)));
        var after = await _service.SyncAsync(user, Dto(Phone, ("queen", 1, 0)));
        Assert.Equal("seven", after.Settings["future-switch:x"]);
        Assert.Equal(1, after.Own["future-theme"].Solved);
    }

    [Fact]
    public async Task Sync_AccountsStaySeparate_EvenOnTheSameDevice()
    {
        var (anna, bert) = (await UserAsync(), await UserAsync("bert"));
        await _service.SyncAsync(anna, Dto(Phone, ("queen", 2, 0)));
        await _service.SyncAsync(anna, Settings(changed: [("hard", "on")]));
        var other = await _service.SyncAsync(bert, Dto(Phone));
        Assert.Empty(other.Own);
        Assert.Empty(other.Others);
        Assert.Empty(other.Settings);
    }

    public static TheoryData<string, int, int?> Invalid => new()
    {
        { "", 1, 0 }, { "a b", 1, 0 }, { "ä", 1, 0 }, { "queen\n", 1, 0 }, { new string('a', 65), 1, 0 },
        { "queen", 0, 0 }, { "queen", -1, 0 }, { "queen", EndgameProgressService.MaxSolved + 1, 0 }, { "queen", 1, -1 }, { "queen", 1, EndgameProgressService.MaxBest + 1 },
    };

    [Theory]
    [MemberData(nameof(Invalid))]
    public async Task Sync_InvalidProgress_IsRejected(string key, int solved, int? best)
    {
        var user = await UserAsync();
        await Assert.ThrowsAsync<DomainValidationException>(() => _service.SyncAsync(user, Dto(Phone, (key, solved, best))));
        Assert.Empty(_db.EndgameProgresses);
    }

    [Theory]
    [InlineData("")]
    [InlineData("1234")]
    [InlineData("zzzzzzzz-1111-1111-1111-111111111111")]
    [InlineData(Phone + "\n")]
    [InlineData("11111111111111111111111111111111\n")]
    [InlineData(Phone + "1")]
    public async Task Sync_InvalidDevice_IsRejected(string device) =>
        await Assert.ThrowsAsync<DomainValidationException>(() => _service.SyncAsync(1, Dto(device, ("queen", 1, 0))));

    [Theory]
    [InlineData("hard", "")]
    [InlineData("hard", "a\tb")]
    [InlineData("hard", null)]
    [InlineData("ha rd", "on")]
    public async Task Sync_InvalidSetting_IsRejected(string key, string? value)
    {
        var user = await UserAsync();
        await Assert.ThrowsAsync<DomainValidationException>(() => _service.SyncAsync(user, Settings(changed: [(key, value!)])));
        await Assert.ThrowsAsync<DomainValidationException>(() => _service.SyncAsync(user, Settings(initial: [(key, value!)])));
        await Assert.ThrowsAsync<DomainValidationException>(() => _service.SyncAsync(user, Settings(changed: [("hard", new string('x', 65))])));
    }

    [Fact]
    public async Task Sync_LimitsKeysAndDevicesPerAccount()
    {
        var user = await UserAsync();
        (string, int, int?)[] Many(string prefix, int n) => Enumerable.Range(0, n).Select(i => ($"{prefix}{i}", 1, (int?)null)).ToArray();
        (string, string)[] Values(string prefix, int n) => Enumerable.Range(0, n).Select(i => ($"{prefix}{i}", "on")).ToArray();

        await Assert.ThrowsAsync<DomainValidationException>(() => _service.SyncAsync(user, Dto(Phone, Many("a", EndgameProgressService.MaxKeys + 1))));
        await _service.SyncAsync(user, Dto(Phone, Many("a", EndgameProgressService.MaxKeys)));
        await Assert.ThrowsAsync<DomainValidationException>(() => _service.SyncAsync(user, Dto(Phone, ("b", 1, null))));
        _db.ChangeTracker.Clear();
        await _service.SyncAsync(user, Settings(changed: Values("a", EndgameProgressService.MaxKeys)));
        await Assert.ThrowsAsync<DomainValidationException>(() => _service.SyncAsync(user, Settings(changed: [("b", "on")], seq: 2)));
        _db.ChangeTracker.Clear();

        for (var i = 1; i < EndgameProgressService.MaxDevices; i++) await _service.SyncAsync(user, Dto(Guid.NewGuid().ToString(), ("queen", 1, null)));
        // Ein Gerät zu viel: seine Zähler fehlen (und das wird gemeldet), Einstellungen und Mitlesen gehen weiter.
        var dto = Settings(changed: [("a0", "off")], device: Desktop);
        dto.Progress["queen"] = new EndgameCountDto { Solved = 5 };
        var over = await _service.SyncAsync(user, dto);
        Assert.True(over.Full);
        Assert.Empty(over.Own);
        Assert.Equal((EndgameProgressService.MaxDevices - 1, "off"), (over.Others["queen"].Solved, over.Settings["a0"]));
        Assert.False((await _service.SyncAsync(user, Dto(Desktop))).Full);
        Assert.False((await _service.SyncAsync(user, Dto(Phone, ("a0", 2, null)))).Full);
    }

    [Fact]
    public async Task Sync_ManyDevicesChangingSettings_DropTheOldestNumber()
    {
        var user = await UserAsync();
        await _service.SyncAsync(user, Settings(changed: [("hard", "on")]));
        for (var i = 0; i < EndgameProgressService.MaxDevices; i++)
            await _service.SyncAsync(user, Settings(changed: [("hard", "off")], device: Guid.NewGuid().ToString()));
        Assert.Equal(EndgameProgressService.MaxDevices, await _db.EndgameDevices.CountAsync());
        Assert.False(await _db.EndgameDevices.AnyAsync(d => d.DeviceId == Phone));
    }

    [Fact]
    public async Task Controller_UsesTheSignedInAccount_NeedsLogin_AndLimitsTheBody()
    {
        var user = await UserAsync();
        var controller = new EndgamesController(_service)
        {
            ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext { User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, user.ToString())], "test")) } },
        };
        await controller.SaveProgress(Dto(Phone, ("queen", 1, 0)), default);
        var read = Assert.IsType<EndgameProgressDto>(Assert.IsType<OkObjectResult>((await controller.GetProgress(default)).Result).Value);
        Assert.Equal(1, read.Others["queen"].Solved);

        Assert.NotNull(typeof(EndgamesController).GetCustomAttribute<AuthorizeAttribute>());
        Assert.NotNull(typeof(EndgamesController).GetMethod(nameof(EndgamesController.SaveProgress))!.GetCustomAttribute<RequestSizeLimitAttribute>());
    }
}
