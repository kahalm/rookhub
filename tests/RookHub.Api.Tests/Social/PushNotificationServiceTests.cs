using System.Net;
using System.Net.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services;
using WebPush;
using RookHub.Api.Services.Social;

namespace RookHub.Api.Tests.Social;

/// <summary>Web-Push: Bereichs-Präferenzen (Admin-Gate/Validierung), Subscriptions und der gated Versand.</summary>
public class PushNotificationServiceTests : IDisposable
{
    private readonly AppDbContext _db;
    private readonly FakeSender _sender = new();

    public PushNotificationServiceTests()
    {
        var options = new DbContextOptionsBuilder<AppDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options;
        _db = new AppDbContext(options);
    }

    public void Dispose() => _db.Dispose();

    private PushNotificationService Svc(bool configured = true)
    {
        var opts = Options.Create(new WebPushOptions
        {
            Subject = configured ? "mailto:test@example.com" : null,
            PublicKey = configured ? "pub" : null,
            PrivateKey = configured ? "priv" : null,
        });
        return new PushNotificationService(_db, _sender, opts, NullLogger<PushNotificationService>.Instance);
    }

    private sealed class FakeSender : IWebPushSender
    {
        public readonly List<string> SentEndpoints = new();
        public HashSet<string> GoneEndpoints = new();
        public readonly Dictionary<string, HttpStatusCode> Failures = new();
        /// <summary>Wird nach dem ersten erfolgreichen Send gecancelt (simuliert Shutdown mitten im Fan-out).</summary>
        public CancellationTokenSource? CancelAfterFirstSend;
        public Task SendAsync(UserPushSubscription sub, string payloadJson, WebPushOptions opts, CancellationToken ct = default)
        {
            ct.ThrowIfCancellationRequested();
            if (GoneEndpoints.Contains(sub.Endpoint))
                throw new WebPushException("gone", new PushSubscription(sub.Endpoint, sub.P256dh, sub.Auth),
                    new HttpResponseMessage(HttpStatusCode.Gone));
            if (Failures.TryGetValue(sub.Endpoint, out var code))
                throw new WebPushException("rejected", new PushSubscription(sub.Endpoint, sub.P256dh, sub.Auth), new HttpResponseMessage(code));
            SentEndpoints.Add(sub.Endpoint);
            CancelAfterFirstSend?.Cancel();
            return Task.CompletedTask;
        }
    }

    private async Task AddSubAsync(int userId, string endpoint)
    {
        _db.UserPushSubscriptions.Add(new UserPushSubscription
        { UserId = userId, Endpoint = endpoint, P256dh = "p", Auth = "a", CreatedAt = DateTime.UtcNow });
        await _db.SaveChangesAsync();
    }

    [Fact]
    public async Task SetCategories_ValidatesAndStores_EmptyMeansNull()
    {
        var svc = Svc();
        var eff = await svc.SetEnabledCategoriesAsync(1, new[] { "courses", "puzzles" }, isAdmin: false);
        Assert.Equal(new[] { "courses", "puzzles" }, eff);
        Assert.Equal("courses,puzzles", (await _db.NotificationPushSettings.FindAsync(1))!.EnabledCategories);

        var empty = await svc.SetEnabledCategoriesAsync(1, Array.Empty<string>(), isAdmin: false);
        Assert.Empty(empty);
        Assert.Null((await _db.NotificationPushSettings.FindAsync(1))!.EnabledCategories);
    }

    [Fact]
    public async Task SetCategories_InvalidKey_Throws()
    {
        await Assert.ThrowsAsync<InvalidOperationException>(
            () => Svc().SetEnabledCategoriesAsync(1, new[] { "bogus" }, isAdmin: false));
    }

    [Fact]
    public async Task SetCategories_AdminArea_OnlyForAdmins()
    {
        var svc = Svc();
        var asUser = await svc.SetEnabledCategoriesAsync(1, new[] { "admin", "courses" }, isAdmin: false);
        Assert.Equal(new[] { "courses" }, asUser);   // „admin" verworfen
        var asAdmin = await svc.SetEnabledCategoriesAsync(2, new[] { "admin", "courses" }, isAdmin: true);
        Assert.Equal(new[] { "admin", "courses" }, asAdmin);
    }

    private const string Ep1 = "https://fcm.googleapis.com/fcm/send/ep1";

