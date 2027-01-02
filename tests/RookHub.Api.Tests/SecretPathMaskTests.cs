using System.Reflection;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Routing;
using Microsoft.Extensions.Logging;
using RookHub.Api.Logging;
using RookHub.Api.Startup;
using Serilog;
using Serilog.Core;
using Serilog.Events;
using Serilog.Extensions.Logging;

namespace RookHub.Api.Tests;

/// <summary>
/// Freigabe-Schlüssel im Pfad stehen im Protokoll nur als kurzes Kennzeichen: derselbe Link bleibt zählbar, Anfang und Form des
/// Pfads bleiben für Auswertungen stehen (log-watcher, Kibana).
/// </summary>
public class SecretPathMaskTests
{
    private const string Secret = "geheimABC123xyz";
    private const string Marker = "~[0-9a-f]{8}";

    [Theory]
    [InlineData("/api/games/shared/geheimABC123xyz", "^/api/games/shared/#$")]
    [InlineData("/API/Games/Shared/geheimABC123xyz/evals", "^/API/Games/Shared/#/evals$")]
    [InlineData("/api/games/anon/geheimABC123xyz/summary", "^/api/games/anon/#/summary$")]
    [InlineData("/api/training-videos/shared/geheimABC123xyz/video", "^/api/training-videos/shared/#/video$")]
    [InlineData("/api/analysis-rooms/geheimABC123xyz/stream", "^/api/analysis-rooms/#/stream$")]
    [InlineData("/api/presentations/screens/geheimABC123xyz/stream", "^/api/presentations/screens/#/stream$")]
    [InlineData("/api/league/s/geheimABC123xyz/club/drafts/geheimABC123xyz", "^/api/league/s/#/club/drafts/#$")]
    [InlineData("/api/league/s/geheimABC123xyz/player/1234567/tree", "^/api/league/s/#/player/1234567/tree$")]
    [InlineData("/api/ebooks/12/epub/geheimABC123xyz/OEBPS/epub/kapitel1.xhtml", "^/api/ebooks/12/epub/#/OEBPS/epub/kapitel1.xhtml$")]
    [InlineData("/api/ebooks/12/translations/de/epub/geheimABC123xyz/a.css", "^/api/ebooks/12/translations/de/epub/#/a.css$")]
    [InlineData("/api/og/img/g/geheimABC123xyz.png", "^/api/og/img/g/#$")]
    [InlineData("/s/geheimABC123xyz/formular/geheimABC123xyz", "^/s/#/formular/#$")]
    [InlineData("/analysis/room/geheimABC123xyz", "^/analysis/room/#$")]
    [InlineData("Laden von https://rookhub.example/tl/geheimABC123xyz/drill gescheitert", "^Laden von https://rookhub.example/tl/#/drill gescheitert$")]
    [InlineData("/api/user-videos/7/video?t=geheimABC123xyz&download=1", "^/api/user-videos/7/video\\?t=#&download=1$")]
    [InlineData("/reset-password?token=geheimABC123xyz", "^/reset-password\\?token=#$")]
    [InlineData("/login?returnUrl=%2Fg%2FgeheimABC123xyz", "^/login\\?returnUrl=%2F#$")]
    [InlineData("https://rookhub.example/register?returnUrl=%2Ftl%2FgeheimABC123xyz%2Fdrill&x=1", "^https://rookhub.example/register\\?returnUrl=%2F#&x=1$")]
    [InlineData("/login?returnUrl=/g/geheimABC123xyz?tab=2", "^/login\\?returnUrl=/#$")]
    [InlineData("/analysis?blind=1&game=%2Fg%2FgeheimABC123xyz", "^/analysis\\?blind=1&game=%2F#$")]
    [InlineData("/puzzles/book/42-geheimABC123xyz?single=1", "^/puzzles/book/42-#\\?single=1$")]
    [InlineData("/api/book-puzzles/42/track?share=geheimABC123xyz", "^/api/book-puzzles/42/track\\?share=#$")]
    [InlineData("/login?token=geheimABC123xyz&authRequired=1&returnUrl=%2Fw%2FgeheimABC123xyz", "^/login\\?token=#&authRequired=1&returnUrl=%2F#$")]
    public void Mask_SecretSegment_BecomesAShortMarker(string text, string expected)
    {
        var masked = SecretPathMask.Mask(text);
        Assert.Matches(expected.Replace("#", Marker), masked);
        Assert.Equal(masked, SecretPathMask.Mask(masked));                       // zweimal kürzen ändert nichts mehr
    }

