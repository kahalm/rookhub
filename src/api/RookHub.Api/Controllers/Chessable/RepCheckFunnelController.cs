using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using RookHub.Api.Authorization;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Chessable;
using RookHub.Api.Models;
using RookHub.Api.Services.Chessable;

namespace RookHub.Api.Controllers.Chessable;

/// <summary>Admin: RepCheck-Nutzungstrichter (1.180.0) — Stufen, Nutzer, Deinstallations-Gründe.</summary>
[ApiController]
[Route("api/admin/repcheck")]
[HasPermission(Permissions.AdminOnly)]
public class RepCheckFunnelController(RepCheckFunnelService funnel) : BaseApiController
{
    /// <summary>Kohorte nach Verbindungsdatum (<paramref name="from"/>–<paramref name="to"/>, Vorgabe die letzten 90 Tage);
    /// <paramref name="kind"/> all|account|guest, <paramref name="browser"/> all|chrome|firefox|edge|other.</summary>
    [HttpGet("funnel")]
    public async Task<ActionResult<RepCheckFunnelDto>> Funnel([FromQuery] DateOnly? from, [FromQuery] DateOnly? to,
        [FromQuery] string? kind, [FromQuery] string? browser, CancellationToken ct)
        => Ok(await funnel.GetAsync(from, to, kind, browser, DateTime.UtcNow, ct));
}

/// <summary>
/// Abschiedsseite der Erweiterung (<c>/repcheck/bye</c>, 1.180.0): RepCheck setzt sie per <c>runtime.setUninstallURL</c>.
/// OFFEN (ohne Anmeldung), je Adresse gedrosselt (<c>anonymous-write</c>); gespeichert werden Kennung, Version, Browser,
/// Sprache, Grund und Freitext — keine IP.
/// </summary>
[ApiController]
[Route("api/repcheck")]
[AllowAnonymous]
public class RepCheckFarewellController(AppDbContext db) : ControllerBase
{
    /// <summary>Besuch (ohne <c>reason</c>) bzw. Rückmeldung; immer 204, ungültige Felder werden verworfen.</summary>
    [HttpPost("uninstall")]
    [EnableRateLimiting("anonymous-write")]
    [RequestSizeLimit(8 * 1024)]
    public async Task<IActionResult> Uninstall([FromBody] RepCheckUninstallInputDto? dto, CancellationToken ct)
    {
        await ExtensionUsage.RecordUninstallAsync(db, dto ?? new RepCheckUninstallInputDto(), DateTime.UtcNow, ct);
        return NoContent();
    }
}
