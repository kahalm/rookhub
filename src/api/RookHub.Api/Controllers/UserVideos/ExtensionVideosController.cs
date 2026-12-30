using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using RookHub.Api.Authorization;
using RookHub.Api.Data;
using RookHub.Api.DTOs.UserVideos;
using RookHub.Api.Exceptions;
using RookHub.Api.Filters;
using RookHub.Api.Services;
using RookHub.Api.Services.Accounts;
using RookHub.Api.Services.UserVideos;

namespace RookHub.Api.Controllers.UserVideos;

/// <summary>
/// Video-Archiv, Upload-Seite (RepCheck, 1.178.0): die Erweiterung lädt das Video einer Kurs-Lektion im Browser des Nutzers
/// (Vimeo-HLS) und schickt die Spuren in Stücken hierher. Pfad unter <c>/api/extension/</c>, damit das API-Token der
/// Erweiterung ihn erreicht (Scope-Zaun). Protokoll: docs/api/video-archiv.md.
/// </summary>
[ApiController]
[Route("api/extension/videos")]
[Authorize]
[RequireTokenScope(ApiTokenService.DefaultScope)]
[RequireUserVideoStorage]
[EnableRateLimiting(RateLimitPartitions.ExtensionVideoPolicy)]
public class ExtensionVideosController : BaseApiController
{
    private readonly UserVideoUploadService _uploads;
    private readonly UserVideoSharingService _sharing;
    private readonly UserVideoService _videos;
    private readonly UserVideoAccessTokens _access;

    public ExtensionVideosController(UserVideoUploadService uploads, UserVideoSharingService sharing, UserVideoService videos,
        UserVideoAccessTokens access)
    {
        _uploads = uploads;
        _sharing = sharing;
        _videos = videos;
        _access = access;
    }

    /// <summary>
    /// Abspielen und Herunterladen aus der Erweiterung (1.182.0, v. a. für Gastprofile ohne RookHub-Anmeldung): Links auf mp4,
    /// Hauptuntertitel und Transkript eines EIGENEN Videos mit Ausweis <c>?t=</c> (12 h), je auch als Download. Fremdes Video → 404.
    /// </summary>
    [HttpGet("{videoId:int}/play-link")]
    public async Task<ActionResult<UserVideoPlayLinkDto>> PlayLink(int videoId, [FromServices] AppDbContext db, CancellationToken ct)
    {
        var userId = GetUserId();
        var detail = await _videos.GetAsync(userId, videoId, ct);
        if (detail.Video.Shared) throw new NotFoundException("Video nicht gefunden.");   // die Erweiterung kennt nur eigene Videos
        var (token, expires) = _access.Issue(await FileAccessTickets.HolderAsync(db, User, userId, ct));
        var t = Uri.EscapeDataString(token);
        Response.Headers.CacheControl = "no-store";
        var subs = detail.Video.SubtitleLangs.Count > 0;
        return Ok(new UserVideoPlayLinkDto(
            $"/api/user-videos/{videoId}/video?t={t}",
            subs ? $"/api/user-videos/{videoId}/subtitles?t={t}" : null,
            $"/api/user-videos/{videoId}/video?t={t}&download=1",
            subs ? $"/api/user-videos/{videoId}/subtitles?t={t}&download=1" : null,
            string.IsNullOrWhiteSpace(detail.Transcript) ? null : $"/api/user-videos/{videoId}/transcript?t={t}",
            expires));
    }

    /// <summary>
    /// Liegt das Video schon in RookHub (1.181.0)? <c>{ available, mine, durationSec?, height?, needsProof, videoId? }</c> —
    /// nie, wer es hochgeladen hat. <c>available &amp;&amp; needsProof</c> → mit Nachweis <c>claim</c>en statt hochladen.
    /// </summary>
    [HttpGet("lookup")]
    public async Task<ActionResult<UserVideoLookupDto>> Lookup([FromQuery] string? source, [FromQuery] string? vimeoId, CancellationToken ct)
    {
        Response.Headers.CacheControl = "no-store";
        return Ok(await _sharing.LookupAsync(GetUserId(), source, vimeoId, ct));
    }

