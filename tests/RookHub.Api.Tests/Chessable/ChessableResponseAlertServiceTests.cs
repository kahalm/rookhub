using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using RookHub.Api.Data;
using RookHub.Api.DTOs;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Chessable;
using RookHub.Api.Services.Social;
using RookHub.Api.DTOs.Chessable;

namespace RookHub.Api.Tests.Chessable;

/// <summary>Unerwartete Chessable-Antworten aus RepCheck: Log immer, Admin-Nachricht IMMER — Sperre 1× je Nutzer in 24 h,
/// sonst 1× je Nutzer und Kurs in 1 h.</summary>
public class ChessableResponseAlertServiceTests : IDisposable
{
    private readonly AppDbContext _db;
    private readonly CapturingLogger<ChessableResponseAlertService> _log = new();
    private readonly ChessableResponseAlertService _service;

    public ChessableResponseAlertServiceTests()
    {
        var options = new DbContextOptionsBuilder<AppDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options;
        _db = new AppDbContext(options);
        _service = new ChessableResponseAlertService(_db, new AdminMessageService(_db, new NotificationService(_db)), _log);
        _db.AppUsers.Add(new AppUser { Id = 1, Username = "admin", PasswordHash = "x", IsAdmin = true });
        _db.AppUsers.Add(new AppUser { Id = 7, Username = "felix", PasswordHash = "x" });
        _db.SaveChanges();
    }

    public void Dispose() => _db.Dispose();

    private static ChessableUnexpectedResponseInputDto Report(string? message = null, string? snippet = null,
        int status = 200, string reason = "error") => new()
    {
        Bid = "104929",
        CourseName = "The Dynamic 1.Nc3 - A Unique Repertoire",
        Endpoint = "getGame",
        Oid = "17672584",
        Status = status,
        Reason = reason,
        Message = message,
        Snippet = snippet,
        ExtensionVersion = "1.60.0",
    };

    [Theory]
    [InlineData("User is banned or deleted", null, true)]
    [InlineData("Account suspended", null, true)]
    [InlineData("Course not found", null, false)]
    [InlineData(null, "<html><title>Attention Required! | Cloudflare</title>Sorry, you have been blocked</html>", true)]
    [InlineData(null, "{\"list\":{\"name\":\"Deleted lines\"}}", false)]   // JSON ohne Fehlermeldung: Kursinhalt
    [InlineData(null, "<p>blockedMoves</p>", false)]                         // nur ganze Wörter
    [InlineData(null, "", false)]
    [InlineData("Course not found", "Sorry, you have been blocked", false)] // mit Fehlermeldung zählt nur sie
    [InlineData("   ", "Your account was suspended", true)]
    public void LooksBanned_FollowsTheRepCheckRule(string? message, string? snippet, bool expected)
        => Assert.Equal(expected, ChessableResponseAlertService.LooksBanned(message, snippet));

    // Gewünscht 07.10.2026: JEDE unerwartete Antwort soll den Admins gemeldet werden, nicht nur eine Sperre.
    [Fact]
    public async Task Report_NotBanned_LogsWarning_AndSendsAdminMessageWithTheResponse()
    {
        var res = await _service.ReportAsync(7, Report(snippet: "{\"foo\":1}", reason: "shape"));

        Assert.False(res.Banned);
        Assert.True(res.AdminNotified);
        var msg = Assert.Single(_db.AdminMessages);
        Assert.Equal(7, msg.UserId);
        Assert.StartsWith(ChessableResponseAlertService.UnexpectedMessagePrefix, msg.Body);
        Assert.Contains("(bid 104929)", msg.Body);
        Assert.Contains("getGame oid 17672584, HTTP 200, Grund shape", msg.Body);
        Assert.Contains("Antwort (Ausschnitt): {\"foo\":1}", msg.Body);
        Assert.Contains(_db.Notifications, n => n.UserId == 1);   // Glocke beim Admin
        var entry = Assert.Single(_log.Events);
        Assert.Equal(LogLevel.Warning, entry.Level);
        Assert.StartsWith("ChessableUnexpectedResponse", entry.Message);
    }

