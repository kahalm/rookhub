using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Services.Repertoires;

namespace RookHub.Api.Controllers.Repertoires;

/// <summary>Lernziele der Seite „Lernplan“ (#88).</summary>
[ApiController]
[Route("api/learning-goals")]
[Authorize]
public class LearningGoalController(LearningGoalService goals) : BaseApiController
{
    [HttpGet]
    public async Task<ActionResult<List<LearningGoalDto>>> List(CancellationToken ct) => Ok(await goals.ListAsync(GetUserId(), ct));

    [HttpPost]
    public async Task<ActionResult<LearningGoalDto>> Create([FromBody] LearningGoalRequest req, CancellationToken ct)
        => Ok(await goals.CreateAsync(GetUserId(), req, ct));

    [HttpPut("{id:int}")]
    public async Task<ActionResult<LearningGoalDto>> Update(int id, [FromBody] LearningGoalRequest req, CancellationToken ct)
        => Ok(await goals.UpdateAsync(GetUserId(), id, req, ct));

    [HttpDelete("{id:int}")]
    public async Task<IActionResult> Delete(int id, CancellationToken ct)
    {
        await goals.DeleteAsync(GetUserId(), id, ct);
        return NoContent();
    }
}
