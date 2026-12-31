using System.ComponentModel.DataAnnotations;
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
    /// <c>own_edits_locked</c>), Schreibziel der Farbe (409 <c>not_write_target</c>, entfällt mit <c>supplement</c>), legale Züge (400 <c>invalid_moves</c>).</summary>
    [HttpPost]
    [RequestSizeLimit(512 * 1024)]
    public async Task<ActionResult<OwnLineResultDto>> Save(int id, [FromBody] SaveOwnLineDto dto, CancellationToken ct)
        => Ok(await ownLines.SaveAsync(GetUserId(), id, dto, ct));

    /// <summary>Entfernt den letzten Zug von <c>moves</c> und alles dahinter aus den eigenen Linien (409
    /// <c>not_own_line</c>, sonst Prüfungen wie beim Speichern); <c>dryRun</c> zählt nur, <c>whole</c> entfernt
    /// genau die Linie mit diesen Zügen ganz.</summary>
    [HttpDelete]
    [RequestSizeLimit(64 * 1024)]
    public async Task<ActionResult<OwnLineRemovalDto>> Remove(int id, [FromBody] OwnLineDto dto,
        [FromQuery] bool dryRun = false, [FromQuery] bool whole = false, CancellationToken ct = default)
        => Ok(await ownLines.RemoveAsync(GetUserId(), id, dto, dryRun, ct, whole));

    /// <summary>Zeichen und Kommentar am letzten Zug von <c>moves</c> (SAN, mit Komma getrennt). Nur an eigenen Zügen, sonst 409
    /// <c>not_own_line</c>.</summary>
    [HttpGet("note")]
    public async Task<ActionResult<OwnLineNoteResultDto>> Note(int id, [FromQuery, MaxLength(2000)] string moves,
        [FromQuery, RegularExpression("^[wb]$")] string color, CancellationToken ct, [FromQuery] bool supplement = false)
        => Ok(await ownLines.NoteAsync(GetUserId(), id, new OwnLineDto { Moves = [.. moves.Split(',')], Color = color, Supplement = supplement }, null, ct));

    /// <summary>Setzt sie in allen eigenen Linien, die den Zug enthalten; Prüfungen wie beim Entfernen.</summary>
    [HttpPut("note")]
    [RequestSizeLimit(64 * 1024)]
    public async Task<ActionResult<OwnLineNoteResultDto>> SetNote(int id, [FromBody] SetOwnLineNoteDto dto, CancellationToken ct)
        => Ok(await ownLines.NoteAsync(GetUserId(), id, dto, dto.Note, ct));

    /// <summary>„Rückgängig“ nach dem Entfernen: <c>undo</c> der Antwort. 409 <c>changed_since</c>, wenn das Repertoire
    /// seither geändert wurde.</summary>
    [HttpPost("restore")]
    [RequestSizeLimit(15 * 1024 * 1024)]
    public async Task<IActionResult> Restore(int id, [FromBody] OwnLinesUndoDto undo, CancellationToken ct)
    {
        await ownLines.RestoreAsync(GetUserId(), id, undo, ct);
        return NoContent();
    }
}
