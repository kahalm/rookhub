using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using RookHub.Api.Authorization;
using RookHub.Api.Controllers;
using RookHub.Api.DTOs;
using RookHub.Api.Exceptions;
using RookHub.Api.Services;
using RookHub.Api.Services.Accounts;
using RookHub.Api.DTOs.Accounts;

namespace RookHub.Api.Controllers.Accounts;

[ApiController]
[Route("api/auth")]
[EnableRateLimiting("auth")]
public class AuthController : BaseApiController
{
    private readonly AuthService _authService;
    private readonly PasswordResetService _passwordReset;
    private readonly AuthHandoffService _handoff;
    private readonly SharedSessionService _sharedSession;
    /// <summary>Eigene kleine Queue fuer den Reset-Mailversand (R1-002, vorher die Bot-Webhook-Queue), damit „Passwort
    /// vergessen" nicht ueber die Antwortzeit verraet, ob es die Adresse gibt.</summary>
    private readonly IResetMailQueue _shortTasks;

    public AuthController(AuthService authService, PasswordResetService passwordReset,
        AuthHandoffService handoff, SharedSessionService sharedSession, IResetMailQueue shortTasks)
    {
        _authService = authService;
        _passwordReset = passwordReset;
        _handoff = handoff;
        _sharedSession = sharedSession;
        _shortTasks = shortTasks;
    }

    /// <summary>Rumpfgrenze der anonymen Anmelde-Wege (R1-001): greift vor dem Puffern; die Felder sind ohnehin gedeckelt.</summary>
    internal const long AuthBodyLimit = 16 * 1024;

    [HttpPost("register")]
    [RequestSizeLimit(AuthBodyLimit)]
    public async Task<ActionResult<AuthResponseDto>> Register([FromBody] RegisterDto dto)
    {
        try
        {
            var result = await _authService.RegisterAsync(dto);
            await WriteSharedSessionAsync(result);
            return Ok(result);
        }
        catch (InvalidOperationException ex)
        {
            return Conflict(new { message = ex.Message });
        }
    }

    [HttpPost("login")]
    [RequestSizeLimit(AuthBodyLimit)]
    public async Task<ActionResult<AuthResponseDto>> Login([FromBody] LoginDto dto)
    {
        try
        {
            var result = await _authService.LoginAsync(dto);
            await WriteSharedSessionAsync(result);
            return Ok(result);
        }
        catch (LoginThrottledException ex) { return PasswordThrottled(ex); }
        catch (AccountLockedException ex)
        {
            // Nur mit richtigem Passwort erreichbar (siehe AuthService.LoginAsync) — kein Konto-Orakel.
            return StatusCode(StatusCodes.Status403Forbidden,
                new { message = ex.Message, code = ApiErrorCodes.AccountLocked, lockedUntil = ex.LockedUntilForClient });
        }
        catch (UnauthorizedAccessException)
        {
            return Unauthorized(new { message = "Invalid username or password.", code = ApiErrorCodes.LoginInvalid });
        }
    }

    /// <summary>
    /// „Passwort vergessen", Schritt 1: schickt — falls die Adresse zu einem aktiven Konto
    /// gehoert — einen Reset-Link per Mail. Antwortet IMMER neutral mit 200 (keine
    /// User-Enumeration), unabhaengig davon, ob die Adresse existiert.
    /// </summary>
    // ===== Anmelde-Uebergabe zwischen den Oberflaechen (RookHub ↔ Turnierseite) =====

