using System.Net;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;
using WebPush;

namespace RookHub.Api.Services.Social;

/// <summary>VAPID-Konfiguration für Web-Push (aus dem Abschnitt „WebPush" der Config/ENV).</summary>
public sealed class WebPushOptions
{
    /// <summary>Kontakt-Subject (mailto: oder https-URL) für den Push-Dienst.</summary>
    public string? Subject { get; set; }
    /// <summary>VAPID Public Key (base64url) — auch dem Client bekannt.</summary>
    public string? PublicKey { get; set; }
    /// <summary>VAPID Private Key (base64url) — geheim.</summary>
    public string? PrivateKey { get; set; }
}

/// <summary>Versendet eine Web-Push-Nachricht; abstrahiert die WebPush-Lib (für Tests ersetzbar).
/// Wirft <see cref="WebPushException"/> mit StatusCode (404/410 = Subscription „gone").</summary>
public interface IWebPushSender
{
    Task SendAsync(UserPushSubscription sub, string payloadJson, WebPushOptions opts, CancellationToken ct = default);
}

/// <summary>Echte Implementierung mit <see cref="WebPushClient"/>.</summary>
public sealed class WebPushSender : IWebPushSender
{
    /// <summary>Hartes Zeitlimit je Zustellung. Der <see cref="WebPushClient"/> nutzt intern einen
    /// HttpClient mit ~100-s-Default-Timeout — ein toter/blackholender Push-Endpoint blockierte damit
    /// den EINEN sequenziellen WebhookTaskWorker minutenlang je Subscription und verzögerte die
    /// latenzsensiblen schach-bot-Webhooks in derselben Queue (genau die Starvation, gegen die die
    /// separate Webhook-Queue gebaut wurde). Push ist best-effort → kurz und hart deckeln.</summary>
    private static readonly TimeSpan SendTimeout = TimeSpan.FromSeconds(15);

    private readonly WebPushClient _client = new();

    public async Task SendAsync(UserPushSubscription sub, string payloadJson, WebPushOptions opts, CancellationToken ct = default)
    {
        var subscription = new PushSubscription(sub.Endpoint, sub.P256dh, sub.Auth);
        var vapid = new VapidDetails(opts.Subject, opts.PublicKey, opts.PrivateKey);
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(SendTimeout);
        await _client.SendNotificationAsync(subscription, payloadJson, vapid, timeout.Token);
    }
}

/// <summary>
/// Web-Push für den Benachrichtigungs-Strom. Verwaltet je User die Push-Subscriptions (Browser/Geräte)
/// und die aktivierten Bereiche (Kategorien) und stellt beim Anlegen einer Benachrichtigung — sofern
/// VAPID konfiguriert ist, der User Subscriptions hat UND den Bereich aktiviert hat — einen Web-Push zu.
/// Standardmäßig ist Push AUS (keine aktivierten Bereiche). Der Bereich „admin" ist Admins vorbehalten.
/// </summary>
public class PushNotificationService
{
    private readonly AppDbContext _db;
    private readonly IWebPushSender _sender;
    private readonly WebPushOptions _opts;
    private readonly ILogger<PushNotificationService> _log;

    public PushNotificationService(AppDbContext db, IWebPushSender sender,
        Microsoft.Extensions.Options.IOptions<WebPushOptions> opts, ILogger<PushNotificationService> log)
    {
        _db = db; _sender = sender; _opts = opts.Value; _log = log;
    }

    /// <summary>Höchstens so viele Anmeldungen (Browser/Geräte) je Konto; kommt eine dazu, weicht die älteste.</summary>
    public const int MaxSubscriptionsPerUser = 10;

    /// <summary>So oft in Folge darf ein Push-Dienst eine Anmeldung dauerhaft ablehnen (4xx), dann wird sie entfernt.</summary>
    public const int MaxRejections = 5;

    /// <summary>Alle Bereiche in fester Reihenfolge (identisch zu den Frontend-Notification-Kategorien).</summary>
    public static readonly string[] AllCategories =
        { "courses", "friends", "puzzles", "messages", "tournaments", "admin", "other" };

    /// <summary>Ist Web-Push serverseitig einsatzbereit (VAPID-Schlüssel gesetzt)?</summary>
    public bool IsConfigured =>
        !string.IsNullOrWhiteSpace(_opts.Subject) &&
        !string.IsNullOrWhiteSpace(_opts.PublicKey) &&
        !string.IsNullOrWhiteSpace(_opts.PrivateKey);

