using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using RookHub.Api.DTOs.Games;
using RookHub.Api.Services.Games;

namespace RookHub.Api.Controllers.Games;

/// <summary>„Partien am Brett“ als Trainingszeit: was eine eigene klassische Partie zählt, und eigene Angabe dazu.</summary>
[ApiController]
[Route("api/games")]
[Authorize]
public class BoardGameTimeController(BoardGameTimeService service) : BaseApiController
{
    /// <summary>Alle eigenen Partien am Brett samt gespielten Runden ohne gespeicherte Partie, auch die, die nicht zählen (mit Grund). Literal-Route vor {id}.</summary>
    [HttpGet("board-time")]
    public async Task<ActionResult<List<BoardGameTimeDto>>> List(CancellationToken ct) => Ok(await service.ListAsync(GetUserId(), ct));

    /// <summary>Eine Partie; 204 = keine eigene Partie am Brett (Online, fremd).</summary>
    [HttpGet("{id:int}/board-time")]
    public async Task<ActionResult<BoardGameTimeDto>> Get(int id, CancellationToken ct)
        => await service.GetAsync(GetUserId(), id, ct) is { } dto ? Ok(dto) : NoContent();

    [HttpPut("{id:int}/board-time")]
    public async Task<ActionResult<BoardGameTimeDto>> Set(int id, [FromBody] BoardGameTimeInputDto input, CancellationToken ct)
        => await service.SetAsync(GetUserId(), id, input.Minutes, ct) is { } dto ? Ok(dto) : NotFound();
}
