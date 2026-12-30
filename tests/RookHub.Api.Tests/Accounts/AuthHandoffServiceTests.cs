using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.Configuration;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Accounts;

namespace RookHub.Api.Tests.Accounts;

/// <summary>
/// Anmelde-Uebergabe zwischen den Oberflaechen (RookHub ↔ Turnierseite). Geprueft wird vor allem,
/// dass ein Code GENAU EINMAL wirkt und nur kurz lebt — er wandert durch die URL und landet damit
/// in Verlauf und Proxy-Logs.
/// </summary>
public class AuthHandoffServiceTests : IDisposable
{
    private readonly AppDbContext _db;
    private readonly AuthHandoffService _svc;

    public AuthHandoffServiceTests()
    {
        var options = new DbContextOptionsBuilder<AppDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options;
        _db = new AppDbContext(options);

        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Jwt:Key"] = "TestSecretKeyThatIsAtLeast32Characters!",
            ["Jwt:Issuer"] = "TestIssuer",
            ["Jwt:Audience"] = "TestAudience",
        }).Build();

        var auth = new AuthService(_db, config, new CapturingLogger<AuthService>());
        _svc = new AuthHandoffService(_db, auth, new CapturingLogger<AuthHandoffService>());
    }

    public void Dispose() => _db.Dispose();

    private async Task<AppUser> UserAsync(string name = "u", DateTime? deletedAt = null)
    {
        var u = new AppUser { Username = name, Email = $"{name}@t.com", PasswordHash = "h", DeletedAt = deletedAt };
        _db.AppUsers.Add(u);
        await _db.SaveChangesAsync();
        return u;
    }

    [Fact]
    public async Task BoundCode_InheritsTheAuthTimeOfTheSource_AndIsNotForgeable()
    {
        // P-14: der Sprung verlaengert die Sitzung nicht — ohne Cookie steht der Anmeldezeitpunkt im Code.
        var user = await UserAsync();
        const string verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
        var signedIn = DateTime.UtcNow.AddDays(-20);
        var code = await _svc.IssueBoundAsync(user.Id, RctConnectCodeStore.ChallengeFor(verifier), signedIn);

        var forged = code[..code.LastIndexOf('.')] + "." + DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        Assert.Null(await _svc.RedeemAsync(forged, verifier: verifier));
        Assert.Null(await _svc.RedeemAsync(code));

        var res = await _svc.RedeemAsync(code, verifier: verifier);
        Assert.Equal(signedIn, res!.AuthTime!.Value, TimeSpan.FromSeconds(1));
    }

    [Fact]
    public async Task Redeem_GivesAFreshLoginForTheSameUser()
    {
        var user = await UserAsync("kahalm");

        var code = await _svc.IssueAsync(user.Id);
        var res = await _svc.RedeemAsync(code);

        Assert.NotNull(res);
        Assert.Equal(user.Id, res!.UserId);
        Assert.Equal("kahalm", res.Username);
        Assert.False(string.IsNullOrWhiteSpace(res.Token));
    }

    /// <summary>A1-008: Zwei gleichzeitige Einlösungen — die zweite hat die Zeile noch offen geladen, als die erste sie
    /// entwertet. Lesen→prüfen→setzen ließ beide gelingen; das bedingte Entwerten nur eine.</summary>
    [Fact]
    public async Task Redeem_SecondRequestWithAStaleRow_DoesNotWinAgain()
    {
        var options = new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options;
        await using var dbA = new AppDbContext(options);
        await using var dbB = new AppDbContext(options);
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Jwt:Key"] = "TestSecretKeyThatIsAtLeast32Characters!", ["Jwt:Issuer"] = "TestIssuer", ["Jwt:Audience"] = "TestAudience",
        }).Build();
        AuthHandoffService Svc(AppDbContext db) =>
            new(db, new AuthService(db, config, new CapturingLogger<AuthService>()), new CapturingLogger<AuthHandoffService>());
        var user = new AppUser { Username = "race", Email = "race@t.com", PasswordHash = "h" };
        dbA.AppUsers.Add(user);
        await dbA.SaveChangesAsync();

        var code = await Svc(dbA).IssueAsync(user.Id);                 // Zeile liegt offen im ChangeTracker von A
        Assert.Null((await dbA.AuthHandoffTokens.SingleAsync()).UsedAt);

        Assert.NotNull(await Svc(dbB).RedeemAsync(code));
        Assert.Null(await Svc(dbA).RedeemAsync(code));
    }

    [Fact]
    public async Task Redeem_WorksExactlyOnce()
    {
        var user = await UserAsync();
        var code = await _svc.IssueAsync(user.Id);

        Assert.NotNull(await _svc.RedeemAsync(code));
        Assert.Null(await _svc.RedeemAsync(code));       // zweiter Versuch: verbraucht
    }

    [Fact]
    public async Task Redeem_RejectsExpiredUnknownAndEmpty()
    {
        var user = await UserAsync();
        var code = await _svc.IssueAsync(user.Id);

        // Ablauf vorziehen statt zu warten.
        var row = await _db.AuthHandoffTokens.FirstAsync(t => t.UserId == user.Id);
        row.ExpiresAt = DateTime.UtcNow.AddSeconds(-1);
        await _db.SaveChangesAsync();

        Assert.Null(await _svc.RedeemAsync(code));
        Assert.Null(await _svc.RedeemAsync("gibtesnicht"));
        Assert.Null(await _svc.RedeemAsync(""));
        Assert.Null(await _svc.RedeemAsync(null));
    }

    [Fact]
    public async Task Redeem_RejectsADeletedAccount()
    {
        // Das Konto kann zwischen Ausstellen und Einloesen geloescht werden — dann darf der Sprung
        // keine Anmeldung mehr erzeugen.
        var user = await UserAsync();
        var code = await _svc.IssueAsync(user.Id);

        user.DeletedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync();

        Assert.Null(await _svc.RedeemAsync(code));
    }

    [Fact]
    public async Task Issue_ClearsOutSpentCodesOfTheSameUser()
    {
        // 60-Sekunden-Zeilen duerfen sich nicht ansammeln; ein eigener Aufraeumdienst waere dafuer
        // zu viel, also raeumt das Ausstellen mit auf.
        var user = await UserAsync();
        var first = await _svc.IssueAsync(user.Id);
        await _svc.RedeemAsync(first);                    // verbraucht

        await _svc.IssueAsync(user.Id);

        var rows = await _db.AuthHandoffTokens.Where(t => t.UserId == user.Id).ToListAsync();
        Assert.Single(rows);
        Assert.Null(rows[0].UsedAt);
    }

    [Fact]
    public async Task Issue_RefusesAnUnknownOrDeletedAccount()
    {
        await Assert.ThrowsAsync<KeyNotFoundException>(() => _svc.IssueAsync(9999));
        var gone = await UserAsync("weg", DateTime.UtcNow);
        await Assert.ThrowsAsync<KeyNotFoundException>(() => _svc.IssueAsync(gone.Id));
    }

    [Fact]
    public async Task Lifetime_IsShort()
    {
        // Der Code ueberbrueckt einen Klick. Waere er lang, stuende eine gueltige Anmeldung im
        // Browserverlauf — genau das soll er verhindern.
        Assert.True(AuthHandoffService.Lifetime <= TimeSpan.FromMinutes(2));
    }
    /// <summary>d8-rk-auth-handoff-500: Zwei gleichzeitige Spruenge desselben Kontos laden dieselben abgelaufenen
    /// Codes; der andere Aufruf loescht sie, bevor dieser speichert. Frueher scheiterte das Speichern an 0 Zeilen
    /// (DbUpdateConcurrencyException → 500) und der Sprung kam ohne Code an — jetzt kommt der neue Code trotzdem.</summary>
    [Fact]
    public async Task Issue_StaleCodesAlreadyRemovedByAParallelJump_StillIssuesANewCode()
    {
        var name = Guid.NewGuid().ToString();
        var interceptor = new DeleteHandoffTokensFirst(name);
        var options = new DbContextOptionsBuilder<AppDbContext>()
            .UseInMemoryDatabase(name).AddInterceptors(interceptor).Options;
        await using var db = new AppDbContext(options);
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Jwt:Key"] = "TestSecretKeyThatIsAtLeast32Characters!", ["Jwt:Issuer"] = "TestIssuer", ["Jwt:Audience"] = "TestAudience",
        }).Build();
        var svc = new AuthHandoffService(db, new AuthService(db, config, new CapturingLogger<AuthService>()),
            new CapturingLogger<AuthHandoffService>());

        var user = new AppUser { Username = "twotabs", Email = "twotabs@t.com", PasswordHash = "h" };
        db.AppUsers.Add(user);
        await db.SaveChangesAsync();
        db.AuthHandoffTokens.Add(new AuthHandoffToken
        {
            UserId = user.Id, TokenHash = "old-expired", CreatedAt = DateTime.UtcNow.AddMinutes(-10),
            ExpiresAt = DateTime.UtcNow.AddMinutes(-9),
        });
        db.AuthHandoffTokens.Add(new AuthHandoffToken
        {
            UserId = user.Id, TokenHash = "old-used", CreatedAt = DateTime.UtcNow, UsedAt = DateTime.UtcNow,
            ExpiresAt = DateTime.UtcNow.AddMinutes(1),
        });
        await db.SaveChangesAsync();
        // Beim Seed das Gegenstueck noch NICHT spielen — erst beim Speichern, das die Altzeilen loescht.
        interceptor.Armed = true;

        var code = await svc.IssueAsync(user.Id);

        Assert.False(string.IsNullOrWhiteSpace(code));
        Assert.True(interceptor.Fired);
        var res = await svc.RedeemAsync(code);
        Assert.NotNull(res);
        Assert.Equal(user.Id, res!.UserId);
        await using var check = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(name).Options);
        Assert.DoesNotContain(await check.AuthHandoffTokens.ToListAsync(), t => t.TokenHash is "old-expired" or "old-used");
    }

    /// <summary>Spielt den parallelen Sprung: unmittelbar bevor dieser Kontext Altcodes loescht, hat ein zweiter
    /// Kontext (eigener Request) dieselben Zeilen schon entfernt.</summary>
    private sealed class DeleteHandoffTokensFirst(string dbName) : SaveChangesInterceptor
    {
        public bool Armed { get; set; }
        public bool Fired { get; private set; }

        public override async ValueTask<InterceptionResult<int>> SavingChangesAsync(
            DbContextEventData eventData, InterceptionResult<int> result, CancellationToken cancellationToken = default)
        {
            var deleting = eventData.Context!.ChangeTracker.Entries<AuthHandoffToken>()
                .Where(e => e.State == EntityState.Deleted).Select(e => e.Entity.Id).ToList();
            if (Armed && !Fired && deleting.Count > 0)
            {
                Fired = true;
                await using var other = new AppDbContext(
                    new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(dbName).Options);
                other.AuthHandoffTokens.RemoveRange(
                    await other.AuthHandoffTokens.Where(t => deleting.Contains(t.Id)).ToListAsync(cancellationToken));
                await other.SaveChangesAsync(cancellationToken);
            }
            return await base.SavingChangesAsync(eventData, result, cancellationToken);
        }
    }

    // ---- Sprung waehrend einer Impersonation (1.074.0) ----

    [Fact]
    public async Task ImpersonationCode_RedeemsToAnImpersonation_NotToAnOwnLogin()
    {
        var admin = await UserAsync("admin");
        var target = await UserAsync("target");
        var impEnd = DateTime.UtcNow.AddMinutes(20);

        var code = await _svc.IssueImpersonationAsync(target.Id, admin.Id, impEnd);
        var res = await _svc.RedeemAsync(code);

        Assert.NotNull(res);
        Assert.True(res!.Impersonating);
        Assert.Equal(target.Id, res.UserId);
        Assert.Equal(admin.Id, res.ImpersonatorId);
        Assert.Equal("admin", res.ImpersonatorUsername);
        var jwt = new System.IdentityModel.Tokens.Jwt.JwtSecurityTokenHandler().ReadJwtToken(res.Token);
        Assert.Equal(admin.Id.ToString(), jwt.Claims.Single(c => c.Type == "imp").Value);
        Assert.Equal(impEnd, jwt.ValidTo, TimeSpan.FromSeconds(30));   // Restzeit ab dem Einlösen, plus Rechnerlast
    }

    [Fact]
    public async Task ImpersonationCode_LivesNoLongerThanTheImpersonation()
    {
        var admin = await UserAsync("admin");
        var target = await UserAsync("target");
        var impEnd = DateTime.UtcNow.AddSeconds(10);

        await _svc.IssueImpersonationAsync(target.Id, admin.Id, impEnd);

        var row = await _db.AuthHandoffTokens.SingleAsync();
        Assert.True(row.ExpiresAt <= impEnd);
    }

    [Fact]
    public async Task ImpersonationCode_ForAnExpiredImpersonation_IsNotIssued()
    {
        var admin = await UserAsync("admin");
        var target = await UserAsync("target");

        await Assert.ThrowsAsync<InvalidOperationException>(
            () => _svc.IssueImpersonationAsync(target.Id, admin.Id, DateTime.UtcNow.AddSeconds(-1)));
        Assert.False(await _db.AuthHandoffTokens.AnyAsync());
    }

    [Fact]
    public async Task ImpersonationCode_OfADeletedAdmin_RedeemsToNothing()
    {
        var admin = await UserAsync("admin");
        var target = await UserAsync("target");
        var code = await _svc.IssueImpersonationAsync(target.Id, admin.Id, DateTime.UtcNow.AddMinutes(20));
        admin.DeletedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync();

        Assert.Null(await _svc.RedeemAsync(code));
    }

    [Fact]
    public async Task ImpersonationCode_NeverGrantsMoreThanAFreshImpersonation()
    {
        // Ein Code mit verfaelschtem Ablauf (Tage statt Minuten) ergibt hoechstens die 2 h eines frischen Einstiegs.
        var admin = await UserAsync("admin");
        var target = await UserAsync("target");
        var code = await _svc.IssueImpersonationAsync(target.Id, admin.Id, DateTime.UtcNow.AddDays(30));

        var res = await _svc.RedeemAsync(code);

        var jwt = new System.IdentityModel.Tokens.Jwt.JwtSecurityTokenHandler().ReadJwtToken(res!.Token);
        Assert.True(jwt.ValidTo <= DateTime.UtcNow.Add(AuthService.ImpersonationLifetime).AddSeconds(5));
    }
}
