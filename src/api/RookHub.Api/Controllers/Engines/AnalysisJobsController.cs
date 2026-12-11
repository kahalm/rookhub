using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using RookHub.Api.DTOs;
using RookHub.Api.Services;
using RookHub.Api.Services.Engines;
using RookHub.Api.DTOs.Engines;

namespace RookHub.Api.Controllers.Engines;

/// <summary>
/// Hintergrund-Analyseaufträge des Users: „diese Stellung bis Tiefe N mit K Linien rechnen, sobald die
/// Hintergrund-Engine frei ist". Abgearbeitet vom <see cref="AnalysisJobWorker"/> (pausiert, während der
/// User live extern rechnet). Ergebnis = letzte Broker-Zeile als opakes JSON (Frontend mappt wie live).
/// </summary>
[ApiController]
[Route("api/analysis-jobs")]
[Authorize]
public class AnalysisJobsController : BaseApiController
{
    private readonly AnalysisJobService _jobs;
    private readonly AnalysisJobLive _live;

    public AnalysisJobsController(AnalysisJobService jobs, AnalysisJobLive live) { _jobs = jobs; _live = live; }

    /// <summary>Eigene Aufträge. <c>includeHidden=true</c> (1.108.0) blendet zusätzlich die offenen Aufträge ein, die die
    /// Liste sonst verbirgt (Zugvergleiche, Stapel-Analysen, Taktik-Ernte, Vorausanalysen) — mit <c>hidden</c> als Kennzeichen.
    /// <c>analysis=&lt;GameAnalysisId&gt;</c> (1.138.0) liefert stattdessen nur die offenen Aufträge dieser einen Partie-Analyse
    /// (Link „Fehleranalyse läuft“ der Partieseite).</summary>
    [HttpGet]
    public async Task<ActionResult<List<AnalysisJobDto>>> List([FromQuery] bool includeHidden, [FromQuery] int? analysis, CancellationToken ct)
        => Ok(analysis is int id
            ? await _jobs.ListForAnalysisAsync(GetUserId(), id, ct)
            : await _jobs.ListAsync(GetUserId(), includeHidden, ct));

    /// <summary>Nur der laufende Stand (Tiefe/Tempo/Zeit) der gerade rechnenden Aufträge — ohne Datenbank,
    /// damit die Liste ihn im Sekundentakt holen kann. Literal-Route vor <c>{id:int}</c>.</summary>
    [HttpGet("live")]
    public ActionResult<List<AnalysisJobLiveDto>> Live()
        => Ok(_live.ForUser(GetUserId(), DateTime.UtcNow));

    /// <summary>Ein einzelner eigener Auftrag (Ansicht „Brett + Stand" auf den gemerkten Stellungen); 404 fremd/unbekannt.</summary>
    [HttpGet("{id:int}")]
    public async Task<ActionResult<AnalysisJobDto>> Get(int id, CancellationToken ct)
    {
        var dto = await _jobs.GetAsync(GetUserId(), id, ct);
        return dto is null ? NotFound() : Ok(dto);
    }

    [HttpPost]
    public async Task<ActionResult<AnalysisJobDto>> Create([FromBody] CreateAnalysisJobRequest request, CancellationToken ct)
    {
        try
        {
            var dto = await _jobs.CreateAsync(GetUserId(), request, ct);
            return CreatedAtAction(nameof(List), null, dto);
        }
        catch (ArgumentException ex) { return BadRequest(new { message = ex.Message }); }
        catch (InvalidOperationException ex) { return BadRequest(new { message = ex.Message }); }
    }

    /// <summary>Mehrere Stellungen auf einmal (Mehrfachauswahl) — Übersprungene kommen mit Grund zurück, kein 4xx dafür.</summary>
    [HttpPost("batch")]
    public async Task<ActionResult<AnalysisJobBatchResult>> CreateBatch([FromBody] CreateAnalysisJobsBatchRequest request, CancellationToken ct)
    {
        try { return Ok(await _jobs.CreateManyAsync(GetUserId(), request, ct)); }
        catch (ArgumentException ex) { return BadRequest(new { message = ex.Message }); }
        catch (InvalidOperationException ex) { return BadRequest(new { message = ex.Message }); }
    }

    [HttpPut("{id:int}")]
    public async Task<ActionResult<AnalysisJobDto>> Update(int id, [FromBody] UpdateAnalysisJobRequest request, CancellationToken ct)
    {
        try
        {
            // IsAdmin: Tiefe/Linien/Engine eines Auftrags auf der Haus-Engine ändert nur ein Admin.
            var dto = await _jobs.UpdateAsync(GetUserId(), id, request, IsAdmin, ct);
            return dto is null ? NotFound() : Ok(dto);
        }
        catch (ArgumentException ex) { return BadRequest(new { message = ex.Message }); }
    }

    /// <summary>Auftrag neu anstoßen (nach „gescheitert" oder gefühltem Stillstand) — Ergebnis bleibt erhalten.</summary>
    [HttpPost("{id:int}/restart")]
    public async Task<ActionResult<AnalysisJobDto>> Restart(int id, CancellationToken ct)
    {
        var dto = await _jobs.RestartAsync(GetUserId(), id, ct);
        return dto is null ? NotFound() : Ok(dto);
    }

    [HttpDelete("{id:int}")]
    public async Task<IActionResult> Delete(int id, CancellationToken ct)
        => await _jobs.DeleteAsync(GetUserId(), id, ct) ? NoContent() : NotFound();
}
