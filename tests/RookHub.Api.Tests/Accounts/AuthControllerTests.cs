using System.Security.Claims;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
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

public class AuthControllerTests : IDisposable
{
    private readonly AppDbContext _db;
    private readonly AuthService _authService;
    private readonly AuthController _controller;
    private readonly SharedSessionService _shared;
    private readonly DefaultHttpContext _http = new();
    private const string JwtKey = "TestSecretKeyThatIsLongEnoughForHmacSha256!!";

    public AuthControllerTests()
    {
        var options = new DbContextOptionsBuilder<AppDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options;
        _db = new AppDbContext(options);

        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Jwt:Key"] = JwtKey,
                ["Jwt:Issuer"] = "TestIssuer",
                ["Jwt:Audience"] = "TestAudience",
                // Die geteilte Anmeldung ueber beide Oberflaechen braucht eine Elterndomaene;
                // ohne sie ist sie aus (siehe SharedSessionServiceTests).
                ["Auth:SharedSessionDomain"] = ".example.test,.neu.example",
            })
            .Build();

        _authService = new AuthService(_db, config, NullLogger<AuthService>.Instance, null, TestServices.Cache());
        var resetService = new PasswordResetService(
            _db, new FakeEmailSender(), config, NullLogger<PasswordResetService>.Instance);
        var handoff = new AuthHandoffService(_db, _authService, NullLogger<AuthHandoffService>.Instance);
        _shared = new SharedSessionService(_db, _authService, config);
        // Das Cookie bekommt die Elterndomaene, unter der die Anfrage kam.
        _http.Request.Host = new HostString("rookhub.example.test");
        _controller = new AuthController(_authService, resetService, handoff, _shared, new CapturingTaskQueue())
        {
            // Ohne HttpContext gibt es weder Request.Cookies noch Response.Cookies — und der
            // Controller schreibt beim Anmelden ein Cookie.
            ControllerContext = new ControllerContext { HttpContext = _http },
        };
    }

    /// <summary>Die Set-Cookie-Zeile, die der Controller geschrieben hat (oder null).</summary>
    private string? SetCookieHeader(string name) =>
        _http.Response.Headers.SetCookie.FirstOrDefault(h => h?.StartsWith(name + "=") == true);

    /// <summary>Die Set-Cookie-Zeile fuer genau diesen Pfad (Cookies sind je Name+Domaene+PFAD eigene Eintraege).</summary>
    private string? SetCookieHeader(string name, string path) =>
        _http.Response.Headers.SetCookie.FirstOrDefault(h => h?.StartsWith(name + "=") == true
            && h.Split(';').Any(part => string.Equals(part.Trim(), "path=" + path, StringComparison.OrdinalIgnoreCase)));

    private static bool IsDeletion(string? setCookie) =>
        setCookie != null && setCookie.Contains("expires=Thu, 01 Jan 1970", StringComparison.OrdinalIgnoreCase);

    /// <summary>Der Wert einer Set-Cookie-Zeile (bis zum ersten Semikolon).</summary>
    private static string CookieValue(string setCookie) => setCookie.Split(';')[0].Split('=', 2)[1];

    public void Dispose() => _db.Dispose();

    private sealed class FakeEmailSender : IEmailSender
    {
        public bool IsEnabled => true;
        public Task SendAsync(string to, string subject, string html, string text, CancellationToken ct = default)
            => Task.CompletedTask;
    }

    /// <summary>Sammelt eingereihte Arbeiten, statt sie auszufuehren — der Test entscheidet, wann der
    /// „Hintergrund" laeuft, und mit welchem ServiceProvider.</summary>
    private sealed class CapturingTaskQueue : RookHub.Api.Services.Accounts.IResetMailQueue
    {
        public List<Func<IServiceProvider, CancellationToken, Task>> Items { get; } = new();

        public bool TryEnqueue(Func<IServiceProvider, CancellationToken, Task> workItem)
        {
            Items.Add(workItem);
            return true;
        }

        public ValueTask EnqueueAsync(Func<IServiceProvider, CancellationToken, Task> workItem)
        {
            Items.Add(workItem);
            return ValueTask.CompletedTask;
        }

        public ValueTask<Func<IServiceProvider, CancellationToken, Task>> DequeueAsync(CancellationToken cancellationToken)
            => throw new NotSupportedException();

        /// <summary>Alle gesammelten Arbeiten so ausfuehren, wie es der Worker taete: mit einem Scope, der den
        /// <paramref name="resetService"/> liefert.</summary>
        public async Task RunAllAsync(PasswordResetService resetService)
        {
            using var sp = new ServiceCollection().AddSingleton(resetService).BuildServiceProvider();
            foreach (var item in Items) await item(sp, CancellationToken.None);
            Items.Clear();
        }
    }

    // ---- Register ----

    [Fact]
    public async Task Register_ReturnsOk_WithToken()
    {
        var dto = new RegisterDto { Username = "newuser", Email = "new@test.com", Password = "Password1!" };

        var result = await _controller.Register(dto);

        var okResult = Assert.IsType<OkObjectResult>(result.Result);
        var response = okResult.Value as AuthResponseDto;
        Assert.NotNull(response);
        Assert.Equal("newuser", response.Username);
        Assert.False(string.IsNullOrEmpty(response.Token));
    }

    [Fact]
    public async Task Register_ReturnsConflict_WhenUsernameExists()
    {
        _db.AppUsers.Add(new AppUser
        {
            Username = "existing",
            Email = "exist@test.com",
            PasswordHash = BCrypt.Net.BCrypt.HashPassword("pass")
        });
        await _db.SaveChangesAsync();

        var dto = new RegisterDto { Username = "existing", Email = "new@test.com", Password = "Password1!" };

        var result = await _controller.Register(dto);

        Assert.IsType<ConflictObjectResult>(result.Result);
    }

    [Fact]
    public async Task Register_ReturnsConflict_WhenEmailExists()
    {
        _db.AppUsers.Add(new AppUser
        {
            Username = "user1",
            Email = "taken@test.com",
            PasswordHash = BCrypt.Net.BCrypt.HashPassword("pass")
        });
        await _db.SaveChangesAsync();

        var dto = new RegisterDto { Username = "user2", Email = "taken@test.com", Password = "Password1!" };

        var result = await _controller.Register(dto);

        Assert.IsType<ConflictObjectResult>(result.Result);
    }

    // ---- Login ----

    [Fact]
    public async Task Login_ReturnsOk_WithValidCredentials()
    {
        // Register first
        await _controller.Register(new RegisterDto
        {
            Username = "loginuser",
            Email = "login@test.com",
            Password = "Password1!"
        });

        var result = await _controller.Login(new LoginDto
        {
            Username = "loginuser",
            Password = "Password1!"
        });

        var okResult = Assert.IsType<OkObjectResult>(result.Result);
        var response = okResult.Value as AuthResponseDto;
        Assert.NotNull(response);
        Assert.Equal("loginuser", response.Username);
    }

    [Fact]
    public async Task Login_ReturnsUnauthorized_WithWrongPassword()
    {
        await _controller.Register(new RegisterDto
        {
            Username = "loginuser",
            Email = "login@test.com",
            Password = "Password1!"
        });

        var result = await _controller.Login(new LoginDto
        {
            Username = "loginuser",
            Password = "WrongPassword1!"
        });

        Assert.IsType<UnauthorizedObjectResult>(result.Result);
        Assert.Equal("login_invalid", ApiErrorCodesTests.CodeOf(result.Result));   // F5-019
    }

    [Fact]
    public async Task Login_LockedAccount_Returns403_WithTheEnd()
    {
        // F5-011: nur mit richtigem Passwort — sonst 401 wie jedes falsche Passwort.
        await _controller.Register(new RegisterDto { Username = "gesperrt", Email = "g@test.com", Password = "Password1!" });
        var user = await _db.AppUsers.SingleAsync(u => u.Username == "gesperrt");
        var until = DateTime.UtcNow.AddDays(2);
        user.LockedUntil = until;
        await _db.SaveChangesAsync();

        var wrong = await _controller.Login(new LoginDto { Username = "gesperrt", Password = "WrongPassword1!" });
        Assert.IsType<UnauthorizedObjectResult>(wrong.Result);

        var result = await _controller.Login(new LoginDto { Username = "gesperrt", Password = "Password1!" });
        var status = Assert.IsType<ObjectResult>(result.Result);
        Assert.Equal(403, status.StatusCode);
        var body = System.Text.Json.JsonSerializer.Serialize(status.Value);
        Assert.Contains("\"lockedUntil\"", body);
        Assert.Equal("account_locked", ApiErrorCodesTests.CodeOf(status));
        Assert.Contains(until.ToString("yyyy-MM-ddTHH:mm:ss"), body);
    }

    [Fact]
    public async Task Login_ReturnsUnauthorized_WithNonexistentUser()
    {
        var result = await _controller.Login(new LoginDto
        {
            Username = "nonexistent",
            Password = "Password1!"
        });

        Assert.IsType<UnauthorizedObjectResult>(result.Result);
    }

    [Fact]
    public async Task Login_Returns429_WhileAThrottledCheckForTheSameAccountRuns()
    {
        // Konto-Bremse (W1 A1-004): läuft für ein gebremstes Konto schon eine Prüfung, wird ein
        // weiterer Versuch sofort abgewiesen — als 429 mit Retry-After, nicht als „falsches Passwort".
        await _controller.Register(new RegisterDto { Username = "busy", Password = "Password1!" });
        for (var i = 0; i < 6; i++)
            Assert.IsType<UnauthorizedObjectResult>(
                (await _controller.Login(new LoginDto { Username = "busy", Password = "falsch" })).Result);

        var running = _authService.LoginAsync(new LoginDto { Username = "busy", Password = "falsch" });  // hält das Tor
        var result = await _controller.Login(new LoginDto { Username = "busy", Password = "Password1!" });

        var status = Assert.IsType<ObjectResult>(result.Result);
        Assert.Equal(StatusCodes.Status429TooManyRequests, status.StatusCode);
        Assert.Equal("5", _http.Response.Headers.RetryAfter.ToString());
        Assert.Equal("login_throttled", ApiErrorCodesTests.CodeOf(status));
        await Assert.ThrowsAsync<UnauthorizedAccessException>(() => running);
    }

    // ---- Forgot / Reset Password ----

    [Fact]
    public async Task ForgotPassword_ReturnsOk_EvenForUnknownEmail()
    {
        var result = await _controller.ForgotPassword(new ForgotPasswordDto { Email = "nobody@test.com" });

        Assert.IsType<OkObjectResult>(result);
    }

    [Fact]
    public async Task ForgotPassword_AnswersBeforeTheMailIsSent_SoTheResponseTimeRevealsNoAccount()
    {
        // A1-009: Bei bekannter Adresse wartete die Antwort auf die SMTP-Runde, bei unbekannter kam sie sofort —
        // die Antwortzeit verriet, ob es das Konto gibt. Jetzt antwortet der Controller, bevor irgendetwas
        // nachgeschlagen oder verschickt ist; der Versand laeuft als Hintergrundarbeit.
        await _controller.Register(new RegisterDto { Username = "known", Email = "known@t.com", Password = "Password1!" });
        var mails = new RecordingEmailSender();
        var resetService = new PasswordResetService(_db, mails, new ConfigurationBuilder().Build(),
            NullLogger<PasswordResetService>.Instance);
        var queue = new CapturingTaskQueue();
        var controller = new AuthController(_authService, resetService,
            new AuthHandoffService(_db, _authService, NullLogger<AuthHandoffService>.Instance), _shared, queue)
        {
            ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() },
        };

        var known = await controller.ForgotPassword(new ForgotPasswordDto { Email = "known@t.com" });
        var unknown = await controller.ForgotPassword(new ForgotPasswordDto { Email = "nobody@t.com" });

        Assert.IsType<OkObjectResult>(known);
        Assert.IsType<OkObjectResult>(unknown);
        Assert.Empty(mails.Sent);
        Assert.Empty(_db.PasswordResetTokens);
        // Beide Anfragen sehen gleich aus: je eine Hintergrundarbeit, egal ob es die Adresse gibt.
        Assert.Equal(2, queue.Items.Count);

        await queue.RunAllAsync(resetService);
        Assert.Equal("known@t.com", Assert.Single(mails.Sent).To);
        Assert.Single(_db.PasswordResetTokens);
    }

    [Fact]
    public async Task ForgotPassword_PassesSiteAndLanguageToTheMail()
    {
        // UX-031: KidHub schickt site/lang mit — der Controller muss sie bis zur Mail durchreichen.
        await _controller.Register(new RegisterDto { Username = "kid", Email = "kid@t.com", Password = "Password1!" });
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["App:BaseUrl"] = "https://rookhub.example",
                ["App:KidHubBaseUrl"] = "https://kidhub.example",
            })
            .Build();
        var mails = new RecordingEmailSender();
        var resetService = new PasswordResetService(_db, mails, config, NullLogger<PasswordResetService>.Instance);
        var queue = new CapturingTaskQueue();
        var controller = new AuthController(_authService, resetService,
            new AuthHandoffService(_db, _authService, NullLogger<AuthHandoffService>.Instance), _shared, queue)
        {
            ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() },
        };

        var result = await controller.ForgotPassword(new ForgotPasswordDto { Email = "kid@t.com", Site = "kidhub", Lang = "en" });

        Assert.IsType<OkObjectResult>(result);
        await queue.RunAllAsync(resetService);
        var mail = Assert.Single(mails.Sent);
        Assert.Equal("KidHub – Reset your password", mail.Subject);
        Assert.Contains("https://kidhub.example/reset-password?token=", mail.Text);
    }

    [Fact]
    public async Task ResetPassword_ReturnsBadRequest_WithInvalidToken()
    {
        var result = await _controller.ResetPassword(new ResetPasswordDto
        {
            Token = "does-not-exist",
            NewPassword = "BrandNew1!"
        });

        Assert.IsType<BadRequestObjectResult>(result);
    }

    [Fact]
    public async Task Register_SetsIsAdmin_False()
    {
        var result = await _controller.Register(new RegisterDto
        {
            Username = "newuser",
            Email = "new@test.com",
            Password = "Password1!"
        });

        var okResult = Assert.IsType<OkObjectResult>(result.Result);
        var response = okResult.Value as AuthResponseDto;
        Assert.False(response!.IsAdmin);
    }

    // ---- Anmelde-Uebergabe ----

    /// <summary>Meldet den Controller als <paramref name="userId"/> an — mit <paramref name="impersonatedBy"/>
    /// traegt das Token den <c>imp</c>-Claim wie ein Einstieg ueber <c>POST /api/admin/users/{id}/impersonate</c>,
    /// mit <paramref name="expiresAt"/> den <c>exp</c>-Claim (wie ihn der JWT-Leser durchreicht).</summary>
    private void SignIn(int userId, int? impersonatedBy = null, DateTime? expiresAt = null)
    {
        var claims = new List<Claim> { new(ClaimTypes.NameIdentifier, userId.ToString()) };
        if (impersonatedBy is int adminId) claims.Add(new Claim("imp", adminId.ToString()));
        if (expiresAt is { } exp) claims.Add(new Claim("exp", new DateTimeOffset(exp).ToUnixTimeSeconds().ToString()));
        _http.User = new ClaimsPrincipal(new ClaimsIdentity(claims, "Test"));
    }

    /// <summary>Liest die Claims eines ausgegebenen JWT (ohne Pruefung — es geht nur um den Inhalt).</summary>
    private static System.IdentityModel.Tokens.Jwt.JwtSecurityToken ReadJwt(string token) =>
        new System.IdentityModel.Tokens.Jwt.JwtSecurityTokenHandler().ReadJwtToken(token);

    [Fact]
    public async Task Handoff_ReturnsACode_ForAnOwnLogin()
    {
        await _controller.Register(new RegisterDto { Username = "u", Email = "u@t.com", Password = "Password1!" });
        var user = await _db.AppUsers.FirstAsync();
        SignIn(user.Id);

        var result = await _controller.Handoff(CancellationToken.None);

        Assert.IsType<OkObjectResult>(result);
        Assert.Equal(1, await _db.AuthHandoffTokens.CountAsync(t => t.UserId == user.Id));
    }

    // ---- Sprung waehrend einer Impersonation (1.074.0; vorher 403, Befund A1-001) ----
    //
    // A1-001 bleibt der Massstab: ein Code aus einer Impersonation darf drueben NIE eine gewoehnliche Anmeldung des
    // Zielkontos ergeben (30 Tage, ohne imp-Claim, samt rh_session) — damit fielen alle Impersonations-Sperren (E-Mail
    // aendern → Passwort vergessen → Konto dauerhaft uebernommen), und der Admin-Bezug im Log waere weg. Statt den Sprung
    // zu sperren, traegt der Code jetzt die Impersonation mit; die Tests unten halten genau diese Grenzen fest.

    [Fact]
    public async Task Handoff_WhileImpersonating_IssuesAnImpersonationCode_AndWritesNoSharedCookie()
    {
        var admin = await AddUserAsync("admin");
        var target = await AddUserAsync("target");
        var impEnd = DateTime.UtcNow.AddMinutes(30);
        SignIn(target.Id, impersonatedBy: admin.Id, expiresAt: impEnd);

        // Mit den Filtern aufrufen wie die Pipeline — ein [DenyWhileImpersonating] wuerde hier 403 liefern.
        var result = await TestActionFilters.InvokeAsync(_controller, nameof(AuthController.Handoff),
            () => _controller.Handoff(CancellationToken.None));

        Assert.IsType<OkObjectResult>(result);
        var row = await _db.AuthHandoffTokens.SingleAsync();
        Assert.Equal(target.Id, row.UserId);
        Assert.Equal(admin.Id, row.ImpersonatorId);
        Assert.Equal(impEnd, row.ImpersonationExpiresAt!.Value, TimeSpan.FromSeconds(1));
        // Kein rh_session: das waere eine gewoehnliche 30-Tage-Anmeldung des Zielkontos fuer alle Oberflaechen.
        Assert.Null(SetCookieHeader("rh_session"));
    }

    [Fact]
    public async Task Handoff_WhileImpersonating_WithoutAReadableExpiry_Returns403_AndIssuesNoCode()
    {
        // Ohne exp liesse sich die Restzeit nicht festhalten — lieber kein Sprung als einer, der verlaengert.
        var admin = await AddUserAsync("admin");
        var target = await AddUserAsync("target");
        SignIn(target.Id, impersonatedBy: admin.Id);

        var result = await _controller.Handoff(CancellationToken.None);

        Assert.Equal(403, Assert.IsType<ObjectResult>(result).StatusCode);
        Assert.False(await _db.AuthHandoffTokens.AnyAsync());
    }

    [Fact]
    public async Task Handoff_WithAnExpiredImpersonation_Returns403()
    {
        var admin = await AddUserAsync("admin");
        var target = await AddUserAsync("target");
        SignIn(target.Id, impersonatedBy: admin.Id, expiresAt: DateTime.UtcNow.AddSeconds(-5));

        var result = await _controller.Handoff(CancellationToken.None);

        Assert.Equal(403, Assert.IsType<ObjectResult>(result).StatusCode);
        Assert.False(await _db.AuthHandoffTokens.AnyAsync());
    }

    /// <summary>Holt einen Code wie der Sprung aus einer Impersonation (Admin <paramref name="admin"/> als <paramref name="target"/>).</summary>
    private async Task<string> ImpersonationCodeAsync(AppUser admin, AppUser target, DateTime impEnd)
    {
        SignIn(target.Id, impersonatedBy: admin.Id, expiresAt: impEnd);
        var ok = Assert.IsType<OkObjectResult>(await _controller.Handoff(CancellationToken.None));
        _http.User = new ClaimsPrincipal(new ClaimsIdentity());     // drueben ist niemand angemeldet
        return (string)ok.Value!.GetType().GetProperty("code")!.GetValue(ok.Value)!;
    }

    [Fact]
    public async Task HandoffExchange_OfAnImpersonationCode_GivesAnImpersonationToken_WithTheRemainingTime_AndNoCookie()
    {
        var admin = await AddUserAsync("admin");
        var target = await AddUserAsync("target");
        var impEnd = DateTime.UtcNow.AddMinutes(37);
        var code = await ImpersonationCodeAsync(admin, target, impEnd);
        // Im Browser des Admins liegt SEIN geteiltes Cookie (aus seiner eigenen Anmeldung).
        _http.Request.Headers.Cookie = $"rh_session={await _shared.IssueAsync(admin.Id)}";

        var result = await _controller.HandoffExchange(new HandoffExchangeDto { Code = code }, CancellationToken.None);

        var res = Assert.IsType<AuthResponseDto>(Assert.IsType<OkObjectResult>(result.Result).Value);
        Assert.Equal(target.Id, res.UserId);
        Assert.True(res.Impersonating);
        Assert.Equal("admin", res.ImpersonatorUsername);
        var jwt = ReadJwt(res.Token);
        Assert.Equal(admin.Id.ToString(), jwt.Claims.Single(c => c.Type == "imp").Value);
        Assert.Equal(target.Id.ToString(), jwt.Claims.Single(c => c.Type == ClaimTypes.NameIdentifier || c.Type == "nameid").Value);
        // Die Restzeit, nicht verlaengert: dieselbe Ablaufzeit wie die Impersonation, aus der gesprungen wurde.
        Assert.Equal(impEnd, jwt.ValidTo, TimeSpan.FromSeconds(2));
        // Kein Admin-Recht des Admins (das Ziel ist kein Admin) und kein Cookie, weder fuer das Ziel noch fuer den Admin.
        Assert.DoesNotContain(jwt.Claims, c => c.Value == "Admin");
        Assert.Null(SetCookieHeader("rh_session"));
    }

    [Fact]
    public async Task HandoffExchange_OfAnImpersonationCode_IsSingleUse()
    {
        var admin = await AddUserAsync("admin");
        var target = await AddUserAsync("target");
        var code = await ImpersonationCodeAsync(admin, target, DateTime.UtcNow.AddMinutes(30));
        _http.Request.Headers.Cookie = $"rh_session={await _shared.IssueAsync(admin.Id)}";

        Assert.IsType<OkObjectResult>((await _controller.HandoffExchange(new HandoffExchangeDto { Code = code }, CancellationToken.None)).Result);
        var again = await _controller.HandoffExchange(new HandoffExchangeDto { Code = code }, CancellationToken.None);

        Assert.IsType<BadRequestObjectResult>(again.Result);
    }

    [Fact]
    public async Task HandoffExchange_OfAnImpersonationCode_NeedsTheCookieOfTheAdmin_NotOfTheTarget()
    {
        // Gebunden an den Browser des ADMINS (F1-008 sinngemaess). Das Cookie des Zielkontos ist kein Nachweis — und
        // wird auch nicht angefasst.
        var admin = await AddUserAsync("admin");
        var target = await AddUserAsync("target");
        var code = await ImpersonationCodeAsync(admin, target, DateTime.UtcNow.AddMinutes(30));
        _http.Request.Headers.Cookie = $"rh_session={await _shared.IssueAsync(target.Id)}";

        var result = await _controller.HandoffExchange(new HandoffExchangeDto { Code = code }, CancellationToken.None);

        Assert.IsType<BadRequestObjectResult>(result.Result);
        Assert.Null(SetCookieHeader("rh_session"));
    }

    [Fact]
    public async Task HandoffExchange_OfAnImpersonationCode_AfterTheImpersonationEnded_IsRejected()
    {
        // Laeuft die Impersonation ab, bevor drueben eingeloest wird, lebt auch der Code nicht laenger.
        var admin = await AddUserAsync("admin");
        var target = await AddUserAsync("target");
        var code = await ImpersonationCodeAsync(admin, target, DateTime.UtcNow.AddSeconds(30));
        var row = await _db.AuthHandoffTokens.SingleAsync();
        Assert.True(row.ExpiresAt <= row.ImpersonationExpiresAt);
        row.ImpersonationExpiresAt = DateTime.UtcNow.AddSeconds(-1);   // inzwischen abgelaufen, der Code selbst noch nicht
        await _db.SaveChangesAsync();
        _http.Request.Headers.Cookie = $"rh_session={await _shared.IssueAsync(admin.Id)}";

        var result = await _controller.HandoffExchange(new HandoffExchangeDto { Code = code }, CancellationToken.None);

        Assert.IsType<BadRequestObjectResult>(result.Result);
    }

    [Fact]
    public async Task HandoffExchange_OfAnImpersonationCode_IntoAnAdminAccount_CarriesTheTargetsRightsOnly_AndStaysImpersonation()
    {
        // Ein Admin, der als anderer Admin eingestiegen ist: drueben dieselben Rechte wie in RookHub (die des Ziels),
        // aber weiterhin mit imp-Claim — also weiter unter allen Impersonations-Sperren.
        var admin = await AddUserAsync("admin");
        var target = await AddUserAsync("otheradmin");
        target.IsAdmin = true;
        await _db.SaveChangesAsync();
        var code = await ImpersonationCodeAsync(admin, target, DateTime.UtcNow.AddMinutes(30));
        _http.Request.Headers.Cookie = $"rh_session={await _shared.IssueAsync(admin.Id)}";

        var result = await _controller.HandoffExchange(new HandoffExchangeDto { Code = code }, CancellationToken.None);

        var res = Assert.IsType<AuthResponseDto>(Assert.IsType<OkObjectResult>(result.Result).Value);
        Assert.True(res.Impersonating);
        Assert.Contains(ReadJwt(res.Token).Claims, c => c.Type == "imp" && c.Value == admin.Id.ToString());
    }

    // ---- Codereview F1-008: der Uebergabe-Code ist an den Browser gebunden (kein Login-CSRF) ----

    private async Task<AppUser> AddUserAsync(string name)
    {
        await _controller.Register(new RegisterDto { Username = name, Email = name + "@t.com", Password = "Password1!" });
        _http.Response.Headers.Remove("Set-Cookie");
        return await _db.AppUsers.FirstAsync(u => u.Username == name);
    }

    private Task<string> IssueCodeAsync(int userId) =>
        new AuthHandoffService(_db, _authService, NullLogger<AuthHandoffService>.Instance).IssueAsync(userId);

    [Fact]
    public async Task ChangePassword_RewritesTheSharedCookie_SoTheOtherSurfacesStaySignedIn()
    {
        // A1-020: Der Passwortwechsel rotiert den Stempel — das alte rh_session gilt danach nicht mehr. Wie beim
        // Login muss die Antwort ein frisches Cookie mitbringen.
        var user = await AddUserAsync("pw");
        SignIn(user.Id);

        var result = await _controller.ChangePassword(new ChangePasswordDto { CurrentPassword = "Password1!", NewPassword = "Password2!x" });

        var ok = Assert.IsType<OkObjectResult>(result);
        var res = Assert.IsType<AuthResponseDto>(ok.Value);
        var cookie = SetCookieHeader("rh_session", "/api/auth/rh-session");
        Assert.NotNull(cookie);
        Assert.False(IsDeletion(cookie));
        Assert.Equal(user.Id, (await _shared.RedeemAsync(CookieValue(cookie)))?.UserId);
        Assert.Equal(user.Id, res.UserId);
    }

    [Fact]
    public async Task ChangePassword_WrongCurrentPassword_WritesNoCookie()
    {
        var user = await AddUserAsync("pw2");
        SignIn(user.Id);

        var result = await _controller.ChangePassword(new ChangePasswordDto { CurrentPassword = "falsch", NewPassword = "Password2!x" });

        Assert.IsType<UnauthorizedObjectResult>(result);
        Assert.Null(SetCookieHeader("rh_session"));
    }

    [Fact]
    public async Task Handoff_LeavesTheSharedCookieOfTheCaller_SoTheJumpCanBeRedeemedOverThere()
    {
        // Der Nachweis drueben ist das geteilte Cookie DESSELBEN Kontos — der Sprung legt es beim Holen des Codes an,
        // auch wenn das alte (30 Tage) inzwischen abgelaufen ist.
        var user = await AddUserAsync("u");
        SignIn(user.Id);

        await _controller.Handoff(CancellationToken.None);

        var cookie = SetCookieHeader("rh_session", "/api/auth/rh-session");
        Assert.NotNull(cookie);
        Assert.False(IsDeletion(cookie));
        Assert.Equal(user.Id, (await _shared.RedeemAsync(CookieValue(cookie)))?.UserId);
    }

    [Fact]
    public async Task HandoffExchange_WithoutASharedCookie_IsRejected_AndLeavesNoCookie()
    {
        // Fund-Weg: der Angreifer holt sich serverseitig einen frischen Code fuer SEIN Konto und leitet das Opfer auf
        // …?h=<Code>. Im Browser des Opfers liegt kein Cookie dieses Kontos — kein Tausch, keine Anmeldung, kein
        // rh_session des Angreifers fuer RookHub, KidHub und LeagueHub.
        var attacker = await AddUserAsync("attacker");
        var code = await IssueCodeAsync(attacker.Id);

        var result = await _controller.HandoffExchange(new HandoffExchangeDto { Code = code }, CancellationToken.None);

        Assert.IsType<BadRequestObjectResult>(result.Result);
        Assert.Null(SetCookieHeader("rh_session"));
    }

    [Fact]
    public async Task HandoffExchange_WithTheSharedCookieOfAnotherAccount_IsRejected_AndKeepsThatCookie()
    {
        // Das Opfer ist auf einer anderen Oberflaeche angemeldet (sein Cookie liegt) — der Code des Angreifers darf es
        // weder anmelden noch das Cookie auf den Angreifer umschreiben.
        var victim = await AddUserAsync("victim");
        var attacker = await AddUserAsync("attacker");
        _http.Request.Headers.Cookie = $"rh_session={await _shared.IssueAsync(victim.Id)}";
        var code = await IssueCodeAsync(attacker.Id);

        var result = await _controller.HandoffExchange(new HandoffExchangeDto { Code = code }, CancellationToken.None);

        Assert.IsType<BadRequestObjectResult>(result.Result);
        Assert.Null(SetCookieHeader("rh_session"));
    }

    [Fact]
    public async Task HandoffExchange_WithTheSharedCookieOfTheSameAccount_TurnsTheCodeIntoALogin()
    {
        // Der gewoehnliche Sprung: derselbe Browser hat beim Holen des Codes das Cookie bekommen.
        var user = await AddUserAsync("u");
        _http.Request.Headers.Cookie = $"rh_session=alt.und.kaputt; rh_session={await _shared.IssueAsync(user.Id)}";
        var code = await IssueCodeAsync(user.Id);

        var result = await _controller.HandoffExchange(new HandoffExchangeDto { Code = code }, CancellationToken.None);

        var ok = Assert.IsType<OkObjectResult>(result.Result);
        Assert.Equal(user.Id, Assert.IsType<AuthResponseDto>(ok.Value).UserId);
        Assert.False(IsDeletion(SetCookieHeader("rh_session", "/api/auth/rh-session")));
    }

    // ---- Sprung ueber die Domaingrenze (rookhub.org ↔ *.oberschmid.homes, 1.189.0): Pruefwert statt Cookie ----

    private const string Verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";

    private async Task<string> BoundCodeAsync(string verifier)
    {
        var ok = Assert.IsType<OkObjectResult>(await _controller.Handoff(CancellationToken.None,
            new HandoffRequestDto { Challenge = RctConnectCodeStore.ChallengeFor(verifier) }));
        return (string)ok.Value!.GetType().GetProperty("code")!.GetValue(ok.Value)!;
    }

    [Fact]
    public async Task HandoffExchange_BoundCode_NeedsNoCookie_ButTheVerifier_AndWorksOnce()
    {
        var user = await AddUserAsync("u");
        SignIn(user.Id);
        var code = await BoundCodeAsync(Verifier);
        _http.User = new ClaimsPrincipal(new ClaimsIdentity());

        var ok = await _controller.HandoffExchange(new HandoffExchangeDto { Code = code, Verifier = Verifier }, CancellationToken.None);
        var again = await _controller.HandoffExchange(new HandoffExchangeDto { Code = code, Verifier = Verifier }, CancellationToken.None);

        Assert.Equal(user.Id, Assert.IsType<AuthResponseDto>(Assert.IsType<OkObjectResult>(ok.Result).Value).UserId);
        Assert.IsType<BadRequestObjectResult>(again.Result);
    }

    [Fact]
    public async Task HandoffExchange_BoundCode_OfAnAttacker_DoesNotSignTheVictimIn()
    {
        // Login-CSRF (F1-008) auf diesem Weg: der Code haengt am Pruefwert des Angreifers, der Browser des Opfers hat
        // keinen oder einen eigenen.
        var attacker = await AddUserAsync("attacker");
        SignIn(attacker.Id);
        var code = await BoundCodeAsync(Verifier);
        _http.Response.Headers.Remove("Set-Cookie");

        foreach (var verifier in new[] { null, new string('x', 43) })
        {
            var result = await _controller.HandoffExchange(new HandoffExchangeDto { Code = code, Verifier = verifier }, CancellationToken.None);
            Assert.IsType<BadRequestObjectResult>(result.Result);
        }
        // Umgekehrt oeffnet ein Pruefwert keinen gewoehnlichen Code (der braucht das Cookie).
        var plain = await IssueCodeAsync(attacker.Id);
        Assert.IsType<BadRequestObjectResult>((await _controller.HandoffExchange(
            new HandoffExchangeDto { Code = plain, Verifier = Verifier }, CancellationToken.None)).Result);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task HandoffExchange_BoundCode_KeepsTheSharedCookieOfAnotherAccount(bool otherAccount)
    {
        var user = await AddUserAsync("u");
        var sibling = await AddUserAsync("sibling");
        SignIn(user.Id);
        var code = await BoundCodeAsync(Verifier);
        _http.User = new ClaimsPrincipal(new ClaimsIdentity());
        _http.Response.Headers.Remove("Set-Cookie");
        _http.Request.Headers.Cookie = $"rh_session={await _shared.IssueAsync(otherAccount ? sibling.Id : user.Id)}";

        var result = await _controller.HandoffExchange(new HandoffExchangeDto { Code = code, Verifier = Verifier }, CancellationToken.None);

        Assert.Equal(user.Id, Assert.IsType<AuthResponseDto>(Assert.IsType<OkObjectResult>(result.Result).Value).UserId);
        Assert.Equal(otherAccount, SetCookieHeader("rh_session") is null);
    }

    [Fact]
    public async Task HandoffExchange_BoundImpersonationCode_StaysAnImpersonation_WithoutCookie()
    {
        var admin = await AddUserAsync("admin");
        var target = await AddUserAsync("target");
        SignIn(target.Id, impersonatedBy: admin.Id, expiresAt: DateTime.UtcNow.AddMinutes(30));
        var code = await BoundCodeAsync(Verifier);
        _http.User = new ClaimsPrincipal(new ClaimsIdentity());

        var result = await _controller.HandoffExchange(new HandoffExchangeDto { Code = code, Verifier = Verifier }, CancellationToken.None);

        Assert.True(Assert.IsType<AuthResponseDto>(Assert.IsType<OkObjectResult>(result.Result).Value).Impersonating);
        Assert.Null(SetCookieHeader("rh_session"));
    }

    [Fact]
    public void HandoffExchange_IsServedUnderTheCookiePath()
    {
        // Das Cookie traegt Path=/api/auth/rh-session (N6-001) — nur unter diesem Pfad schickt der Browser es mit.
        var routes = typeof(AuthController).GetMethod(nameof(AuthController.HandoffExchange))!
            .GetCustomAttributes(typeof(HttpPostAttribute), false).Cast<HttpPostAttribute>()
            .Select(a => "/api/auth/" + a.Template).ToList();

        Assert.Contains(routes, r => r.StartsWith(SharedSessionService.CookiePath + "/", StringComparison.Ordinal));
    }

    [Fact]
    public async Task HandoffExchange_WithoutAParentDomain_StaysCodeOnly()
    {
        // localhost/IP: es gibt kein geteiltes Cookie — dann bleibt der Code der einzige Nachweis (unveraendert).
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Jwt:Key"] = "TestSecretKeyThatIsLongEnoughForHmacSha256!!",
                ["Jwt:Issuer"] = "TestIssuer",
                ["Jwt:Audience"] = "TestAudience",
            })
            .Build();
        var auth = new AuthService(_db, config, NullLogger<AuthService>.Instance, null, TestServices.Cache());
        var handoff = new AuthHandoffService(_db, auth, NullLogger<AuthHandoffService>.Instance);
        var http = new DefaultHttpContext();
        var controller = new AuthController(auth,
            new PasswordResetService(_db, new FakeEmailSender(), config, NullLogger<PasswordResetService>.Instance),
            handoff, new SharedSessionService(_db, auth, config), new CapturingTaskQueue())
        {
            ControllerContext = new ControllerContext { HttpContext = http },
        };
        var user = await AddUserAsync("u");
        var code = await handoff.IssueAsync(user.Id);

        var result = await controller.HandoffExchange(new HandoffExchangeDto { Code = code }, CancellationToken.None);

        var ok = Assert.IsType<OkObjectResult>(result.Result);
        Assert.Equal(user.Id, Assert.IsType<AuthResponseDto>(ok.Value).UserId);
    }

    // ---- Geteilte Anmeldung ueber beide Oberflaechen ----

    [Fact]
    public async Task Login_LeavesASharedSessionCookieOnTheParentDomain()
    {
        // Ohne dieses Cookie muesste man sich auf der Turnierseite ein zweites Mal anmelden:
        // eigene Subdomain, eigener localStorage.
        await _controller.Register(new RegisterDto { Username = "u", Email = "u@t.com", Password = "Password1!" });
        _http.Response.Headers.Remove("Set-Cookie");

        await _controller.Login(new LoginDto { Username = "u", Password = "Password1!" });

        var cookie = SetCookieHeader("rh_session", "/api/auth/rh-session");
        Assert.NotNull(cookie);
        Assert.False(IsDeletion(cookie));
        Assert.Contains("domain=.example.test", cookie, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("httponly", cookie, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("secure", cookie, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("samesite=lax", cookie, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task Login_ScopesTheSharedCookieToItsOwnPath_AndClearsTheOldOne()
    {
        // N6-001: mit Path=/api/auth schickte der Browser das 30-Tage-Cookie an JEDEN Host der Elterndomaene,
        // der unter /api/auth eine eigene Anmeldung hat (Dev-Stacks, RCT, Lernkompass, Cal.com). Gueltig
        // ausgegeben wird es nur noch fuer /api/auth/rh-session; ein altes Cookie mit /api/auth wird geloescht.
        await _controller.Register(new RegisterDto { Username = "u", Email = "u@t.com", Password = "Password1!" });
        _http.Response.Headers.Remove("Set-Cookie");

        await _controller.Login(new LoginDto { Username = "u", Password = "Password1!" });

        var live = _http.Response.Headers.SetCookie
            .Where(h => h?.StartsWith("rh_session=") == true && !IsDeletion(h)).ToList();
        var only = Assert.Single(live);
        Assert.Equal(only, SetCookieHeader("rh_session", "/api/auth/rh-session"));
        Assert.True(IsDeletion(SetCookieHeader("rh_session", "/api/auth")),
            "Das alte Cookie (Path=/api/auth) muss mit abgelaufenem Datum geloescht werden.");
        Assert.Contains("domain=.example.test", SetCookieHeader("rh_session", "/api/auth"), StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task SharedSession_RedeemsAnOldPathCookie_AndMovesItToTheNewPath()
    {
        // Uebergang: wer sich vor N6-001 angemeldet hat, hat nur das alte Cookie. Der Browser schickt es an
        // /api/auth/rh-session mit (Pfad-Praefix) — der Tausch klappt, und danach liegt es am neuen Pfad.
        await _controller.Register(new RegisterDto { Username = "u", Email = "u@t.com", Password = "Password1!" });
        var user = await _db.AppUsers.FirstAsync();
        _http.Request.Headers.Cookie = $"rh_session={await _shared.IssueAsync(user.Id)}";
        _http.Response.Headers.Remove("Set-Cookie");

        var result = await _controller.SharedSession(CancellationToken.None);

        var ok = Assert.IsType<OkObjectResult>(result.Result);
        Assert.Equal(user.Id, Assert.IsType<AuthResponseDto>(ok.Value).UserId);
        Assert.False(IsDeletion(SetCookieHeader("rh_session", "/api/auth/rh-session")));
        Assert.NotNull(SetCookieHeader("rh_session", "/api/auth/rh-session"));
        Assert.True(IsDeletion(SetCookieHeader("rh_session", "/api/auth")));
    }

    [Fact]
    public async Task SharedSession_WithBothCookies_TakesTheNewPathOne()
    {
        // Browser listen Cookies mit laengerem Pfad zuerst (RFC 6265 5.4) — liegt noch ein altes, untaugliches
        // daneben, darf das die gueltige neue Anmeldung nicht kippen.
        await _controller.Register(new RegisterDto { Username = "u", Email = "u@t.com", Password = "Password1!" });
        var user = await _db.AppUsers.FirstAsync();
        _http.Request.Headers.Cookie = $"rh_session={await _shared.IssueAsync(user.Id)}; rh_session=alt.und.kaputt";

        var result = await _controller.SharedSession(CancellationToken.None);

        var ok = Assert.IsType<OkObjectResult>(result.Result);
        Assert.Equal(user.Id, Assert.IsType<AuthResponseDto>(ok.Value).UserId);
    }

    [Fact]
    public async Task SharedSession_TurnsTheCookieIntoAnOwnLogin()
    {
        await _controller.Register(new RegisterDto { Username = "u", Email = "u@t.com", Password = "Password1!" });
        var user = await _db.AppUsers.FirstAsync();
        _http.Request.Headers.Cookie = $"rh_session={await _shared.IssueAsync(user.Id)}";

        var result = await _controller.SharedSession(CancellationToken.None);

        var ok = Assert.IsType<OkObjectResult>(result.Result);
        var res = Assert.IsType<AuthResponseDto>(ok.Value);
        Assert.Equal(user.Id, res.UserId);
        Assert.False(string.IsNullOrWhiteSpace(res.Token));
    }

    /// <summary>P-14: das Einloesen schreibt das Cookie mit dem URSPRUENGLICHEN Anmeldezeitpunkt neu (kein Gleiten), und
    /// eine Sitzung jenseits der 90 Tage wird nicht mehr eingeloest — 204, Cookie weg; das JWT laeuft zur selben Grenze
    /// ab, danach 401 invalid_token und die Oberflaeche meldet ab.</summary>
    [Fact]
    public async Task SharedSession_KeepsTheAuthTime_AndStopsAtTheLimit()
    {
        await _controller.Register(new RegisterDto { Username = "u", Email = "u@t.com", Password = "Password1!" });
        var user = await _db.AppUsers.FirstAsync();
        var loggedIn = DateTime.UtcNow.AddDays(-75);
        _http.Request.Headers.Cookie = $"rh_session={await _shared.IssueAsync(user.Id, loggedIn)}";
        _http.Response.Headers.Remove("Set-Cookie");

        var ok = Assert.IsType<OkObjectResult>((await _controller.SharedSession(CancellationToken.None)).Result);
        var res = Assert.IsType<AuthResponseDto>(ok.Value);
        Assert.Equal(loggedIn.AddDays(90),
            new System.IdentityModel.Tokens.Jwt.JwtSecurityTokenHandler().ReadJwtToken(res.Token).ValidTo, TimeSpan.FromSeconds(2));
        var renewed = SetCookieHeader("rh_session", "/api/auth/rh-session");
        Assert.NotNull(renewed);
        var renewedAuth = await _shared.ValidateAsync(CookieValue(renewed!));
        Assert.Equal(loggedIn, renewedAuth!.Value.AuthTime, TimeSpan.FromSeconds(2));
        // Ablauf des Cookies = Grenze der Sitzung (15 Tage), nicht 30 Tage ab jetzt.
        var expires = DateTime.Parse(renewed!.Split(';').Select(p => p.Trim())
            .First(p => p.StartsWith("expires=", StringComparison.OrdinalIgnoreCase))[8..],
            System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.AdjustToUniversal);
        Assert.Equal(loggedIn.AddDays(90), expires, TimeSpan.FromSeconds(2));

        // Jenseits der Grenze: nicht einloesbar, Cookie wird geloescht.
        var tooOld = new System.IdentityModel.Tokens.Jwt.JwtSecurityTokenHandler().WriteToken(new System.IdentityModel.Tokens.Jwt.JwtSecurityToken(
            issuer: "TestIssuer", audience: SharedSessionService.Audience,
            claims: [new System.Security.Claims.Claim(System.Security.Claims.ClaimTypes.NameIdentifier, user.Id.ToString()),
                     SessionLifetime.ToClaim(DateTime.UtcNow.AddDays(-91))],
            expires: DateTime.UtcNow.AddDays(3),
            signingCredentials: new Microsoft.IdentityModel.Tokens.SigningCredentials(
                new Microsoft.IdentityModel.Tokens.SymmetricSecurityKey(System.Text.Encoding.UTF8.GetBytes(JwtKey)),
                Microsoft.IdentityModel.Tokens.SecurityAlgorithms.HmacSha256)));
        _http.Request.Headers.Cookie = $"rh_session={tooOld}";
        _http.Response.Headers.Remove("Set-Cookie");

        Assert.IsType<NoContentResult>((await _controller.SharedSession(CancellationToken.None)).Result);
        Assert.True(IsDeletion(SetCookieHeader("rh_session", "/api/auth/rh-session")));
    }

    [Fact]
    public async Task SharedSession_WithoutACookieIsSimplyNoContent()
    {
        // Kein 401: jeder App-Start ohne Anmeldung fragt hier, und ein 401 zaehlt fuer die
        // Ueberwachung als abgelehnter Anmeldeversuch.
        var result = await _controller.SharedSession(CancellationToken.None);

        Assert.IsType<NoContentResult>(result.Result);
        // Und es wird auch nichts geloescht, was gar nicht da war.
        Assert.Null(SetCookieHeader("rh_session"));
    }

    [Fact]
    public async Task SharedSession_ThrowsAwayACookieThatNoLongerWorks()
    {
        // Sonst fragt jede Seite bei jedem Start erneut danach und bekommt 30 Tage lang dieselbe
        // Absage.
        _http.Request.Headers.Cookie = "rh_session=voelliger.unsinn";

        var result = await _controller.SharedSession(CancellationToken.None);

        Assert.IsType<NoContentResult>(result.Result);
        var cookie = SetCookieHeader("rh_session");
        Assert.NotNull(cookie);
        Assert.Contains("expires=", cookie, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public void EndSharedSession_DeletesTheCookieOnTheSameDomainAndPath()
    {
        // Mit abweichender Domaene/Pfad legte der Browser ein ZWEITES an und das alte bliebe liegen.
        var result = _controller.EndSharedSession();

        Assert.IsType<NoContentResult>(result);
        var cookie = SetCookieHeader("rh_session", "/api/auth/rh-session");
        Assert.True(IsDeletion(cookie));
        Assert.Contains("domain=.example.test", cookie, StringComparison.OrdinalIgnoreCase);
        // ... und das alte Cookie (Pfad /api/auth, vor N6-001) gleich mit.
        Assert.True(IsDeletion(SetCookieHeader("rh_session", "/api/auth")));
    }

    // ---- Mehrere Elterndomaenen (Schwesterseiten auch unter rookhub.org) ----

    [Theory]
    [InlineData("rookhub.example.test", ".example.test")]
    [InlineData("tournament.neu.example:8443", ".neu.example")]
    [InlineData("neu.example", ".neu.example")]
    public async Task SharedCookie_IsWrittenAndDeletedOnTheParentDomainOfTheRequest(string host, string domain)
    {
        var user = await AddUserAsync("u");
        SignIn(user.Id);
        _http.Request.Host = new HostString(host);

        await _controller.Handoff(CancellationToken.None);
        AssertAllOn(domain);
        Assert.False(IsDeletion(SetCookieHeader("rh_session", "/api/auth/rh-session")));
        Assert.True(IsDeletion(SetCookieHeader("rh_session", "/api/auth")));

        _http.Response.Headers.Remove("Set-Cookie");
        _controller.EndSharedSession();
        AssertAllOn(domain);
        Assert.True(IsDeletion(SetCookieHeader("rh_session", "/api/auth/rh-session")));

        void AssertAllOn(string expected)
        {
            var lines = _http.Response.Headers.SetCookie.ToArray();
            Assert.Equal(2, lines.Length);   // neuer Pfad und alter Pfad
            Assert.All(lines, l => Assert.Contains($"domain={expected};", l!, StringComparison.OrdinalIgnoreCase));
        }
    }

    [Theory]
    [InlineData("evilneu.example")]
    [InlineData("172.18.0.5")]
    [InlineData("localhost")]
    public async Task UnknownHost_WritesNoCookie_ButTheHandoffStillNeedsOne(string host)
    {
        // Login-CSRF (F1-008): an einem nicht passenden oder gefaelschten Host darf die Bindung an das Cookie nicht
        // wegfallen — sonst genuegte dort wieder der blosse Code.
        var user = await AddUserAsync("u");
        SignIn(user.Id);
        _http.Request.Host = new HostString(host);

        await _controller.Login(new LoginDto { Username = "u", Password = "Password1!" });
        await _controller.Handoff(CancellationToken.None);
        _controller.EndSharedSession();
        Assert.Empty(_http.Response.Headers.SetCookie.ToArray());

        var code = await IssueCodeAsync(user.Id);
        Assert.IsType<BadRequestObjectResult>(
            (await _controller.HandoffExchange(new HandoffExchangeDto { Code = code }, CancellationToken.None)).Result);

        var other = await AddUserAsync("other");
        _http.Request.Headers.Cookie = $"rh_session={await _shared.IssueAsync(other.Id)}";
        Assert.IsType<BadRequestObjectResult>(
            (await _controller.HandoffExchange(new HandoffExchangeDto { Code = code }, CancellationToken.None)).Result);
    }

    // ---- N6-001: die Alt-Routen /api/auth/session(/end) samt Merk-Cookie und Umzug in /permissions sind seit 0.828.1 weg ----

    [Fact]
    public async Task Login_WritesNoMovedMarkerAnymore()
    {
        // Das Merk-Cookie <name>_moved (Path=/api/auth/session) gehoerte zur Alt-Route — ohne sie wird es nicht mehr geschrieben.
        await _controller.Register(new RegisterDto { Username = "u", Email = "u@t.com", Password = "Password1!" });
        _http.Response.Headers.Remove("Set-Cookie");

        await _controller.Login(new LoginDto { Username = "u", Password = "Password1!" });

        Assert.NotNull(SetCookieHeader("rh_session", "/api/auth/rh-session"));
        Assert.DoesNotContain(_http.Response.Headers.SetCookie.ToArray(), h => h?.StartsWith("rh_session_moved=") == true);
    }

    [Fact]
    public void EndSharedSession_TouchesNoMovedMarkerAnymore()
    {
        _controller.EndSharedSession();

        Assert.True(IsDeletion(SetCookieHeader("rh_session", "/api/auth/rh-session")));
        Assert.DoesNotContain(_http.Response.Headers.SetCookie.ToArray(), h => h?.StartsWith("rh_session_moved=") == true);
    }

    [Fact]
    public async Task GetPermissions_LeavesTheSharedCookieAlone()
    {
        // Der Umzug alter Cookies in GET /api/auth/permissions ist weg: die Rechteabfrage schreibt und loescht keine Cookies.
        await _controller.Register(new RegisterDto { Username = "u", Email = "u@t.com", Password = "Password1!" });
        var user = await _db.AppUsers.FirstAsync();
        SignIn(user.Id);
        _http.Request.Headers.Cookie = $"rh_session={await _shared.IssueAsync(user.Id)}";
        _http.Response.Headers.Remove("Set-Cookie");

        var result = await _controller.GetPermissions(new PermissionResolver(_db, TestServices.Cache()), CancellationToken.None);

        Assert.IsType<OkObjectResult>(result.Result);
        Assert.Empty(_http.Response.Headers.SetCookie.ToArray());
    }
}