    /// <summary>
    /// Vorhandenes Video mit Zugriffsnachweis übernehmen (<c>proof: { firstSegmentSha256, firstSegmentBytes, durationSec }</c>)
    /// → wie ein fertiger Upload (<c>state: "done", videoId</c>). Falscher Nachweis oder unbekannt → 403 <c>video_proof_mismatch</c>.
    /// </summary>
    /// <summary>
    /// Pausier-Schutz (RepCheck ≥ 1.88.6): unerwartete Antwort der Anbieter-Seite beim Video-Abruf melden — Log, bei
    /// &lt;c&gt;blocked&lt;/c&gt; Admin-Nachricht (1× je Nutzer in 24 h). Auch für Gastprofile. Ältere RepCheck schicken nichts.
    /// </summary>
    [HttpPost("unexpected-response")]
    public async Task<IActionResult> UnexpectedResponse([FromBody] VideoUnexpectedResponseInputDto dto,
        [FromServices] Services.Chessable.ChessableResponseAlertService alerts, CancellationToken ct)
    {
        if (dto is null) return BadRequest(new { message = "Body required." });
        dto.Source = (dto.Source ?? "").Trim().ToLowerInvariant();
        if (!UnexpectedSources.Contains(dto.Source)) return BadRequest(new { message = "Unknown source." });
        dto.Endpoint = string.IsNullOrWhiteSpace(dto.Endpoint) ? "vimeo" : dto.Endpoint.Trim().ToLowerInvariant();
        if (!UnexpectedEndpoints.Contains(dto.Endpoint)) return BadRequest(new { message = "Unknown endpoint." });
        if (!string.IsNullOrEmpty(dto.VimeoId) && !dto.VimeoId.All(char.IsAsciiDigit)) return BadRequest(new { message = "Invalid vimeo id." });
        return Ok(await alerts.ReportVideoAsync(GetUserId(), dto, ct));
    }

    internal static readonly HashSet<string> UnexpectedSources = new(StringComparer.Ordinal) { "chessly", "chessable" };
    internal static readonly HashSet<string> UnexpectedEndpoints = new(StringComparer.Ordinal) { "vimeo", "course" };

    [HttpPost("claim")]
    public async Task<ActionResult<UserVideoUploadStatusDto>> Claim([FromBody] UserVideoClaimDto dto, CancellationToken ct)
        => Ok(await _sharing.ClaimAsync(GetUserId(), dto, ct));

    /// <summary>Eigene Videos eines Kurses (<c>?source=&amp;courseId=</c>) → <c>{ items: [{ vimeoId, chapterId, lessonId }] }</c> (1.185.0).</summary>
    [HttpGet("course")]
    public async Task<ActionResult<UserVideoCourseDto>> Course([FromQuery] string? source, [FromQuery] string? courseId, CancellationToken ct)
    {
        Response.Headers.CacheControl = "no-store";
        return Ok(new UserVideoCourseDto(await _uploads.CourseAsync(GetUserId(), source, courseId, ct)));
    }

    /// <summary>
    /// Zahl der eigenen Videos je Kurs (<c>?source=</c>) → <c>{ items: [{ courseId, count, total? }] }</c> (1.188.0) — eine Anfrage für alle
    /// Kacheln der Chessable-Startseite. Videos ohne Kurs-Kennung fehlen. <c>total</c> (1.190.0) = Zahl aus der vollständigen Video-Liste des Kurses.
    /// </summary>
    [HttpGet("courses")]
    public async Task<ActionResult<UserVideoCourseCountsDto>> Courses([FromQuery] string? source,
        [FromServices] UserCourseVideoListService lists, CancellationToken ct)
    {
        Response.Headers.CacheControl = "no-store";
        var userId = GetUserId();
        return Ok(new UserVideoCourseCountsDto(await lists.WithTotalsAsync(userId, source, await _uploads.CourseCountsAsync(userId, source, ct), ct)));
    }

    /// <summary>
    /// Gespeicherte Video-Liste eines Kurses (1.190.0), nur die des eigenen Kontos; keine da → <c>found: false</c>. Mit
    /// <c>fill=true</c> (nur Chessable) wird eine fehlende oder unvollständige Liste vorher aus dem Kurs-Cache ergänzt, sofern der
    /// Kurs nachweislich mit dem eigenen Zugang geholt wurde — ohne Anfrage an Chessable.
    /// </summary>
    [HttpGet("course-list")]
    public async Task<ActionResult<CourseVideoListDto>> CourseList([FromQuery] string? source, [FromQuery] string? courseId, [FromQuery] bool fill,
        [FromServices] UserCourseVideoListService lists, [FromServices] UserCourseVideoCacheService cache, CancellationToken ct)
    {
        Response.Headers.CacheControl = "no-store";
        return Ok(fill ? await cache.GetFilledAsync(GetUserId(), source, courseId, ct) : await lists.GetAsync(GetUserId(), source, courseId, ct));
    }

