using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs;
using RookHub.Api.Models;
using RookHub.Api.DTOs.Accounts;

namespace RookHub.Api.Services.Accounts;

/// <summary>
/// Anmelde-Uebergabe zwischen den Oberflaechen desselben Kontos (RookHub ↔ Turnierseite).
///
/// <para><b>Warum es das braucht:</b> Das JWT liegt im <c>localStorage</c>, und der gehoert zur
/// ORIGIN. Zwei Subdomains sind zwei Origins — wer auf der einen angemeldet ist, ist es auf der
/// anderen nicht, obwohl dasselbe Konto dahintersteht. Der Sprung nimmt deshalb einen Einmal-Code
/// mit, den die Gegenseite gegen ein eigenes Token eintauscht.</para>
///
/// <para><b>Warum nicht einfach das JWT weiterreichen:</b> Es liefe 30–90 Tage und stuende damit im
/// Browserverlauf, in Proxy-Logs und in jedem Lesezeichen. Der Code hier lebt Sekunden und ist genau
/// einmal einloesbar; wer ihn spaeter findet, findet nichts Verwertbares.</para>
/// </summary>
public class AuthHandoffService
{
    private readonly AppDbContext _db;
    private readonly AuthService _auth;
    private readonly ILogger<AuthHandoffService> _logger;

    /// <summary>Lebensdauer des Codes. Er ueberbrueckt einen Klick, keine Sitzung.</summary>
    public static readonly TimeSpan Lifetime = TimeSpan.FromSeconds(60);

    public AuthHandoffService(AppDbContext db, AuthService auth, ILogger<AuthHandoffService> logger)
    {
        _db = db;
        _auth = auth;
        _logger = logger;
    }

    /// <summary>Legt einen Einmal-Code fuer den aufrufenden Nutzer an; der Rohwert kommt NUR hier heraus.</summary>
    public Task<string> IssueAsync(int userId, CancellationToken ct = default) => IssueCoreAsync(userId, null, null, null, null, ct);

    /// <summary>
    /// Code fuer einen Sprung ueber die DOMAINGRENZE (rookhub.org ↔ *.oberschmid.homes, 1.189.0): dort gibt es kein geteiltes
    /// Cookie, das den Browser ausweist. Er ist stattdessen an <paramref name="challenge"/> gebunden (PKCE S256) — den
    /// Pruefwert dazu hat nur der Browser, der auf der Zielseite gefragt hat. Der Anmeldezeitpunkt der Quelle steht im Code
    /// (die Sitzung drueben erbt ihn, P-14); er ist nicht faelschbar, weil der Hash den ganzen Code umfasst.
    /// </summary>
    public Task<string> IssueBoundAsync(int userId, string challenge, DateTime? authTime, CancellationToken ct = default) =>
        IssueCoreAsync(userId, null, null, challenge, authTime, ct);

    /// <summary>Was in der Datenbank steht: der Hash des Codes, bei gebundenen Codes zusammen mit der Challenge — ohne den
    /// passenden Pruefwert wird die Zeile gar nicht gefunden.</summary>
    private static string HashOf(string raw, string? challenge) =>
        SecretTokens.Sha256Hex(challenge is null ? raw : raw + "|" + challenge);

    /// <summary>
    /// Einmal-Code fuer einen Sprung WAEHREND einer Admin-Impersonation (1.074.0). Bis 1.073.x gab es dafuer keinen
    /// Code (Befund A1-001: eingeloest wurde er zu einer GEWOEHNLICHEN Anmeldung des Zielkontos — 30 Tage, ohne
    /// <c>imp</c>-Claim, mit geteiltem Cookie). Dieser Code merkt sich den Admin und den Ablauf der Impersonation;
    /// eingeloest wird er zu einem Impersonations-Token mit derselben Restlaufzeit (siehe <see cref="RedeemAsync"/>).
    /// Er lebt hoechstens so lange wie die Impersonation selbst.
    /// </summary>
    /// <param name="userId">Zielkonto (der Nutzer, als der der Admin unterwegs ist).</param>
    /// <param name="impersonatorId">Admin aus dem <c>imp</c>-Claim des aufrufenden Tokens.</param>
    /// <param name="impersonationExpiresAt">Ablauf (<c>exp</c>) des aufrufenden Impersonations-Tokens.</param>
    public Task<string> IssueImpersonationAsync(int userId, int impersonatorId, DateTime impersonationExpiresAt,
        CancellationToken ct = default, string? challenge = null)
    {
        if (impersonationExpiresAt <= DateTime.UtcNow) throw new InvalidOperationException("Impersonation has expired.");
        return IssueCoreAsync(userId, impersonatorId, impersonationExpiresAt, challenge, null, ct);
    }

