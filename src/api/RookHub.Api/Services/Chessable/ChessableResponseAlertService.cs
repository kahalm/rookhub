using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs;
using Serilog.Context;
using RookHub.Api.Services.Social;
using RookHub.Api.DTOs.Chessable;

namespace RookHub.Api.Services.Chessable;

/// <summary>
/// Meldungen von RepCheck über eine UNERWARTETE Chessable-Antwort beim „Kurs holen“. RepCheck (ab 1.60.0) stoppt
/// dann den Abruf und bittet den Nutzer, vor einem erneuten Versuch Bescheid zu geben. Jede Meldung geht als Warnung
/// ins Log (Suchbegriff <c>ChessableUnexpectedResponse</c>, Tags <c>chessable,extension,crawl</c>) und wird
/// regelmäßig durchgesehen (TODO.md, „Periodisch“): erst am Wortlaut ist zu erkennen, ob Chessable gegen das
/// automatische Holen vorgeht oder bloß eine Antwort anders aussieht als erwartet.
///
/// <para>JEDE Meldung legt zusätzlich eine Admin-Nachricht im Thread des Nutzers an (seit 0.695.1, gewünscht 07.10.2026:
/// „damit ich das zeitnah prüfe“ — vorher nur bei einer Sperre, alles andere stand allein im Log und wurde erst beim
/// periodischen Durchsehen gefunden). Derselbe Kanal wie „falsches Turnier melden“, mit Glocke bei allen Admins und
/// einem Rückweg zum Nutzer. Gegen Fluten: eine Sperre höchstens einmal je Nutzer in <see cref="BanMessageCooldown"/>,
/// eine sonstige unerwartete Antwort höchstens einmal je Nutzer UND Kurs in <see cref="UnexpectedMessageCooldown"/> —
/// wer nach der Warnung trotzdem erneut holt, soll den Kanal nicht füllen. Anlass der Sperr-Regel: zu 31 Linien lieferte
/// Chessable am 30.06.2026 nur <c>{"error":{"message":"User is banned or deleted"}}</c>, aufgefallen erst im September.</para>
/// </summary>
public class ChessableResponseAlertService
{
    /// <summary>Erste Zeile jeder automatischen Sperr-Nachricht — daran erkennt die Sperrfrist die eigenen.</summary>
    public const string BanMessagePrefix = "[RepCheck] Chessable-Sperre gemeldet";

    public static readonly TimeSpan BanMessageCooldown = TimeSpan.FromHours(24);

    /// <summary>Erste Zeile jeder automatischen Nachricht zu einer unerwarteten Antwort, die nicht nach Sperre aussieht.</summary>
    public const string UnexpectedMessagePrefix = "[RepCheck] Unerwartete Chessable-Antwort";

    public static readonly TimeSpan UnexpectedMessageCooldown = TimeSpan.FromHours(1);

    /// <summary>So viel vom Antwort-Ausschnitt steht in der Admin-Nachricht (das Log bekommt ihn ganz).</summary>
    public const int MessageSnippetChars = 600;

    // Dieselbe Wortliste prüft RepCheck (extension/lib/chessable-crawl.js, looksBanned) für den Hinweis im Browser.
    // Nur gemeinsam ändern — sonst sagt der Browser „Admins benachrichtigt“, und hier kommt nichts an.
    private static readonly Regex BanPattern = new(@"\b(banned|suspended|blocked|deleted)\b",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, TimeSpan.FromMilliseconds(250));

    private readonly AppDbContext _db;
    private readonly AdminMessageService _messages;
    private readonly ILogger<ChessableResponseAlertService> _logger;

    public ChessableResponseAlertService(AppDbContext db, AdminMessageService messages,
        ILogger<ChessableResponseAlertService> logger)
    {
        _db = db;
        _messages = messages;
        _logger = logger;
    }