    [Fact]
    public async Task Report_NotBanned_SameCourseTwiceWithinAnHour_OneMessage_OtherCourseIsANewCase()
    {
        await _service.ReportAsync(7, Report(snippet: "{}", reason: "shape"));
        await _service.ReportAsync(7, Report(snippet: "{}", reason: "shape"));
        Assert.Single(_db.AdminMessages);
        Assert.Equal(2, _log.Events.Count);

        var anderer = Report(snippet: "{}", reason: "shape");
        anderer.Bid = "27821";
        await _service.ReportAsync(7, anderer);
        Assert.Equal(2, _db.AdminMessages.Count());

        var erste = _db.AdminMessages.OrderBy(m => m.Id).First();
        erste.CreatedAt = DateTime.UtcNow - ChessableResponseAlertService.UnexpectedMessageCooldown - TimeSpan.FromMinutes(1);
        await _db.SaveChangesAsync();
        await _service.ReportAsync(7, Report(snippet: "{}", reason: "shape"));
        Assert.Equal(3, _db.AdminMessages.Count());
    }

    [Fact]
    public async Task Report_Banned_SendsAdminMessage_InTheUsersThread()
    {
        var res = await _service.ReportAsync(7, Report("User is banned or deleted"));

        Assert.True(res.Banned);
        Assert.True(res.AdminNotified);
        var msg = Assert.Single(_db.AdminMessages);
        Assert.Equal(7, msg.UserId);
        Assert.False(msg.FromAdmin);
        Assert.StartsWith(ChessableResponseAlertService.BanMessagePrefix, msg.Body);
        Assert.Contains("bid 104929", msg.Body);
        Assert.Contains("getGame oid 17672584, HTTP 200", msg.Body);
        Assert.Contains("„User is banned or deleted“", msg.Body);
        Assert.Contains("RepCheck 1.60.0", msg.Body);
        Assert.Contains(_db.Notifications, n => n.UserId == 1);   // Glocke beim Admin
    }

    [Fact]
    public async Task Report_BannedTwiceWithinCooldown_OnlyOneAdminMessage_ButBothLogged()
    {
        await _service.ReportAsync(7, Report("User is banned or deleted"));
        var second = await _service.ReportAsync(7, Report("User is banned or deleted"));

        Assert.True(second.AdminNotified);
        Assert.Single(_db.AdminMessages);
        Assert.Equal(2, _log.Events.Count);
    }

    [Fact]
    public async Task Report_BannedAfterCooldown_SendsAgain()
    {
        await _service.ReportAsync(7, Report("User is banned or deleted"));
        var first = _db.AdminMessages.Single();
        first.CreatedAt = DateTime.UtcNow - ChessableResponseAlertService.BanMessageCooldown - TimeSpan.FromMinutes(1);
        await _db.SaveChangesAsync();

        await _service.ReportAsync(7, Report("User is banned or deleted"));

        Assert.Equal(2, _db.AdminMessages.Count());
    }

    [Fact]
    public async Task Report_OrdinaryUserMessageInThread_DoesNotSuppressTheBanMessage()
    {
        await new AdminMessageService(_db, new NotificationService(_db)).SendFromUserAsync(7, "Frage zum Import");

        await _service.ReportAsync(7, Report("User is banned or deleted"));

        Assert.Equal(2, _db.AdminMessages.Count());
    }