    [Theory]
    [InlineData("/api/auth/login")]
    [InlineData("/health/ready")]
    [InlineData("/api/analysis-rooms/mine")]
    [InlineData("/api/analysis-rooms")]
    [InlineData("/api/presentations/frame")]
    [InlineData("/api/league/club/scans/17/photo")]
    [InlineData("/api/league/club/drafts/17")]
    [InlineData("/api/games/4711/evals")]
    [InlineData("/api/games/shared")]
    [InlineData("/api/ebooks/12/file")]
    [InlineData("/tournaments/1234567/live")]
    [InlineData("/t/1234567")]
    [InlineData("/wp-login.php")]
    [InlineData("/login?returnUrl=%2F")]
    [InlineData("/puzzles/book/42?single=1")]
    [InlineData("/games?game=4711&from=2026-01-01")]
    [InlineData("/")]
    [InlineData("")]
    public void Mask_WithoutASecret_KeepsTheText(string text) => Assert.Equal(text, SecretPathMask.Mask(text));

    [Fact]
    public void Mask_SameLink_SameMarker_OtherLink_OtherMarker()
    {
        string Of(string token) => SecretPathMask.Mask($"/api/games/shared/{token}/evals");
        Assert.Equal(Of("eins"), Of("eins"));
        Assert.NotEqual(Of("eins"), Of("zwei"));
    }

    /// <summary>Jeder Endpunkt mit <c>{token}</c> im Pfad (und die Einlese-Schlüssel <c>{key}</c> der Liga) muss erfasst sein — ein
    /// neuer Teilen-Endpunkt fällt hier auf.</summary>
    [Fact]
    public void Mask_CoversEveryRouteWithASecretSegment()
    {
        var routes = SecretRoutes().Distinct().ToList();
        Assert.True(routes.Count > 40, $"nur {routes.Count} Routen gefunden");
        var open = routes.Where(r => SecretPathMask.Mask(r).Contains(Secret, StringComparison.Ordinal)).ToList();
        Assert.True(open.Count == 0, "Schlüssel bleibt im Protokoll stehen: " + string.Join(", ", open));
    }

    internal static IEnumerable<string> SecretRoutes()
    {
        foreach (var type in typeof(SecretPathMask).Assembly.GetTypes().Where(t => typeof(ControllerBase).IsAssignableFrom(t) && !t.IsAbstract))
        {
            var prefix = type.GetCustomAttribute<RouteAttribute>()?.Template ?? "";
            foreach (var http in type.GetMethods().SelectMany(m => m.GetCustomAttributes<HttpMethodAttribute>()))
            {
                var template = "/" + string.Join('/', new[] { prefix, http.Template }.Where(x => !string.IsNullOrEmpty(x)));
                var secret = template.Contains("{token}") || template.StartsWith("/api/league/") && template.Contains("{key}");
                if (!secret) continue;
                var path = template.Replace("{token}", Secret).Replace("{key}", Secret);
                yield return System.Text.RegularExpressions.Regex.Replace(path, @"\{[^}]*\}", "7");
            }
        }
    }

    private sealed class Sink : ILogEventSink
    {
        public List<LogEvent> Events { get; } = new();
        public void Emit(LogEvent logEvent) => Events.Add(logEvent);
    }

    [Fact]
    public void Logger_MasksTheRequestScope_AndOwnProperties()
    {
        var sink = new Sink();
        using var logger = new LoggerConfiguration().ApplyRookHubLevels().EnrichFromRequest().WriteTo.Sink(sink).CreateLogger();
        // Wie das Anfrage-Protokoll: RequestPath als Eigenschaft des Ereignisses.
        logger.Information("HTTP {RequestMethod} {RequestPath} responded {StatusCode}", "GET", $"/api/games/shared/{Secret}", 200);
        using (var factory = new SerilogLoggerFactory(logger))
        {
            var log = factory.CreateLogger("RookHub.Api.Test");
            // Wie ASP.NET Core: der Pfad hängt als Bereich an JEDER Meldung innerhalb der Anfrage.
            using (log.BeginScope(new Dictionary<string, object> { ["RequestPath"] = $"/api/worksheets/shared/{Secret}" }))
                log.LogWarning("eigene Meldung auf {Path}", $"/api/worksheets/shared/{Secret}");
            log.LogWarning("ClientLog {ClientLogKind}: {ClientLogDetail} (url={ClientLogUrl})", "sw_install_failed", $"bei /g/{Secret}", $"/g/{Secret}");
        }
        Assert.Equal(3, sink.Events.Count);
        Assert.All(sink.Events, e =>
        {
            Assert.DoesNotContain(Secret, e.RenderMessage());
            Assert.All(e.Properties.Values, v => Assert.DoesNotContain(Secret, v.ToString()));
        });
        Assert.StartsWith("\"/api/worksheets/shared/~", sink.Events[1].Properties["RequestPath"].ToString());
    }
}
