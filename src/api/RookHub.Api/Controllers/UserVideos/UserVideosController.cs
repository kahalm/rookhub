using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.UserVideos;
using RookHub.Api.Filters;
using RookHub.Api.Services;
using RookHub.Api.Services.Accounts;
using RookHub.Api.Services.UserVideos;

namespace RookHub.Api.Controllers.UserVideos;

/// <summary>
/// „Meine Videos“ (Video-Archiv, 1.178.0): Videos auflisten, ansehen (mp4 mit Bereichsanfragen), Untertitel, löschen. Eigene und die
/// aus geteilten Kursen und Repertoires (<see cref="UserVideoAccess"/>, je Anfrage geprüft) — auch Admins sehen andere nicht (404).
/// Löschen und Herunterladen nur beim eigenen Video. Video und Untertitel sind
/// <c>[AllowAnonymous]</c> NUR, weil <c>&lt;video&gt;</c>/<c>&lt;track&gt;</c> keinen Header schicken: dann Ausweis <c>?t=</c>.
/// </summary>
[ApiController]
[Route("api/user-videos")]
[Authorize]
[RequireUserVideoStorage]
public class UserVideosController : BaseApiController
{
    /// <summary>Behalten darf der Browser die Datei, muss aber vor jeder Verwendung nachfragen — dabei wird der Zugriff neu geprüft.</summary>
    private const string CacheRevalidate = "private, no-cache";

    private readonly UserVideoService _service;
    private readonly UserVideoAccessTokens _tokens;
    private readonly AppDbContext _db;
    private readonly UserVideoProgressService _progress;

    public UserVideosController(UserVideoService service, UserVideoAccessTokens tokens, AppDbContext db, UserVideoProgressService progress)
    {
        _service = service;
        _tokens = tokens;
        _db = db;
        _progress = progress;
    }

    /// <summary>Eigene Videos und die aus geteilten Kursen (<c>shared</c>), optional nur einer Quelle bzw. eines Kurses (<c>?source=chessly&amp;courseId=…</c>).</summary>
    [HttpGet]
    public async Task<ActionResult<List<UserVideoListItemDto>>> List([FromQuery] string? source, [FromQuery] string? courseId, CancellationToken ct)
    {
        Response.Headers.CacheControl = "no-store";
        return Ok(await _service.ListAsync(GetUserId(), source, courseId, ct));
    }

    /// <summary>Videos zum Kurs (Buch): eigene und bei einem geteilten Kurs die seines Besitzers — leer, wenn der Kurs aus keiner bekannten Quelle stammt.</summary>
    [HttpGet("for-course/{bookId:int}")]
    public async Task<ActionResult<List<UserVideoListItemDto>>> ForCourse(int bookId, CancellationToken ct)
        => Ok(await _service.ForBookAsync(GetUserId(), bookId, ct));

    /// <summary>Videos zu einem eigenen oder geteilten Repertoire (Kursdateien aus RepCheck).</summary>
    [HttpGet("for-repertoire/{repertoireId:int}")]
    public async Task<ActionResult<List<UserVideoListItemDto>>> ForRepertoire(int repertoireId, CancellationToken ct)
        => Ok(await _service.ForRepertoireAsync(GetUserId(), repertoireId, ct));

    /// <summary>Anzahl + Gesamtgröße der eigenen, Anzahl der geteilten (Menüpunkt „Meine Videos“ nur, wenn es welche gibt).</summary>
    [HttpGet("summary")]
    public async Task<ActionResult<UserVideoSummaryDto>> Summary(CancellationToken ct)
        => Ok(await _service.SummaryAsync(GetUserId(), ct));

    /// <summary>Ausweis für Video und Untertitel (<c>?t=</c>), 12 h gültig.</summary>
    [HttpGet("access-token")]
    public async Task<ActionResult<UserVideoAccessTokenDto>> AccessToken(CancellationToken ct = default)
    {
        var (token, expires) = _tokens.Issue(await FileAccessTickets.HolderAsync(_db, User, GetUserId(), ct));
        Response.Headers.CacheControl = "no-store";
        return Ok(new UserVideoAccessTokenDto(token, expires));
    }

    [HttpGet("{id:int}")]
    public async Task<ActionResult<UserVideoDetailDto>> Get(int id, CancellationToken ct)
        => Ok(await _service.GetAsync(GetUserId(), id, ct));

    [HttpDelete("{id:int}")]
    public async Task<IActionResult> Delete(int id, CancellationToken ct)
    {
        await _service.DeleteAsync(GetUserId(), id, ct);
        return NoContent();
    }