    /// <summary>Hat der Admin den Thread gelesen, seine Glocke aber nicht weggeklickt, darf die alte Glocke den
    /// Sperrhinweis nicht verschlucken (Entprellung nur innerhalb einer ungelesenen Serie, F5-001).</summary>
    [Fact]
    public async Task Report_AfterAdminReadTheThread_RingsDespiteOldUnseenBell()
    {
        var messages = new AdminMessageService(_db, new NotificationService(_db));
        await messages.SendFromUserAsync(7, "Frage zum Import");
        await messages.MarkSeenByAdminAsync(7);

        await _service.ReportAsync(7, Report("User is banned or deleted"));

        Assert.Equal(2, _db.Notifications.Count(n => n.UserId == 1 && n.Type == NotificationType.UserMessageReceived));
    }

    [Fact]
    public async Task Report_BlockPageWithoutMessage_QuotesTheSnippet()
    {
        var res = await _service.ReportAsync(7, Report(snippet: "Sorry, you have been blocked", status: 403, reason: "http"));

        Assert.True(res.Banned);
        var body = _db.AdminMessages.Single().Body;
        Assert.Contains("HTTP 403", body);
        Assert.Contains("Antwort (Ausschnitt): Sorry, you have been blocked", body);
    }

    [Fact]
    public void BuildBanMessage_ShortensLongSnippets()
    {
        var body = ChessableResponseAlertService.BuildBanMessage(Report(snippet: "blocked " + new string('x', 1500)));

        Assert.Contains(" …", body);
        Assert.True(body.Length < ChessableResponseAlertService.MessageSnippetChars + 500);
    }

    // ----- Abbruch ohne Chessable-Anteil (RepCheck ≥ 1.73.0, gewünscht 07.10.2026) -----

    private static ChessableCrawlErrorInputDto CrawlError(string bid = "27821") => new()
    {
        Bid = bid, CourseName = "Chess Tactics from Scratch", Target = "book", Phase = "sending",
        Message = "RepCheck was updated or reloaded while this page was open", LinesFetched = 41, LinesSent = 0,
        ExtensionVersion = "1.70.0", Browser = "Firefox 143",
    };

    [Fact]
    public async Task CrawlError_LogsAndSendsAdminMessageWithTheDetails()
    {
        var res = await _service.ReportCrawlErrorAsync(7, CrawlError());

        Assert.True(res.AdminNotified);
        var msg = Assert.Single(_db.AdminMessages);
        Assert.StartsWith(ChessableResponseAlertService.CrawlErrorMessagePrefix, msg.Body);
        Assert.Contains("(bid 27821)", msg.Body);
        Assert.Contains("Ziel: book, Phase: sending, Linien: 41 geholt / 0 gesendet", msg.Body);
        Assert.Contains("„RepCheck was updated or reloaded while this page was open“", msg.Body);
        Assert.Contains("RepCheck 1.70.0, Firefox 143", msg.Body);
        Assert.Contains(_db.Notifications, n => n.UserId == 1);
        var entry = Assert.Single(_log.Events);
        Assert.Equal(LogLevel.Warning, entry.Level);
        Assert.StartsWith("ChessableCrawlError", entry.Message);
    }

    [Fact]
    public async Task CrawlError_SameCourseWithinAnHour_OneMessage_ButEveryOneLogged_UnexpectedDoesNotSuppressIt()
    {
        await _service.ReportAsync(7, Report(snippet: "{}", reason: "shape"));   // unerwartete Antwort, eigenes Präfix
        await _service.ReportCrawlErrorAsync(7, CrawlError("104929"));
        await _service.ReportCrawlErrorAsync(7, CrawlError("104929"));

        Assert.Equal(2, _db.AdminMessages.Count());
        Assert.Equal(3, _log.Events.Count);
    }

    // chess.com-Kurse (RepCheck 1.77.0): eigener Weg, gleiche Entprellung.
    private static RookHub.Api.DTOs.Repertoires.ExternalCourseUnexpectedResponseInputDto External(string? message = null,
        string? snippet = null, int status = 200, string reason = "shape", string course = "stop-suffering-against-1-d4-360906") => new()
    {
        Source = "chesscom",
        CourseId = course,
        CourseName = "Stop Suffering Against 1.d4",
        Endpoint = "GetCourseTrainingForLearning",
        VariationId = "ca7ecdc5-b6e0-447c-8b3c-252a67af295c",
        Status = status,
        Reason = reason,
        Message = message,
        Snippet = snippet,
        ExtensionVersion = "1.77.0",
    };

