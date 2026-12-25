using System.Text;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using RookHub.Api.DTOs.Engines;
using RookHub.Api.Services;
using RookHub.Api.Services.Engines.AnalysisRooms;

namespace RookHub.Api.Controllers.Engines;

/// <summary>
/// „Gemeinsam analysieren“ (1.079.0, <c>docs/api/analyseraeume.md</c>): Räume anlegen, lesen, Operationen schicken und der
/// Strom (Server-Sent Events) — alles auch ohne Konto. Bearbeiten mit dem Konto des Erstellers oder dem Bearbeitungsschlüssel
/// im Header <see cref="KeyHeader"/>; ohne nur zusehen. Muster wie die geteilten Live-Ansichten (<c>LiveBoardsController</c>),
/// kein SignalR. Eigener Pfad, den nginx ungepuffert durchreicht (<c>location ^~ /api/analysis-rooms/</c>).
/// </summary>
[ApiController]
[Route("api/analysis-rooms")]
[AllowAnonymous]
public class AnalysisRoomsController : BaseApiController
{
    /// <summary>Header mit dem Bearbeitungsschlüssel (nie in der Adresse des Stroms: die landet in Protokollen).</summary>
    public const string KeyHeader = "X-Analysis-Room-Key";
    /// <summary>Header mit dem geheimen Teilnehmer-Token (Phase 3) — die öffentliche Kennung allein reicht für Operationen nicht.</summary>
    public const string ParticipantHeader = "X-Analysis-Room-Participant";
    /// <summary>Lebenszeichen im Strom — hält nginx/NPM (60 s) und Mobilfunk-NATs offen.</summary>
    public static readonly TimeSpan Heartbeat = TimeSpan.FromSeconds(20);

    private readonly AnalysisRoomService _rooms;

    public AnalysisRoomsController(AnalysisRoomService rooms) => _rooms = rooms;

    private CancellationToken RequestCt => HttpContext?.RequestAborted ?? default;
    private string? Key => Request.Headers.TryGetValue(KeyHeader, out var v) ? v.ToString() : null;
    /// <summary>Anschluss des Aufrufers — Gast-Räume haben Tagesgrenzen je Anschluss.</summary>
    private string Address => IpBucket.Key(HttpContext?.Connection.RemoteIpAddress);
    private string? Secret => Request.Headers.TryGetValue(ParticipantHeader, out var v) ? v.ToString() : null;

    /// <summary>Raum anlegen (auch ohne Konto). Die Antwort trägt EINMAL den Bearbeitungsschlüssel. Grenzen
    /// (<see cref="AnalysisRoomLimits"/>): 413 <c>room_too_large</c>, 429 <c>room_daily_limit</c>, 409 <c>room_storage_full</c>
    /// (Gast-Räume insgesamt) bzw. <c>room_account_full</c>.</summary>
    [HttpPost]
    [RequestSizeLimit(AnalysisRoomLimits.MaxCreateBodyBytes)]
    [EnableRateLimiting(RateLimitPartitions.AnalysisRoomCreatePolicy)]
    public async Task<IActionResult> Create([FromBody] CreateAnalysisRoomRequest? req)
    {
        if (req is null) return BadRequest(new { message = "Missing body.", code = "room_bad_request" });
        var userId = GetUserIdOrNull();
        var (result, row, key) = await _rooms.CreateAsync(req, userId, RequestCt, Address);
        return result switch
        {
            AnalysisRoomService.CreateResult.InvalidFen => BadRequest(new { message = "Invalid position.", code = "room_invalid_fen" }),
            AnalysisRoomService.CreateResult.InvalidParticipant => BadRequest(new { message = "Invalid participant.", code = "room_bad_request" }),
            AnalysisRoomService.CreateResult.TooLarge => StatusCode(StatusCodes.Status413PayloadTooLarge,
                new { message = "Too many moves and comments for one room.", code = "room_too_large" }),
            AnalysisRoomService.CreateResult.DailyLimit => StatusCode(StatusCodes.Status429TooManyRequests,
                new { message = "Too many new rooms today.", code = "room_daily_limit" }),
            AnalysisRoomService.CreateResult.StorageFull => Conflict(
                new { message = "There is no space for new guest rooms right now.", code = "room_storage_full" }),
            AnalysisRoomService.CreateResult.AccountFull => Conflict(
                new { message = "This account has too many rooms.", code = "room_account_full" }),
            _ => Ok(AnalysisRoomService.ToDto(row!, true, userId is not null, key)),
        };
    }

