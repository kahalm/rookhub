using Microsoft.AspNetCore.DataProtection;
using RookHub.Api.Services.Accounts;

namespace RookHub.Api.Services.UserVideos;

/// <summary>
/// Kurzlebiger Ausweis für <c>&lt;video src&gt;</c>/<c>&lt;track src&gt;</c> (die schicken keinen Authorization-Header):
/// trägt Nutzer-Id und Anmeldestand (<see cref="FileAccessHolder"/>), eigener DataProtection-Zweck; ob das Video diesem Konto gehört, prüft JEDE Anfrage.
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

    public (string Token, DateTime ExpiresAt) Issue(FileAccessHolder holder)
    {
        var expires = holder.ExpiresAt(Lifetime);
        return (_protector.Protect(holder.Encode(), expires), expires);
    }

    /// <summary>Echt und nicht abgelaufen? Ob er noch gilt, sagt <see cref="FileAccessTickets.FindAsync"/>.</summary>
    public bool TryRead(string? token, out FileAccessHolder holder)
    {
        holder = default;
        if (string.IsNullOrWhiteSpace(token)) return false;
        try
        {
            return FileAccessHolder.TryDecode(_protector.Unprotect(token), out holder);
        }
        catch (System.Security.Cryptography.CryptographicException)
        {
            return false;
        }
    }
}
