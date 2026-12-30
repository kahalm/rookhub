using Microsoft.AspNetCore.Mvc;
using RookHub.Api.Authorization;
using RookHub.Api.Models;
using RookHub.Api.Services.Games;

namespace RookHub.Api.Controllers.Games;

/// <summary>Gespeicherte Lichess-Partien mit Lücken (Ergebnis „*", fehlende Wertungen, Seitentitel als Name) aus dem
/// Lichess-Export ergänzen (1.132.0, <see cref="SavedGameLichessRepair"/>). Nur Admins.</summary>
[ApiController]
[Route("api/admin/saved-games/lichess-repair")]
[HasPermission(Permissions.AdminOnly)]
public class AdminSavedGameLichessRepairController(SavedGameLichessRepair repair) : BaseApiController
{
    /// <summary>Probelauf: fragt Lichess, ändert nichts → <c>{ applied: false, candidates, heal, items[], lastId }</c>. Höchstens <c>max</c> Partien je Aufruf;
    /// <c>afterId</c> = <c>lastId</c> des vorigen Laufs geht dahinter weiter.</summary>
    [HttpGet]
    public async Task<IActionResult> DryRun([FromQuery] int max = 200, CancellationToken ct = default, [FromQuery] int afterId = 0)
        => Ok(await repair.RunAsync(apply: false, max, ct, afterId));

    /// <summary>Ergänzen; Antwort wie der Probelauf mit <c>applied: true</c>.</summary>
    [HttpPost("apply")]
    [DenyWhileImpersonating]
    public async Task<IActionResult> Apply([FromQuery] int max = 200, CancellationToken ct = default, [FromQuery] int afterId = 0)
        => Ok(await repair.RunAsync(apply: true, max, ct, afterId));
}