    /// <summary>VAPID-Public-Key für den Client (null, wenn nicht konfiguriert).</summary>
    public string? PublicKey => IsConfigured ? _opts.PublicKey : null;

    /// <summary>Bereich (Kategorie) eines Benachrichtigungs-Typs — spiegelt das Frontend
    /// (<c>core/notification-text.ts</c> <c>notificationCategory</c>).</summary>
    public static string CategoryOf(string type) => type switch
    {
        "chessable_import_completed" or "chessable_import_failed" or "chessable_new_course"
            or "chessable_token_added" or "course_shared" or "repertoire_shared" or "worksheet_shared" => "courses",
        "friend_request_received" or "friend_request_accepted" => "friends",
        "challenge_received" or "challenge_resolved" or "revenge_performed"
            or "woodpecker_challenge_received" or "woodpecker_challenge_accepted" => "puzzles",
        "admin_message_received" or "user_message_received" => "messages",
        "tournament_new_round" or "tournament_nearby_new" or "tournament_changed"
            or "tournament_cancelled" => "tournaments",
        "new_user_registered" or "ebook_uploaded" => "admin",
        _ => "other",
    };

    // ----- Einstellungen (aktivierte Bereiche) -----------------------------

    public async Task<List<string>> GetEnabledCategoriesAsync(int userId)
    {
        var csv = await _db.NotificationPushSettings.AsNoTracking()
            .Where(s => s.UserId == userId).Select(s => s.EnabledCategories).FirstOrDefaultAsync();
        return ParseCategories(csv);
    }

    /// <summary>Setzt die aktivierten Push-Bereiche eines Users. Ungültiger Key → <see cref="InvalidOperationException"/>
    /// (→400). „admin" wird für Nicht-Admins verworfen (Bereich nur für Admins). Leere Liste = Push aus.
    /// Gibt die effektiv gespeicherten Keys zurück.</summary>
    public async Task<List<string>> SetEnabledCategoriesAsync(int userId, IEnumerable<string> categories, bool isAdmin)
    {
        var normalized = new List<string>();
        foreach (var raw in categories ?? Enumerable.Empty<string>())
        {
            var key = (raw ?? string.Empty).Trim().ToLowerInvariant();
            if (key.Length == 0) continue;
            if (Array.IndexOf(AllCategories, key) < 0)
                throw new InvalidOperationException($"Unknown notification category '{raw}'.");
            if (key == "admin" && !isAdmin) continue;   // Admin-Bereich nur für Admins
            if (!normalized.Contains(key)) normalized.Add(key);
        }
        var setting = await _db.NotificationPushSettings.FirstOrDefaultAsync(s => s.UserId == userId);
        var csv = normalized.Count == 0 ? null : string.Join(",", normalized);
        if (setting == null)
            _db.NotificationPushSettings.Add(new NotificationPushSetting { UserId = userId, EnabledCategories = csv, UpdatedAt = DateTime.UtcNow });
        else { setting.EnabledCategories = csv; setting.UpdatedAt = DateTime.UtcNow; }
        await _db.SaveChangesAsync();
        return normalized;
    }

    // ----- Subscriptions ---------------------------------------------------

    /// <summary>Hosts der bekannten Browser-Push-Dienste (exakt oder als Domain-Suffix).</summary>
    private static readonly string[] AllowedEndpointHosts =
    {
        "fcm.googleapis.com",                 // Chrome/Edge/Chromium
        "android.googleapis.com",             // Legacy-GCM-Endpoint älterer Chrome-Stände
        "push.services.mozilla.com",          // Firefox (updates.push.services.mozilla.com + autopush-Varianten)
        "notify.windows.com",                 // WNS (*.notify.windows.com)
        "web.push.apple.com",                 // Safari/iOS
    };

