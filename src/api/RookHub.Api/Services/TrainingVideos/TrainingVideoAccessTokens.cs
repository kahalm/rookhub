using Microsoft.AspNetCore.DataProtection;
using RookHub.Api.Services.Accounts;

namespace RookHub.Api.Services.TrainingVideos;

/// <summary>
/// Kurzlebiger Ausweis für die Video-Datei: ein <c>&lt;video src&gt;</c> schickt keinen Authorization-Header und holt
/// das Video in Bereichsanfragen. Der Ausweis trägt Nutzer-Id und Anmeldestand (<see cref="FileAccessHolder"/>) (versiegelt mit dem DataProtection-Schlüsselbund,
/// eigener Zweck); ob die Stunde diesem Konto gehört, prüft JEDE Anfrage neu. Muster: <c>EbookAccessTokens</c>.
/// </summary>
public class TrainingVideoAccessTokens
{
    public static readonly TimeSpan Lifetime = TimeSpan.FromHours(12);

    private readonly ITimeLimitedDataProtector _protector;

    public TrainingVideoAccessTokens(IDataProtectionProvider provider)
    {
        _protector = provider.CreateProtector("RookHub.TrainingVideos.Access.v1").ToTimeLimitedDataProtector();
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
            return false;   // manipuliert, fremder Schlüsselbund oder abgelaufen
        }
    }
}
