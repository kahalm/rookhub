using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Microsoft.IdentityModel.Tokens;
using RookHub.Api.Data;
using RookHub.Api.DTOs;
using RookHub.Api.DTOs.Accounts;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Accounts;

/// <summary>
/// Eine Anmeldung, zwei Oberflaechen: RookHub und die Turnierseite liegen auf eigenen Subdomains
/// und teilen den <c>localStorage</c> NICHT. Wer sich hier anmeldet, ist drueben nicht angemeldet,
/// obwohl dasselbe Konto dahintersteht.
///
/// <para>Der <see cref="AuthHandoffService"/> loest das nur fuer den KLICK im Menue. Hier geht es um
/// den Normalfall: die Turnierseite direkt aufrufen, nachdem man sich vorhin in RookHub angemeldet
/// hat. Dafuer legt der Server beim Anmelden ein Cookie auf der GEMEINSAMEN Elterndomaene ab; beide
/// Oberflaechen tauschen es beim Start gegen ihre eigene Anmeldung.</para>
///
/// <para><b>Warum nicht das normale JWT ins Cookie:</b> es ist der Schluessel zu allem. Das Cookie
/// traegt deshalb ein eigenes Token mit EIGENEM Adressaten (<see cref="Audience"/>) — der
/// JWT-Handler der API weist es ab, es oeffnet also ausschliesslich diesen einen Endpunkt. Dazu
/// <c>HttpOnly</c> (kein Zugriff aus JavaScript, anders als beim localStorage), <c>SameSite=Lax</c>
/// (wird bei fremd ausgeloesten Anfragen gar nicht erst mitgeschickt) und ein Pfad, der es auf
/// <c>/api/auth/rh-session</c> beschraenkt.</para>
///
/// <para><b>Aus, solange keine Elterndomaene konfiguriert ist</b> (<c>Auth:SharedSessionDomain</c>):
/// auf <c>localhost</c> oder einer IP gibt es keine gemeinsame Domaene, ein Cookie dorthin waere ein
/// stiller Fehlschlag. Dann wird keins geschrieben und der Tausch antwortet mit 204.</para>
///
/// <para><b>Mehrere Elterndomaenen</b> (durch Komma getrennt, z. B. <c>.oberschmid.homes,.rookhub.org</c>): das Cookie
/// bekommt die Domaene, unter der die Anfrage kam (<see cref="CookieDomainFor"/>) — eine fremde verwirft der Browser.
/// Zwischen zwei Elterndomaenen gibt es kein gemeinsames Cookie, dort traegt der Sprung die Anmeldung.</para>
/// </summary>
public class SharedSessionService
{
    private readonly AppDbContext _db;
    private readonly AuthService _auth;
    private readonly IConfiguration _config;

    /// <summary>Adressat des Cookie-Tokens — bewusst NICHT <c>Jwt:Audience</c>.</summary>
    public const string Audience = "rookhub-shared-session";

    /// <summary>
    /// Nur der Tausch, das Abmelden und das Einloesen eines Uebergabe-Codes (<c>rh-session/handoff</c>, F1-008)
    /// brauchen das Cookie — ein EIGENER Pfad, den sonst keine Anwendung
    /// unter der Elterndomaene bedient. Mit <c>/api/auth</c> schickte der Browser das 30-Tage-Cookie an
    /// jeden Host der Domaene, der dort eine Anmeldung hat (Dev-Stacks, RCT, Lernkompass, Cal.com;
    /// Codereview N6-001). Gegen Hosts unter derselben Elterndomaene hilft der Pfad allein nicht ganz
    /// (die Dev-Stacks bedienen denselben Pfad) — das loest erst eine eigene Elterndomaene.
    /// </summary>
    public const string CookiePath = "/api/auth/rh-session";

