using Microsoft.AspNetCore.Mvc;
using RookHub.Api.Authorization;
using RookHub.Api.Models;
using RookHub.Api.Services.League;

namespace RookHub.Api.Controllers.League;

/// <summary>
/// Nachtrag: Uhren (<c>[%clk]</c>) und Kopf übertragener Vereinspartien aus der Lichess-Übertragung (1.054.0,
/// <see cref="ClubBroadcastClocks"/>). Nur Admins, über alle Vereine, nicht archivierte Partien mit Herkunft „Lichess-Übertragung“.
/// <c>dryRun</c> ist VORGABE (<c>true</c>): nur zählen und auflisten (holt trotzdem die Runden bei Lichess). Idempotent.
/// </summary>
[ApiController]
[Route("api/admin/club-games/broadcast-clocks")]
[HasPermission(Permissions.AdminOnly)]
public class AdminClubBroadcastClocksController(LeagueBroadcastImport import) : BaseApiController
{
    /// <summary>→ <c>{ dryRun, scanned, games, clocksAdded, notInBroadcast, missingIds, skippedPlies, items: [{ clubGameId, clubId,
    /// white, black, plies, clocksBefore, clocksAfter, headersAdded, skipped: [Halbzug] }] }</c>. <c>id</c> = nur diese Vereinspartie.
    /// 503 <c>rateLimited</c> (Lichess drosselt) / <c>unreachable</c>.</summary>
    [HttpPost]
    public async Task<IActionResult> Run([FromQuery] bool dryRun = true, [FromQuery] int? id = null, CancellationToken ct = default)
    {
        try
        {
            return Ok(await import.BackfillClubClocksAsync(dryRun, id, ct));
        }
        catch (LeagueOnlineSync.RateLimitedException)
        {
            return StatusCode(503, new { message = "Lichess drosselt gerade — später noch einmal.", code = "rateLimited" });
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException && !ct.IsCancellationRequested)
        {
            return StatusCode(503, new { message = "Lichess nicht erreichbar.", code = "unreachable" });
        }
    }
}
