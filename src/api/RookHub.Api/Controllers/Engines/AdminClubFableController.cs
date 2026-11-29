using Microsoft.AspNetCore.Mvc;
using RookHub.Api.Authorization;
using RookHub.Api.Models;
using RookHub.Api.Services.Engines;

namespace RookHub.Api.Controllers.Engines;

/// <summary>
/// Fable-Begründungen der Fehler-Vergleiche über das Abo (1.052.0, <c>ClubMistakeComparisons:FableVia=external</c>): der
/// Formular-Watcher (<c>~/claude/formulare-bot/watch.sh</c>, Schiene <c>explain</c>, Konto <c>claude-prod</c>) holt Aufträge
/// ab, lässt Claude headless antworten und liefert zurück. Vorbild: der Leser von außen der Formulare
/// (<c>api/admin/scoresheets</c>). Nur Admins. Siehe <see cref="ClubFableQueue"/>.
/// </summary>
[ApiController]
[Route("api/admin/club-mistake-explanations")]
[HasPermission(Permissions.AdminOnly)]
public class AdminClubFableController(ClubFableQueue queue) : BaseApiController
{
    /// <summary>Bis zu <c>limit</c> (1..20, Vorgabe 5) offene Aufträge abholen, älteste zuerst; je Auftrag System- und
    /// Nutzer-Prompt, Schema, Modell, Aufwand und die Ausleihe (<c>leaseUntil</c>) — danach ist er wieder abholbar.</summary>
    [HttpPost("claim")]
    public async Task<ActionResult<List<ClubFableJobDto>>> Claim([FromQuery] int limit = 5, CancellationToken ct = default) =>
        Ok(await queue.ClaimAsync(limit, ct));

    public sealed record AnswerRequest(string? Explanation);

    /// <summary>Antwort abliefern (<c>{ explanation }</c>, deutsche Figurenbuchstaben wie verlangt). 202 = angenommen, geprüft wird
    /// im nächsten Takt (fremder Zug, Deckung, Bauernstruktur → ein zweiter Auftrag mit Hinweis erscheint in der Abholung);
    /// 400 <c>reason</c> ∈ notPending/invalidExplanation, 404 unbekannt.</summary>
    [HttpPost("{id:int}/answer")]
    public async Task<IActionResult> Answer(int id, [FromBody] AnswerRequest? body, CancellationToken ct) =>
        Result(await queue.AnswerAsync(id, body?.Explanation, ct));

    public sealed record FailRequest(string? Reason);

    /// <summary>Fehlschlag melden — das lokale Modell schreibt diese Begründung. 204; 400 <c>notPending</c>, 404.</summary>
    [HttpPost("{id:int}/fail")]
    public async Task<IActionResult> Fail(int id, [FromBody] FailRequest? body, CancellationToken ct) =>
        Result(await queue.FailAsync(id, body?.Reason, ct), accepted: false);

    private IActionResult Result(string? reason, bool accepted = true) => reason switch
    {
        null => accepted ? Accepted() : NoContent(),
        "notFound" => NotFound(),
        _ => BadRequest(new { reason }),
    };
}