    /// <summary>Raum lesen; <c>canEdit</c> sagt, ob dieser Aufrufer bearbeiten darf (Konto oder Schlüssel-Header).</summary>
    [HttpGet("{token}")]
    [EnableRateLimiting(RateLimitPartitions.DirectoryReadPolicy)]
    public async Task<IActionResult> Get(string token)
    {
        var row = await _rooms.GetAsync(token, RequestCt);
        if (row is null) return NotFound(new { message = "Room not found.", code = "room_not_found" });
        Response.Headers.CacheControl = "no-store";
        var userId = GetUserIdOrNull();
        return Ok(AnalysisRoomService.ToDto(row, AnalysisRoomService.CanEdit(row, userId, Key),
            row.OwnerUserId is { } o && o == userId));
    }

    /// <summary>
    /// Eine Operation. 403 <c>room_forbidden</c> ohne Bearbeitungsrecht, 409 <c>room_not_leader</c> (goto im freien Modus bzw.
    /// Modus umstellen ohne Leiter/Besitzer), 422 <c>room_illegal_move</c>, 404 <c>room_node_not_found</c>, 413 <c>room_too_large</c>,
    /// 429 <c>room_daily_growth</c> (Gast-Räume wachsen je Anschluss und Tag nur begrenzt).
    /// <c>cursor</c> braucht kein Recht und keine Version: 204. Phase 2: 404 <c>room_comment_not_found</c>, 403
    /// <c>room_not_author</c> (fremden Kommentar ändern ohne Leitung/Besitz), 400 <c>room_comment_too_long</c>.
    /// </summary>
    [HttpPost("{token}/ops")]
    [RequestSizeLimit(AnalysisRoomLimits.MaxOpBodyBytes)]
    [EnableRateLimiting(RateLimitPartitions.AnalysisRoomOpPolicy)]
    public async Task<IActionResult> Op(string token, [FromBody] AnalysisRoomOpRequest? req)
    {
        if (req is null) return BadRequest(new { message = "Missing body.", code = "room_bad_request" });
        if (req.Op == "cursor")
        {
            _rooms.SetCursor(token, req, Secret);
            return NoContent();
        }
        if (req.Op == "join")
        {
            var (claim, proof) = await _rooms.ClaimAsync(token, req.ParticipantId, Secret, RequestCt, GetUserIdOrNull(), Address);
            return claim == AnalysisRoomService.OpResult.Ok ? Ok(new { proof }) : Error(claim);
        }
        if (req.Op == "lines")
        {
            var shared = _rooms.PublishLines(token, req, Secret);
            return shared == AnalysisRoomService.OpResult.Ok ? NoContent() : Error(shared);
        }
        var (result, evt) = await _rooms.ApplyAsync(token, req, GetUserIdOrNull(), Key, RequestCt, Secret, Address);
        return result == AnalysisRoomService.OpResult.Ok ? Ok(evt) : Error(result);
    }

    private IActionResult Error(AnalysisRoomService.OpResult result) =>
        result switch
        {
            AnalysisRoomService.OpResult.NotFound => NotFound(new { message = "Room not found.", code = "room_not_found" }),
            AnalysisRoomService.OpResult.Forbidden => StatusCode(StatusCodes.Status403Forbidden,
                new { message = "Only editors can change this room.", code = "room_forbidden" }),
            AnalysisRoomService.OpResult.NotLeader => Conflict(new { message = "Only the leader can do this.", code = "room_not_leader" }),
            AnalysisRoomService.OpResult.IllegalMove => UnprocessableEntity(new { message = "Illegal move.", code = "room_illegal_move" }),
            AnalysisRoomService.OpResult.NodeNotFound => NotFound(new { message = "Move not found.", code = "room_node_not_found" }),
            AnalysisRoomService.OpResult.TooLarge => StatusCode(StatusCodes.Status413PayloadTooLarge,
                new { message = "The room is full.", code = "room_too_large" }),
            AnalysisRoomService.OpResult.CommentNotFound => NotFound(new { message = "Comment not found.", code = "room_comment_not_found" }),
            AnalysisRoomService.OpResult.NotAuthor => StatusCode(StatusCodes.Status403Forbidden,
                new { message = "Only the author or the leader can change this comment.", code = "room_not_author" }),
            AnalysisRoomService.OpResult.TooLong => BadRequest(new { message = "The comment is too long.", code = "room_comment_too_long" }),
            AnalysisRoomService.OpResult.ParticipantMismatch => StatusCode(StatusCodes.Status403Forbidden,
                new { message = "This participant belongs to another browser.", code = "room_participant_mismatch" }),
            AnalysisRoomService.OpResult.Throttled => StatusCode(StatusCodes.Status429TooManyRequests,
                new { message = "Engine lines are sent too often.", code = "room_lines_throttled" }),
            AnalysisRoomService.OpResult.DailyGrowth => StatusCode(StatusCodes.Status429TooManyRequests,
                new { message = "Too much has been added to guest rooms from this network today.", code = "room_daily_growth" }),
            _ => BadRequest(new { message = "Invalid operation.", code = "room_bad_request" }),
        };