    /// <summary>
    /// Sieht die Antwort nach einer Sperre aus? Mit Fehlermeldung zählt allein sie — Kursinhalte dürfen das Wort
    /// „deleted“ enthalten. Ohne Fehlermeldung nur ein Ausschnitt, der KEIN JSON ist (eine Sperrseite wie
    /// „Sorry, you have been blocked“). Dieselbe Regel wie in RepCheck.
    /// </summary>
    public static bool LooksBanned(string? message, string? snippet)
    {
        if (!string.IsNullOrWhiteSpace(message)) return Matches(message);
        var s = (snippet ?? "").TrimStart();
        return s.Length > 0 && s[0] != '{' && s[0] != '[' && Matches(s);
    }

    private static bool Matches(string text)
    {
        try { return BanPattern.IsMatch(text); }
        catch (RegexMatchTimeoutException) { return false; }
    }

    public async Task<ChessableUnexpectedResponseResultDto> ReportAsync(
        int userId, ChessableUnexpectedResponseInputDto dto, CancellationToken ct = default)
    {
        var banned = LooksBanned(dto.Message, dto.Snippet);

        using (LogContext.PushProperty("LogTags", "chessable,extension,crawl"))
            _logger.LogWarning(
                "ChessableUnexpectedResponse: user {UserId}, bid {Bid}, {Endpoint} lid {Lid} oid {Oid}, HTTP {Status}, " +
                "reason {Reason}, banned {Banned}, RepCheck {ExtensionVersion}: {ChessableMessage} | {Snippet}",
                userId, dto.Bid, dto.Endpoint, dto.Lid, dto.Oid, dto.Status, dto.Reason, banned,
                dto.ExtensionVersion, dto.Message, dto.Snippet);

        if (!banned)
        {
            // Je Nutzer UND Kurs entprellt: derselbe Kurs, gleich wieder versucht, ist eine Nachricht; ein anderer Kurs
            // ist ein neuer Fall. Die bid steht als „(bid N)“ in der Nachricht (BuildMessage).
            var seit = DateTime.UtcNow - UnexpectedMessageCooldown;
            var marke = $"(bid {dto.Bid})";
            var schonGemeldet = await _db.AdminMessages.AnyAsync(m => m.UserId == userId && !m.FromAdmin
                && m.CreatedAt >= seit && m.Body.StartsWith(UnexpectedMessagePrefix) && m.Body.Contains(marke), ct);
            if (!schonGemeldet)
                await _messages.SendFromUserAsync(userId, BuildMessage(dto, banned: false));
            return new ChessableUnexpectedResponseResultDto(false, true);
        }

        var since = DateTime.UtcNow - BanMessageCooldown;
        var alreadySent = await _db.AdminMessages.AnyAsync(m => m.UserId == userId && !m.FromAdmin
            && m.CreatedAt >= since && m.Body.StartsWith(BanMessagePrefix), ct);
        if (!alreadySent)
            await _messages.SendFromUserAsync(userId, BuildBanMessage(dto));
        return new ChessableUnexpectedResponseResultDto(true, true);
    }

    /// <summary>Erste Zeile jeder automatischen Nachricht zu einem vom Pausier-Schutz angehaltenen Video-Abruf (RepCheck ≥ 1.88.6).</summary>
    public const string VideoBlockedMessagePrefix = "[RepCheck] Video-Abruf pausiert";

