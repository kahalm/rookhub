using System.Text;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using RookHub.Api.DTOs.Engines;
using RookHub.Api.Services;
using RookHub.Api.Services.Engines.AnalysisRooms;
using RookHub.Api.Services.Engines.Presentations;

namespace RookHub.Api.Controllers.Engines;

/// <summary>
/// „Präsentieren“ auf einem anderen Bildschirm (<c>docs/api/praesentation.md</c>). Der Bildschirm braucht kein Konto und kann nur
/// anzeigen; koppeln und steuern geht nur angemeldet. Server-Sent Events wie die Analyseräume, nginx reicht den Pfad ungepuffert durch.
/// </summary>
[ApiController]
[Route("api/presentations")]
[Authorize]
public class PresentationsController(PresentationHub hub) : BaseApiController
{
    /// <summary>Schlüssel zum Steuern — im Header, nie in der Adresse (die landet in Protokollen).</summary>
    public const string KeyHeader = "X-Presentation-Key";

    private string? Key => Request.Headers.TryGetValue(KeyHeader, out var v) ? v.ToString() : null;

    [HttpPost("screens")]
    [AllowAnonymous]
    [EnableRateLimiting(RateLimitPartitions.AnalysisRoomCreatePolicy)]
    public IActionResult Create() => hub.Create() is { } screen
        ? Ok(screen)
        : StatusCode(StatusCodes.Status503ServiceUnavailable, new { message = "Too many screens right now.", code = "presentation_full" });

    [HttpPost("pair")]
    [EnableRateLimiting(RateLimitPartitions.PresentationPairPolicy)]
    public IActionResult Pair([FromBody] PairPresentationRequest req) => hub.Pair(req.Code, GetUserId()) is { } key
        ? Ok(new PairedPresentationDto(key))
        : NotFound(new { message = "Unknown or expired code.", code = "presentation_code" });

    [HttpPut("frame")]
    [RequestSizeLimit(64 * 1024)]
    [EnableRateLimiting(RateLimitPartitions.AnalysisRoomOpPolicy)]
    public IActionResult Show([FromBody] PresentationFrame frame) => hub.Show(Key, GetUserId(), frame)
        ? NoContent()
        : NotFound(new { message = "The presentation has ended.", code = "presentation_ended" });

    [HttpDelete]
    public IActionResult End()
    {
        hub.End(Key, GetUserId());
        return NoContent();
    }

    /// <summary>Strom des Bildschirms: <c>waiting</c>, <c>paired</c>, <c>frame</c>, <c>end</c>; beim Verbinden der letzte Stand.</summary>
    [HttpGet("screens/{id}/stream")]
    [AllowAnonymous]
    [EnableRateLimiting(RateLimitPartitions.DirectoryReadPolicy)]
    public async Task Stream(string id, [FromServices] AnalysisRoomStreamLimiter limiter)
    {
        var ct = HttpContext.RequestAborted;
        using var lease = limiter.TryAcquire(RateLimitPartitions.ClientIp(HttpContext));
        using var sub = lease is null ? null : hub.Subscribe(id);
        if (sub is null)
        {
            Response.StatusCode = lease is null ? StatusCodes.Status429TooManyRequests : StatusCodes.Status404NotFound;
            return;
        }
        Response.Headers.ContentType = "text/event-stream; charset=utf-8";
        Response.Headers.CacheControl = "no-cache, no-transform";
        Response.Headers["X-Accel-Buffering"] = "no";
        HttpContext.Features.Get<IHttpResponseBodyFeature>()?.DisableBuffering();
        await PumpAsync(Response.Body, sub, AnalysisRoomsController.Heartbeat, ct);
    }

    internal static async Task PumpAsync(Stream body, PresentationHub.Subscription sub, TimeSpan heartbeat, CancellationToken ct)
    {
        try
        {
            while (true)
            {
                using var wait = CancellationTokenSource.CreateLinkedTokenSource(ct);
                wait.CancelAfter(heartbeat);
                var text = ": ping\n\n";
                try
                {
                    if (!await sub.Events.WaitToReadAsync(wait.Token)) return;
                    if (sub.Events.TryRead(out var evt)) text = evt;
                }
                catch (OperationCanceledException) when (!ct.IsCancellationRequested) { /* nur ein Lebenszeichen */ }
                await body.WriteAsync(Encoding.UTF8.GetBytes(text), ct);
                await body.FlushAsync(ct);
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { /* Bildschirm weg */ }
        catch (IOException) { /* Verbindung abgerissen */ }
    }
}
