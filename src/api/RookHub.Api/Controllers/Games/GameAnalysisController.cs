using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.AspNetCore.Mvc;
using RookHub.Api.DTOs;
using RookHub.Api.Services;
using RookHub.Api.Models;
using RookHub.Api.Authorization;
using RookHub.Api.Services.Engines;
using RookHub.Api.Services.Games;
using RookHub.Api.Services.Accounts;
using RookHub.Api.DTOs.Games;

namespace RookHub.Api.Controllers.Games;

/// <summary>
/// Partie-Analysen: ein PGN einwerfen und jede Stellung von der Hintergrund-Engine durchrechnen
/// lassen. Vorstufe der Punktepartie und für sich nützlich — bisher ging nur Stellung für Stellung
/// (<see cref="AnalysisJobController"/>).
/// </summary>
[ApiController]
[Route("api/game-analyses")]
[Authorize]
public class GameAnalysisController : BaseApiController
{
    private readonly GameAnalysisService _service;
    private readonly AnalysisJobLive _live;
    private readonly PermissionResolver? _permissions;

    public GameAnalysisController(GameAnalysisService service, AnalysisJobLive live, PermissionResolver? permissions = null)
    {
        _service = service;
        _live = live;
        _permissions = permissions;
    }

    /// <summary>Darf die Vereinspartien sehen (<c>league.view</c>, live) — dann auch deren zweite Engine (0.684.0).</summary>
    private async Task<bool> ClubReaderAsync(CancellationToken ct) =>
        User.IsInRole("Admin") || (_permissions != null
            ? (await _permissions.GetAsync(GetUserId(), ct)).Has(Permissions.LeagueView)
            : User.HasClaim(PermissionAuthorizationHandler.PermissionClaimType, Permissions.LeagueView));

    /// <summary>Eigene Analysen. <c>includeSavedGames=true</c> (die Seite „Partie-Analysen") nimmt die ueber
    /// eine gespeicherte Partie angestossenen mit — dort steht ihr Fortschritt; die Punktepartie-Seite laesst
    /// sie weiter weg, denn dort will niemand seine chess.com-Partie als Punktepartie sehen.</summary>
    [HttpGet]
    public async Task<ActionResult<List<GameAnalysisDto>>> List([FromQuery] bool includeSavedGames = false, CancellationToken ct = default)
        => Ok(await _service.ListAsync(GetUserId(), ct, includeSavedGames));

    /// <summary>
    /// Der kuratierte Bestand: Partien, die JEDER als Punktepartie spielen darf — auch ohne
    /// Anmeldung. Bewusst OHNE die Zugliste (die steckt nur im Detail-Abruf, und der bleibt auf
    /// eigene Analysen beschraenkt): hier gibt es Kopfdaten und Fortschritt, nicht die Partie.
    /// Literal-Route VOR <c>{id:int}</c>.
    /// </summary>
    [HttpGet("public")]
    [AllowAnonymous]
    [EnableRateLimiting("anonymous-read")]
    public async Task<ActionResult<List<GameAnalysisDto>>> ListPublic(CancellationToken ct,
        [FromQuery] string? line = null, [FromQuery] string? fen = null)
        => Ok(await _service.ListPublicAsync(ct, line, fen));

    /// <summary>Partie in den kuratierten Bestand aufnehmen bzw. herausnehmen — Besitzer der
    /// Analyse oder Admin. Aendert NICHTS an der Analyse selbst, nur daran, wer sie spielen
    /// darf.</summary>
    [HttpPut("{id:int}/public")]
    public async Task<ActionResult<object>> SetPublic(int id, [FromBody] SetGameAnalysisPublicRequest req,
        CancellationToken ct)
    {
        var result = await _service.SetPublicAsync(GetUserId(), IsAdmin, id, req.IsPublic, ct);
        return result is null
            ? NotFound(new { message = "Analysis not found." })
            : Ok(new { isPublic = result.Value });
    }