    /// <summary>
    /// „Videos sichern“ (RepCheck ≥ 1.88.6): die Erweiterung hat beim Abruf von der Anbieter-Seite (Vimeo-Config/Playlist/Segment
    /// bzw. Kursdaten von chessly/chessable) eine unerwartete Antwort bekommen und angehalten bzw. das Video aufgegeben. Jede
    /// Meldung geht als Warnung ins Log (&lt;c&gt;VideoProviderUnexpectedResponse&lt;/c&gt;, Tags &lt;c&gt;extension,video,&lt;source&gt;&lt;/c&gt;); eine
    /// harte (&lt;c&gt;blocked&lt;/c&gt;: 401/403/429, HTML, Prüfseite, Login) zusätzlich als Admin-Nachricht, höchstens einmal je Nutzer in
    /// &lt;see cref="BanMessageCooldown"/&gt;. RepCheck drosselt selbst (eine Meldung je Video/Kurs und Fehlerart).
    /// </summary>
    public async Task<ChessableUnexpectedResponseResultDto> ReportVideoAsync(
        int userId, DTOs.UserVideos.VideoUnexpectedResponseInputDto dto, CancellationToken ct = default)
    {
        using (LogContext.PushProperty("LogTags", "extension,video," + dto.Source))
            _logger.LogWarning(
                "VideoProviderUnexpectedResponse: user {UserId}, {Source} {Endpoint} vimeo {VimeoId} course {CourseId}, {Host} {Url}, " +
                "HTTP {Status}, reason {Reason}, content-type {ContentType}, blocked {Blocked}, RepCheck {ExtensionVersion} ({Browser}) | {Snippet}",
                userId, dto.Source, dto.Endpoint, dto.VimeoId, dto.CourseId, dto.Host, dto.Url, dto.Status, dto.Reason, dto.ContentType,
                dto.Blocked, dto.ExtensionVersion, dto.Browser, dto.Snippet);

        if (!dto.Blocked) return new ChessableUnexpectedResponseResultDto(false, false);
        var since = DateTime.UtcNow - BanMessageCooldown;
        var alreadySent = await _db.AdminMessages.AnyAsync(m => m.UserId == userId && !m.FromAdmin
            && m.CreatedAt >= since && m.Body.StartsWith(VideoBlockedMessagePrefix), ct);
        if (!alreadySent)
            await _messages.SendFromUserAsync(userId, BuildVideoMessage(dto));
        return new ChessableUnexpectedResponseResultDto(true, true);
    }

    internal static string BuildVideoMessage(DTOs.UserVideos.VideoUnexpectedResponseInputDto dto)
    {
        var lines = new List<string>
        {
            VideoBlockedMessagePrefix,
            "RepCheck hat beim „Videos sichern“ eine Antwort der Anbieter-Seite bekommen, die nach Sperre, Drosselung oder Prüfseite "
                + "aussieht, und die Warteschlange angehalten (Fortsetzen nur von Hand).",
            "",
            $"Quelle: {dto.Source}, Abruf {dto.Endpoint}" + (string.IsNullOrWhiteSpace(dto.VimeoId) ? "" : $", Vimeo {dto.VimeoId}")
                + (string.IsNullOrWhiteSpace(dto.CourseId) ? "" : $", Kurs {dto.CourseId}"),
            $"Host: {dto.Host ?? "?"}, HTTP {dto.Status?.ToString() ?? "?"}, Grund {dto.Reason ?? "?"}"
                + (string.IsNullOrWhiteSpace(dto.ContentType) ? "" : $", {dto.ContentType}"),
        };
        if (!string.IsNullOrWhiteSpace(dto.Snippet))
            lines.Add("Antwort (Ausschnitt): " + (dto.Snippet.Length > MessageSnippetChars ? dto.Snippet[..MessageSnippetChars] + " …" : dto.Snippet));
        lines.Add($"RepCheck {dto.ExtensionVersion ?? "?"} ({dto.Browser ?? "?"}), {DateTime.UtcNow:yyyy-MM-dd HH:mm} UTC");
        return string.Join("\n", lines);
    }

    /// <summary>Erste Zeile jeder automatischen Sperr-Nachricht zu einer anderen Lernseite (chess.com-Kurse).</summary>
    public const string ExternalBanMessagePrefix = "[RepCheck] Sperre bei Kurs-Seite gemeldet";

    /// <summary>Erste Zeile jeder sonstigen automatischen Nachricht zu einer anderen Lernseite.</summary>
    public const string ExternalUnexpectedMessagePrefix = "[RepCheck] Unerwartete Antwort einer Kurs-Seite";