    /// <summary>Einmal-Code fuer den Sprung zur anderen Oberflaeche. Der Rohwert kommt NUR hier
    /// heraus und lebt Sekunden (<see cref="AuthHandoffService.Lifetime"/>).</summary>
    /// <remarks>
    /// <para><b>Waehrend einer Impersonation</b> (seit 1.074.0, vorher 403 — Befund A1-001): der Code traegt die
    /// Impersonation mit (Admin aus dem <c>imp</c>-Claim, Ablauf aus <c>exp</c> dieses Tokens). Eingeloest wird er zu
    /// einem Impersonations-Token mit derselben Restlaufzeit — NICHT zu einer gewoehnlichen Anmeldung des Zielkontos
    /// (30 Tage, ohne <c>imp</c>-Claim), die alle Impersonations-Sperren (E-Mail aendern, API-Token anlegen) und den
    /// Admin-Bezug im Log aufhoebe. Das geteilte Cookie wird dabei NICHT geschrieben: es waere eine gewoehnliche
    /// 30-Tage-Anmeldung des Zielkontos fuer alle Oberflaechen. Gebunden ist der Code drueben stattdessen an das
    /// geteilte Cookie des ADMINS (siehe <see cref="HandoffExchange"/>).</para>
    /// <para>Ein Token ohne lesbaren Ablauf bekommt waehrend einer Impersonation keinen Code (403) — lieber kein
    /// Sprung als einer, der die Impersonation verlaengert.</para>
    /// <para><b>Ueber die Domaingrenze</b> (rookhub.org ↔ *.oberschmid.homes, 1.189.0) schickt der Aufrufer die Challenge der
    /// Zielseite mit; der Code ist dann an deren Pruefwert gebunden statt an das Cookie (das dort niemand sieht).</para>
    /// </remarks>
    [Authorize]
    [EnableRateLimiting(RateLimitPartitions.AuthHandoffPolicy)]
    [HttpPost("handoff")]
    public async Task<IActionResult> Handoff(CancellationToken ct,
        [FromBody(EmptyBodyBehavior = Microsoft.AspNetCore.Mvc.ModelBinding.EmptyBodyBehavior.Allow)] HandoffRequestDto? dto = null)
    {
        var challenge = string.IsNullOrEmpty(dto?.Challenge) ? null : dto.Challenge;
        var userId = GetUserId();
        if (IsImpersonating())
        {
            if (!int.TryParse(User.FindFirst("imp")?.Value, out var adminId) || TokenExpiresAt() is not { } impEnd
                || impEnd <= DateTime.UtcNow)
                return StatusCode(StatusCodes.Status403Forbidden, new { message = DenyWhileImpersonatingAttribute.Message });
            var impCode = await _handoff.IssueImpersonationAsync(userId, adminId, impEnd, ct, challenge);
            var seconds = (int)Math.Max(1, Math.Min(AuthHandoffService.Lifetime.TotalSeconds, (impEnd - DateTime.UtcNow).TotalSeconds));
            return Ok(new { code = impCode, expiresInSeconds = seconds, impersonating = true });
        }
        if (challenge is not null)
            return Ok(new
            {
                code = await _handoff.IssueBoundAsync(userId, challenge, SessionLifetime.Read(User), ct),
                expiresInSeconds = (int)AuthHandoffService.Lifetime.TotalSeconds,
            });
        var code = await _handoff.IssueAsync(userId, ct);
        // Eingeloest wird der Code nur in einem Browser, der die geteilte Anmeldung DIESES Kontos traegt (siehe
        // HandoffExchange, Codereview F1-008). Der Sprung legt sie deshalb hier frisch an — auch wenn das Cookie
        // (30 Tage) aelter ist als das Token (bis 90 Tage mit „eingeloggt bleiben"). Bisher schrieb erst der
        // Tausch drueben das Cookie dieses Kontos; im Ergebnis aendert sich fuer den Sprung also nichts.
        // Der Anmeldezeitpunkt dieses Tokens geht ins Cookie und damit in die Sitzung drueben (P-14).
        await WriteSharedSessionAsync(userId, SessionLifetime.Read(User), ct);
        return Ok(new { code, expiresInSeconds = (int)AuthHandoffService.Lifetime.TotalSeconds });
    }

    /// <summary>Ablauf des aufrufenden Tokens (<c>exp</c>-Claim, Unix-Sekunden) oder <c>null</c>.</summary>
    private DateTime? TokenExpiresAt() =>
        long.TryParse(User.FindFirst("exp")?.Value, System.Globalization.NumberStyles.Integer,
            System.Globalization.CultureInfo.InvariantCulture, out var secs)
            ? DateTimeOffset.FromUnixTimeSeconds(secs).UtcDateTime
            : null;

