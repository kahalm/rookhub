using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Services;
using RookHub.Api.Services.Repertoires;

namespace RookHub.Api.Controllers.Repertoires;

/// <summary>Seite „Pläne“ eines Repertoires (<c>docs/api/plaene.md</c>). Lesen darf, wer das Repertoire lesen darf; sonst 404.</summary>
[ApiController]
[Route("api/repertoires/{id:int}/plans")]
[Authorize]
public class RepertoirePlansController(RepertoirePlanService plans, RepertoirePlanRuleService rules) : BaseApiController
{
    /// <summary>Kapitel des Repertoires mit Linienzahl und trainierter Farbe.</summary>
    [HttpGet("chapters")]
    [EnableRateLimiting(RateLimitPartitions.RepertoirePlansPolicy)]
    public async Task<ActionResult<PlanChaptersDto>> Chapters(int id, CancellationToken ct)
        => Ok(await plans.ChaptersAsync(GetUserId(), id, ct));

    /// <summary>Linien, Züge je Figur und vorgeschlagene Merkregeln eines Kapitels, gerechnet aus der PGN.</summary>
    [HttpGet]
    [EnableRateLimiting(RateLimitPartitions.RepertoirePlansPolicy)]
    public async Task<ActionResult<PlanChapterDto>> Chapter(int id, [FromQuery] string? chapter, CancellationToken ct,
        [FromQuery] bool variations = false)
        => Ok(await plans.ChapterAsync(GetUserId(), id, chapter, ct, variations));

    /// <summary>Zwei bis vier eigene Züge (<c>moves</c>, mehrfach) gegenübergestellt: Stellungen, Merkmale, beste Merkregel.</summary>
    [HttpGet("compare")]
    [EnableRateLimiting(RateLimitPartitions.RepertoirePlansPolicy)]
    public async Task<ActionResult<PlanCompareDto>> Compare(int id, [FromQuery] string? chapter, [FromQuery] List<string>? moves,
        CancellationToken ct, [FromQuery] bool variations = false)
        => Ok(await plans.CompareAsync(GetUserId(), id, chapter, moves, ct, variations));

    /// <summary>Eine Regel zu ihrer Kennung (<c>key</c>), auch mit mehreren Bedingungen zugleich; unlesbar → 400.</summary>
    [HttpGet("rule")]
    [EnableRateLimiting(RateLimitPartitions.RepertoirePlansPolicy)]
    public async Task<ActionResult<PlanRuleDto>> Rule(int id, [FromQuery] string? chapter, [FromQuery] string? key, CancellationToken ct,
        [FromQuery] bool variations = false)
        => Ok(await plans.RuleAsync(GetUserId(), id, chapter, key, ct, variations));

    /// <summary>Festgehaltene Merkregeln des Kapitels (übernommen und verworfen), jede mit den Zahlen von heute.</summary>
    [HttpGet("rules")]
    [EnableRateLimiting(RateLimitPartitions.RepertoirePlansPolicy)]
    public async Task<ActionResult<List<SavedPlanRuleDto>>> Rules(int id, [FromQuery] string? chapter, CancellationToken ct,
        [FromQuery] bool variations = false)
        => Ok(await rules.ListAsync(GetUserId(), id, chapter, ct, variations));

    /// <summary>Merkregel übernehmen, umformulieren, mit Notiz versehen oder verwerfen (legt an oder ändert).</summary>
    [HttpPut("rules")]
    public async Task<ActionResult<SavedPlanRuleDto>> Save(int id, [FromBody] SavePlanRuleRequest request, CancellationToken ct)
        => Ok(await rules.SaveAsync(GetUserId(), id, request, ct));

    /// <summary>Festgehaltene Merkregel wieder lösen: sie ist danach wieder ein bloßer Vorschlag.</summary>
    [HttpDelete("rules/{ruleId:int}")]
    public async Task<IActionResult> Delete(int id, int ruleId, CancellationToken ct)
    {
        await rules.DeleteAsync(GetUserId(), id, ruleId, ct);
        return NoContent();
    }

    /// <summary>Merkregeln eines Kapitels, das es nicht mehr gibt, in ein vorhandenes übernehmen. Antwort: was noch ohne Kapitel ist.</summary>
    [HttpPost("rules/move")]
    public async Task<ActionResult<List<PlanOrphanDto>>> Move(int id, [FromBody] MovePlanRulesRequest request, CancellationToken ct)
        => Ok(await rules.MoveAsync(GetUserId(), id, request, ct));

    /// <summary>Alle Merkregeln eines Kapitels löschen, das es nicht mehr gibt (sonst 400). Antwort: was noch ohne Kapitel ist.</summary>
    [HttpDelete("rules")]
    public async Task<ActionResult<List<PlanOrphanDto>>> DeleteOrphans(int id, [FromQuery] string? chapter, CancellationToken ct)
        => Ok(await rules.DeleteOrphansAsync(GetUserId(), id, chapter, ct));
}
