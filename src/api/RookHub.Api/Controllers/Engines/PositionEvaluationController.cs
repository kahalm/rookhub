using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using RookHub.Api.DTOs.Engines;
using RookHub.Api.Services;
using RookHub.Api.Services.Engines;

namespace RookHub.Api.Controllers.Engines;

/// <summary>Bewertungen einzelner Stellungen für den Gesamtbaum: nachschlagen und im Browser gerechnete merken.</summary>
[ApiController]
[Route("api/position-evaluations")]
[Authorize]
public class PositionEvaluationController(PositionEvaluationService evaluations) : BaseApiController
{
    /// <summary>Bekannte Bewertungen; Stellungen ohne Wert fehlen in der Antwort. POST, weil FENs zu lang für die Adresse sind.</summary>
    [HttpPost("lookup")]
    [EnableRateLimiting(RateLimitPartitions.PositionEvaluationLookupPolicy)]
    public async Task<ActionResult<List<PositionEvaluationDto>>> Lookup([FromBody] PositionEvaluationLookupRequest request, CancellationToken ct)
    {
        try { return Ok(await evaluations.FindAsync(GetUserId(), request.Fens, ct)); }
        catch (ArgumentException ex) { return BadRequest(new { message = ex.Message }); }
    }

    [HttpPut]
    public async Task<IActionResult> Save([FromBody] SavePositionEvaluationRequest request, CancellationToken ct)
    {
        try { await evaluations.SaveAsync(GetUserId(), request, ct); }
        catch (ArgumentException ex) { return BadRequest(new { message = ex.Message }); }
        return NoContent();
    }
}