    /// <summary>Loest einen Uebergabe-Code gegen eine eigene Anmeldung ein. Offen, weil der Aufrufer
    /// hier ja noch nicht angemeldet IST — der Code ist der Nachweis. 400 sagt bewusst nur, dass es
    /// nicht ging: unbekannt, abgelaufen und verbraucht sind von aussen nicht zu unterscheiden.</summary>
    /// <remarks>
    /// <para><b>An den Browser gebunden (Codereview F1-008):</b> Der Code allein ist kein Nachweis, DASS der
    /// einloesende Browser der springende ist. Ein Angreifer liesse sich von seinem Server laufend frische Codes
    /// fuer das EIGENE Konto holen und das Opfer auf <c>…?h=&lt;Code&gt;</c> leiten — still als Angreifer
    /// angemeldet, samt geteiltem Cookie fuer alle Oberflaechen (Login-CSRF). Bei eingerichteter Elterndomaene
    /// verlangt der Tausch deshalb zusaetzlich das geteilte Cookie DESSELBEN Kontos — der Sprung legt es beim
    /// Holen des Codes an (<see cref="Handoff"/>), im Browser des Opfers fehlt es oder gehoert dem Opfer. Ohne
    /// Elterndomaene (localhost, IP) gibt es kein Cookie, dann bleibt es beim Code allein.</para>
    /// <para><b>Ueber die Domaingrenze</b> (rookhub.org ↔ *.oberschmid.homes): statt des Cookies weist der Pruefwert den Browser
    /// aus — der Code wurde an dessen Hash gebunden, den Wert selbst hat nur der Browser, der hier gefragt hat. Ein
    /// untergeschobener Code des Angreifers passt nicht zum Pruefwert des Opfers.</para>
    /// <para>Neuer Pfad <c>rh-session/handoff</c>: nur dorthin schickt der Browser das Cookie mit (sein Pfad ist
    /// <c>/api/auth/rh-session</c>, N6-001). Der alte Pfad <c>handoff/exchange</c> ist entfernt.</para>
    /// </remarks>
    [AllowAnonymous]
    [EnableRateLimiting(RateLimitPartitions.AuthHandoffPolicy)]
    [HttpPost("rh-session/handoff")]
    public async Task<ActionResult<AuthResponseDto>> HandoffExchange([FromBody] HandoffExchangeDto dto, CancellationToken ct)
    {
        // Konto → Anmeldezeitpunkt seines Cookies: das neue Token erbt ihn (P-14), ein zu altes Cookie zaehlt nicht.
        Dictionary<int, DateTime>? holders = null;
        var verifier = string.IsNullOrEmpty(dto?.Verifier) ? null : dto.Verifier;
        if (_sharedSession.IsEnabled && verifier is null)
        {
            holders = new Dictionary<int, DateTime>();
            foreach (var cookie in SharedSessionCookieValues())
                if (await _sharedSession.ValidateAsync(cookie, ct) is { } shared) holders.TryAdd(shared.User.Id, shared.AuthTime);
            // Ohne taugliches Cookie kann kein Code mehr passen — dann gar nicht erst einloesen.
            if (holders.Count == 0) return BadRequest(new { message = "Handoff code is not valid." });
        }
        var res = await _handoff.RedeemAsync(dto?.Code, ct,
            id => holders != null && holders.TryGetValue(id, out var at) ? at : null, verifier);
        if (res is null) return BadRequest(new { message = "Handoff code is not valid." });
        if (res.Impersonating)
        {
            // Sprung waehrend einer Impersonation (1.074.0): gebunden an das geteilte Cookie des ADMINS — nur der Browser,
            // in dem der Admin angemeldet ist, setzt die Impersonation fort (F1-008 gilt sinngemaess). KEIN Cookie
            // schreiben: das waere eine gewoehnliche 30-Tage-Anmeldung des Zielkontos auf allen Oberflaechen.
            if (holders != null && (res.ImpersonatorId is not int adminId || !holders.ContainsKey(adminId)))
                return BadRequest(new { message = "Handoff code is not valid." });
            return Ok(res);
        }
        if (holders != null && !holders.ContainsKey(res.UserId))
            return BadRequest(new { message = "Handoff code is not valid." });
        // Mit Pruefwert prueft oben niemand das Cookie: gehoert ein gueltiges einem ANDEREN Konto, bleibt es stehen —
        // sonst wechselten die uebrigen Oberflaechen dieser Domain beim naechsten Abgleich das Konto.
        if (verifier is null || !await HasSharedSessionOfAnotherAsync(res.UserId, ct)) await WriteSharedSessionAsync(res, ct);
        return Ok(res);
    }