    /// <summary>Tempo und Restdauer der eigenen Analysen, aus den Zeitstempeln der gerechneten
    /// Stellungen — dazu, wie viele Engines GERADE rechnen und wie schnell (aus dem Arbeitsspeicher,
    /// ohne DB). Literal-Route VOR <c>{id:int}</c>.</summary>
    [HttpGet("throughput")]
    public async Task<ActionResult<AnalysisThroughputDto>> Throughput(CancellationToken ct)
    {
        var userId = GetUserId();
        var dto = await _service.ThroughputAsync(userId, ct);
        (dto.RunningEngines, dto.NodesPerSecond) = _live.Summary(userId);
        (dto.MaxRunningEngines24h, dto.MaxNodesPerSecond24h) = _live.Peak(userId, DateTime.UtcNow);
        return Ok(dto);
    }

    [HttpGet("{id:int}")]
    public async Task<ActionResult<GameAnalysisDto>> Get(int id, CancellationToken ct)
    {
        var dto = await _service.GetAsync(GetUserId(), id, ct);
        return dto is null ? NotFound(new { message = "Analysis not found." }) : Ok(dto);
    }

    /// <summary>Konvergenz einer Knotenanalyse (Zwischenstände je Schwelle gegen das Ziel) — nur die eigene Analyse.</summary>
    /// <summary>Weitere eigene Analysen derselben Partie (gleiche Zugfolge) — für den Umschalter „Stockfish | Lc0 | beide"
    /// auf der Partieseite (0.682.0).</summary>
    [HttpPost("same-game")]
    public async Task<ActionResult<List<GameAnalysisAlternativeDto>>> SameGame([FromBody] SameGameRequest? req, CancellationToken ct)
        => Ok(await _service.SameGameAsync(GetUserId(), req?.Ucis, ct, await ClubReaderAsync(ct)));

    /// <summary>Die zweite Analyse (Lc0) des Besitzers am Teilen-Link (0.819.0) — ohne Anmeldung, nur zu GENAU dieser Partie.</summary>
    [HttpGet("shared/{token}/alternatives")]
    [AllowAnonymous]
    public async Task<ActionResult<List<GameAnalysisAlternativeDto>>> SharedAlternatives(string token, CancellationToken ct)
        => Ok(await _service.SharedAlternativesAsync(token, ct));

    /// <summary>Ihre Bewertungen im Format der Partiekurve; 404, wenn sie nicht zur geteilten Partie gehört.</summary>
    [HttpGet("shared/{token}/alternatives/{id:int}/evals")]
    [AllowAnonymous]
    public async Task<ActionResult<GameEvalsDto>> SharedAlternativeEvals(string token, int id, CancellationToken ct)
    {
        var dto = await _service.SharedAlternativeEvalsAsync(token, id, ct);
        return dto is null ? NotFound(new { message = "Analysis not found." }) : Ok(dto);
    }

    /// <summary>Bewertungen einer eigenen Analyse im Format der Partiekurve — nur die eigene.</summary>
    [HttpGet("{id:int}/evals")]
    public async Task<ActionResult<GameEvalsDto>> Evals(int id, CancellationToken ct)
    {
        var dto = await _service.EvalsOfAsync(GetUserId(), id, ct, await ClubReaderAsync(ct));
        return dto is null ? NotFound(new { message = "Analysis not found." }) : Ok(dto);
    }

    [HttpGet("{id:int}/convergence")]
    public async Task<ActionResult<ConvergenceDto>> Convergence(int id, CancellationToken ct)
    {
        var dto = await _service.ConvergenceAsync(GetUserId(), id, ct);
        return dto is null ? NotFound(new { message = "Analysis not found." }) : Ok(dto);
    }