    [Fact]
    public async Task Subscribe_Upsert_Unsubscribe_Idempotent()
    {
        var svc = Svc();
        await svc.SubscribeAsync(1, Ep1, "p1", "a1");
        await svc.SubscribeAsync(1, Ep1, "p2", "a2");   // Upsert (kein Duplikat)
        Assert.Equal(1, await _db.UserPushSubscriptions.CountAsync());
        Assert.Equal("p2", (await _db.UserPushSubscriptions.FirstAsync()).P256dh);

        await svc.UnsubscribeAsync(1, Ep1);
        await svc.UnsubscribeAsync(1, Ep1);            // idempotent
        Assert.Equal(0, await _db.UserPushSubscriptions.CountAsync());
    }

    [Fact]
    public async Task Subscribe_RejectsEndpointsOutsideKnownPushServices()
    {
        // Der API-Container POSTet beim Versand blind an die gespeicherte URL — interne
        // Docker-Ziele hier zu registrieren wäre ein blindes SSRF-Relais ins interne Netz.
        var svc = Svc();
        foreach (var bad in new[]
        {
            "http://gluetun:8000/v1/openvpn/status",       // Single-Label-Host, kein https
            "https://elasticsearch:9200/_all",             // interner Name + Nicht-Standard-Port
            "https://10.24.13.6/push",                     // IP-Literal
            "https://fcm.googleapis.com.evil.example/x",   // Allowlist-Suffix nur vorgetäuscht
            "not-a-url",
        })
            await Assert.ThrowsAsync<InvalidOperationException>(() => svc.SubscribeAsync(1, bad, "p", "a"));

        Assert.Equal(0, await _db.UserPushSubscriptions.CountAsync());

        // Die echten Push-Dienste bleiben erlaubt.
        await svc.SubscribeAsync(1, "https://updates.push.services.mozilla.com/wpush/v2/abc", "p", "a");
        await svc.SubscribeAsync(1, "https://web.push.apple.com/xyz", "p", "a");
        Assert.Equal(2, await _db.UserPushSubscriptions.CountAsync());
    }

    [Fact]
    public async Task Subscribe_DoesNotStealForeignSubscription_ButAllowsSameBrowserHandover()
    {
        // Endpoint ist global unique: ihn ungeprüft umzuhängen entzöge dem Opfer die Zustellung.
        var svc = Svc();
        await svc.SubscribeAsync(1, Ep1, "p1", "a1");

        await Assert.ThrowsAsync<InvalidOperationException>(() => svc.SubscribeAsync(2, Ep1, "fremd", "fremd"));
        Assert.Equal(1, (await _db.UserPushSubscriptions.FirstAsync()).UserId);

        // Selber Browser, anderer Nutzer: pushManager.subscribe liefert dieselben Keys → Übernahme ok.
        await svc.SubscribeAsync(2, Ep1, "p1", "a1");
        Assert.Equal(2, (await _db.UserPushSubscriptions.FirstAsync()).UserId);
    }

    [Fact]
    public async Task Send_OnlyWhenConfigured_CategoryEnabled_AndSubscribed()
    {
        var svc = Svc();
        await AddSubAsync(1, "https://push/ep1");
        await svc.SetEnabledCategoriesAsync(1, new[] { "courses" }, isAdmin: false);

        // Bereich aktiviert (course_shared → courses) → wird gesendet.
        await svc.SendToUserAsync(1, "course_shared", null, "/courses");
        Assert.Equal(new[] { "https://push/ep1" }, _sender.SentEndpoints);

        // Anderer Bereich (friend_request_received → friends) NICHT aktiviert → kein Versand.
        _sender.SentEndpoints.Clear();
        await svc.SendToUserAsync(1, "friend_request_received", null, null);
        Assert.Empty(_sender.SentEndpoints);
    }

    [Fact]
    public async Task Send_StopsRemainingSubscriptions_OnCancellation()
    {
        // Regression: SendToUserAsync reichte das CancellationToken nicht an den Sender durch —
        // beim Shutdown (bzw. Timeout) hing der sequenzielle Worker am laufenden HTTP-Send fest
        // und die restlichen Subscriptions wurden trotzdem noch angestoßen.
        var svc = Svc();
        await AddSubAsync(1, "https://push/ep1");
        await AddSubAsync(1, "https://push/ep2");
        await svc.SetEnabledCategoriesAsync(1, new[] { "courses" }, isAdmin: false);

        using var cts = new CancellationTokenSource();
        _sender.CancelAfterFirstSend = cts;   // Shutdown mitten im Fan-out

        await svc.SendToUserAsync(1, "course_shared", null, "/courses", cts.Token);

        Assert.Single(_sender.SentEndpoints); // zweiter Send wird nicht mehr versucht, kein Fehler
    }