    private async Task<bool> HasSharedSessionOfAnotherAsync(int userId, CancellationToken ct)
    {
        foreach (var cookie in SharedSessionCookieValues())
            if (await _sharedSession.ValidateAsync(cookie, ct) is { } shared && shared.User.Id != userId) return true;
        return false;
    }

    // ===== Geteilte Anmeldung ueber beide Oberflaechen (siehe SharedSessionService) =====

    /// <summary>
    /// Holt sich die Anmeldung, die auf der Schwesterseite schon besteht — Nachweis ist das Cookie
    /// auf der gemeinsamen Elterndomaene. Offen, weil der Aufrufer hier ja noch nicht angemeldet
    /// IST. 204 heisst schlicht „keine geteilte Anmeldung", ohne Unterscheidung: kein Cookie,
    /// abgelaufen, Konto geloescht oder die Funktion gar nicht eingerichtet.
    /// </summary>
    /// <remarks>
    /// Bewusst 204 und kein 401: JEDER App-Start ohne Anmeldung fragt hier, das Nein ist also der
    /// Normalfall und keine abgelehnte Anmeldung. Als 401 zaehlte die Ueberwachung jeden anonymen
    /// Besucher als fehlgeschlagenen Auth-Versuch (log-watcher `auth_bruteforce`, HIGH am 2026-09-15
    /// durch 25 frische Browser-Sitzungen eines Tests; auf Prod kamen 56 von 57 Auth-401 von hier).
    /// <para>Eigener Pfad <c>rh-session</c> (Codereview N6-001): das Cookie traegt genau diesen Pfad und geht damit
    /// nicht mehr an die anderen Anwendungen der Elterndomaene, die unter <c>/api/auth</c> ihre Anmeldung haben.
    /// Ein altes Cookie (Pfad <c>/api/auth</c>) schickt der Browser hierher ebenfalls mit — es wird eingetauscht
    /// und dabei durch das neue ersetzt.</para>
    /// </remarks>
    [AllowAnonymous]
    [EnableRateLimiting("auth-session")]
    [HttpPost("rh-session")]
    public async Task<ActionResult<AuthResponseDto>> SharedSession(CancellationToken ct)
    {
        var cookies = SharedSessionCookieValues();
        AuthResponseDto? res = null;
        foreach (var cookie in cookies)
            if ((res = await _sharedSession.RedeemAsync(cookie, ct)) != null) break;
        if (res is null)
        {
            // Ein Cookie, das nicht (mehr) taugt, gehoert weg — sonst fragt jede Seite bei jedem
            // Start erneut danach und bekommt bis in 30 Tagen dieselbe Absage.
            if (cookies.Count > 0) DeleteSharedSessionCookie();
            return NoContent();
        }
        await WriteSharedSessionAsync(res, ct);
        return Ok(res);
    }

    /// <summary>
    /// ALLE Werte des geteilten Cookies in der Reihenfolge des Browsers (laengerer Pfad zuerst, RFC 6265 5.4).
    /// <c>Request.Cookies</c> behaelt bei gleichem Namen nur den LETZTEN — liegen das neue und das alte Cookie
    /// (Pfad <c>/api/auth</c>, vor N6-001) nebeneinander oder hat ein anderer Host der Elterndomaene eins mit
    /// kuerzerem Pfad gesetzt, waere das ausgerechnet dieses und kippte die gueltige Anmeldung.
    /// </summary>
    private List<string> SharedSessionCookieValues()
    {
        var values = new List<string>();
        foreach (var header in Request.Headers.Cookie)
        {
            if (header is null) continue;
            foreach (var pair in header.Split(';'))
            {
                var eq = pair.IndexOf('=');
                if (eq < 0 || !pair.AsSpan(0, eq).Trim().SequenceEqual(_sharedSession.CookieName)) continue;
                var value = pair[(eq + 1)..].Trim().Trim('"');
                if (!values.Contains(value)) values.Add(value);
            }
        }
        return values;
    }