    /// <summary>
    /// Wie &lt;see cref="ReportAsync"/&gt;, aber für „Kurs holen" auf einer anderen Lernseite (RepCheck ≥ 1.77.0, bisher chess.com-Kurse,
    /// Quelle &lt;c&gt;chesscom&lt;/c&gt;): Warnung im Log (&lt;c&gt;ExternalCourseUnexpectedResponse&lt;/c&gt;) und Admin-Nachricht — eine Sperre
    /// (dieselbe Wortliste, dazu eine Cloudflare-Prüfseite: Grund &lt;c&gt;challenge&lt;/c&gt;) höchstens einmal je Nutzer in
    /// &lt;see cref="BanMessageCooldown"/&gt;, sonst höchstens einmal je Nutzer und Kurs in &lt;see cref="UnexpectedMessageCooldown"/&gt;.
    /// Quelle und Kurs-Id prüft der Controller.
    /// </summary>
    public async Task<ChessableUnexpectedResponseResultDto> ReportExternalAsync(
        int userId, DTOs.Repertoires.ExternalCourseUnexpectedResponseInputDto dto, CancellationToken ct = default)
    {
        var banned = LooksBanned(dto.Message, dto.Snippet) || string.Equals(dto.Reason, "challenge", StringComparison.Ordinal);

        using (LogContext.PushProperty("LogTags", "extension,crawl," + dto.Source))
            _logger.LogWarning(
                "ExternalCourseUnexpectedResponse: user {UserId}, {Source} course {CourseId}, {Endpoint} variation {VariationId}, " +
                "HTTP {Status}, reason {Reason}, banned {Banned}, RepCheck {ExtensionVersion}: {SourceMessage} | {Snippet}",
                userId, dto.Source, dto.CourseId, dto.Endpoint, dto.VariationId, dto.Status, dto.Reason, banned,
                dto.ExtensionVersion, dto.Message, dto.Snippet);

        if (!banned)
        {
            var seit = DateTime.UtcNow - UnexpectedMessageCooldown;
            var marke = ExternalMarker(dto.Source, dto.CourseId);
            var schonGemeldet = await _db.AdminMessages.AnyAsync(m => m.UserId == userId && !m.FromAdmin
                && m.CreatedAt >= seit && m.Body.StartsWith(ExternalUnexpectedMessagePrefix) && m.Body.Contains(marke), ct);
            if (!schonGemeldet)
                await _messages.SendFromUserAsync(userId, BuildExternalMessage(dto, banned: false));
            return new ChessableUnexpectedResponseResultDto(false, true);
        }

        var since = DateTime.UtcNow - BanMessageCooldown;
        var alreadySent = await _db.AdminMessages.AnyAsync(m => m.UserId == userId && !m.FromAdmin
            && m.CreatedAt >= since && m.Body.StartsWith(ExternalBanMessagePrefix), ct);
        if (!alreadySent)
            await _messages.SendFromUserAsync(userId, BuildExternalMessage(dto, banned: true));
        return new ChessableUnexpectedResponseResultDto(true, true);
    }

    /// <summary>Feste Kurs-Kennung einer Meldung OHNE Kurs (RepCheck <c>chessly2-activity.js</c>, <c>OHNE_KURS</c>): Verzeichnis
    /// bzw. Zugang der Quellseite.</summary>
    internal const string ExternalNoCourse = "catalog";

    /// <summary>Kennung der Meldung in der Admin-Nachricht — daran erkennt die Sperrfrist die eigenen.</summary>
    private static string ExternalMarker(string source, string courseId) =>
        courseId == ExternalNoCourse ? $"({source}:{courseId})" : $"(Kurs {source}:{courseId})";

    /// <summary>Adresse des Kurses auf der Quellseite (für die Admin-Nachricht).</summary>
    internal static string ExternalCourseUrl(string source, string courseId) => source switch
    {
        "chesscom" => $"https://www.chess.com/courses/learn/{courseId}",
        "chessiverse" => $"https://chessiverse.com/courses/{courseId}",
        "chessly" => $"https://old.chessly.com/dashboard/courses/{courseId}",
        _ => courseId,
    };