    /// <summary>
    /// Das Video (mp4) mit Bereichsanfragen; Bearer ODER <c>?t=</c>, Zugriff je Anfrage geprüft. <c>?download=1</c>
    /// (1.182.0, nur eigene Videos): als Anhang „Kurs – Kapitel – Lektion.mp4“ (Bereichsanfragen bleiben, Downloads lassen sich fortsetzen).
    /// </summary>
    [HttpGet("{id:int}/video")]
    [AllowAnonymous]
    [EnableRateLimiting(RateLimitPartitions.EbookFilePolicy)]
    public async Task<IActionResult> Video(int id, [FromQuery(Name = "t")] string? token, [FromQuery(Name = "download")] string? downloadFlag, CancellationToken ct)
    {
        var userId = await CallerAsync(token, ct);
        if (userId == null) return Unauthorized();
        var path = await _service.ResolveVideoAsync(userId.Value, id, ct);
        Response.Headers.CacheControl = CacheRevalidate;
        Response.Headers["X-Robots-Tag"] = "noindex, nofollow";
        return IsDownload(downloadFlag)
            ? PhysicalFile(path, "video/mp4", await _service.DownloadNameAsync(userId.Value, id, ct) + ".mp4", enableRangeProcessing: true)
            : PhysicalFile(path, "video/mp4", enableRangeProcessing: true);
    }

    /// <summary>
    /// Abspielstand melden (1.187.0): Stelle + Länge, <c>ended</c> beim Ende. Ab Ende bzw. 90 % gilt das Video als gesehen (bleibt).
    /// Bearer ODER <c>?t=</c> — so kann der Player beim Verlassen der Seite noch per <c>fetch(…, { keepalive })</c> melden und
    /// die Erweiterung mit ihrem Abspiel-Ausweis (auch Gastprofile). Eigener Stand, auch in Videos aus geteilten Kursen.
    /// </summary>
    [HttpPost("{id:int}/progress")]
    [AllowAnonymous]
    public async Task<ActionResult<UserVideoProgressDto>> SaveProgress(int id, [FromBody] UserVideoProgressInputDto input,
        [FromQuery(Name = "t")] string? token, CancellationToken ct)
    {
        var userId = await CallerAsync(token, ct);
        if (userId == null) return Unauthorized();
        Response.Headers.CacheControl = "no-store";
        return Ok(await _progress.SaveAsync(userId.Value, id, input, ct));
    }

    /// <summary>Als ungesehen markieren: Abspielstand und Häkchen entfernen (1.187.0).</summary>
    [HttpDelete("{id:int}/progress")]
    public async Task<IActionResult> ClearProgress(int id, CancellationToken ct)
    {
        await _progress.ClearAsync(GetUserId(), id, ct);
        return NoContent();
    }

    /// <summary>Transkript als Textdatei (Anhang „….txt“, 1.182.0), nur eigene Videos; Bearer ODER <c>?t=</c>.</summary>
    [HttpGet("{id:int}/transcript")]
    [AllowAnonymous]
    [EnableRateLimiting(RateLimitPartitions.EbookFilePolicy)]
    public async Task<IActionResult> Transcript(int id, [FromQuery(Name = "t")] string? token, CancellationToken ct)
    {
        var userId = await CallerAsync(token, ct);
        if (userId == null) return Unauthorized();
        var text = await _service.TranscriptAsync(userId.Value, id, ct);
        Response.Headers.CacheControl = "private, no-store";
        Response.Headers["X-Robots-Tag"] = "noindex, nofollow";
        return File(System.Text.Encoding.UTF8.GetBytes(text.Replace("\n", "\r\n", StringComparison.Ordinal)), "text/plain; charset=utf-8",
            await _service.DownloadNameAsync(userId.Value, id, ct) + ".txt");
    }

    /// <summary>Untertitel (WebVTT) für <c>&lt;track&gt;</c>; <c>?lang=</c> leer = Hauptspur.</summary>
    [HttpGet("{id:int}/subtitles")]
    [AllowAnonymous]
    [EnableRateLimiting(RateLimitPartitions.EbookFilePolicy)]
    public async Task<IActionResult> Subtitles(int id, [FromQuery] string? lang, [FromQuery(Name = "t")] string? token, [FromQuery(Name = "download")] string? downloadFlag,
        CancellationToken ct)
    {
        var userId = await CallerAsync(token, ct);
        if (userId == null) return Unauthorized();
        var path = await _service.ResolveSubtitlesAsync(userId.Value, id, lang, ct);
        Response.Headers.CacheControl = CacheRevalidate;
        Response.Headers["X-Robots-Tag"] = "noindex, nofollow";
        return IsDownload(downloadFlag)
            ? PhysicalFile(path, "text/vtt; charset=utf-8", await _service.DownloadNameAsync(userId.Value, id, ct) + ".vtt")
            : PhysicalFile(path, "text/vtt; charset=utf-8");
    }

    private async Task<int?> CallerAsync(string? token, CancellationToken ct)
    {
        if (User?.Identity?.IsAuthenticated == true) return GetUserId();
        return _tokens.TryRead(token, out var holder) ? (await FileAccessTickets.FindAsync(_db, holder, ct))?.UserId : null;
    }

    /// <summary>`?download=1` bzw. `=true` (1.182.1): als bool gebunden lehnte ASP.NET „1“ mit 400 ab.</summary>
    internal static bool IsDownload(string? flag)
        => flag is not null && (flag == "1" || flag.Equals("true", StringComparison.OrdinalIgnoreCase));
}
