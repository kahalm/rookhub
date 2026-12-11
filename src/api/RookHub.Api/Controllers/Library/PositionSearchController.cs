using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using RookHub.Api.Models;
using RookHub.Api.DTOs.Library;
using RookHub.Api.Services.Accounts;
using RookHub.Api.Services.PositionSearch;

namespace RookHub.Api.Controllers.Library;

/// <summary>
/// Stellungssuche des Analysebretts (1.139.0) neben „In welchen Repertoires?": „In welchen Partien?" und „In welchen
/// Büchern?". Beide lesen nur vorhandene Indizes und antworten begrenzt (Seiten, Deckel) — siehe
/// <see cref="PositionGameSearch"/> und <see cref="PositionBookSearch"/>. Unbrauchbare FEN = 400.
/// </summary>
[ApiController]
[Route("api/position-search")]
[Authorize]
public class PositionSearchController(PositionGameSearch games, PositionBookSearch books, PermissionResolver? permissions = null)
    : BaseApiController
{
    /// <param name="source"><c>library</c> (Vorgabe) oder <c>mine</c>.</param>
    [HttpGet("games")]
    public async Task<ActionResult<PositionGamesResultDto>> Games([FromQuery] string fen, CancellationToken ct,
        [FromQuery] string? source = null, [FromQuery] int? minElo = null, [FromQuery] int? maxElo = null,
        [FromQuery] int? fromYear = null, [FromQuery] int? toYear = null, [FromQuery] int skip = 0, [FromQuery] int take = 20)
    {
        if (string.IsNullOrWhiteSpace(fen)) return BadRequest(new { message = "FEN is required." });
        return source == "mine"
            ? Ok(await games.MineAsync(GetUserId(), fen, skip, take, ct))
            : Ok(await games.LibraryAsync(fen, new PositionGameSearch.Filter(minElo, maxElo, fromYear, toYear), skip, take, ct));
    }

    [HttpGet("books")]
    public async Task<ActionResult<PositionBooksResultDto>> Books([FromQuery] string fen, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(fen)) return BadRequest(new { message = "FEN is required." });
        var manageAll = await HasPermissionAsync(permissions, Permissions.EbooksManage);
        return Ok(await books.SearchAsync(GetUserId(), manageAll, fen, ct));
    }
}
