using System.Globalization;
using System.Security.Claims;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Authorization;
using RookHub.Api.Data;

namespace RookHub.Api.Services.Accounts;

/// <summary>
/// Wem ein Datei-Ausweis (<c>?t=</c> für E-Book-Dateien, eigene Videos, Trainerstunden) gehört: das Konto, der Anmeldestand bei
/// der Ausgabe (Security-Stamp) und — von der Erweiterung geholt — der API-Token dahinter. <see cref="NotAfter"/> begrenzt nur
/// die Laufzeit bei der Ausgabe und steht nicht im Ausweis.
/// </summary>
public readonly record struct FileAccessHolder(int UserId, string? Stamp = null, int? ApiTokenId = null, DateTime? NotAfter = null)
{
    public static implicit operator FileAccessHolder(int userId) => new(userId);

    /// <summary><c>id</c>, mit Stand <c>id:stempel</c>, mit API-Token <c>id:stempel:tokenId</c>.</summary>
    internal string Encode()
    {
        var id = UserId.ToString(CultureInfo.InvariantCulture);
        return ApiTokenId is int token ? $"{id}:{Stamp}:{token.ToString(CultureInfo.InvariantCulture)}" : Stamp is null ? id : $"{id}:{Stamp}";
    }

    internal static bool TryDecode(string payload, out FileAccessHolder holder)
    {
        holder = default;
        var parts = payload.Split(':');
        if (parts.Length > 3 || !int.TryParse(parts[0], NumberStyles.None, CultureInfo.InvariantCulture, out var userId)) return false;
        int? apiToken = null;
        if (parts.Length == 3)
        {
            if (!int.TryParse(parts[2], NumberStyles.None, CultureInfo.InvariantCulture, out var id)) return false;
            apiToken = id;
        }
        holder = new FileAccessHolder(userId, parts.Length > 1 && parts[1].Length > 0 ? parts[1] : null, apiToken);
        return true;
    }

    /// <summary>Ende der Laufzeit: <paramref name="lifetime"/> ab jetzt, höchstens bis <see cref="NotAfter"/>.</summary>
    internal DateTime ExpiresAt(TimeSpan lifetime)
    {
        var expires = DateTime.UtcNow.Add(lifetime);
        return NotAfter is { } end && end < expires ? end : expires;
    }
}

/// <summary>Das Konto hinter einem gültigen Datei-Ausweis.</summary>
public sealed record FileAccessUser(int UserId, bool IsAdmin);

/// <summary>
/// Die eine Prüfung der Datei-Ausweise. Ein <c>&lt;video src&gt;</c> oder Download-Link schickt keine Anmeldung mit; der Ausweis
/// gilt darum nur, solange auch die Anmeldung gälte, aus der er stammt.
/// </summary>
public static class FileAccessTickets
{
    /// <summary>Inhaber für einen neuen Ausweis: aktueller Stempel des Kontos, dazu der API-Token der Anfrage.</summary>
    public static async Task<FileAccessHolder> HolderAsync(AppDbContext db, ClaimsPrincipal user, int userId, CancellationToken ct = default)
    {
        var stamp = await db.AppUsers.Where(u => u.Id == userId).Select(u => u.SecurityStamp).FirstOrDefaultAsync(ct);
        int? apiToken = int.TryParse(user.FindFirst(ApiTokenAuthenticationHandler.TokenIdClaim)?.Value, NumberStyles.None,
            CultureInfo.InvariantCulture, out var id) ? id : null;
        // Einstieg in ein fremdes Konto: der Ausweis endet mit der Sitzung, die ihn holt.
        DateTime? end = DenyWhileImpersonatingAttribute.IsImpersonating(user)
            && long.TryParse(user.FindFirst("exp")?.Value, NumberStyles.None, CultureInfo.InvariantCulture, out var exp)
            ? DateTimeOffset.FromUnixTimeSeconds(exp).UtcDateTime : null;
        return new FileAccessHolder(userId, stamp, apiToken, end);
    }

    /// <summary>Das Konto, solange der Ausweis gilt; sonst <c>null</c>: nicht gelöscht, nicht gesperrt, seit der Ausgabe kein neuer
    /// Stempel (Passwortwechsel, „überall abmelden“) und der API-Token dahinter besteht noch. Ausweise und Konten ohne Stempel gelten wie
    /// bei der Anmeldung weiter. Eine Abfrage über den Primärschlüssel, mit API-Token zwei.</summary>
    public static async Task<FileAccessUser?> FindAsync(AppDbContext db, FileAccessHolder holder, CancellationToken ct = default)
    {
        var now = DateTime.UtcNow;
        var user = await db.AppUsers.Where(u => u.Id == holder.UserId && u.DeletedAt == null && (u.LockedUntil == null || u.LockedUntil <= now))
            .Select(u => new { u.IsAdmin, u.SecurityStamp }).FirstOrDefaultAsync(ct);
        if (user is null || (holder.Stamp is not null && user.SecurityStamp is not null && holder.Stamp != user.SecurityStamp)) return null;
        if (holder.ApiTokenId is int tokenId
            && !await db.UserApiTokens.AnyAsync(t => t.Id == tokenId && t.UserId == holder.UserId && (t.ExpiresAt == null || t.ExpiresAt > now), ct))
            return null;
        return new FileAccessUser(holder.UserId, user.IsAdmin);
    }
}