    /// <summary>
    /// Beendet die geteilte Anmeldung (Abmelden). Bewusst offen und immer 204: das Cookie zu
    /// loeschen ist nichts, wofuer man angemeldet sein muesste, und ein 401 beim Abmelden waere
    /// die verkehrte Antwort.
    /// </summary>
    [AllowAnonymous]
    [EnableRateLimiting("auth-session")]
    [HttpPost("rh-session/end")]
    public IActionResult EndSharedSession()
    {
        DeleteSharedSessionCookie();
        return NoContent();
    }

    /// <summary>Elterndomaene des Cookies fuer DIESE Anfrage oder <c>null</c> (dann kein Cookie). Der Host ist der des Browsers:
    /// NPM und der nginx der Oberflaeche reichen ihn als <c>Host</c> durch, <c>X-Forwarded-Host</c> wertet die API nicht aus.</summary>
    private string? SharedSessionDomain => _sharedSession.CookieDomainFor(Request.Host.Host);

    /// <summary>Legt das Cookie neu an. Tut nichts, wenn zum Host der Anfrage keine Elterndomaene eingerichtet ist.</summary>
    private Task WriteSharedSessionAsync(AuthResponseDto res, CancellationToken ct = default) =>
        WriteSharedSessionAsync(res.UserId, res.AuthTime, ct);

    /// <summary><paramref name="authTime"/>: Anmeldezeitpunkt der Sitzung (P-14) — das Cookie laeuft hoechstens bis
    /// zu dessen Obergrenze; <c>null</c> = jetzt.</summary>
    private async Task WriteSharedSessionAsync(int userId, DateTime? authTime, CancellationToken ct = default)
    {
        if (SharedSessionDomain is not { } domain) return;
        var at = authTime ?? DateTime.UtcNow;
        var value = await _sharedSession.IssueAsync(userId, at, ct);
        if (value is null) return;
        var expires = new DateTimeOffset(_sharedSession.ExpiresAt(at), TimeSpan.Zero);
        Response.Cookies.Append(_sharedSession.CookieName, value, SharedSessionCookieOptions(domain, expires));
        DeleteLegacySharedSessionCookie(domain);
    }

    private void DeleteSharedSessionCookie()
    {
        if (SharedSessionDomain is not { } domain) return;
        // Loeschen heisst: dasselbe Cookie mit abgelaufenem Datum. Domaene und Pfad MUESSEN dabei
        // uebereinstimmen, sonst legt der Browser ein zweites an und das alte bleibt liegen.
        Response.Cookies.Append(_sharedSession.CookieName, "",
            SharedSessionCookieOptions(domain, DateTimeOffset.UnixEpoch));
        DeleteLegacySharedSessionCookie(domain);
    }

    /// <summary>Uebergang (N6-001): das Cookie mit dem alten Pfad <c>/api/auth</c> ging an jeden Host der
    /// Elterndomaene mit einer eigenen Anmeldung — bei jedem Schreiben und Loeschen mit wegraeumen, statt es bis
    /// zu 30 Tage liegen zu lassen. Die Alt-Routen, ihr Merk-Cookie und der Umzug in <c>permissions</c> sind seit
    /// 0.828.1 weg; dieses Aufraeumen bleibt, bis auch das letzte vor 0.624.0 ausgegebene Cookie (30 Tage) abgelaufen
    /// ist — danach samt <see cref="SharedSessionService.LegacyCookiePath"/> entfernen.</summary>
    private void DeleteLegacySharedSessionCookie(string domain) =>
        Response.Cookies.Append(_sharedSession.CookieName, "",
            SharedSessionCookieOptions(domain, DateTimeOffset.UnixEpoch, SharedSessionService.LegacyCookiePath));

