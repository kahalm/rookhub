using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Accounts;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Accounts;

/// <summary>
/// Anmeldung bei „Real Chess Training" mit dem RookHub-Konto. RookHub bestätigt nur „das ist Konto X, und es darf
/// (<see cref="Permissions.RctAccess"/>)"; ein RookHub-Token geht nie an RCT. Ablauf: RCT schickt den Browser mit
/// <c>state</c> und PKCE-<c>challenge</c> auf <c>/connect/rct</c>, RookHub stellt nach Bestätigung einen Einmal-Code aus und
/// leitet auf die fest eingestellte RCT-Adresse zurück, die RCT-API löst ihn mit dem gemeinsamen Geheimnis ein.
///
/// <para>Das Recht wird ungespeichert gelesen (<see cref="PermissionResolver.LoadAsync"/>), beim Ausstellen UND beim
/// Einlösen: zwischen beiden darf ein Entzug nicht durchrutschen.</para>
/// </summary>
public sealed partial class RctConnectService(
    AppDbContext db, RctConnectCodeStore codes, IConfiguration config, ILogger<RctConnectService> logger)
{
    private readonly RctConnectOptions? _options = RctConnectOptions.Load(config);

    public bool Enabled => _options != null;

    public async Task<RctConnectStatusDto> GetStatusAsync(int userId, CancellationToken ct)
    {
        if (_options is null) return new RctConnectStatusDto();
        var user = await FindAllowedAsync(userId, ct);
        return new RctConnectStatusDto { Enabled = true, Allowed = user != null, CallbackUrl = _options.CallbackUrl };
    }

    /// <summary>Beide Werte kommen aus der Adresszeile — nur die Form, die RCT selbst erzeugt.</summary>
    public static bool IsValidRequest(string? state, string? challenge) =>
        state != null && StatePattern().IsMatch(state) && challenge != null && ChallengePattern().IsMatch(challenge);

    /// <summary>Vollständige Rücksprungadresse mit Einmal-Code, <c>null</c> ohne Recht. Code und state stehen im FRAGMENT:
    /// das schickt kein Browser an einen Server, sie landen also weder in Proxy-Logs noch in einem Referer.</summary>
    public async Task<string?> IssueAsync(int userId, string state, string challenge, CancellationToken ct)
    {
        if (_options is null || await FindAllowedAsync(userId, ct) is null) return null;
        var code = codes.Issue(userId, challenge);
        logger.LogInformation("RCT-Anmeldung: Einmal-Code ausgestellt für UserId={UserId}", userId);
        return $"{_options.CallbackUrl}#code={code}&state={state}";
    }

    /// <summary>Vergleich in konstanter Zeit, über den Hash auch unabhängig von der Länge.</summary>
    public bool IsValidSecret(string? provided) =>
        _options != null && !string.IsNullOrEmpty(provided) && CryptographicOperations.FixedTimeEquals(
            SHA256.HashData(Encoding.UTF8.GetBytes(provided)), SHA256.HashData(Encoding.UTF8.GetBytes(_options.SharedSecret)));

    public async Task<RctIdentityDto?> RedeemAsync(string? code, string? verifier, CancellationToken ct)
    {
        if (codes.Redeem(code, verifier) is not { } userId)
        {
            logger.LogInformation("RCT-Anmeldung: Einmal-Code abgewiesen (unbekannt, abgelaufen oder schon benutzt)");
            return null;
        }
        var user = await FindAllowedAsync(userId, ct);
        return user is null ? null : new RctIdentityDto { UserId = user.Id, Username = user.Username };
    }

    /// <summary>Darf dieses Konto RCT (noch) benutzen? Unbekannt, gelöscht, gesperrt und „kein Recht" sind dieselbe
    /// Antwort — RCT braucht den Grund nicht, und so lässt sich nichts über fremde Konten erfragen.</summary>
    public async Task<bool> IsAllowedAsync(int userId, CancellationToken ct) => await FindAllowedAsync(userId, ct) != null;

    private async Task<AppUser?> FindAllowedAsync(int userId, CancellationToken ct)
    {
        var user = await db.AppUsers.AsNoTracking().FirstOrDefaultAsync(u => u.Id == userId && u.DeletedAt == null, ct);
        if (user is null || user.IsLockedAt(DateTime.UtcNow)) return null;
        return (await PermissionResolver.LoadAsync(db, userId, ct)).Has(Permissions.RctAccess) ? user : null;
    }

    [GeneratedRegex(@"\A[A-Za-z0-9_-]{16,128}\z")]
    private static partial Regex StatePattern();

    [GeneratedRegex(@"\A[A-Za-z0-9_-]{43}\z")]
    private static partial Regex ChallengePattern();
}
