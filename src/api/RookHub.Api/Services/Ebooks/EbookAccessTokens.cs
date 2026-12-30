using Microsoft.AspNetCore.DataProtection;
using RookHub.Api.Services.Accounts;

namespace RookHub.Api.Services.Ebooks;

/// <summary>
/// Kurzlebiger Zugriffsausweis für die DATEI-Endpunkte der Bibliothek (<c>…/file</c>, <c>…/cover</c>): ein
/// <c>&lt;img src&gt;</c>, ein Download-Link und der PDF-Leser (Bereichsanfragen) können keinen Authorization-Header
/// setzen — sie hängen stattdessen <c>?t=…</c> an. Der Ausweis trägt Nutzer-Id und Anmeldestand (<see cref="FileAccessHolder"/>), zeitlich begrenzt und mit
/// dem DataProtection-Schlüsselbund der API versiegelt (derselbe Ring wie Passwort-Reset-Links); die Sichtbarkeit
/// des Buchs wird bei JEDER Anfrage neu gegen die Datenbank geprüft. Wer den Ausweis später findet, findet nach
/// <see cref="Lifetime"/> nichts Verwertbares mehr.
/// </summary>
public class EbookAccessTokens
{
    public static readonly TimeSpan Lifetime = TimeSpan.FromHours(12);

    private readonly ITimeLimitedDataProtector _protector;

    public EbookAccessTokens(IDataProtectionProvider provider)
    {
        _protector = provider.CreateProtector("RookHub.Ebooks.Access.v1").ToTimeLimitedDataProtector();
    }

    /// <summary>Ausweis für einen Nutzer oder (0.778.0) einen Besucher ohne Anmeldung — dann trägt er „a:“ + Kennung.</summary>
    /// <param name="holder">Konto samt Anmeldestand; ohne Angabe nur die Nutzer-Id aus <paramref name="caller"/>.</param>
    public (string Token, DateTime ExpiresAt) Issue(EbookCaller caller, FileAccessHolder? holder = null)
    {
        if (caller.UserId is int uid)
        {
            var h = holder ?? uid;
            var end = h.ExpiresAt(Lifetime);
            return (_protector.Protect(h.Encode(), end), end);
        }
        var expires = DateTime.UtcNow.Add(Lifetime);
        return (_protector.Protect("a:" + (caller.AnonId ?? string.Empty), expires), expires);
    }

    /// <summary><c>true</c> mit dem Aufrufer, wenn der Ausweis echt und nicht abgelaufen ist.</summary>
    public bool TryRead(string? token, out EbookCaller caller) => TryRead(token, out caller, out _);

    /// <summary>Wie oben, dazu der Inhaber (nur bei einem Konto) für <see cref="FileAccessTickets.FindAsync"/>.</summary>
    public bool TryRead(string? token, out EbookCaller caller, out FileAccessHolder holder)
    {
        caller = default;
        holder = default;
        if (string.IsNullOrWhiteSpace(token)) return false;
        try
        {
            var payload = _protector.Unprotect(token);
            if (payload.StartsWith("a:", StringComparison.Ordinal))
            {
                caller = EbookCaller.Anonymous(payload.Length > 2 ? payload[2..] : null);
                return true;
            }
            if (!FileAccessHolder.TryDecode(payload, out holder)) return false;
            caller = holder.UserId;
            return true;
        }
        catch (System.Security.Cryptography.CryptographicException)
        {
            return false;   // manipuliert, fremder Schlüsselbund oder abgelaufen — alles dieselbe Antwort
        }
    }
}