    [Fact]
    public async Task Send_NoOp_WhenNotConfigured()
    {
        var svc = Svc(configured: false);
        await AddSubAsync(1, "https://push/ep1");
        await svc.SetEnabledCategoriesAsync(1, new[] { "courses" }, isAdmin: false);
        await svc.SendToUserAsync(1, "course_shared", null, "/courses");
        Assert.Empty(_sender.SentEndpoints);
        Assert.False(svc.IsConfigured);
        Assert.Null(svc.PublicKey);
    }

    [Fact]
    public async Task Send_GoneSubscription_IsRemoved()
    {
        var svc = Svc();
        await AddSubAsync(1, "https://push/gone");
        _sender.GoneEndpoints.Add("https://push/gone");
        await svc.SetEnabledCategoriesAsync(1, new[] { "courses" }, isAdmin: false);

        await svc.SendToUserAsync(1, "course_shared", null, "/courses");
        Assert.Equal(0, await _db.UserPushSubscriptions.CountAsync());   // tote Subscription aufgeräumt
    }

    [Fact]
    public void CategoryOf_MatchesFrontendBuckets()
    {
        Assert.Equal("courses", PushNotificationService.CategoryOf("repertoire_shared"));
        Assert.Equal("courses", PushNotificationService.CategoryOf("worksheet_shared"));
        Assert.Equal("friends", PushNotificationService.CategoryOf("friend_request_accepted"));
        Assert.Equal("puzzles", PushNotificationService.CategoryOf("challenge_received"));
        Assert.Equal("messages", PushNotificationService.CategoryOf("admin_message_received"));
        Assert.Equal("tournaments", PushNotificationService.CategoryOf("tournament_new_round"));
        Assert.Equal("admin", PushNotificationService.CategoryOf("new_user_registered"));
        Assert.Equal("admin", PushNotificationService.CategoryOf("ebook_uploaded"));
        Assert.Equal("other", PushNotificationService.CategoryOf("something_else"));
    }

    /// <summary>Höchstens <see cref="PushNotificationService.MaxSubscriptionsPerUser"/> Geräte je Konto: das älteste weicht.</summary>
    [Fact]
    public async Task Subscribe_BeyondTheLimit_DropsTheOldest()
    {
        var svc = Svc();
        for (var i = 0; i <= PushNotificationService.MaxSubscriptionsPerUser; i++)
            await svc.SubscribeAsync(1, $"https://fcm.googleapis.com/{i}", "p", "a");
        await svc.SubscribeAsync(2, "https://fcm.googleapis.com/anderer", "p", "a");

        var mine = await _db.UserPushSubscriptions.Where(s => s.UserId == 1).Select(s => s.Endpoint).ToListAsync();
        Assert.Equal(PushNotificationService.MaxSubscriptionsPerUser, mine.Count);
        Assert.DoesNotContain("https://fcm.googleapis.com/0", mine);
        Assert.Equal(1, await _db.UserPushSubscriptions.CountAsync(s => s.UserId == 2));
    }

    /// <summary>Ein Ziel, das jede Zustellung dauerhaft ablehnt (400), fällt nach einigen Versuchen in Folge weg; Serverfehler,
    /// Drosselung und unsere eigenen Schlüssel (401/403) zählen nicht.</summary>
    [Theory]
    [InlineData(HttpStatusCode.BadRequest, true)]
    [InlineData(HttpStatusCode.Forbidden, false)]
    [InlineData(HttpStatusCode.TooManyRequests, false)]
    [InlineData(HttpStatusCode.InternalServerError, false)]
    public async Task Send_PermanentlyRejected_IsRemovedAfterSeveralFailuresInARow(HttpStatusCode code, bool removed)
    {
        var endpoint = "https://fcm.googleapis.com/" + Guid.NewGuid();
        await AddSubAsync(1, endpoint);
        await Svc().SetEnabledCategoriesAsync(1, ["courses"], false);
        _sender.Failures[endpoint] = code;
        for (var i = 0; i < PushNotificationService.MaxRejections - 1; i++) await Svc().SendToUserAsync(1, "course_shared", null, null);
        _sender.Failures.Remove(endpoint);
        await Svc().SendToUserAsync(1, "course_shared", null, null);   // Erfolg: die Zählung beginnt von vorn
        _sender.Failures[endpoint] = code;
        for (var i = 0; i < PushNotificationService.MaxRejections - 1; i++) await Svc().SendToUserAsync(1, "course_shared", null, null);
        Assert.Equal(1, await _db.UserPushSubscriptions.CountAsync());

        await Svc().SendToUserAsync(1, "course_shared", null, null);
        Assert.Equal(removed ? 0 : 1, await _db.UserPushSubscriptions.CountAsync());
    }
}
