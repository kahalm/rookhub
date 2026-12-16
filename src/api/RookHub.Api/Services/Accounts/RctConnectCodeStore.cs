using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;

namespace RookHub.Api.Services.Accounts;

/// <summary>
/// Einmal-Codes für die Anmeldung bei RCT — im Speicher, nicht in <c>AuthHandoffTokens</c>: ein dortiger Code ergibt beim
/// Einlösen eine RookHub-Anmeldung, dieser hier nur „Konto X". Getrennte Ablagen schließen aus, dass einer am Endpunkt des
/// anderen gilt. Die API läuft als genau eine Instanz, und ein Neustart kostet höchstens einen erneuten Klick.
/// Abgelegt wird nur der SHA-256 des Codes.
/// </summary>
public sealed class RctConnectCodeStore(TimeProvider? time = null)
{
    public static readonly TimeSpan Lifetime = TimeSpan.FromSeconds(60);

    private sealed record Entry(int UserId, string Challenge, DateTimeOffset ExpiresAt);

    private readonly TimeProvider _time = time ?? TimeProvider.System;
    private readonly ConcurrentDictionary<string, Entry> _codes = new();

    /// <summary>Neuer Code für ein Konto; ein älterer, noch offener desselben Kontos gilt damit nicht mehr (die Ablage
    /// wächst so höchstens auf die Zahl der Konten).</summary>
    public string Issue(int userId, string challenge)
    {
        var now = _time.GetUtcNow();
        foreach (var (key, e) in _codes)
            if (e.UserId == userId || e.ExpiresAt <= now) _codes.TryRemove(key, out _);
        var raw = SecretTokens.NewRaw();
        _codes[SecretTokens.Sha256Hex(raw)] = new Entry(userId, challenge, now + Lifetime);
        return raw;
    }

    /// <summary>Löst den Code ein und verbraucht ihn in jedem Fall — auch bei falschem Verifier, damit niemand an einem
    /// abgefangenen Code durchprobieren kann. <c>null</c> = unbekannt, abgelaufen, schon benutzt oder falscher Verifier.</summary>
    public int? Redeem(string? code, string? verifier)
    {
        if (string.IsNullOrEmpty(code) || string.IsNullOrEmpty(verifier)) return null;
        if (!_codes.TryRemove(SecretTokens.Sha256Hex(code), out var e) || e.ExpiresAt <= _time.GetUtcNow()) return null;
        return CryptographicOperations.FixedTimeEquals(
            Encoding.ASCII.GetBytes(ChallengeFor(verifier)), Encoding.ASCII.GetBytes(e.Challenge)) ? e.UserId : null;
    }

    /// <summary>PKCE S256: Base64URL(SHA-256(verifier)) ohne Padding.</summary>
    public static string ChallengeFor(string verifier) =>
        Convert.ToBase64String(SHA256.HashData(Encoding.UTF8.GetBytes(verifier))).Replace('+', '-').Replace('/', '_').TrimEnd('=');
}