    /// <summary>
    /// Strom eines Raums (<c>text/event-stream</c>): <c>retry</c>, dann <c>snapshot</c> (Vollstand, Id = Version) — oder beim
    /// Wiederverbinden mit <c>Last-Event-ID</c> (bzw. <c>?since=</c>) nur die fehlenden <c>op</c>-Ereignisse, wenn der Raum sie
    /// noch hat —, dann je Änderung <c>op</c>, <c>presence</c> (wer da ist, Leiter) und <c>cursor</c> (Stelle eines Teilnehmers).
    /// <c>pid</c> = Teilnehmer-Kennung des Browsers, <c>name</c> = Name eines Gasts (angemeldet zählt der Kontoname). 429
    /// <c>room_too_many_streams</c>, wenn die Adresse oder der Raum voll ist.
    /// </summary>
    [HttpGet("{token}/stream")]
    [EnableRateLimiting(RateLimitPartitions.DirectoryReadPolicy)]
    public async Task Stream(string token, [FromQuery] string? pid, [FromQuery] string? name, [FromQuery] int? since,
        [FromServices] AnalysisRoomStreamLimiter limiter, [FromQuery] string? proof = null)
    {
        var ct = RequestCt;
        if (!AnalysisRoomService.IsParticipantId(pid))
        {
            await WriteErrorAsync(StatusCodes.Status400BadRequest, "Invalid participant.", "room_bad_request");
            return;
        }
        if (await _rooms.GetAsync(token, ct) is null)
        {
            await WriteErrorAsync(StatusCodes.Status404NotFound, "Room not found.", "room_not_found");
            return;
        }
        using var lease = limiter.TryAcquire(RateLimitPartitions.ClientIp(HttpContext));
        if (lease is null)
        {
            await WriteErrorAsync(StatusCodes.Status429TooManyRequests, "Too many room connections.", "room_too_many_streams");
            return;
        }
        if (int.TryParse(Request.Headers["Last-Event-ID"].FirstOrDefault(), out var lastId)) since = lastId;
        var (display, user) = await _rooms.DisplayNameAsync(GetUserIdOrNull(), name, ct);
        var join = await _rooms.JoinAsync(token, pid!, display, user, since, ct, proof, Address);
        if (join.Status != AnalysisRoomService.JoinStatus.Ok)
        {
            if (join.Status == AnalysisRoomService.JoinStatus.Forbidden)
                await WriteErrorAsync(StatusCodes.Status403Forbidden, "This participant belongs to another browser.", "room_participant_mismatch");
            else if (join.Status == AnalysisRoomService.JoinStatus.Full)
                await WriteErrorAsync(StatusCodes.Status429TooManyRequests, "Room is full.", "room_too_many_streams");
            else
                await WriteErrorAsync(StatusCodes.Status404NotFound, "Room not found.", "room_not_found");
            return;
        }
        try
        {
            Response.StatusCode = StatusCodes.Status200OK;
            Response.Headers.ContentType = "text/event-stream; charset=utf-8";
            Response.Headers.CacheControl = "no-cache, no-transform";
            Response.Headers["X-Accel-Buffering"] = "no";
            HttpContext.Features.Get<IHttpResponseBodyFeature>()?.DisableBuffering();
            await PumpAsync(Response.Body, join.Subscriber!, ct);
        }
        finally
        {
            AnalysisRoomService.Leave(join, pid!);
        }
    }

    /// <summary>Rahmen des Abos in den Strom schreiben, alle <see cref="Heartbeat"/> ein Lebenszeichen; endet, wenn der Zuschauer
    /// geht oder das Abo zu weit zurückliegt (dann verbindet der Browser mit Last-Event-ID neu).</summary>
    internal static async Task PumpAsync(Stream body, AnalysisRoomHub.Subscriber sub, CancellationToken ct, TimeSpan? heartbeat = null)
    {
        var beat = heartbeat ?? Heartbeat;
        try
        {
            while (!ct.IsCancellationRequested)
            {
                using var wait = CancellationTokenSource.CreateLinkedTokenSource(ct);
                wait.CancelAfter(beat);
                bool more;
                try { more = await sub.Frames.WaitToReadAsync(wait.Token); }
                catch (OperationCanceledException) when (!ct.IsCancellationRequested)
                {
                    await WriteAsync(body, ": ping\n\n", ct);
                    continue;
                }
                if (!more) return;
                while (sub.Frames.TryRead(out var frame)) await WriteAsync(body, frame, ct);
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { /* Zuschauer weg */ }
        catch (IOException) { /* Verbindung abgerissen */ }
    }

    private static async Task WriteAsync(Stream body, string text, CancellationToken ct)
    {
        await body.WriteAsync(Encoding.UTF8.GetBytes(text), ct);
        await body.FlushAsync(ct);
    }

    private async Task WriteErrorAsync(int status, string message, string code)
    {
        Response.StatusCode = status;
        await Response.WriteAsJsonAsync(new { message, code }, RequestCt);
    }
}
