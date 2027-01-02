using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Services;
using RookHub.Api.Services.Repertoires;

namespace RookHub.Api.Controllers.Repertoires;

/// <summary>„Partien zählen als Wiederholung“ (Issue #91), siehe <see cref="RepertoireCountedGamesService"/>.</summary>
[ApiController]
[Route("api/repertoires/counted-games")]
[Authorize]
public class RepertoireCountedGamesController(RepertoireCountedGamesService counted) : BaseApiController
{
    [HttpGet("settings")]
    public async Task<ActionResult<GameCountSettingsDto>> Settings(CancellationToken ct) => Ok(await counted.GetSettingsAsync(GetUserId(), ct));

    [HttpPut("settings")]
    public async Task<ActionResult<GameCountSettingsDto>> SaveSettings([FromBody] GameCountSettingsRequestDto dto, CancellationToken ct) =>
        Ok(await counted.SaveSettingsAsync(GetUserId(), dto, DateTime.UtcNow, ct));

    /// <summary>Gleich werten, statt auf den Hintergrunddienst zu warten.</summary>
    [HttpPost("run")]
    [EnableRateLimiting(RateLimitPartitions.RepertoireScanPolicy)]
    public async Task<ActionResult<GameCountRunDto>> Run(CancellationToken ct) => Ok(await counted.RunAsync(GetUserId(), true, DateTime.UtcNow, ct));

    [HttpGet]
    public async Task<ActionResult<CountedGamesDto>> List([FromQuery] int skip, CancellationToken ct) => Ok(await counted.ListAsync(GetUserId(), skip, ct));

    /// <summary>„Nicht werten“ oder „Doch werten“.</summary>
    [HttpPut("{id:int}")]
    public async Task<ActionResult<CountedGameDto>> SetCounted(int id, [FromBody] GameCountedRequestDto dto, CancellationToken ct) =>
        Ok(await counted.SetCountedAsync(GetUserId(), id, dto.Counted, ct));
}
