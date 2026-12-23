using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Services.Repertoires;

namespace RookHub.Api.Controllers.Repertoires;

/// <summary>Eigene Züge eines Repertoires („Schreiben in“). Fehler kommen als Domänen-Ausnahmen aus dem Dienst.</summary>
[ApiController]
[Route("api/repertoires/{id:int}/own-lines")]
[Authorize]
public class RepertoireOwnLinesController(RepertoireOwnLinesService ownLines) : BaseApiController
{
    /// <summary>Speichert eine Linie ab der Grundstellung. Nur der Besitzer (sonst 404), nicht gesperrt (409
    /// <c>own_edits_locked</c>), Schreibziel der Farbe (409 <c>not_write_target</c>), legale Züge (400 <c>invalid_moves</c>).</summary>
    [HttpPost]
    [RequestSizeLimit(64 * 1024)]
    public async Task<ActionResult<OwnLineResultDto>> Save(int id, [FromBody] SaveOwnLineDto dto, CancellationToken ct)
        => Ok(await ownLines.SaveAsync(GetUserId(), id, dto, ct));
}
