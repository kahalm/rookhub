using Microsoft.AspNetCore.Mvc;
using RookHub.Api.Authorization;
using RookHub.Api.Models;
using RookHub.Api.Services.League;

namespace RookHub.Api.Controllers.League;

/// <summary>
/// Nachtrag: fehlende Elo gespeicherter Vereinspartien aus den Meldelisten (1.053.0, <see cref="ClubGameRosterElo"/>). Nur Admins, über
/// alle Vereine, nicht archivierte Partien. <c>dryRun</c> ist VORGABE (<c>true</c>): nur zählen und auflisten. Idempotent.
/// </summary>
[ApiController]
[Route("api/admin/club-games/roster-elo")]
[HasPermission(Permissions.AdminOnly)]
public class AdminClubRosterEloController(LeagueClubService club) : BaseApiController
{
    /// <summary>→ <c>{ dryRun, scanned, games, whiteSides, blackSides, items: [{ clubGameId, clubId, white, black, whiteElo, blackElo }] }</c>
    /// (<c>whiteElo</c>/<c>blackElo</c> = ergänzter Wert, <c>null</c> = Seite unverändert). <c>id</c> = nur diese Vereinspartie.</summary>
    [HttpPost]
    public async Task<IActionResult> Run([FromQuery] bool dryRun = true, [FromQuery] int? id = null, CancellationToken ct = default) =>
        Ok(await club.BackfillRosterEloAsync(dryRun, id, ct));
}