    private async Task<string> IssueCoreAsync(int userId, int? impersonatorId, DateTime? impersonationExpiresAt,
        string? challenge, DateTime? authTime, CancellationToken ct)
    {
        var user = await _db.AppUsers.FirstOrDefaultAsync(u => u.Id == userId && u.DeletedAt == null, ct)
            ?? throw new KeyNotFoundException("User not found.");

        // Abgelaufene/verbrauchte Codes DIESES Nutzers wegraeumen — sonst waechst die Tabelle mit jedem
        // Sprung. Ein eigener Aufraeum-Dienst waere fuer Zeilen mit 60 s Lebensdauer uebertrieben.
        await RemoveStaleAsync(userId, ct);

        var raw = SecretTokens.NewRaw();
        var now = DateTime.UtcNow;
        if (challenge is not null)
            raw += "." + new DateTimeOffset(DateTime.SpecifyKind(authTime ?? now, DateTimeKind.Utc)).ToUnixTimeSeconds()
                .ToString(System.Globalization.CultureInfo.InvariantCulture);
        var expires = now.Add(Lifetime);
        // Ein Impersonations-Code lebt nie laenger als die Impersonation, aus der er stammt.
        if (impersonationExpiresAt is { } impEnd && impEnd < expires) expires = impEnd;
        _db.AuthHandoffTokens.Add(new AuthHandoffToken
        {
            UserId = user.Id,
            TokenHash = HashOf(raw, challenge),
            CreatedAt = now,
            ExpiresAt = expires,
            ImpersonatorId = impersonatorId,
            ImpersonationExpiresAt = impersonationExpiresAt,
        });
        await _db.SaveChangesAsync(ct);
        return raw;
    }

    /// <summary>
    /// Raeumt abgelaufene/verbrauchte Codes des Nutzers in einem EIGENEN Speichern weg, bevor der neue
    /// Code dazukommt. Das Aufraeumen darf einen Wettlauf verlieren: zwei gleichzeitige Spruenge desselben
    /// Kontos (zwei Tabs, Doppeltipp) laden dieselben Altzeilen, der erste loescht sie, der zweite traf
    /// frueher 0 Zeilen → <see cref="DbUpdateConcurrencyException"/> → 500, und der Sprung kam ohne Code an
    /// (d8-rk-auth-handoff-500). Hat jemand anderes die Zeilen schon geloescht, ist das Ziel erreicht —
    /// die Eintraege werden losgelassen, und der neue Code wird trotzdem ausgegeben.
    /// </summary>
    private async Task RemoveStaleAsync(int userId, CancellationToken ct)
    {
        var now = DateTime.UtcNow;
        var stale = await _db.AuthHandoffTokens
            .Where(t => t.UserId == userId && (t.UsedAt != null || t.ExpiresAt < now))
            .ToListAsync(ct);
        if (stale.Count == 0) return;

        _db.AuthHandoffTokens.RemoveRange(stale);
        try
        {
            await _db.SaveChangesAsync(ct);
        }
        catch (DbUpdateConcurrencyException)
        {
            // Nicht nur die gemeldeten Eintraege: ein Teil der Liste kann schon geloescht sein, der Rest nicht
            // gespeichert. Alle loslassen — was liegen bleibt, raeumt der naechste Sprung weg.
            foreach (var t in stale) _db.Entry(t).State = EntityState.Detached;
        }
    }

