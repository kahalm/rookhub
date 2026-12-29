using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using RookHub.Api.DTOs.Engines;
using RookHub.Api.Services;
using RookHub.Api.Services.Engines;

namespace RookHub.Api.Controllers.Engines;

/// <summary>„Ohne Engine analysieren" (0.855.0): eigener Zugbaum je Partie, Bewertungen erst nach dem Einschalten der Engine.
/// Regeln: <see cref="LineStudyService"/>.</summary>
[ApiController]
[Route("api/line-studies")]
[Authorize]
public class LineStudiesController(LineStudyService studies) : BaseApiController
{
    /// <summary>Der Baum zu einer Partie (<c>?key=</c>) — 404, solange es keinen gibt. <c>analyze=false</c> = nur lesen, die Engine
    /// rechnet dafür nichts (Export).</summary>
    [HttpGet]
    public async Task<ActionResult<LineStudyDto>> Get([FromQuery] string? key, CancellationToken ct, [FromQuery] bool analyze = true)
        => await studies.GetAsync(GetUserId(), key, ct, analyze) is { } s ? Ok(s) : NotFound();

    /// <summary>Anlegen oder ersetzen (je Nutzer und <c>gameKey</c> einer); 400 bei ungültigem Baum, 409 mit <c>createOnly</c>,
    /// wenn es den Baum schon gibt (F2-002).</summary>
    [HttpPut]
    public async Task<ActionResult<LineStudyDto>> Save([FromBody] SaveLineStudyRequest req, CancellationToken ct)
    {
        try
        {
            return await studies.SaveAsync(GetUserId(), req, ct) is { } s
                ? Ok(s)
                : Conflict(ApiErrorResponses.Body("Line study already exists", null));
        }
        catch (ArgumentException ex) { return BadRequest(new { message = ex.Message }); }
    }

    /// <summary>Baum an seiner Partie ablegen und mit einer vorhandenen Analyse zusammenführen; 204, wenn nichts Eigenes darin
    /// steckt.</summary>
    [HttpPost("merge")]
    public async Task<ActionResult<LineStudyDto>> Merge([FromBody] MergeLineStudyRequest req, CancellationToken ct)
    {
        try { return await studies.MergeAsync(GetUserId(), req, ct) is { } s ? Ok(s) : NoContent(); }
        catch (ArgumentException ex) { return BadRequest(new { message = ex.Message }); }
    }

    /// <summary>Engine einschalten.</summary>
    [HttpPost("{id:int}/reveal")]
    public async Task<ActionResult<LineStudyDto>> Reveal(int id, CancellationToken ct)
        => await studies.RevealAsync(GetUserId(), id, ct) is { } s ? Ok(s) : NotFound();

    /// <summary>Fortschritt; die Bewertungen je Stellung erst nach dem Einschalten.</summary>
    [HttpGet("{id:int}/evals")]
    public async Task<ActionResult<LineStudyEvalsDto>> Evals(int id, CancellationToken ct)
        => await studies.EvalsAsync(GetUserId(), id, ct) is { } e ? Ok(e) : NotFound();
}
