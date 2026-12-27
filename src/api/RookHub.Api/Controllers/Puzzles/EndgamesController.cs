using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using RookHub.Api.Authorization;
using RookHub.Api.DTOs.Puzzles;
using RookHub.Api.Services.Puzzles;

namespace RookHub.Api.Controllers.Puzzles;

/// <summary>Endspieltrainer: Fortschritt und Einstellungen im Konto (docs/api/endspieltrainer.md).</summary>
[ApiController]
[Route("api/endgames")]
[Authorize]
public class EndgamesController : BaseApiController
{
    private readonly EndgameProgressService _service;

    public EndgamesController(EndgameProgressService service) => _service = service;

    [HttpGet("progress")]
    public async Task<ActionResult<EndgameProgressDto>> GetProgress(CancellationToken ct) => Ok(await _service.GetAsync(GetUserId(), ct));

    [HttpPut("progress")]
    [DenyWhileImpersonating]
    [RequestSizeLimit(EndgameProgressService.MaxRequestBytes)]
    public async Task<ActionResult<EndgameProgressDto>> SaveProgress([FromBody] SaveEndgameProgressDto dto, CancellationToken ct) =>
        Ok(await _service.SyncAsync(GetUserId(), dto, ct));
}