    internal static string BuildExternalMessage(DTOs.Repertoires.ExternalCourseUnexpectedResponseInputDto dto, bool banned)
    {
        var course = string.IsNullOrWhiteSpace(dto.CourseName) ? "?" : dto.CourseName.Trim();
        var lines = new List<string>
        {
            banned ? ExternalBanMessagePrefix : ExternalUnexpectedMessagePrefix,
            banned
                ? "RepCheck hat beim „Kurs holen“ eine Antwort bekommen, die nach einer Sperre oder Prüfseite aussieht, und den Abruf gestoppt."
                : "RepCheck hat beim „Kurs holen“ eine Antwort bekommen, die nicht die erwartete Form hat, und den Abruf "
                  + "gestoppt. Bitte prüfen, ob dahinter eine Anti-Crawling-Maßnahme steckt; der Nutzer wartet auf das Okay.",
            "",
            dto.CourseId == ExternalNoCourse
                ? $"Bereich: Kursverzeichnis oder Zugang, kein einzelner Kurs {ExternalMarker(dto.Source, dto.CourseId)}"
                : $"Kurs: {course} {ExternalMarker(dto.Source, dto.CourseId)} — {ExternalCourseUrl(dto.Source, dto.CourseId)}",
            $"Abruf: {dto.Endpoint}" + (dto.VariationId != null ? $" Variante {dto.VariationId}" : "")
                + $", HTTP {dto.Status?.ToString() ?? "?"}" + (string.IsNullOrWhiteSpace(dto.Reason) ? "" : $", Grund {dto.Reason}"),
        };
        if (!string.IsNullOrWhiteSpace(dto.Message))
            lines.Add($"Antwort meldet: „{dto.Message.Trim()}“");
        if (!string.IsNullOrWhiteSpace(dto.Snippet))
            lines.Add("Antwort (Ausschnitt): " + (dto.Snippet.Length > MessageSnippetChars
                ? dto.Snippet[..MessageSnippetChars] + " …"
                : dto.Snippet));
        lines.Add($"RepCheck {dto.ExtensionVersion ?? "?"}, {DateTime.UtcNow:yyyy-MM-dd HH:mm} UTC");
        return string.Join("\n", lines);
    }

    /// <summary>Erste Zeile jeder automatischen Nachricht zu einem abgebrochenen „Kurs holen“ (Fehler ohne Chessable-Anteil).</summary>
    public const string CrawlErrorMessagePrefix = "[RepCheck] Kurs holen abgebrochen";

    /// <summary>
    /// „Kurs holen“ ist mit einem Fehler abgebrochen, der keine unerwartete Chessable-Antwort war (RepCheck ≥ 1.73.0):
    /// Warnung im Log (<c>ChessableCrawlError</c>) und Admin-Nachricht, je Nutzer UND Kurs höchstens eine in
    /// <see cref="UnexpectedMessageCooldown"/>. Anlass 07.10.2026: in Firefox scheiterte jeder Versand an RookHub,
    /// der Nutzer sah „RepCheck was updated or reloaded“, und auf dem Server stand davon nichts.
    /// </summary>
    public async Task<ChessableCrawlErrorResultDto> ReportCrawlErrorAsync(int userId, ChessableCrawlErrorInputDto dto,
        CancellationToken ct = default)
    {
        using (LogContext.PushProperty("LogTags", "chessable,extension,crawl"))
            _logger.LogWarning(
                "ChessableCrawlError: user {UserId}, bid {Bid}, target {Target}, phase {Phase}, lines {LinesFetched} geholt / " +
                "{LinesSent} gesendet, RepCheck {ExtensionVersion}, {Browser}: {ErrorMessage}",
                userId, dto.Bid, dto.Target, dto.Phase, dto.LinesFetched, dto.LinesSent, dto.ExtensionVersion, dto.Browser,
                dto.Message);

        var seit = DateTime.UtcNow - UnexpectedMessageCooldown;
        var marke = $"(bid {dto.Bid})";
        var schonGemeldet = await _db.AdminMessages.AnyAsync(m => m.UserId == userId && !m.FromAdmin
            && m.CreatedAt >= seit && m.Body.StartsWith(CrawlErrorMessagePrefix) && m.Body.Contains(marke), ct);
        if (!schonGemeldet)
            await _messages.SendFromUserAsync(userId, BuildCrawlErrorMessage(dto));
        return new ChessableCrawlErrorResultDto(true);
    }