    /// <summary>
    /// Loest einen Code ein und liefert eine frische Anmeldung. <c>null</c>, wenn der Code unbekannt,
    /// abgelaufen, schon verbraucht oder das Konto geloescht ist — die Gegenseite zeigt dann einfach
    /// die Anmeldemaske. Bewusst OHNE Unterscheidung nach aussen: der Grund hilft nur beim Raten.
    /// </summary>
    /// <param name="authTimeOf">Anmeldezeitpunkt der Sitzung je Konto (aus dem geteilten Cookie, P-14) — das neue Token
    /// erbt ihn; <c>null</c>/kein Wert = jetzt (ohne Elterndomaene gibt es kein Cookie).</param>
    /// <param name="verifier">Pruefwert zu einem Code aus <see cref="IssueBoundAsync"/>; ohne ihn (oder mit einem falschen)
    /// ist ein gebundener Code unbekannt, und umgekehrt.</param>
    public async Task<AuthResponseDto?> RedeemAsync(string? raw, CancellationToken ct = default, Func<int, DateTime?>? authTimeOf = null,
        string? verifier = null)
    {
        if (string.IsNullOrWhiteSpace(raw)) return null;
        raw = raw.Trim();

        var hash = HashOf(raw, verifier is null ? null : RctConnectCodeStore.ChallengeFor(verifier));
        var token = await _db.AuthHandoffTokens.FirstOrDefaultAsync(t => t.TokenHash == hash, ct);
        if (token is null || token.UsedAt != null || token.ExpiresAt < DateTime.UtcNow)
            return null;

        // ZUERST entwerten, dann das Token bauen: bricht die Token-Erzeugung ab, ist der Code trotzdem
        // verbraucht — lieber ein Sprung, der in der Anmeldemaske endet, als ein zweimal einloesbarer Code.
        // Bedingt und atomar (A1-008): eine gleichzeitige zweite Einloesung trifft keine Zeile mehr.
        var id = token.Id;
        if (!await OneTimeCodes.TryConsumeAsync(_db, _db.AuthHandoffTokens.Where(t => t.Id == id && t.UsedAt == null),
                t => t.UsedAt, DateTime.UtcNow, ct))
            return null;

        var user = await _db.AppUsers.FirstOrDefaultAsync(u => u.Id == token.UserId && u.DeletedAt == null, ct);
        if (user is null) return null;

        if (token.ImpersonatorId is int adminId)
        {
            // Sprung waehrend einer Impersonation: wieder ein Impersonations-Token (imp-Claim, derselbe Admin, die
            // verbleibende Restzeit) — nie eine gewoehnliche Anmeldung des Zielkontos, nie Admin-Rechte. Fehlt der
            // Ablauf (darf nicht vorkommen), wird nichts ausgegeben statt einer frischen 2-h-Impersonation.
            if (token.ImpersonationExpiresAt is not { } impEnd) return null;
            _logger.LogInformation("AuthHandoff: Impersonation eingeloest fuer User {UserId}, Admin {ImpersonatorId}",
                user.Id, adminId);
            return await _auth.ContinueImpersonationAsync(user, adminId, impEnd);
        }

        _logger.LogInformation("AuthHandoff: eingeloest fuer User {UserId}", user.Id);
        var authTime = verifier is null ? authTimeOf?.Invoke(user.Id) : AuthTimeIn(raw);
        return await _auth.IssueTokenAsync(user, authTime: authTime);
    }

    /// <summary>Anmeldezeitpunkt aus einem gebundenen Code (siehe <see cref="IssueBoundAsync"/>).</summary>
    private static DateTime? AuthTimeIn(string raw)
    {
        var dot = raw.LastIndexOf('.');
        return dot >= 0 && long.TryParse(raw.AsSpan(dot + 1), System.Globalization.NumberStyles.None,
            System.Globalization.CultureInfo.InvariantCulture, out var secs)
            ? DateTimeOffset.FromUnixTimeSeconds(secs).UtcDateTime
            : null;
    }
}
