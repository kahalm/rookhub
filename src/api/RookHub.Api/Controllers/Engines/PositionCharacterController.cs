using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using RookHub.Api.DTOs.Engines;
using RookHub.Api.Services;
using RookHub.Api.Services.Engines;

namespace RookHub.Api.Controllers.Engines;

/// <summary>Wie schwer ist eine Stellung für die Seite am Zug (Issue #46)? Die Linien bringt der Aufrufer mit, seine Engine
/// hat sie schon gerechnet; der Server steuert Maia bei.</summary>
[ApiController]
[Route("api/position-character")]
[Authorize]
[EnableRateLimiting(RateLimitPartitions.PositionCharacterPolicy)]
public class PositionCharacterController(MaiaService maia) : BaseApiController
{
    [HttpPost]
    public ActionResult<PositionCharacterDto> Rate([FromBody] PositionCharacterRequest request)
    {
        try { return Ok(PositionCharacter.Rate(request, maia)); }
        catch (ArgumentException ex) { return BadRequest(new { message = ex.Message }); }
    }

    /// <summary>Beide Seiten entlang der Hauptvariante.</summary>
    [HttpPost("line")]
    public ActionResult<PositionCharacterLineResultDto> RateLine([FromBody] PositionCharacterLineRequest request)
    {
        try { return Ok(PositionCharacter.RateLine(request, maia)); }
        catch (ArgumentException ex) { return BadRequest(new { message = ex.Message }); }
    }
}
