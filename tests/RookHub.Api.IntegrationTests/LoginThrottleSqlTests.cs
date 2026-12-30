using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.DTOs.Accounts;
using RookHub.Api.Models;
using RookHub.Api.Services.Accounts;
using Xunit;

namespace RookHub.Api.IntegrationTests;

/// <summary>
/// Konto-Bremse der Anmeldung gegen ECHTES MariaDB: welche Schreibweisen eines Namens dasselbe Konto treffen, entscheidet die
/// Sortierung der Datenbank. Alle zählen auf dieses Konto, und <see cref="AuthService.FoldLoginName"/> setzt sie auch für unbekannte
/// Namen gleich.
/// </summary>
public class LoginThrottleSqlTests(LoginThrottleSqlFixture fixture) : IAsyncLifetime, IClassFixture<LoginThrottleSqlFixture>
{
    public Task InitializeAsync() => fixture.ResetAsync();
    public Task DisposeAsync() => Task.CompletedTask;

    private static readonly string[] Same = ["Müller", "muller", "MÜLLER", "mu\u0308ller", "müllér", "Müller "];

    [MySqlFact]
    public async Task AlleSchreibweisenEinesKontos_zaehlenZusammen()
    {
        await using var db = fixture.Schema.NewContext();
        db.AppUsers.Add(new AppUser { Username = "Müller", Email = "mueller@test.invalid", PasswordHash = BCrypt.Net.BCrypt.HashPassword("richtig-123", 4) });
        await db.SaveChangesAsync();
        var id = (await db.AppUsers.SingleAsync()).Id;
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Jwt:Key"] = "TestSecretKeyThatIsAtLeast32Characters!", ["Jwt:Issuer"] = "TestIssuer", ["Jwt:Audience"] = "TestAudience",
        }).Build();
        var cache = new MemoryCache(new MemoryCacheOptions());
        var auth = new AuthService(db, config, NullLogger<AuthService>.Instance, null, cache);

        foreach (var name in Same)
            await Assert.ThrowsAsync<UnauthorizedAccessException>(() => auth.LoginAsync(new LoginDto { Username = name, Password = "falsch" }));

        Assert.Equal(Same.Length, AuthService.RecentLoginFailures(cache, "Müller", id));
        Assert.Single(Same.Select(AuthService.FoldLoginName).Distinct());
    }
}

public sealed class LoginThrottleSqlFixture() : MariaDbClassFixture("loginthrottle", withApp: false);
