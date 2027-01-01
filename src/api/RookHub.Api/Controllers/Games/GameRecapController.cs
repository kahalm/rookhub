using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using RookHub.Api.DTOs;
using RookHub.Api.Services;
using RookHub.Api.Services.Games;
using RookHub.Api.DTOs.Games;

namespace RookHub.Api.Controllers.Games;

/// <summary>„Kurz erzählt" (0.541.0) — die Nacherzählung der EIGENEN Partie. Eigene Klasse unter derselben Route wie
/// <see cref="GamesController"/>; die geteilte Ansicht bekommt den Text über <see cref="SharedGameDto.Recap"/>.</summary>
[ApiController]
[Route("api/games")]
[Authorize]
public class GameRecapController : BaseApiController
{
    private readonly GameRecapService _service;
    private readonly IGameReviewTextScheduler _scheduler;

    public GameRecapController(GameRecapService service, IGameReviewTextScheduler scheduler)
    {
        _service = service;
        _scheduler = scheduler;
    }

    /// <summary>Die Nacherzählung. Fehlt sie bei fertiger Analyse — eine Analyse von vor 0.541.0, oder der Lauf danach ist
    /// gescheitert —, wird sie im Hintergrund geschrieben und <c>pending</c> gesetzt; die Seite fragt später nach. Auch in der
    /// Sperrzeit der Spark: wer die Partie öffnet, wartet auf genau diesen einen Text (0.585.0). Ist das Schreiben für diese
    /// Partie gerade gescheitert (<see cref="GameRecapFailures"/>), kein neuer Versuch und kein <c>pending</c> (A6-012).
    /// Ein Text einer älteren Fassung (<see cref="GameRecapService.CurrentVersion"/>) kommt unverändert zurück und wird unter
    /// denselben Bedingungen im Hintergrund ersetzt. NUR hier: dieser Abruf verlangt Anmeldung und die eigene Partie —
    /// Teilen-Link und Link-Vorschau lesen nur.</summary>
    [HttpGet("{id:int}/recap")]
    public async Task<ActionResult<GameRecapDto>> Get(int id, CancellationToken ct)
    {
        var dto = await _service.GetAsync(GetUserId(), id, ct);
        if (dto == null) return NotFound();
        if ((dto.Text == null || dto.Outdated) && dto.Available && dto.HasAnalysis && !_service.RecentlyFailed(id))
        {
            _scheduler.ScheduleRecap(id);
            dto.Pending = true;
        }
        return Ok(dto);
    }
}
