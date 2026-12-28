using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using RookHub.Api.DTOs;
using RookHub.Api.Exceptions;
using RookHub.Api.Services;
using RookHub.Api.Services.Repertoires;
using RookHub.Api.Services.Engines;
using RookHub.Api.DTOs.Repertoires;

namespace RookHub.Api.Controllers.Engines;

/// <summary>
/// Eröffnungs-Explorer für eine einzelne Stellung (Analysebrett). Rechnung und Datenstrecke liegen in
/// <see cref="RepertoireExplorerService"/> — dieselbe wie beim Lochfinder, damit Speicher, Token und
/// Drossel nur EINMAL existieren. Nur angemeldet: die Online-Quelle verbraucht das gemeinsame
/// Kontingent des Server-Tokens.
///
/// <para>Fängt nichts selbst (Codereview A7-011): eine ungültige Auswahl ist eine
/// <c>DomainValidationException</c>, der globale <c>DomainExceptionFilter</c> macht daraus 400 <c>{ message }</c>.</para>
/// </summary>
[ApiController]
[Route("api/explorer")]
[Authorize]
public class ExplorerController : BaseApiController
{
    private readonly RepertoireExplorerService _explorer;
    private readonly ExplorerOnlineQuota? _quota;

    public ExplorerController(RepertoireExplorerService explorer, ExplorerOnlineQuota? quota = null)
    {
        _explorer = explorer;
        _quota = quota;
    }

    /// <summary>Zugstatistik der Stellung. <c>ratings</c>/<c>speeds</c> als Komma-Liste (nur Lichess). Online gedeckelt je Konto
    /// (<see cref="ExplorerOnlineQuota"/>, 429). <c>recent=true</c>: nur die letzten Jahre bzw. Monate, für den Trend im Gesamtbaum;
    /// gedeckelt antwortet das mit <c>status: rateLimited</c> statt 429, der Trend fehlt dann einfach.</summary>
    [HttpGet("position")]
    public async Task<ActionResult<ExplorerPositionResultDto>> Position(
        [FromQuery] string? fen, [FromQuery] string? source, [FromQuery] string? database,
        [FromQuery] string? ratings, [FromQuery] string? speeds, CancellationToken ct, [FromQuery] bool recent = false)
    {
        var query = ExplorerQuery.Create(database, ParseInts(ratings), Split(speeds));
        if (recent && _quota?.TryAcquireTrend(GetUserId(), source) == false)
            return Ok(new ExplorerPositionResultDto { Status = "rateLimited", Database = query.Database, Source = ExplorerOnlineQuota.IsOnline(source) ? "online" : "local" });
        if (!recent && _quota is not null && await _quota.RejectAsync(HttpContext, GetUserId(), source, ct)) return new EmptyResult();
        return Ok(await _explorer.PositionAsync(GetUserId(), fen, source, query, ct, recent));
    }

    /// <summary>Eine Handvoll Partien, die die Stellung erreicht haben (Parameter wie oben). <c>top</c> (0.981.0, nur
    /// <c>database=masters</c>): statt der fünf bis zu 15 der bestbewerteten Partien — ohne den Parameter bleibt die Antwort,
    /// wie sie war.</summary>
    [HttpGet("games")]
    public async Task<ActionResult<ExplorerGamesResultDto>> Games(
        [FromQuery] string? fen, [FromQuery] string? source, [FromQuery] string? database,
        [FromQuery] string? ratings, [FromQuery] string? speeds, CancellationToken ct, [FromQuery] int? top = null)
    {
        var query = ExplorerQuery.Create(database, ParseInts(ratings), Split(speeds));
        if (_quota is not null && await _quota.RejectAsync(HttpContext, GetUserId(), source, ct)) return new EmptyResult();
        return Ok(await _explorer.GamesAsync(GetUserId(), fen, source, query, ct, top));
    }

    /// <summary>Die häufigsten Zugfolgen von der Grundstellung zu <paramref name="fen"/> — NUR aus dem lokalen Explorer
    /// (<see cref="ExplorerPathFinder"/>). Ohne lokalen Explorer 400 <c>noLocalExplorer</c>, ungültige Stellung 400
    /// <c>invalidFen</c>, andere Quelle als <c>local</c> 400 <c>onlyLocal</c>.</summary>
    [HttpGet("paths")]
    [EnableRateLimiting(RateLimitPartitions.ExplorerPathsPolicy)]
    public async Task<ActionResult<ExplorerPathsResultDto>> Paths(
        [FromQuery] string? fen, [FromQuery] int? maxPlies, [FromQuery] string? source,
        [FromServices] ExplorerPathFinder finder, CancellationToken ct)
    {
        if (!string.IsNullOrEmpty(source) && source != "local")
            return BadRequest(new { reason = "onlyLocal", message = "Die Zugfolgen-Suche gibt es nur mit dem lokalen Explorer." });
        if (!finder.IsAvailable)
            return BadRequest(new { reason = "noLocalExplorer", message = "Der lokale Explorer ist auf diesem Server nicht eingerichtet." });
        try
        {
            return Ok(await finder.FindAsync(fen ?? "", maxPlies, ct));
        }
        catch (ArgumentException)
        {
            return BadRequest(new { reason = "invalidFen", message = "Keine gültige Stellung." });
        }
    }

    private static IEnumerable<string> Split(string? csv) =>
        (csv ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);

    private static IEnumerable<int> ParseInts(string? csv) =>
        Split(csv).Select(x => int.TryParse(x, out var n) ? n : throw new DomainValidationException("Unbekannte Elo-Stufe."));
}
