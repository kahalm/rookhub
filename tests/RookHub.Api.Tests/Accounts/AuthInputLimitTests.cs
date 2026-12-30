using System.ComponentModel.DataAnnotations;
using System.Reflection;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Configuration;
using RookHub.Api.Controllers.Accounts;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Accounts;
using RookHub.Api.Services.Accounts;

namespace RookHub.Api.Tests.Accounts;

/// <summary>R1-001: der Anmeldename hatte keinen Deckel und wurde als Schlüssel der Konto-Bremse 15 Minuten im Speicher gehalten —
/// je Fehlversuch mit einem neuen Riesen-Namen ein Eintrag. Jetzt: <c>[MaxLength]</c> am DTO, Namen über 255 Zeichen zählen in der
/// Bremse nicht, und die anonymen Anmelde-Wege tragen eine kleine Rumpfgrenze.</summary>
public class AuthInputLimitTests : IDisposable
{
    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
    private readonly IConfiguration _config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
    {
        ["Jwt:Key"] = "TestSecretKeyThatIsAtLeast32Characters!", ["Jwt:Issuer"] = "TestIssuer", ["Jwt:Audience"] = "TestAudience",
    }).Build();
    public void Dispose() => _db.Dispose();

    private static bool Valid(object dto) => Validator.TryValidateObject(dto, new ValidationContext(dto), [], validateAllProperties: true);

    [Fact]
    public void LoginDto_deckeltNameUndPasswort()
    {
        Assert.True(Valid(new LoginDto { Username = new string('a', 255), Password = "x" }));
        Assert.False(Valid(new LoginDto { Username = new string('a', 256), Password = "x" }));
        Assert.False(Valid(new LoginDto { Username = "bob", Password = new string('x', 1025) }));
    }

    [Fact]
    public async Task Login_mitUeberlangemNamen_legtKeinenBremsEintragAn()
    {
        var cache = new MemoryCache(new MemoryCacheOptions());
        var sut = new AuthService(_db, _config, new CapturingLogger<AuthService>(), null, cache);
        var huge = new string('z', 300);

        await Assert.ThrowsAsync<UnauthorizedAccessException>(() => sut.LoginAsync(new LoginDto { Username = huge, Password = "x" }));

        Assert.Equal(0, AuthService.RecentLoginFailures(cache, huge));
        Assert.Equal(0, cache.Count);
        // Ein normaler Fehlversuch zählt weiter.
        await Assert.ThrowsAsync<UnauthorizedAccessException>(() => sut.LoginAsync(new LoginDto { Username = "bob", Password = "x" }));
        Assert.Equal(1, AuthService.RecentLoginFailures(cache, "bob"));
    }

    [Theory]
    [InlineData(nameof(AuthController.Login))]
    [InlineData(nameof(AuthController.Register))]
    [InlineData(nameof(AuthController.ForgotPassword))]
    [InlineData(nameof(AuthController.ResetPassword))]
    public void AnonymeAnmeldeWege_habenEineKleineRumpfgrenze(string action)
    {
        var limit = typeof(AuthController).GetMethod(action)!.GetCustomAttribute<RequestSizeLimitAttribute>();
        Assert.NotNull(limit);
        Assert.Equal(16 * 1024, AuthController.AuthBodyLimit);
    }

    /// <summary>Die Bremse gilt je KONTO: Benutzername und E-Mail-Adresse desselben Kontos zählen zusammen, ein Erfolg setzt beides zurück.</summary>
    [Fact]
    public async Task Login_bremstJeKonto_nichtJeSchreibweise()
    {
        var cache = new MemoryCache(new MemoryCacheOptions());
        var sut = new AuthService(_db, _config, new CapturingLogger<AuthService>(), null, cache);
        await sut.RegisterAsync(new RegisterDto { Username = "Ömer", Email = "oemer@test.invalid", Password = "correct-horse" });
        var user = await _db.AppUsers.SingleAsync();

        foreach (var name in new[] { "ömer", "ÖMER", "oemer@test.invalid", " Oemer@Test.Invalid " })
            await Assert.ThrowsAsync<UnauthorizedAccessException>(() => sut.LoginAsync(new LoginDto { Username = name, Password = "x" }));

        Assert.Equal(1, cache.Count);
        Assert.Equal(4, AuthService.RecentLoginFailures(cache, "ömer", user.Id));
        await sut.LoginAsync(new LoginDto { Username = "oemer@test.invalid", Password = "correct-horse" });
        Assert.Equal(0, AuthService.RecentLoginFailures(cache, "ömer", user.Id));
    }

    /// <summary>Unbekannte Namen zählen nach denselben Regeln, nach denen die Datenbank Namen gleichsetzt (Akzente, Groß/Klein,
    /// Leerzeichen am Ende) — die Bremse verhält sich für vorhandene und unbekannte Namen gleich.</summary>
    [Theory]
    [InlineData("müller", "MULLER")]
    [InlineData("müller", "mu\u0308ller ")]
    [InlineData("José", "jose")]
    [InlineData("strauß", "STRAUSS")]
    [InlineData("Ａnna", "anna")]
    [InlineData("a\u00ADnna", "anna")]
    public async Task Login_unbekannterName_andereSchreibweiseZaehltZusammen(string first, string second)
    {
        var cache = new MemoryCache(new MemoryCacheOptions());
        var sut = new AuthService(_db, _config, new CapturingLogger<AuthService>(), null, cache);
        foreach (var name in new[] { first, second })
            await Assert.ThrowsAsync<UnauthorizedAccessException>(() => sut.LoginAsync(new LoginDto { Username = name, Password = "x" }));
        Assert.Equal(1, cache.Count);
        Assert.Equal(2, AuthService.RecentLoginFailures(cache, first));
        Assert.Equal(2, AuthService.RecentLoginFailures(cache, second));
    }

    [Theory]
    [InlineData("anna", "anne")]
    [InlineData("anna", " anna")]       // führende Leerzeichen unterscheidet auch die Datenbank
    [InlineData("иван", "ivan")]
    public async Task Login_andererName_zaehltFuerSich(string first, string second)
    {
        var cache = new MemoryCache(new MemoryCacheOptions());
        var sut = new AuthService(_db, _config, new CapturingLogger<AuthService>(), null, cache);
        foreach (var name in new[] { first, second })
            await Assert.ThrowsAsync<UnauthorizedAccessException>(() => sut.LoginAsync(new LoginDto { Username = name, Password = "x" }));
        Assert.Equal(1, AuthService.RecentLoginFailures(cache, first));
        Assert.Equal(1, AuthService.RecentLoginFailures(cache, second));
    }
}