    internal static string BuildCrawlErrorMessage(ChessableCrawlErrorInputDto dto)
    {
        var course = string.IsNullOrWhiteSpace(dto.CourseName) ? "?" : dto.CourseName.Trim();
        var lines = new List<string>
        {
            CrawlErrorMessagePrefix,
            "„Kurs holen“ in RepCheck ist mit einem Fehler abgebrochen (keine unerwartete Chessable-Antwort, sondern ein Fehler "
                + "in der Erweiterung oder beim Senden an RookHub).",
            "",
            $"Kurs: {course} (bid {dto.Bid}) — https://www.chessable.com/course/{dto.Bid}/",
            $"Ziel: {dto.Target ?? "?"}, Phase: {dto.Phase ?? "?"}, Linien: {dto.LinesFetched?.ToString() ?? "?"} geholt / "
                + $"{dto.LinesSent?.ToString() ?? "?"} gesendet",
            $"Fehler: „{dto.Message.Trim()}“",
            $"RepCheck {dto.ExtensionVersion ?? "?"}, {dto.Browser ?? "Browser ?"}, {DateTime.UtcNow:yyyy-MM-dd HH:mm} UTC",
        };
        return string.Join("\n", lines);
    }

    internal static string BuildBanMessage(ChessableUnexpectedResponseInputDto dto) => BuildMessage(dto, banned: true);

    internal static string BuildMessage(ChessableUnexpectedResponseInputDto dto, bool banned)
    {
        var where = dto.Oid != null ? $" oid {dto.Oid}" : dto.Lid != null ? $" lid {dto.Lid}" : "";
        var course = string.IsNullOrWhiteSpace(dto.CourseName) ? "?" : dto.CourseName.Trim();
        var lines = new List<string>
        {
            banned ? BanMessagePrefix : UnexpectedMessagePrefix,
            banned
                ? "RepCheck hat beim „Kurs holen“ eine Antwort bekommen, die nach einer Sperre aussieht, und den Abruf gestoppt."
                : "RepCheck hat beim „Kurs holen“ eine Antwort bekommen, die nicht die erwartete Form hat, und den Abruf "
                  + "gestoppt. Bitte prüfen, ob dahinter eine Anti-Crawling-Maßnahme steckt; der Nutzer wartet auf das Okay.",
            "",
            $"Kurs: {course} (bid {dto.Bid}) — https://www.chessable.com/course/{dto.Bid}/",
            $"Abruf: {dto.Endpoint}{where}, HTTP {dto.Status?.ToString() ?? "?"}"
                + (string.IsNullOrWhiteSpace(dto.Reason) ? "" : $", Grund {dto.Reason}"),
        };
        if (!string.IsNullOrWhiteSpace(dto.Message))
            lines.Add($"Chessable: „{dto.Message.Trim()}“");
        // Ohne Sperr-Meldung zählt der Wortlaut der Antwort — er steht deshalb auch neben einer Fehlermeldung da.
        if (!string.IsNullOrWhiteSpace(dto.Snippet) && (string.IsNullOrWhiteSpace(dto.Message) || !banned))
            lines.Add("Antwort (Ausschnitt): " + (dto.Snippet.Length > MessageSnippetChars
                ? dto.Snippet[..MessageSnippetChars] + " …"
                : dto.Snippet));
        lines.Add($"RepCheck {dto.ExtensionVersion ?? "?"}, {DateTime.UtcNow:yyyy-MM-dd HH:mm} UTC");
        return string.Join("\n", lines);
    }
}