    private CookieOptions SharedSessionCookieOptions(string domain, DateTimeOffset expires,
        string path = SharedSessionService.CookiePath) => new()
    {
        Domain = domain,
        Path = path,
        HttpOnly = true,
        Secure = true,
        // Lax statt None: das Cookie soll bei einer fremd ausgeloesten Anfrage gar nicht erst
        // mitgehen. Beide Oberflaechen sind Subdomains derselben Domaene, also same-site — fuer
        // sie aendert Lax nichts.
        SameSite = SameSiteMode.Lax,
        Expires = expires,
        IsEssential = true,
    };

    [HttpPost("forgot-password")]
    [RequestSizeLimit(AuthBodyLimit)]
    public Task<IActionResult> ForgotPassword([FromBody] ForgotPasswordDto dto)
    {
        // Suche, SMTP-Versand und Token-Persistenz laufen im Hintergrund (eigener DI-Scope): wartete die Antwort
        // darauf, kaeme sie bei unbekannter Adresse in Millisekunden, bei bekannter erst nach der SMTP-Runde —
        // ein Konten-Orakel trotz neutraler 200 (Codereview A1-009).
        var (email, site, lang) = (dto.Email, dto.Site, dto.Lang);
        // Volle Queue: verworfen (geloggt), die Antwort bleibt dieselbe — kein Warten, keine Bot-Pushes dahinter (R1-002).
        _shortTasks.TryEnqueue((sp, ct) =>
            sp.GetRequiredService<PasswordResetService>().RequestResetAsync(email, site, lang, ct));
        return Task.FromResult<IActionResult>(Ok(new { message = "If the address belongs to an account, a reset link has been sent." }));
    }

    /// <summary>„Passwort vergessen", Schritt 2: neues Passwort mit dem Token aus der Mail setzen.</summary>
    [HttpPost("reset-password")]
    [RequestSizeLimit(AuthBodyLimit)]
    public async Task<IActionResult> ResetPassword([FromBody] ResetPasswordDto dto)
    {
        try
        {
            await _passwordReset.ResetPasswordAsync(dto.Token, dto.NewPassword);
            return NoContent();
        }
        catch (UnauthorizedAccessException)
        {
            return BadRequest(new { message = "Invalid or expired reset token." });
        }
    }

    /// <summary>Die Rechte, die JETZT gelten (0.589.0): eigene Rollen + Rollen der Gruppen, live aufgelöst. Die Oberflächen
    /// holen sie beim Start, beim Zurückkehren in den Tab und alle paar Minuten — die Claims im Token sind nur noch ein
    /// Startwert. <c>isAdmin</c> ist die Admin-Rolle des Tokens, dieselbe, die der Server bei jeder Prüfung zuerst ansieht.</summary>
    [Authorize]
    [EnableRateLimiting("auth-permissions")]
    [HttpGet("permissions")]
    public async Task<ActionResult<AuthPermissionsDto>> GetPermissions([FromServices] PermissionResolver resolver, CancellationToken ct)
    {
        var live = await resolver.GetAsync(GetUserId(), ct);
        return Ok(new AuthPermissionsDto { IsAdmin = User.IsInRole("Admin"), Permissions = live.Permissions.OrderBy(p => p).ToList() });
    }

    [HttpPut("change-password")]
    [Authorize]
    [DenyWhileImpersonating]
    public async Task<IActionResult> ChangePassword([FromBody] ChangePasswordDto dto)
    {
        try
        {
            // Antwort trägt ein frisches Token: der rotierte Security-Stamp entwertet auch das Token
            // dieser Sitzung — das Frontend ersetzt seinen gespeicherten Stand damit und bleibt drin. Dasselbe gilt fuer
            // das geteilte Cookie: das alte faellt mit dem Stempel, also wie beim Login neu schreiben (A1-020).
            var res = await _authService.ChangePasswordAsync(GetUserId(), dto);
            await WriteSharedSessionAsync(res);
            return Ok(res);
        }
        catch (LoginThrottledException ex) { return PasswordThrottled(ex); }
        catch (UnauthorizedAccessException)
        {
            return Unauthorized(new { message = "Current password is incorrect." });
        }
    }
}
