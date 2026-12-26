using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Services.Repertoires;

namespace RookHub.Api.Controllers.Repertoires;

/// <summary>Seite „Pläne“ eines Repertoires (<c>docs/api/plaene.md</c>). Lesen darf, wer das Repertoire lesen darf; sonst 404.</summary>
[ApiController]
[Route("api/repertoires/{id:int}/plans")]
[Authorize]
public class RepertoirePlansController(RepertoirePlanService plans) : BaseApiController
{
    /// <summary>Kapitel des Repertoires mit Linienzahl und trainierter Farbe.</summary>
    [HttpGet("chapters")]
    public async Task<ActionResult<PlanChaptersDto>> Chapters(int id, CancellationToken ct)
        => Ok(await plans.ChaptersAsync(GetUserId(), id, ct));

    /// <summary>Linien, Züge je Figur und vorgeschlagene Merkregeln eines Kapitels, gerechnet aus der PGN.</summary>
    [HttpGet]
    public async Task<ActionResult<PlanChapterDto>> Chapter(int id, [FromQuery] string? chapter, CancellationToken ct)
        => Ok(await plans.ChapterAsync(GetUserId(), id, chapter, ct));
}
