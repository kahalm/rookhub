using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using RookHub.Api.DTOs.Engines;
using RookHub.Api.Services.Engines.AnalysisRooms;

namespace RookHub.Api.Controllers.Engines;

/// <summary>
/// „Meine Analyseräume“ (1.103.0, <c>docs/api/analyseraeume.md</c>): Liste, umbenennen, löschen — nur mit Konto. Eigener
/// Controller, weil <see cref="AnalysisRoomsController"/> als Ganzes <c>[AllowAnonymous]</c> ist (das schlüge ein
/// <c>[Authorize]</c> an einer Aktion). Gleicher Pfad; die Literal-Route <c>mine</c> gewinnt vor <c>{token}</c>.
/// </summary>
[ApiController]
[Route("api/analysis-rooms")]
[Authorize]
public class MyAnalysisRoomsController : BaseApiController
{
    private readonly AnalysisRoomService _rooms;

    public MyAnalysisRoomsController(AnalysisRoomService rooms) => _rooms = rooms;

    private CancellationToken RequestCt => HttpContext?.RequestAborted ?? default;

    /// <summary>„Meine Analyseräume“ (1.103.0, Konto): eigene Räume und solche, denen das Konto beigetreten ist.</summary>
    [HttpGet("mine")]
    public async Task<IActionResult> Mine()
    {
        Response.Headers.CacheControl = "no-store";
        return Ok(await _rooms.ListMineAsync(GetUserId(), RequestCt));
    }

    /// <summary>Raum umbenennen (1.103.0) — nur das Besitzer-Konto (403 <c>room_not_owner</c>).</summary>
    [HttpPut("{token}/title")]
    public async Task<IActionResult> Rename(string token, [FromBody] RenameAnalysisRoomRequest? req) =>
        OwnerResult(await _rooms.RenameAsync(token, GetUserId(), req?.Title, RequestCt));

    /// <summary>Raum löschen (1.103.0) — nur das Besitzer-Konto. Ein Mitglied nimmt ihn damit nur aus seiner Liste.</summary>
    [HttpDelete("{token}")]
    public async Task<IActionResult> Delete(string token)
    {
        var userId = GetUserId();
        var result = await _rooms.DeleteAsync(token, userId, RequestCt);
        if (result == AnalysisRoomService.OwnerResult.Forbidden && await _rooms.LeaveListAsync(token, userId, RequestCt)) return NoContent();
        return OwnerResult(result);
    }

    private IActionResult OwnerResult(AnalysisRoomService.OwnerResult result) => result switch
    {
        AnalysisRoomService.OwnerResult.Ok => NoContent(),
        AnalysisRoomService.OwnerResult.Forbidden => StatusCode(StatusCodes.Status403Forbidden,
            new { message = "Only the owner can do this.", code = "room_not_owner" }),
        _ => NotFound(new { message = "Room not found.", code = "room_not_found" }),
    };
}