    /// <summary>Ist das eine plausible Push-Endpoint-URL eines bekannten Push-Dienstes?
    /// FALLE: der API-Container POSTet beim Versand blind an die GESPEICHERTE URL. Ohne diese Prüfung
    /// könnte jeder eingeloggte Nutzer eine interne Adresse des Docker-Netzes registrieren
    /// (gluetun, elasticsearch, piratechess-api …) und den Server als blindes SSRF-Relais in ein Netz
    /// benutzen, das bewusst nicht von außen erreichbar ist. Deshalb: https, Standard-Port, kein
    /// IP-Literal, kein Single-Label-Hostname — und der Host muss zu einem bekannten Dienst gehören.</summary>
    internal static bool IsAllowedEndpoint(string endpoint)
    {
        if (endpoint.Length > 500) return false;                       // = MaxLength der Spalte
        if (!Uri.TryCreate(endpoint, UriKind.Absolute, out var uri)) return false;
        if (uri.Scheme != Uri.UriSchemeHttps || !uri.IsDefaultPort) return false;
        if (!string.IsNullOrEmpty(uri.UserInfo)) return false;
        if (uri.HostNameType is not UriHostNameType.Dns) return false; // schließt IPv4/IPv6-Literale aus
        // IdnHost statt Host: Unicode-Lookalikes landen als punycode und matchen die Allowlist nicht.
        var host = uri.IdnHost.ToLowerInvariant();
        return AllowedEndpointHosts.Any(h => host == h || host.EndsWith("." + h, StringComparison.Ordinal));
    }

    /// <summary>Legt eine Subscription an bzw. ordnet sie (per eindeutigem Endpoint) diesem User zu (Upsert).</summary>
    public async Task SubscribeAsync(int userId, string endpoint, string p256dh, string auth)
    {
        if (string.IsNullOrWhiteSpace(endpoint) || string.IsNullOrWhiteSpace(p256dh) || string.IsNullOrWhiteSpace(auth))
            throw new InvalidOperationException("Incomplete push subscription.");
        endpoint = endpoint.Trim();
        if (!IsAllowedEndpoint(endpoint))
            throw new InvalidOperationException("Unsupported push endpoint.");
        if (p256dh.Length > 200 || auth.Length > 100)
            throw new InvalidOperationException("Invalid push subscription keys.");

        var existing = await _db.UserPushSubscriptions.FirstOrDefaultAsync(s => s.Endpoint == endpoint);
        if (existing?.UserId != userId)
        {
            var mine = await _db.UserPushSubscriptions.Where(s => s.UserId == userId)
                .OrderBy(s => s.CreatedAt).ThenBy(s => s.Id).ToListAsync();
            if (mine.Count >= MaxSubscriptionsPerUser)
                _db.UserPushSubscriptions.RemoveRange(mine.Take(mine.Count - MaxSubscriptionsPerUser + 1));
        }
        if (existing == null)
            _db.UserPushSubscriptions.Add(new UserPushSubscription
            {
                UserId = userId, Endpoint = endpoint, P256dh = p256dh, Auth = auth, CreatedAt = DateTime.UtcNow,
            });
        else
        {
            // FALLE: der Endpoint ist global unique. Ihn ungeprüft umzuhängen hieß: wer eine fremde
            // Endpoint-URL kennt, entzieht dem Opfer die Push-Zustellung und beschickt dessen Gerät
            // selbst. Übernahme daher nur, wenn die Subscription-Schlüssel identisch sind — das ist
            // genau der legitime Fall „selber Browser, anderer Nutzer" (pushManager.subscribe liefert
            // dort dieselbe Subscription inkl. p256dh/auth zurück).
            if (existing.UserId != userId && (existing.P256dh != p256dh || existing.Auth != auth))
                throw new InvalidOperationException("Push subscription belongs to another account.");
            existing.UserId = userId; existing.P256dh = p256dh; existing.Auth = auth;
        }
        // Race auf dem Unique-Endpoint → ignorieren; andere DB-Fehler nicht schlucken.
        await _db.SaveIgnoringUniqueRaceAsync(_log);
    }

    /// <summary>Entfernt eine Subscription des Users (idempotent).</summary>
    public async Task UnsubscribeAsync(int userId, string endpoint)
    {
        var sub = await _db.UserPushSubscriptions.FirstOrDefaultAsync(s => s.UserId == userId && s.Endpoint == endpoint);
        if (sub == null) return;
        _db.UserPushSubscriptions.Remove(sub);
        await _db.SaveChangesAsync();
    }

    // ----- Versand ---------------------------------------------------------

    /// <summary>Dauerhafte Ablehnungen in Folge je Endpoint, nur im Prozess (ein Neustart zählt von vorn).</summary>
    private static readonly System.Collections.Concurrent.ConcurrentDictionary<string, int> Rejections = new(StringComparer.Ordinal);

    /// <summary>Lehnt der Dienst diese Zustellung selbst ab? 401/403 liegt an unseren Schlüsseln, 408/429 an der Last, 5xx am Dienst.</summary>
    private static bool IsPermanentRejection(HttpStatusCode code) =>
        (int)code is >= 400 and < 500 and not (401 or 403 or 408 or 429);