    /// <summary>
    /// Eine Partie von Hand einreihen. Tiefe, Linienzahl und Engine darf dabei NUR ein Admin
    /// waehlen — bei allen anderen setzt der Server die Vorgaben.
    ///
    /// <para>Das Formular blendet die Felder fuer sie ohnehin aus; hier steht der Riegel, der es
    /// wahr macht. Ein verborgenes Feld, das der Server trotzdem annimmt, ist ein Vorhang und
    /// keine Grenze — und dahinter liegt fremde Rechenzeit: Tiefe 40 kostet grob das Zehnfache
    /// von 30, und gerechnet wird meist auf der Haus-Engine.</para>
    /// </summary>
    [HttpPost]
    public async Task<ActionResult<GameAnalysisDto>> Create([FromBody] CreateGameAnalysisRequest req, CancellationToken ct)
    {
        if (!IsAdmin && req is not null)
        {
            req.TargetDepth = null;
            req.MultiPv = null;
            req.EngineId = null;
            req.TargetNodes = null;
        }

        try
        {
            return Ok(await _service.CreateAsync(GetUserId(), req, ct));
        }
        catch (ArgumentException ex)
        {
            return BadRequest(new { message = ex.Message });
        }
        catch (InvalidOperationException ex)
        {
            // z. B. keine Hintergrund-Engine hinterlegt — der Nutzer soll das lesen, nicht raten.
            return BadRequest(new { message = ex.Message });
        }
    }

    /// <summary>
    /// Eine Partie auf der PUNKTEPARTIE-Seite einwerfen. Derselbe Weg wie <see cref="Create"/>, nur
    /// ohne Regler: Tiefe, Linienzahl und Engine bestimmt der Server. Literal-Route, also VOR
    /// <c>{id:int}</c> — bei POST gibt es dort zwar nichts zu verwechseln, aber die Reihenfolge
    /// bleibt so, wie die Datei sie sonst haelt.
    ///
    /// <para>Antwortet bei einer Absage 400 mit einem <c>reason</c> aus
    /// <see cref="GuessUploadReason"/>; die Seite formuliert daraus den Satz in der Sprache des
    /// Nutzers.</para>
    /// </summary>
    [HttpPost("guess")]
    public async Task<ActionResult<GameAnalysisDto>> CreateForGuess([FromBody] CreateGuessGameRequest req,
        CancellationToken ct)
    {
        var result = await _service.CreateForGuessAsync(GetUserId(), req, ct);
        return result.Analysis is null
            ? BadRequest(new { reason = result.Reason, message = "Game could not be accepted." })
            : Ok(result.Analysis);
    }

    /// <summary>Ob der Nutzer einwerfen darf und wie viele Partien noch frei sind — die Seite fragt
    /// das, BEVOR jemand ein PGN hineinkopiert.</summary>
    [HttpGet("guess/status")]
    public async Task<ActionResult<GuessUploadStatusDto>> GuessUploadStatus(CancellationToken ct)
        => Ok(await _service.GuessUploadStatusAsync(GetUserId(), ct));

    /// <summary>
    /// Die Partie noch einmal anstossen — alles, was nicht gerechnet ist, kommt frisch in die
    /// Warteschlange, und zwar auf einer neu gewaehlten Engine. Der Weg aus der Sackgasse
    /// „Auftrag haengt an einer Engine, die aus ist": ein Auftrag wechselt von sich aus nie.
    /// </summary>
    [HttpPost("{id:int}/restart")]
    public async Task<ActionResult<GameAnalysisDto>> Restart(int id, CancellationToken ct)
    {
        var dto = await _service.RestartAsync(GetUserId(), id, ct);
        return dto is null ? NotFound(new { message = "Analysis not found." }) : Ok(dto);
    }

    [HttpDelete("{id:int}")]
    public async Task<IActionResult> Delete(int id, CancellationToken ct)
        => await _service.DeleteAsync(GetUserId(), id, ct)
            ? NoContent()
            : NotFound(new { message = "Analysis not found." });
}
