using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace RookHub.Api.Logging;

/// <summary>
/// Kürzt Freigabe-Schlüssel in Adressen fürs Protokoll: aus <c>/api/games/shared/{token}/evals</c> wird
/// <c>/api/games/shared/~1a2b3c4d/evals</c>. Das Kennzeichen ist ein kurzer Hash — derselbe Link bleibt zählbar, Anfang und Form des
/// Pfads bleiben für Auswertungen (log-watcher, Kibana) stehen. Nach Pfadmustern statt nach Routenwerten, damit es auch für
/// Meldungen VOR dem Routing gilt (Anmeldung, Drossel) und für Adressen der Oberfläche (ClientLog). Dieselben Muster stehen für
/// das Zugriffsprotokoll in <c>src/frontend/nginx.conf</c>. Ein neuer Endpunkt mit <c>{token}</c> im Pfad gehört an beide Stellen
/// (<c>SecretPathMaskTests</c>, <c>DeploymentConfigTests</c>).
/// </summary>
public static partial class SecretPathMask
{
    private const string Api = "/api/(?:training-videos/shared|analysis-rooms|presentations/screens|scoresheets/share|repertoires/shared-line"
        + "|league/(?:s|share|s-game|s-club-game|club/batches|club/admin/shares)"
        + "|league/s/[^/?#\\s]+/club/(?:drafts|scans|batches)"
        + "|live-boards/(?:views|engine-shares)"
        + "|(?:worksheets|games|reconstructions|game-analyses|year-review)/(?:shared|anon)"
        + "|ebooks/[0-9]+/(?:translations/[^/?#\\s]+/)?epub"
        + "|og/img/[^/?#\\s]+)";

    private const string Pages = "/(?:s|g|ga|cg|l|r|w|tl|year|partie|live|analysis/room|s/[^/?#\\s]+/formular)";

    // Ein Pfad beginnt am Textanfang oder nach einem Trenner (freier Text im ClientLog), wahlweise mit Adresse davor.
    private const string Segment = "(?<=(?<![^\\s\"'(=,;])(?:https?://[^/\\s]+)?(?:(?:" + Api + "|" + Pages + ")/|/puzzles/book/[0-9]+-))"
        + "(?!(?:mine|lookup|~[0-9a-f]{8})(?:[/?#\\s]|$))[^/?#\\s\"']+";

    // Rücksprungziele (returnUrl, from, game) tragen eine ganze Adresse, meist mit kodierten Schrägstrichen: sie werden als Ganzes gekürzt.
    private const string Query = "(?<=[?&](?:(?:t|token|share|scanKey)=|(?:returnUrl|from|game)=(?:/|%2F)))(?!~[0-9a-f]{8}(?:[&#\\s]|$))[^&#\\s\"']+";

    [GeneratedRegex(Segment + "|" + Query, RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex Secrets();

    public static string Mask(string text) => Secrets().Replace(text, m => Marker(m.Value));

    private static string Marker(string secret) =>
        "~" + Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(secret)).AsSpan(0, 4));
}
