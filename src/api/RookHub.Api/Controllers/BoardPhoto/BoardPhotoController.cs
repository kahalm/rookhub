using System.Globalization;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using RookHub.Api.DTOs.BoardPhoto;
using RookHub.Api.Services.BoardPhoto;

namespace RookHub.Api.Controllers.BoardPhoto;

/// <summary>„Stellung aus Bild“ am Analysebrett: nur angemeldet, weil jede Lesung den Betreiber Geld kostet.</summary>
[ApiController]
[Route("api/board-photo")]
[Authorize]
public class BoardPhotoController(BoardPhotoService service) : BaseApiController
{
    [HttpGet("status")]
    public async Task<ActionResult<BoardPhotoStatusDto>> Status(CancellationToken ct) => Ok(await service.StatusAsync(GetUserId(), ct));

    /// <summary>Brettausschnitt lesen (multipart: <c>file</c> = JPEG/PNG/WebP, <c>corners</c> = acht Zahlen mit Komma, die
    /// Ecken der 64 Felder a1, a8, h8, h1 als x,y in Pixeln des Ausschnitts). Absage mit <c>{ reason }</c>: 400
    /// <c>noFile</c>/<c>tooLarge</c>/<c>unsupportedImage</c>/<c>invalidCorners</c>, 409 <c>monthlyBudget</c>/<c>dailyLimit</c>,
    /// 503 <c>notAvailable</c>, 422 <c>refused</c>/<c>failed</c>
    /// (bewusst kein 429/502: die deuten Browser und nginx als Überlast bzw. Ausfall).</summary>
    [HttpPost]
    [RequestSizeLimit(BoardPhotoService.MaxUploadBytes + 64 * 1024)]
    [RequestFormLimits(MultipartBodyLengthLimit = BoardPhotoService.MaxUploadBytes + 64 * 1024)]
    public async Task<ActionResult<BoardPhotoResultDto>> Read([FromForm] IFormFile? file, [FromForm] string? corners, CancellationToken ct)
    {
        if (file is not { Length: > 0 }) return Refuse(StatusCodes.Status400BadRequest, "noFile");
        if (file.Length > BoardPhotoService.MaxUploadBytes) return Refuse(StatusCodes.Status400BadRequest, "tooLarge");
        if (ParseCorners(corners) is not { } points) return Refuse(StatusCodes.Status400BadRequest, "invalidCorners");
        using var ms = new MemoryStream();
        await file.CopyToAsync(ms, ct);
        var (result, reason) = await service.ReadAsync(GetUserId(), ms.ToArray(), points, ct);
        return reason switch
        {
            null => Ok(result),
            BoardPhotoBudget.MonthlyBudget or BoardPhotoBudget.DailyLimit => Refuse(StatusCodes.Status409Conflict, reason),
            "notAvailable" => Refuse(StatusCodes.Status503ServiceUnavailable, reason),
            "refused" or "failed" => Refuse(StatusCodes.Status422UnprocessableEntity, reason),
            _ => Refuse(StatusCodes.Status400BadRequest, reason),
        };
    }

    private ObjectResult Refuse(int status, string reason) =>
        StatusCode(status, new { reason, message = "The position could not be read from the picture." });

    internal static PhotoPoint[]? ParseCorners(string? text)
    {
        var parts = (text ?? "").Split(',');
        if (parts.Length != 8) return null;
        var n = new double[8];
        for (var i = 0; i < 8; i++)
            if (!double.TryParse(parts[i], NumberStyles.Float, CultureInfo.InvariantCulture, out n[i]) || !double.IsFinite(n[i])) return null;
        return Enumerable.Range(0, 4).Select(i => new PhotoPoint(n[2 * i], n[2 * i + 1])).ToArray();
    }
}
