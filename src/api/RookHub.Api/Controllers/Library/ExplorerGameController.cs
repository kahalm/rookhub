using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using RookHub.Api.Services;
using RookHub.Api.DTOs.Library;
using RookHub.Api.Services.Library;

namespace RookHub.Api.Controllers.Library;

/// <summary>
/// Explorer-Partien als Punktepartie (1.137.0): eine Meisterpartie des lokalen Explorers oder eine Partie von
/// lichess.org nachspielen (ohne Anmeldung, wie <c>/api/explorer/master-games</c>), ihren Stand als Punktepartie sehen
/// und sie zum Raten anfordern (angemeldet — es verbraucht Rechenzeit). Dazu die Kontosuche auf Lichess für die
/// Namenssuche in <c>/guess</c>: Lichess sucht nur nach KONTONAMEN; Meisterpartien kennt es nur über die Stellung.
/// </summary>
[ApiController]
[Route("api/explorer-games")]
[Authorize]
public class ExplorerGameController(ExplorerGameLibrary games) : BaseApiController
{
    /// <summary>Letzte Partien eines Lichess-Kontos (Name genau). 404 = kein Konto, 503 = Lichess weg oder gedrosselt.</summary>
    [HttpGet("lichess-search")]
    [EnableRateLimiting("user-search")]
    public async Task<ActionResult<LichessUserSearchDto>> LichessSearch([FromQuery] string? user, CancellationToken ct)
    {
        var name = user?.Trim();
        if (!LichessGameClient.IsUserName(name)) return BadRequest(new { message = "Kein gültiger Lichess-Kontoname." });
        var r = await games.LichessUserGamesAsync(name!, ct);
        if (!r.Reachable)
            return StatusCode(StatusCodes.Status503ServiceUnavailable,
                new { message = "Lichess antwortet gerade nicht.", code = r.RateLimited ? "rate-limited" : "unreachable" });
        return Ok(new LichessUserSearchDto
        {
            User = name!,
            Found = r.Value is not null,
            Games = (r.Value ?? new()).Select(g => new LichessUserGameDto(g.Id, g.White, g.WhiteRating, g.Black,
                g.BlackRating, g.Winner, g.Speed, g.PlayedAt, g.Opening)).ToList(),
        });
    }

    /// <summary>Die Partie (PGN) mit ihrem Stand als Punktepartie. <c>source</c> = <c>masters</c> oder <c>lichess</c>.</summary>
    [HttpGet("{source}/{id}")]
    [AllowAnonymous]
    [EnableRateLimiting(RateLimitPartitions.ExplorerGamePolicy)]
    public async Task<ActionResult<ExplorerGameDto>> Get(string source, string id, CancellationToken ct)
    {
        if (ExplorerGameLibrary.NormalizeId(source, id) is not { } key) return BadRequest(new { message = "Keine gültige Partie-Kennung." });
        var pgn = await games.PgnAsync(source, key, ct);
        if (!pgn.Reachable) return StatusCode(StatusCodes.Status503ServiceUnavailable, new { message = "Die Quelle ist gerade nicht erreichbar." });
        if (pgn.Value is null) return NotFound();
        return Ok(new ExplorerGameDto
        {
            Source = source, Id = key, Pgn = pgn.Value,
            Guess = await games.StateAsync(GetUserIdOrNull(), pgn.Value, ct),
        });
    }

    /// <summary>Zum Raten anfordern: fehlt die Partie im Rohbestand, wird sie eingelesen (Dubletten über den Zughash).
    /// Antwort wie <c>POST /api/library-games/{id}/request</c>.</summary>
    [HttpPost("{source}/{id}/request")]
    public async Task<ActionResult<object>> Request(string source, string id, CancellationToken ct)
    {
        if (ExplorerGameLibrary.NormalizeId(source, id) is not { } key) return BadRequest(new { message = "Keine gültige Partie-Kennung." });
        var (reachable, libraryGameId, result) = await games.RequestAsync(GetUserId(), source, key, ct);
        if (!reachable) return StatusCode(StatusCodes.Status503ServiceUnavailable, new { message = "Die Quelle ist gerade nicht erreichbar." });
        if (result is null) return NotFound(new { reason = LibraryRequestReason.NotFound, message = "Game not found." });
        if (result.Analysis is null)
            return BadRequest(new { reason = result.Reason, message = "Game could not be requested." });
        return Ok(new { analysis = result.Analysis, alreadyPlayable = result.AlreadyPlayable, libraryGameId });
    }
}