    /// <summary>
    /// Pfad der Cookies, die vor N6-001 ausgegeben wurden. Wird nur noch GELOESCHT, bei jedem Schreiben
    /// und Loeschen des Cookies, bis auch die letzten alten Cookies (30 Tage) abgelaufen sind; danach entfernen.
    /// Die Alt-Routen <c>session</c>/<c>session/end</c> samt Merk-Cookie sind seit 0.828.1 weg (N6-001).
    /// </summary>
    public const string LegacyCookiePath = "/api/auth";

    /// <summary>So lange wie eine gewoehnliche Anmeldung ohne „eingeloggt bleiben" — hoechstens aber bis
    /// <c>auth_time</c> + <c>Auth:SessionMaxDays</c> (<see cref="SessionLifetime"/>, P-14): das Einloesen schreibt das
    /// Cookie zwar neu, mit dem URSPRUENGLICHEN Anmeldezeitpunkt, und ab der Obergrenze gar nicht mehr.</summary>
    public static readonly TimeSpan Lifetime = TimeSpan.FromDays(30);

    public SharedSessionService(AppDbContext db, AuthService auth, IConfiguration config)
    {
        _db = db;
        _auth = auth;
        _config = config;
    }

    /// <summary>
    /// Elterndomaene fuer das Cookie dieser Anfrage: die erste eingetragene, unter der <paramref name="host"/> liegt
    /// (ganzer Suffix an der Punktgrenze — <c>evilrookhub.org</c> liegt nicht unter <c>.rookhub.org</c> — oder die Domaene
    /// selbst). <c>null</c> = keine passt, dann wird kein Cookie geschrieben oder geloescht.
    /// </summary>
    public string? CookieDomainFor(string? host)
    {
        if (string.IsNullOrEmpty(host)) return null;
        foreach (var domain in (_config["Auth:SharedSessionDomain"] ?? string.Empty)
                     .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            var bare = domain.TrimStart('.');
            if (bare.Length == 0) continue;
            if (host.Equals(bare, StringComparison.OrdinalIgnoreCase)
                || host.EndsWith("." + bare, StringComparison.OrdinalIgnoreCase)) return domain;
        }
        return null;
    }

    /// <summary>
    /// Name des Cookies. Dev und Prod teilen sich die Elterndomaene — mit demselben Namen
    /// ueberschreiben sie einander, und das Cookie der einen Umgebung ist in der anderen nur ein
    /// ungueltiges Token. Der Name ist deshalb konfigurierbar.
    /// </summary>
    public string CookieName
    {
        get
        {
            var value = _config["Auth:SharedSessionCookie"];
            return string.IsNullOrWhiteSpace(value) ? "rh_session" : value.Trim();
        }
    }

    /// <summary>
    /// Ist ueberhaupt eine Elterndomaene eingerichtet? Bewusst OHNE Blick auf den Host der Anfrage: daran haengt, ob der
    /// Code-Tausch das Cookie verlangt (F1-008) — ein nicht passender oder gefaelschter Host darf das nicht abschalten.
    /// </summary>
    public bool IsEnabled => !string.IsNullOrWhiteSpace(_config["Auth:SharedSessionDomain"]);

    /// <summary>
    /// Baut den Cookie-Wert fuer einen Nutzer. <c>null</c>, wenn die Funktion aus ist oder das Konto
    /// nicht (mehr) taugt — der Aufrufer schreibt dann schlicht kein Cookie.
    /// </summary>
    public Task<string?> IssueAsync(int userId, CancellationToken ct = default) => IssueAsync(userId, null, ct);

