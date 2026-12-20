using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using RookHub.Api.Authorization;
using RookHub.Api.DTOs.UserVideos;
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

    public ExtensionVideosController(UserVideoUploadService uploads) => _uploads = uploads;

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
