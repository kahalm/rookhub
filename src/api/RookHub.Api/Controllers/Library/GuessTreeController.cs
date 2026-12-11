using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using RookHub.Api.DTOs;
using RookHub.Api.Services;
using RookHub.Api.Services.Library;
using RookHub.Api.DTOs.Library;

namespace RookHub.Api.Controllers.Library;

/// <summary>
/// Der Eroeffnungsbaum der Punktepartie: „welche Zuege werden in dieser Stellung gespielt, und von
/// wie vielen Partien?"
///
/// <para>Offen wie die Bestandsliste daneben — die Punktepartie laesst sich ohne Anmeldung
/// spielen, und ein Filter, der eine Anmeldung verlangt, waere eine Tuer vor einem offenen
/// Raum.</para>
/// </summary>
[ApiController]
[Route("api/guess-tree")]
public class GuessTreeController : ControllerBase
{
    private readonly GuessOpeningTree _tree;
    private readonly GuessPositionSearch _positions;

    public GuessTreeController(GuessOpeningTree tree, GuessPositionSearch positions)
    {
        _tree = tree;
        _positions = positions;
    }

    /// <param name="line">Die bisherigen Halbzuege („e4 e5"); leer = Grundstellung.</param>
    /// <param name="onlyPlayable">Nur zaehlen, was schon gerechnet und freigegeben ist. Sonst
    /// zaehlt der ganze Rohbestand — von dort laesst sich eine Partie anfordern.</param>
    /// <param name="fen">Stellung statt Zugfolge (1.136.0): die Fortsetzungen aus dieser Stellung, Zugumstellungen
    /// eingeschlossen. Hat Vorrang vor <paramref name="line"/>; unbrauchbare FEN = 400.</param>
    [HttpGet]
    [AllowAnonymous]
    [EnableRateLimiting("anonymous-read")]
    public async Task<ActionResult<OpeningTreeDto>> Branch(CancellationToken ct,
        [FromQuery] string? line = null, [FromQuery] bool onlyPlayable = true, [FromQuery] string? fen = null)
        => Ok(string.IsNullOrWhiteSpace(fen)
            ? await _tree.BranchAsync(line, onlyPlayable, ct)
            : await _positions.BranchAsync(fen, onlyPlayable, ct));

    /// <summary>„Gibt es Partien zum Raten in dieser Stellung?" — beide Quellen in einer Antwort, für den Sprung vom
    /// Analysebrett (1.136.0). Unbrauchbare FEN = 400.</summary>
    [HttpGet("count")]
    [AllowAnonymous]
    [EnableRateLimiting("anonymous-read")]
    public async Task<ActionResult<GuessPositionCountDto>> Count([FromQuery] string fen, CancellationToken ct)
        => Ok(await _positions.CountAsync(fen, ct));
}
