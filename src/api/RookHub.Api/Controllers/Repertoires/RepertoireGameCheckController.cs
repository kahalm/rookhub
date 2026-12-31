using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Services;
using RookHub.Api.Services.Repertoires;

namespace RookHub.Api.Controllers.Repertoires;

/// <summary>„Partien prüfen“ (Issue #91): eigene Partien gegen die eigenen Repertoires, siehe <see cref="RepertoireGameCheckService"/>.</summary>
[ApiController]
[Route("api/repertoires/game-check")]
[Authorize]
public class RepertoireGameCheckController(RepertoireGameCheckService check) : BaseApiController
{
    /// <summary>Prüft auf Knopfdruck, spielt dabei bis zu <see cref="RepertoireGameCheckService.MaxGames"/> Partien nach.</summary>
    [HttpPost]
    [EnableRateLimiting(RateLimitPartitions.RepertoireScanPolicy)]
    public async Task<ActionResult<GameCheckResultDto>> Check([FromBody] GameCheckRequestDto dto, CancellationToken ct) =>
        Ok(await check.CheckAsync(GetUserId(), dto, ct));

    /// <summary>Eine Abweichung ausblenden oder wieder zeigen.</summary>
    [HttpPut("hidden")]
    public async Task<IActionResult> SetHidden([FromBody] GameCheckHideDto dto, CancellationToken ct)
    {
        await check.SetHiddenAsync(GetUserId(), dto, ct);
        return NoContent();
    }
}