    /// <summary>Video-Liste eines Kurses speichern bzw. aktualisieren (1.190.0) → <c>{ complete, videoCount, updatedAt }</c>.</summary>
    [HttpPut("course-list")]
    [RequestSizeLimit(UserVideoLimits.ListRequestLimit)]
    public async Task<ActionResult<CourseVideoListSavedDto>> SaveCourseList([FromBody] CourseVideoListInputDto dto,
        [FromServices] UserCourseVideoListService lists, CancellationToken ct)
        => dto is null ? BadRequest(new { message = "Body required." }) : Ok(await lists.SaveAsync(GetUserId(), dto, ct));

    /// <summary>Welche Videos (Quelle + Vimeo-Kennungen) liegen schon fertig vor?</summary>
    [HttpPost("known")]
    public async Task<ActionResult<UserVideoKnownDto>> Known([FromBody] UserVideoKnownRequestDto dto, CancellationToken ct)
        => Ok(new UserVideoKnownDto(await _uploads.KnownAsync(GetUserId(), dto, ct)));

    /// <summary>Upload anlegen bzw. den offenen fortsetzen; schon vorhandenes Video → <c>alreadyExists</c>.</summary>
    [HttpPost("uploads")]
    public async Task<ActionResult<UserVideoUploadStatusDto>> Create([FromBody] UserVideoUploadCreateDto dto, CancellationToken ct)
        => Ok(await _uploads.CreateAsync(GetUserId(), dto, ct));

    [HttpGet("uploads/{uploadId}")]
    public async Task<ActionResult<UserVideoUploadStatusDto>> Status(string uploadId)
        => Ok(await _uploads.StatusAsync(GetUserId(), uploadId));

    /// <summary>Ein Stück (≤ 8 MiB, Rumpf roh) an die Spur <c>video</c> bzw. <c>audio</c>, ab Byte <c>offset</c>.</summary>
    [HttpPut("uploads/{uploadId}/tracks/{track}")]
    [RequestSizeLimit(UserVideoLimits.ChunkRequestLimit)]
    public async Task<IActionResult> Chunk(string uploadId, string track, [FromQuery] long offset, CancellationToken ct)
    {
        var r = await _uploads.AppendAsync(GetUserId(), uploadId, track, offset, Request.Body, ct);
        return r.Outcome switch
        {
            UserVideoChunkOutcome.OffsetMismatch => Conflict(new { message = "Versatz passt nicht.", code = "offset_mismatch", received = r.Received }),
            UserVideoChunkOutcome.TooLarge => StatusCode(StatusCodes.Status413PayloadTooLarge,
                new { message = "Die Spur ist zu groß.", code = "video_too_large", received = r.Received }),
            _ => Ok(new UserVideoChunkResultDto(r.Received)),
        };
    }

    /// <summary>Untertitel (WebVTT, ≤ 2 MB) einer Sprache.</summary>
    [HttpPut("uploads/{uploadId}/subtitles")]
    [RequestSizeLimit(UserVideoLimits.MaxSubtitleBytes + 64 * 1024)]
    public async Task<IActionResult> Subtitles(string uploadId, [FromQuery] string? lang, CancellationToken ct)
    {
        await _uploads.PutSubtitlesAsync(GetUserId(), uploadId, lang, Request.Body, ct);
        return NoContent();
    }

    /// <summary>Abschließen → 202; danach den Status abfragen, bis <c>done</c> oder <c>failed</c>.</summary>
    [HttpPost("uploads/{uploadId}/complete")]
    public async Task<IActionResult> Complete(string uploadId, CancellationToken ct)
        => StatusCode(StatusCodes.Status202Accepted, await _uploads.CompleteAsync(GetUserId(), uploadId, ct));

    [HttpDelete("uploads/{uploadId}")]
    public async Task<IActionResult> Delete(string uploadId, CancellationToken ct)
    {
        await _uploads.DeleteAsync(GetUserId(), uploadId, ct);
        return NoContent();
    }
}
