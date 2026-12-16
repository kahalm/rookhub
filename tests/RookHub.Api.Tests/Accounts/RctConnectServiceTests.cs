using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using RookHub.Api.Controllers.Accounts;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Accounts;
using RookHub.Api.Models;
using RookHub.Api.Services.Accounts;

namespace RookHub.Api.Tests.Accounts;

/// <summary>Anmeldung bei RCT mit dem RookHub-Konto: wer einen Code bekommt, was er wert ist und wann er verfällt.</summary>
public class RctConnectServiceTests : IDisposable
{
    private const string Secret = "unit-test-shared-secret-with-enough-length";
    private const string State = "state_0123456789abcdef";
    private const string Verifier = "verifier-0123456789-0123456789-0123456789-0123";

    private sealed class Clock : TimeProvider
    {
        public DateTimeOffset Now = DateTimeOffset.UtcNow;
        public override DateTimeOffset GetUtcNow() => Now;
    }

    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>()
        .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
    private readonly Clock _clock = new();
    private readonly RctConnectCodeStore _codes;
    private readonly CapturingLogger<RctConnectService> _log = new();

    public RctConnectServiceTests() => _codes = new RctConnectCodeStore(_clock);
    public void Dispose() => _db.Dispose();

    private RctConnectService Svc(string? baseUrl = "https://rct.example.org", string? secret = Secret) =>
        new(_db, _codes, new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            [RctConnectOptions.BaseUrlKey] = baseUrl, [RctConnectOptions.SecretKey] = secret,
        }).Build(), _log);

    private async Task<AppUser> CreateUserAsync(string name, bool withPermission = true, bool admin = false)
    {
        var user = new AppUser { Username = name, Email = $"{name}@t.com", PasswordHash = "h", IsAdmin = admin };
        _db.AppUsers.Add(user);
        if (withPermission)
        {
            var role = new Role { Key = "rct-" + name, Name = "RCT " + name };
            _db.Roles.Add(role);
            await _db.SaveChangesAsync();
            _db.RolePermissions.Add(new RolePermission { RoleId = role.Id, Permission = Permissions.RctAccess });
            _db.UserRoles.Add(new UserRole { UserId = user.Id, RoleId = role.Id });
        }
        await _db.SaveChangesAsync();
        return user;
    }

    private async Task<string> IssueAsync(AppUser user)
    {
        var url = await Svc().IssueAsync(user.Id, State, RctConnectCodeStore.ChallengeFor(Verifier), default);
        Assert.NotNull(url);
        Assert.StartsWith("https://rct.example.org/auth/rookhub#code=", url);
        Assert.EndsWith("&state=" + State, url);
        return url!.Split("code=")[1].Split('&')[0];
    }

    [Fact]
    public void RctAccess_IsAssignableButOwnKey()
    {
        Assert.Equal("rct.access", Permissions.RctAccess);
        Assert.Contains(Permissions.RctAccess, Permissions.All);
    }

    [Fact]
    public async Task Redeem_WithPermission_GivesIdAndNameOnly_ExactlyOnce()
    {
        var user = await CreateUserAsync("anna");
        var code = await IssueAsync(user);

        var identity = await Svc().RedeemAsync(code, Verifier, default);

        Assert.Equal((user.Id, "anna"), (identity!.UserId, identity.Username));
        Assert.Equal(["UserId", "Username"], typeof(RctIdentityDto).GetProperties().Select(p => p.Name).Order());
        Assert.Null(await Svc().RedeemAsync(code, Verifier, default));
        Assert.DoesNotContain(code, string.Join("\n", _log.Events.Select(e => e.Message)));
    }

    [Fact]
    public async Task Issue_WithoutPermission_GivesNoCode()
    {
        var user = await CreateUserAsync("ben", withPermission: false);
        Assert.Null(await Svc().IssueAsync(user.Id, State, RctConnectCodeStore.ChallengeFor(Verifier), default));
        Assert.False((await Svc().GetStatusAsync(user.Id, default)).Allowed);
        Assert.False(await Svc().IsAllowedAsync(user.Id, default));
    }

    [Fact]
    public async Task IsAllowed_AdminFlagAndGroupRole_Count()
    {
        var admin = await CreateUserAsync("chef", withPermission: false, admin: true);
        var member = await CreateUserAsync("mia", withPermission: false);
        var role = new Role { Key = "rct", Name = "RCT" };
        var group = new Group { Name = "Training" };
        _db.AddRange(role, group);
        await _db.SaveChangesAsync();
        _db.RolePermissions.Add(new RolePermission { RoleId = role.Id, Permission = Permissions.RctAccess });
        _db.GroupRoles.Add(new GroupRole { GroupId = group.Id, RoleId = role.Id });
        _db.UserGroups.Add(new UserGroup { GroupId = group.Id, UserId = member.Id });
        await _db.SaveChangesAsync();

        Assert.True(await Svc().IsAllowedAsync(admin.Id, default));
        Assert.True(await Svc().IsAllowedAsync(member.Id, default));
    }

    [Fact]
    public async Task Redeem_Expired_Fails()
    {
        var code = await IssueAsync(await CreateUserAsync("cleo"));
        _clock.Now += RctConnectCodeStore.Lifetime;
        Assert.Null(await Svc().RedeemAsync(code, Verifier, default));
    }

    [Fact]
    public async Task Redeem_WrongVerifier_BurnsTheCode()
    {
        var code = await IssueAsync(await CreateUserAsync("dora"));
        Assert.Null(await Svc().RedeemAsync(code, Verifier + "x", default));
        Assert.Null(await Svc().RedeemAsync(code, Verifier, default));
    }

    [Fact]
    public async Task Issue_Again_InvalidatesTheOlderCode()
    {
        var user = await CreateUserAsync("emil");
        var first = await IssueAsync(user);
        var second = await IssueAsync(user);
        Assert.Null(await Svc().RedeemAsync(first, Verifier, default));
        Assert.NotNull(await Svc().RedeemAsync(second, Verifier, default));
    }

    [Theory]
    [InlineData("deleted")]
    [InlineData("locked")]
    [InlineData("revoked")]
    public async Task Redeem_AccountLostAccessAfterIssue_Fails(string how)
    {
        var user = await CreateUserAsync("finn");
        var code = await IssueAsync(user);
        switch (how)
        {
            case "deleted": user.DeletedAt = DateTime.UtcNow; break;
            case "locked": user.LockedUntil = DateTime.UtcNow.AddDays(1); break;
            default: _db.UserRoles.RemoveRange(_db.UserRoles); break;
        }
        await _db.SaveChangesAsync();

        Assert.Null(await Svc().RedeemAsync(code, Verifier, default));
        Assert.False(await Svc().IsAllowedAsync(user.Id, default));
        Assert.Null(await Svc().IssueAsync(user.Id, State, RctConnectCodeStore.ChallengeFor(Verifier), default));
    }

    [Theory]
    [InlineData(null, Secret)]
    [InlineData("https://rct.example.org", null)]
    [InlineData("https://rct.example.org", "short")]
    [InlineData("https://rct.example.org", "change_me_to_a_secure_key_at_least_32_chars")]
    [InlineData("http://rct.example.org", Secret)]                // unverschlüsselt nur auf dem eigenen Rechner
    [InlineData("https://rct.example.org/app?x=1", Secret)]
    [InlineData("https://user@rct.example.org", Secret)]
    [InlineData("javascript:alert(1)", Secret)]
    public async Task IncompleteConfig_FeatureOff(string? baseUrl, string? secret)
    {
        var user = await CreateUserAsync("gina");
        var svc = Svc(baseUrl, secret);
        Assert.False(svc.Enabled);
        Assert.False((await svc.GetStatusAsync(user.Id, default)).Enabled);
        Assert.Null(await svc.IssueAsync(user.Id, State, RctConnectCodeStore.ChallengeFor(Verifier), default));
        Assert.False(svc.IsValidSecret(secret));
    }

    [Theory]
    [InlineData("short", false)]
    [InlineData("state_0123456789abcdef", true)]
    [InlineData("state_0123456789abcdef&code=x", false)]
    [InlineData("state_0123456789abcdef\n", false)]
    public void IsValidRequest_State(string state, bool ok) =>
        Assert.Equal(ok, RctConnectService.IsValidRequest(state, RctConnectCodeStore.ChallengeFor(Verifier)));

    private RctConnectController Controller(RctConnectService svc) => new(svc, new RctTrainingService(_db, svc))
    {
        ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() },
    };

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("wrong")]
    [InlineData(Secret + "x")]
    public async Task ServerEndpoints_WrongSecret_401_AndCodeStaysUsable(string? provided)
    {
        var user = await CreateUserAsync("hugo");
        var code = await IssueAsync(user);
        var c = Controller(Svc());

        Assert.IsType<UnauthorizedResult>((await c.Exchange(new() { Code = code, Verifier = Verifier }, provided, default)).Result);
        Assert.IsType<UnauthorizedResult>((await c.Access(new() { UserId = user.Id }, provided, default)).Result);
        Assert.IsType<OkObjectResult>((await c.Exchange(new() { Code = code, Verifier = Verifier }, Secret, default)).Result);
    }

    [Fact]
    public async Task ServerEndpoints_NotConfigured_404()
    {
        var c = Controller(Svc(secret: null));
        Assert.IsType<NotFoundResult>((await c.Exchange(new() { Code = "x", Verifier = Verifier }, Secret, default)).Result);
        Assert.IsType<NotFoundResult>((await c.Access(new() { UserId = 1 }, Secret, default)).Result);
    }

    [Fact]
    public async Task Access_UnknownAndNotAllowed_SameAnswer()
    {
        var user = await CreateUserAsync("ida", withPermission: false);
        var c = Controller(Svc());
        foreach (var id in new[] { user.Id, 999_999 })
        {
            var ok = Assert.IsType<OkObjectResult>((await c.Access(new() { UserId = id }, Secret, default)).Result);
            Assert.False(Assert.IsType<RctConnectAccessDto>(ok.Value).Allowed);
        }
    }
}
