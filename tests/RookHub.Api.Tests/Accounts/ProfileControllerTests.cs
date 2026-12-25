using System.Security.Claims;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Controllers;
using RookHub.Api.Data;
using RookHub.Api.DTOs;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Accounts;
using RookHub.Api.Controllers.Accounts;
using RookHub.Api.DTOs.Accounts;

namespace RookHub.Api.Tests.Accounts;

public class ProfileControllerTests : IDisposable
{
    private readonly AppDbContext _db;
    private readonly ProfileService _profileService;
    private readonly ProfileController _controller;
    private readonly string _dbName = Guid.NewGuid().ToString();

    public ProfileControllerTests()
    {
        var options = new DbContextOptionsBuilder<AppDbContext>()
            .UseInMemoryDatabase(_dbName)
            .Options;
        _db = new AppDbContext(options);

        // Ein Discord-Dienst für Controller UND ProfileService auf derselben DB: der eine vermerkt das Freiwerden
        // einer ID, der andere prüft es beim Verknüpfen (A1-011) — wie der scoped Dienst einer Anfrage in Prod.
        var discordLink = DiscordTokenTestHelper.Service(db: _db);
        _profileService = TestServices.Profile(_db, new NoOpTaskQueue(), discordLink: discordLink);

        // PlayerSearchService is needed but we test SearchPlayers validation separately
        // For controller tests, we pass a null-ish PlayerSearchService only for non-search tests
        _controller = new ProfileController(_profileService, null!, discordLink,
            new ApiTokenService(_db, NullLogger<ApiTokenService>.Instance));
    }

    public void Dispose() => _db.Dispose();

    [Fact]
    public async Task ListTokens_Empty_ForNewUser()
    {
        var u = await CreateUserAsync("u1");
        SetUser(u.Id);
        var result = (await _controller.ListTokens()).Result as OkObjectResult;
        Assert.NotNull(result);
        var list = Assert.IsType<List<ApiTokenDto>>(result.Value);
        Assert.Empty(list);
    }

    [Fact]
    public async Task CreateToken_ReturnsRawTokenOnce_AndAppearsInList()
    {
        var u = await CreateUserAsync("u2");
        SetUser(u.Id);

        var created = (await _controller.CreateToken(new CreateApiTokenDto { Name = "ext" })).Result as OkObjectResult;
        Assert.NotNull(created);
        var dto = Assert.IsType<ApiTokenCreatedDto>(created.Value);
        Assert.StartsWith("rkh_", dto.RawToken);

        var listResult = (await _controller.ListTokens()).Result as OkObjectResult;
        var list = Assert.IsType<List<ApiTokenDto>>(listResult!.Value);
        Assert.Single(list);
        Assert.Equal("ext", list[0].Name);
        Assert.Equal(dto.Prefix, list[0].Prefix);
    }

    [Fact]
    public async Task CreateToken_InvalidScope_Returns400()
    {
        var u = await CreateUserAsync("u3");
        SetUser(u.Id);
        var bad = await _controller.CreateToken(new CreateApiTokenDto { Name = "x", Scope = "admin" });
        Assert.IsType<BadRequestObjectResult>(bad.Result);
    }