    /// <summary>Stellt eine Benachrichtigung als Web-Push zu, sofern konfiguriert, der Bereich beim User
    /// aktiviert ist und Subscriptions existieren. „Gone" (404/410) räumt die tote Subscription ab, ebenso <see cref="MaxRejections"/> dauerhafte Ablehnungen in Folge.
    /// Best-effort: Fehler werden nur geloggt.</summary>
    public async Task SendToUserAsync(int userId, string type, IReadOnlyDictionary<string, string>? data, string? link, CancellationToken ct = default)
    {
        if (!IsConfigured) return;
        var category = CategoryOf(type);
        var enabled = await GetEnabledCategoriesAsync(userId);
        if (!enabled.Contains(category)) return;

        var subs = await _db.UserPushSubscriptions.Where(s => s.UserId == userId).ToListAsync(ct);
        if (subs.Count == 0) return;

        var payload = BuildPayload(category, string.IsNullOrWhiteSpace(link) ? "/notifications" : link!);
        var gone = new List<UserPushSubscription>();
        foreach (var sub in subs)
        {
            // ct durchreichen: beim Shutdown darf der (sequenzielle) Worker nicht am laufenden
            // HTTP-Send festhängen; das harte Per-Send-Timeout sitzt im WebPushSender.
            try
            {
                await _sender.SendAsync(sub, payload, _opts, ct);
                Rejections.TryRemove(sub.Endpoint, out _);
            }
            catch (WebPushException ex) when (ex.StatusCode is HttpStatusCode.NotFound or HttpStatusCode.Gone)
            {
                gone.Add(sub);   // Subscription abgelaufen/abgemeldet → aufräumen
            }
            catch (WebPushException ex) when (IsPermanentRejection(ex.StatusCode)
                && Rejections.AddOrUpdate(sub.Endpoint, 1, (_, n) => n + 1) >= MaxRejections)
            {
                _log.LogWarning(ex, "Web-Push an User {UserId}: {Count} Ablehnungen in Folge — Anmeldung entfernt.", userId, MaxRejections);
                Rejections.TryRemove(sub.Endpoint, out _);
                gone.Add(sub);
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                return;          // Shutdown — Rest nicht mehr zustellen
            }
            catch (Exception ex) { _log.LogWarning(ex, "Web-Push an User {UserId} fehlgeschlagen.", userId); }
        }
        if (gone.Count > 0)
        {
            _db.UserPushSubscriptions.RemoveRange(gone);
            try { await _db.SaveChangesAsync(); } catch { /* best-effort */ }
        }
    }

    /// <summary>ngsw-kompatibles Push-Payload: zeigt Titel/Text automatisch an und navigiert beim Klick
    /// (auch bei geschlossener App via <c>onActionClick.default</c>).</summary>
    private static string BuildPayload(string category, string url)
    {
        var (title, body) = PushText(category);
        var obj = new
        {
            notification = new
            {
                title,
                body,
                icon = "/icons/icon-192.png",
                data = new
                {
                    url,
                    onActionClick = new { @default = new { operation = "navigateLastFocusedOrOpen", url } },
                },
            },
        };
        return JsonSerializer.Serialize(obj);
    }

    /// <summary>Kurzer Push-Text je Bereich (deutsch; die Detail-Ansicht liefert die Glocke). Serverseitig
    /// bewusst pro Bereich statt pro Typ, um die Client-i18n nicht zu duplizieren.</summary>
    private static (string Title, string Body) PushText(string category) => category switch
    {
        "courses" => ("Kurse", "Es gibt Neues zu deinen Kursen."),
        "friends" => ("Freunde", "Neue Freundes-Aktivität."),
        "puzzles" => ("Puzzles", "Neue Puzzle-Aktivität."),
        "messages" => ("Nachrichten", "Du hast eine neue Nachricht."),
        "tournaments" => ("Turniere", "Es gibt ein Turnier-Update."),
        "admin" => ("Admin", "Neues Admin-Ereignis."),
        _ => ("RookHub", "Neue Benachrichtigung."),
    };

    private static List<string> ParseCategories(string? csv)
    {
        var list = new List<string>();
        if (!string.IsNullOrWhiteSpace(csv))
            foreach (var raw in csv.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
            {
                var key = raw.ToLowerInvariant();
                if (Array.IndexOf(AllCategories, key) >= 0 && !list.Contains(key)) list.Add(key);
            }
        return list;
    }
}
