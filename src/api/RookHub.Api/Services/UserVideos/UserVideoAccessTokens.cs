using Microsoft.AspNetCore.DataProtection;

namespace RookHub.Api.Services.UserVideos;

/// <summary>
/// Kurzlebiger Ausweis für <c>&lt;video src&gt;</c>/<c>&lt;track src&gt;</c> (die schicken keinen Authorization-Header):
/// trägt nur die Nutzer-Id, eigener DataProtection-Zweck; ob das Video diesem Konto gehört, prüft JEDE Anfrage.
/// Muster: <c>TrainingVideoAccessTokens</c>.
/// </summary>
public class UserVideoAccessTokens
{
    public static readonly TimeSpan Lifetime = TimeSpan.FromHours(12);

    private readonly ITimeLimitedDataProtector _protector;

    public UserVideoAccessTokens(IDataProtectionProvider provider)
    {
        _protector = provider.CreateProtector("RookHub.UserVideos.Access.v1").ToTimeLimitedDataProtector();
    }

    public (string Token, DateTime ExpiresAt) Issue(int userId)
    {
        var expires = DateTime.UtcNow.Add(Lifetime);
        return (_protector.Protect(userId.ToString(System.Globalization.CultureInfo.InvariantCulture), expires), expires);
    }

    public bool TryRead(string? token, out int userId)
    {
        userId = 0;
        if (string.IsNullOrWhiteSpace(token)) return false;
        try
        {
            return int.TryParse(_protector.Unprotect(token), out userId);
        }
        catch (System.Security.Cryptography.CryptographicException)
        {
            return false;
        }
    }
}