    /// <summary>Diagramm-Worker-Token (0.870.0) holen ganze Bücher: anlegen nur mit ebooks.manage (hier: Admin-Rolle).</summary>
    [Fact]
    public async Task CreateToken_DiagramsScope_OnlyWithEbooksManage()
    {
        var u = await CreateUserAsync("u-diag");
        SetUser(u.Id);
        var denied = await _controller.CreateToken(new CreateApiTokenDto { Name = "laptop", Scope = ApiTokenService.DiagramScope });
        Assert.Equal(StatusCodes.Status403Forbidden, Assert.IsType<ObjectResult>(denied.Result).StatusCode);

        _controller.ControllerContext.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity(
            [new Claim(ClaimTypes.NameIdentifier, u.Id.ToString()), new Claim(ClaimTypes.Role, "Admin")], "Test"));
        var ok = Assert.IsType<OkObjectResult>((await _controller.CreateToken(new CreateApiTokenDto { Name = "laptop", Scope = ApiTokenService.DiagramScope })).Result);
        Assert.Equal("diagrams", ((ApiTokenCreatedDto)ok.Value!).Scope);
    }

    [Fact]
    public async Task RevokeToken_RemovesAndReturns204_NotFoundForForeign()
    {
        var alice = await CreateUserAsync("alice");
        var bob = await CreateUserAsync("bob");
        SetUser(alice.Id);
        var c = (await _controller.CreateToken(new CreateApiTokenDto { Name = "x" })).Result as OkObjectResult;
        var dto = (ApiTokenCreatedDto)c!.Value!;

        // Foreign user kann nicht widerrufen.
        SetUser(bob.Id);
        Assert.IsType<NotFoundResult>(await _controller.RevokeToken(dto.Id));

        // Owner kann widerrufen.
        SetUser(alice.Id);
        Assert.IsType<NoContentResult>(await _controller.RevokeToken(dto.Id));

        // Erneuter Revoke → 404.
        Assert.IsType<NotFoundResult>(await _controller.RevokeToken(dto.Id));
    }

    private void SetUser(int userId, int? impersonatorAdminId = null)
    {
        var claims = new List<Claim> { new(ClaimTypes.NameIdentifier, userId.ToString()) };
        if (impersonatorAdminId is int adminId)
            claims.Add(new Claim("imp", adminId.ToString()));
        _controller.ControllerContext = new ControllerContext
        {
            HttpContext = new DefaultHttpContext
            {
                User = new ClaimsPrincipal(new ClaimsIdentity(claims, "Test"))
            }
        };
    }

    [Fact]
    public async Task UpdateProfile_EmailChangeWhileImpersonating_Returns403()
    {
        var u = await CreateUserAsync("imp-mail");
        var before = u.Email;
        SetUser(u.Id, impersonatorAdminId: 999);

        var result = await _controller.UpdateProfile(new UpdateProfileDto { Email = "angreifer@example.com" });

        var status = Assert.IsType<ObjectResult>(result.Result);
        Assert.Equal(403, status.StatusCode);
        // Die E-Mail ist der Reset-Anker — sie darf sich NICHT geändert haben.
        Assert.Equal(before, (await _db.AppUsers.FindAsync(u.Id))!.Email);
    }

    [Fact]
    public async Task UpdateProfile_EmailChangeWithoutCurrentPassword_Returns403()
    {
        // Eigene Sitzung, keine Impersonation — und trotzdem kein Wechsel des Reset-Ankers ohne
        // Passwort (403 wie bei der Impersonations-Sperre; 401 hieße für die UI „abgemeldet").
        var u = await CreateUserAsync("own-mail");
        var before = u.Email;
        SetUser(u.Id);

        var result = await _controller.UpdateProfile(new UpdateProfileDto { Email = "angreifer@example.com" });

        var status = Assert.IsType<ObjectResult>(result.Result);
        Assert.Equal(403, status.StatusCode);
        Assert.Equal(before, (await _db.AppUsers.FindAsync(u.Id))!.Email);
    }

    [Fact]
    public async Task UpdateProfile_WhileImpersonating_StillAllowsNonIdentityFields()
    {
        var u = await CreateUserAsync("imp-name");
        SetUser(u.Id, impersonatorAdminId: 999);

        var result = await _controller.UpdateProfile(new UpdateProfileDto { DisplayName = "Support-Korrektur" });

        Assert.IsType<OkObjectResult>(result.Result);
    }

    [Fact]
    public async Task UpdateProfile_WhileImpersonating_LeavesDeviceChoicesOfTheAccountAlone()
    {
        var u = await CreateUserAsync("imp-prefs");
        UpdateProfileDto Choices(string layout, string mode, string lang, long at) => new()
        {
            DisplayName = "Name " + layout,
            UiPrefs = new() { ["rookhub_dashboard_layout_v2"] = new() { V = layout, At = at } },
            SolveModes = new() { ["puzzles"] = new() { Mode = mode, At = at } },
            CourseLanguages = new() { ["b1"] = new() { Lang = lang, At = at } },
        };
        SetUser(u.Id);
        await _controller.UpdateProfile(Choices("eigene", "easy", "de", 5));

        SetUser(u.Id, impersonatorAdminId: 999);
        var result = await _controller.UpdateProfile(Choices("andere", "training", "en", 9));

        var dto = Assert.IsType<ProfileDto>(Assert.IsType<OkObjectResult>(result.Result).Value);
        Assert.Equal("Name andere", dto.DisplayName);   // eine bewusste Korrektur geht weiter
        Assert.Equal("eigene", dto.UiPrefs!["rookhub_dashboard_layout_v2"].V);
        Assert.Equal("easy", dto.SolveModes!["puzzles"].Mode);
        Assert.Equal("de", dto.CourseLanguages!["b1"].Lang);
    }

    [Fact]
    public async Task UpdateProfile_WhileImpersonating_AllowsSaveWithUnchangedEmail()
    {
        // Die UI schickt die E-Mail bei JEDEM Speichern mit (profile.component.ts:319). Würde der
        // Guard auf Anwesenheit statt auf Änderung prüfen, wäre im Support-Modus gar kein
        // Profil-Speichern mehr möglich.
        var u = await CreateUserAsync("imp-same-mail");
        SetUser(u.Id, impersonatorAdminId: 999);

        var result = await _controller.UpdateProfile(new UpdateProfileDto
        {
            Email = u.Email,                       // unverändert
            DisplayName = "Support-Korrektur",
        });

        Assert.IsType<OkObjectResult>(result.Result);
        Assert.Equal(u.Email, (await _db.AppUsers.FindAsync(u.Id))!.Email);
    }

    [Fact]
    public async Task UpdateProfile_WhileImpersonating_AllowsSaveWhenEmailOnlyDiffersInCase()
    {
        // Normalisierung (trim + lowercase) wie bei der Registrierung — sonst gälte ein aus der UI
        // zurückgeschickter Wert mit anderer Schreibweise fälschlich als Änderungsversuch.
        var u = await CreateUserAsync("imp-case-mail");
        SetUser(u.Id, impersonatorAdminId: 999);

        var result = await _controller.UpdateProfile(new UpdateProfileDto { Email = "  " + u.Email!.ToUpperInvariant() + " " });

        Assert.IsType<OkObjectResult>(result.Result);
    }

    [Fact]
    public async Task UnlinkDiscord_WhileImpersonating_Returns403()
    {
        var u = await CreateUserAsync("imp-discord");
        SetUser(u.Id, impersonatorAdminId: 999);

        // Die Sperre ist ein Filter-Attribut ([DenyWhileImpersonating]) — also mit den Filtern aufrufen wie die Pipeline.
        var result = await TestActionFilters.InvokeAsync(_controller, nameof(ProfileController.UnlinkDiscord),
            async () => ((IConvertToActionResult)await _controller.UnlinkDiscord()).Convert());

        var status = Assert.IsType<ObjectResult>(result);
        Assert.Equal(403, status.StatusCode);
    }

    [Fact]
    public async Task CreateToken_WhileImpersonating_Returns403()
    {
        var u = await CreateUserAsync("imp-target");
        SetUser(u.Id, impersonatorAdminId: 999);

        var result = await TestActionFilters.InvokeAsync(_controller, nameof(ProfileController.CreateToken),
            async () => ((IConvertToActionResult)await _controller.CreateToken(new CreateApiTokenDto { Name = "ext" })).Convert());
        var status = Assert.IsType<ObjectResult>(result);
        Assert.Equal(403, status.StatusCode);
        // Es darf KEIN Token angelegt worden sein.
        Assert.Empty(_db.UserApiTokens);
    }

    [Fact]
    public async Task DeleteAccount_WhileImpersonating_Returns403()
    {
        var u = await CreateUserAsync("imp-target2");
        SetUser(u.Id, impersonatorAdminId: 999);

        var result = await TestActionFilters.InvokeAsync(_controller, nameof(ProfileController.DeleteAccount),
            () => _controller.DeleteAccount(new DeleteAccountDto { Password = "x" }));
        var status = Assert.IsType<ObjectResult>(result);
        Assert.Equal(403, status.StatusCode);
    }

    private async Task<AppUser> CreateUserAsync(string username = "testuser")
    {
        var user = new AppUser
        {
            Username = username,
            Email = $"{username}@test.com",
            PasswordHash = "hash",
            Profile = new UserProfile()
        };
        _db.AppUsers.Add(user);
        await _db.SaveChangesAsync();
        return user;
    }

    // ---- GetMyProfile ----

    [Fact]
    public async Task GetMyProfile_ReturnsOk()
    {
        var user = await CreateUserAsync();
        SetUser(user.Id);

        var result = await _controller.GetMyProfile();

        var okResult = Assert.IsType<OkObjectResult>(result.Result);
        var profile = okResult.Value as ProfileDto;
        Assert.NotNull(profile);
        Assert.Equal("testuser", profile.Username);
    }

    [Fact]
    public async Task GetMyProfile_ReturnsNotFound_WhenUserMissing()
    {
        SetUser(99999);

        var result = await _controller.GetMyProfile();

        Assert.IsType<NotFoundObjectResult>(result.Result);
    }

    // ---- UpdateProfile ----

    [Fact]
    public async Task UpdateProfile_ReturnsOk_WithUpdatedData()
    {
        var user = await CreateUserAsync();
        SetUser(user.Id);

        var result = await _controller.UpdateProfile(new UpdateProfileDto
        {
            DisplayName = "TestDisplay",
            FideId = "12345"
        });

        var okResult = Assert.IsType<OkObjectResult>(result.Result);
        var profile = okResult.Value as ProfileDto;
        Assert.NotNull(profile);
        Assert.Equal("TestDisplay", profile.DisplayName);
        Assert.Equal("12345", profile.FideId);
    }

    [Fact]
    public async Task UpdateProfile_ReturnsNotFound_WhenUserMissing()
    {
        SetUser(99999);

        var result = await _controller.UpdateProfile(new UpdateProfileDto { DisplayName = "x" });

        Assert.IsType<NotFoundObjectResult>(result.Result);
    }

    // ---- keine anonyme Profil-Sicht (A2-008) ----

    [Fact]
    public void ProfileController_HasNoAnonymousAction_AndNoLookupByUsername()
    {
        // GET /api/profile/{username} beantwortete jeden Benutzernamen anonym mit UserId, FIDE-Id und
        // chess.com-/Lichess-Namen (oder 404) — ein Konto-Orakel ohne einen einzigen Aufrufer.
        var actions = typeof(ProfileController).GetMethods(
                System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.DeclaredOnly)
            .Where(m => m.GetCustomAttributes(typeof(Microsoft.AspNetCore.Mvc.Routing.HttpMethodAttribute), true).Length > 0)
            .ToList();
        Assert.NotEmpty(actions);
        Assert.DoesNotContain(actions, m =>
            m.GetCustomAttributes(typeof(Microsoft.AspNetCore.Authorization.AllowAnonymousAttribute), true).Length > 0);
        Assert.DoesNotContain(actions.SelectMany(m =>
                m.GetCustomAttributes(typeof(Microsoft.AspNetCore.Mvc.Routing.HttpMethodAttribute), true)
                    .Cast<Microsoft.AspNetCore.Mvc.Routing.HttpMethodAttribute>()),
            a => a.Template == "{username}");
    }

    // ---- Discord link/unlink ----

    [Fact]
    public async Task LinkDiscord_ReturnsOk_WithValidToken()
    {
        var user = await CreateUserAsync();
        SetUser(user.Id);
        var token = DiscordTokenTestHelper.Make("555000111", "DiscoUser", DiscordTokenTestHelper.FarFuture);

        var result = await _controller.LinkDiscord(new LinkDiscordDto { Token = token });

        var ok = Assert.IsType<OkObjectResult>(result.Result);
        var profile = Assert.IsType<ProfileDto>(ok.Value);
        Assert.Equal("555000111", profile.DiscordId);
        Assert.Equal("DiscoUser", profile.DiscordUsername);
    }

    [Fact]
    public async Task LinkDiscord_ReturnsBadRequest_WithInvalidToken()
    {
        var user = await CreateUserAsync();
        SetUser(user.Id);

        var result = await _controller.LinkDiscord(new LinkDiscordDto { Token = "garbage.token" });

        Assert.IsType<BadRequestObjectResult>(result.Result);
    }

    [Fact]
    public async Task LinkDiscord_ReturnsConflict_WhenDiscordIdAlreadyLinkedToAnother()
    {
        var other = await CreateUserAsync("otheruser");
        other.Profile!.DiscordId = "999";
        await _db.SaveChangesAsync();

        var user = await CreateUserAsync("me");
        SetUser(user.Id);
        var token = DiscordTokenTestHelper.Make("999", "Dupe", DiscordTokenTestHelper.FarFuture);

        var result = await _controller.LinkDiscord(new LinkDiscordDto { Token = token });

        Assert.IsType<ConflictObjectResult>(result.Result);
    }

    [Fact]
    public async Task LinkDiscord_Succeeds_WhenRelinkingSameUser()
    {
        var user = await CreateUserAsync();
        user.Profile!.DiscordId = "777";
        await _db.SaveChangesAsync();
        SetUser(user.Id);
        var token = DiscordTokenTestHelper.Make("777", "Same", DiscordTokenTestHelper.FarFuture);

        var result = await _controller.LinkDiscord(new LinkDiscordDto { Token = token });

        var ok = Assert.IsType<OkObjectResult>(result.Result);
        Assert.Equal("777", ((ProfileDto)ok.Value!).DiscordId);
    }

    [Fact]
    public async Task LinkDiscord_TokensIssuedBeforeUnlink_AreRejectedForAnotherAccount()
    {
        // A1-011: A verknüpft mit T1 und trennt später. Inzwischen hat der Bot A weitere DM-Links mit NEUEN
        // Tokens geschickt (T2 — angeklickt ohne POST, die ID war ja schon verknüpft). B bekommt einen davon
        // weitergeleitet; ohne Vermerk je Discord-ID bekäme B mit T2 die fremde Discord-ID.
        var a = await CreateUserAsync("alice");
        var b = await CreateUserAsync("bob");
        var t1 = DiscordTokenTestHelper.Make("4242", "AliceDisco", DiscordTokenTestHelper.FromNow(TimeSpan.FromDays(20)));
        var t2 = DiscordTokenTestHelper.Make("4242", "AliceNewName", DiscordTokenTestHelper.FromNow(TimeSpan.FromDays(30)));

        SetUser(a.Id);
        Assert.IsType<OkObjectResult>((await _controller.LinkDiscord(new LinkDiscordDto { Token = t1 })).Result);
        Assert.IsType<OkObjectResult>((await _controller.UnlinkDiscord()).Result);

        SetUser(b.Id);
        Assert.IsType<BadRequestObjectResult>((await _controller.LinkDiscord(new LinkDiscordDto { Token = t2 })).Result);
        Assert.IsType<BadRequestObjectResult>((await _controller.LinkDiscord(new LinkDiscordDto { Token = t1 })).Result);
        Assert.Null((await _db.UserProfiles.AsNoTracking().SingleAsync(p => p.UserId == b.Id)).DiscordId);

        // Der bisherige Inhaber selbst darf mit jedem seiner Links wieder verknüpfen.
        SetUser(a.Id);
        var again = Assert.IsType<OkObjectResult>((await _controller.LinkDiscord(new LinkDiscordDto { Token = t2 })).Result);
        Assert.Equal("4242", ((ProfileDto)again.Value!).DiscordId);
    }

    [Fact]
    public async Task LinkDiscord_OldTokenRejectedForAnotherAccount_AlsoAfterRestart()
    {
        // A1-011 dauerhaft: bis 0.829 vergaß ein Neustart den Vermerk, und B verknüpfte danach mit dem
        // weitergeleiteten Rätsel-Token die fremde Discord-ID. Neuer Kontext + neue Dienste = Neustart.
        var a = await CreateUserAsync("alice");
        var b = await CreateUserAsync("bob");
        var token = DiscordTokenTestHelper.Make("4444", "AliceDisco", DiscordTokenTestHelper.FromNow(TimeSpan.FromDays(30)));
        SetUser(a.Id);
        Assert.IsType<OkObjectResult>((await _controller.LinkDiscord(new LinkDiscordDto { Token = token })).Result);
        Assert.IsType<OkObjectResult>((await _controller.UnlinkDiscord()).Result);

        using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(_dbName).Options);
        var discordLink = DiscordTokenTestHelper.Service(db: db);
        var controller = new ProfileController(TestServices.Profile(db, new NoOpTaskQueue(), discordLink: discordLink),
            null!, discordLink, new ApiTokenService(db, NullLogger<ApiTokenService>.Instance));
        SetUser(b.Id);
        controller.ControllerContext = _controller.ControllerContext;   // dieselbe Anfrage-Hülle (Nutzer B)
        Assert.IsType<BadRequestObjectResult>((await controller.LinkDiscord(new LinkDiscordDto { Token = token })).Result);
        Assert.Null((await db.UserProfiles.AsNoTracking().SingleAsync(p => p.UserId == b.Id)).DiscordId);
    }

    [Fact]
    public async Task LinkDiscord_TokenIssuedAfterUnlink_WorksForAnotherAccount()
    {
        // Derselbe Discord-Nutzer verknüpft nach der Trennung per frischem /link ein anderes eigenes Konto:
        // ein Token, das erst nach dem Freiwerden ausgestellt wurde (exp > frei + 30 Tage), ist nicht gesperrt.
        var a = await CreateUserAsync("alice");
        var b = await CreateUserAsync("bob");
        SetUser(a.Id);
        Assert.IsType<OkObjectResult>((await _controller.LinkDiscord(new LinkDiscordDto
            { Token = DiscordTokenTestHelper.Make("4343", "Disco", DiscordTokenTestHelper.FromNow(TimeSpan.FromDays(30))) })).Result);
        Assert.IsType<OkObjectResult>((await _controller.UnlinkDiscord()).Result);

        SetUser(b.Id);
        var fresh = DiscordTokenTestHelper.Make("4343", "Disco", DiscordTokenTestHelper.FromNow(TimeSpan.FromDays(31)));
        var ok = Assert.IsType<OkObjectResult>((await _controller.LinkDiscord(new LinkDiscordDto { Token = fresh })).Result);
        Assert.Equal("4343", ((ProfileDto)ok.Value!).DiscordId);
    }

    [Fact]
    public async Task LinkDiscord_IdFreedBySwitchOrAccountDeletion_OldTokensRejectedForOthers()
    {
        // Frei wird eine ID nicht nur beim Trennen: auch beim Wechsel auf eine andere Discord-ID und bei der
        // Kontolöschung (Selbst- wie Admin-Löschung teilen EraseAsync).
        var a = await CreateUserAsync("alice");
        var b = await CreateUserAsync("bob");
        var c = await CreateUserAsync("carol");
        var oldX = DiscordTokenTestHelper.Make("5001", "X", DiscordTokenTestHelper.FromNow(TimeSpan.FromDays(30)));
        var y = DiscordTokenTestHelper.Make("5002", "Y", DiscordTokenTestHelper.FromNow(TimeSpan.FromDays(30)));
        var oldZ = DiscordTokenTestHelper.Make("5003", "Z", DiscordTokenTestHelper.FromNow(TimeSpan.FromDays(30)));

        SetUser(a.Id);
        Assert.IsType<OkObjectResult>((await _controller.LinkDiscord(new LinkDiscordDto { Token = oldX })).Result);
        Assert.IsType<OkObjectResult>((await _controller.LinkDiscord(new LinkDiscordDto { Token = y })).Result);
        SetUser(b.Id);
        Assert.IsType<BadRequestObjectResult>((await _controller.LinkDiscord(new LinkDiscordDto { Token = oldX })).Result);

        SetUser(c.Id);
        Assert.IsType<OkObjectResult>((await _controller.LinkDiscord(new LinkDiscordDto { Token = oldZ })).Result);
        await _profileService.EraseUserAsync(c.Id);
        SetUser(b.Id);
        Assert.IsType<BadRequestObjectResult>((await _controller.LinkDiscord(new LinkDiscordDto { Token = oldZ })).Result);
        Assert.Null((await _db.UserProfiles.AsNoTracking().SingleAsync(p => p.UserId == b.Id)).DiscordId);
    }

    [Fact]
    public async Task LinkDiscord_Conflict_DoesNotClaimTheToken()
    {
        // Ein 409 (ID gehört gerade jemand anderem) hinterlässt keinen Vermerk für den abgewiesenen Nutzer.
        var owner = await CreateUserAsync("owner");
        owner.Profile!.DiscordId = "888";
        await _db.SaveChangesAsync();
        var me = await CreateUserAsync("me");
        var token = DiscordTokenTestHelper.Make("888", "Owner", DiscordTokenTestHelper.FarFuture);

        SetUser(me.Id);
        Assert.IsType<ConflictObjectResult>((await _controller.LinkDiscord(new LinkDiscordDto { Token = token })).Result);

        SetUser(owner.Id);
        Assert.IsType<OkObjectResult>((await _controller.LinkDiscord(new LinkDiscordDto { Token = token })).Result);
    }

    [Fact]
    public async Task UnlinkDiscord_ClearsLink()
    {
        var user = await CreateUserAsync();
        user.Profile!.DiscordId = "123";
        user.Profile!.DiscordUsername = "Name";
        await _db.SaveChangesAsync();
        SetUser(user.Id);

        var result = await _controller.UnlinkDiscord();

        var ok = Assert.IsType<OkObjectResult>(result.Result);
        var profile = Assert.IsType<ProfileDto>(ok.Value);
        Assert.Null(profile.DiscordId);
        Assert.Null(profile.DiscordUsername);
    }

    // ---- SearchPlayers ----

    [Fact]
    public async Task SearchPlayers_ReturnsBadRequest_WhenLastNameTooShort()
    {
        SetUser(1);

        var result = await _controller.SearchPlayers("a", null);

        Assert.IsType<BadRequestObjectResult>(result.Result);
    }

    [Fact]
    public async Task SearchPlayers_ReturnsBadRequest_WhenLastNameEmpty()
    {
        SetUser(1);

        var result = await _controller.SearchPlayers("", null);

        Assert.IsType<BadRequestObjectResult>(result.Result);
    }

    [Fact]
    public async Task SearchPlayers_ReturnsBadRequest_WhenLastNameWhitespace()
    {
        SetUser(1);

        var result = await _controller.SearchPlayers("  ", null);

        Assert.IsType<BadRequestObjectResult>(result.Result);
    }
}