    /// <summary>Wie oben, mit dem Anmeldezeitpunkt der Sitzung, aus der das Cookie entsteht (<c>null</c> = jetzt).
    /// Liegt er schon <c>Auth:SessionMaxDays</c> zurueck, gibt es kein Cookie mehr (P-14).</summary>
    public async Task<string?> IssueAsync(int userId, DateTime? authTime, CancellationToken ct = default)
    {
        if (!IsEnabled) return null;
        var now = DateTime.UtcNow;
        var at = authTime ?? now;
        if (SessionLifetime.IsTooOld(_config, at, now)) return null;

        var user = await _db.AppUsers.FirstOrDefaultAsync(u => u.Id == userId && u.DeletedAt == null, ct);
        if (user is null) return null;

        var claims = new List<Claim> { new(ClaimTypes.NameIdentifier, user.Id.ToString()) };
        // Denselben Stempel wie das normale Token mitfuehren: eine Passwortaenderung entwertet damit
        // auch die geteilte Anmeldung, sonst holte man sich dort ein frisches Token zurueck.
        if (user.SecurityStamp != null) claims.Add(new Claim("sstamp", user.SecurityStamp));
        claims.Add(SessionLifetime.ToClaim(at));

        return JwtTokens.Issue(_config, Audience, claims, ExpiresAt(at, now));
    }

    /// <summary>Ablauf des Cookies (und seines Tokens): 30 Tage ab jetzt, gekappt auf die Obergrenze der Sitzung.</summary>
    public DateTime ExpiresAt(DateTime authTime, DateTime? now = null) =>
        SessionLifetime.CapExpiry(_config, authTime, (now ?? DateTime.UtcNow).Add(Lifetime));

    /// <summary>
    /// Tauscht ein Cookie gegen eine richtige Anmeldung. <c>null</c> bei allem, was nicht passt —
    /// von aussen ohne Unterscheidung, der Grund hilft nur beim Raten.
    /// </summary>
    public async Task<AuthResponseDto?> RedeemAsync(string? cookieValue, CancellationToken ct = default)
    {
        var valid = await ValidateAsync(cookieValue, ct);
        if (valid is null) return null;
        // Das neue Token ERBT den Anmeldezeitpunkt (P-14) — vorher begann mit jedem Einloesen eine neue Frist.
        return await _auth.IssueTokenAsync(valid.Value.User, authTime: valid.Value.AuthTime);
    }

    /// <summary>
    /// Prueft ein Cookie, ohne ein Token auszustellen: Konto und Anmeldezeitpunkt, oder <c>null</c> bei allem, was nicht
    /// passt — auch, wenn die Anmeldung aelter als <c>Auth:SessionMaxDays</c> ist (P-14). Ein Cookie ohne
    /// <c>auth_time</c> (vor der Obergrenze ausgegeben) zaehlt als „jetzt angemeldet": kein Massen-Abmelden beim Deploy.
    /// </summary>
    public async Task<(AppUser User, DateTime AuthTime)?> ValidateAsync(string? cookieValue, CancellationToken ct = default)
    {
        if (!IsEnabled || string.IsNullOrWhiteSpace(cookieValue)) return null;

        ClaimsPrincipal principal;
        try
        {
            // Dieselben Pruefregeln wie der JWT-Handler der API, nur mit dem eigenen Adressaten — der ist der
            // Kern: ein normales Zugriffstoken darf hier NICHT durchgehen und dieses hier nirgendwo sonst.
            principal = new JwtSecurityTokenHandler().ValidateToken(
                cookieValue, JwtTokens.ValidationParameters(_config, Audience), out _);
        }
        catch (Exception ex) when (ex is SecurityTokenException or ArgumentException)
        {
            return null;
        }

        if (!int.TryParse(principal.FindFirstValue(ClaimTypes.NameIdentifier), out var userId)) return null;

        var user = await _db.AppUsers.FirstOrDefaultAsync(u => u.Id == userId && u.DeletedAt == null, ct);
        if (user is null) return null;

        // Wie beim normalen Token: passt der Stempel nicht mehr, ist die Sitzung entwertet.
        var stamp = principal.FindFirstValue("sstamp");
        if (user.SecurityStamp != null && user.SecurityStamp != stamp) return null;

        var now = DateTime.UtcNow;
        var authTime = SessionLifetime.Read(principal) ?? now;
        if (SessionLifetime.IsTooOld(_config, authTime, now)) return null;
        return (user, authTime);
    }
}