    [Fact]
    public async Task ReportExternal_NotBanned_SendsMessageOncePerCourseAndHour()
    {
        var r1 = await _service.ReportExternalAsync(7, External(snippet: "{\"foo\":1}"));
        var r2 = await _service.ReportExternalAsync(7, External(snippet: "{\"foo\":2}"));
        var r3 = await _service.ReportExternalAsync(7, External(snippet: "{}", course: "anderer-kurs-1"));

        Assert.False(r1.Banned);
        Assert.True(r2.AdminNotified);
        Assert.Equal(2, _db.AdminMessages.Count());
        var msg = _db.AdminMessages.OrderBy(m => m.Id).First();
        Assert.StartsWith(ChessableResponseAlertService.ExternalUnexpectedMessagePrefix, msg.Body);
        Assert.Contains("(Kurs chesscom:stop-suffering-against-1-d4-360906)", msg.Body);
        Assert.Contains("https://www.chess.com/courses/learn/stop-suffering-against-1-d4-360906", msg.Body);
        Assert.Contains("GetCourseTrainingForLearning Variante ca7ecdc5-b6e0-447c-8b3c-252a67af295c, HTTP 200, Grund shape", msg.Body);
        Assert.All(_log.Events, e => Assert.StartsWith("ExternalCourseUnexpectedResponse", e.Message));
    }

    [Theory]
    [InlineData("Your account is suspended", null, "error")]
    [InlineData(null, "<html>Just a moment...</html>", "challenge")]   // Cloudflare-Prüfseite zählt als Sperre
    public async Task ReportExternal_BannedOrChallenge_SendsBanMessageOncePerDay(string? message, string? snippet, string reason)
    {
        var r1 = await _service.ReportExternalAsync(7, External(message, snippet, 403, reason));
        var r2 = await _service.ReportExternalAsync(7, External(message, snippet, 403, reason, "anderer-kurs-1"));

        Assert.True(r1.Banned);
        Assert.True(r2.Banned);
        var msg = Assert.Single(_db.AdminMessages);
        Assert.StartsWith(ChessableResponseAlertService.ExternalBanMessagePrefix, msg.Body);
    }

    /// <summary>Verzeichnis und Zugang gehören zu keinem Kurs: der Bereich steht als Text da, ohne Kurs und ohne Adresse.</summary>
    [Fact]
    public async Task ReportExternal_CatalogWithoutCourse_NamesTheAreaWithoutLink()
    {
        var dto = External(snippet: "{}", course: ChessableResponseAlertService.ExternalNoCourse);
        dto.Source = "chessly";
        dto.CourseName = null;
        await _service.ReportExternalAsync(7, dto);
        await _service.ReportExternalAsync(7, dto);

        var msg = Assert.Single(_db.AdminMessages);   // entprellt wie ein Kurs
        Assert.Contains("Bereich: Kursverzeichnis oder Zugang, kein einzelner Kurs (chessly:catalog)", msg.Body);
        Assert.DoesNotContain("https://", msg.Body);
        Assert.DoesNotContain("Kurs: ", msg.Body);
    }

    [Theory]
    [InlineData("chessly", "f79c9680-3816-490e-aace-85e7bacea964", "https://old.chessly.com/dashboard/courses/f79c9680-3816-490e-aace-85e7bacea964")]
    [InlineData("chesscom", "kurs-1", "https://www.chess.com/courses/learn/kurs-1")]
    public void ExternalCourseUrl_PerSource(string source, string courseId, string expected)
        => Assert.Equal(expected, ChessableResponseAlertService.ExternalCourseUrl(source, courseId));
}
