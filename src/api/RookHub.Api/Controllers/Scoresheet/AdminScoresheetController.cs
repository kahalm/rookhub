using Microsoft.AspNetCore.Mvc;
using RookHub.Api.Authorization;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Scoresheet;

namespace RookHub.Api.Controllers.Scoresheet;

/// <summary>
/// Der Leser von außen (0.687.0, <see cref="ScoresheetScanService.External"/>): der Watcher auf dem Server holt wartende
/// Formular-Einlesungen (RookHub UND LeagueHub), liest die Fotos selbst und gibt die Lesung zurück — statt des Modells
/// über den Anthropic-Schlüssel. Dieselben Leute wie beim Admin-Tab „Uploads" (messages.admin).
/// </summary>
[ApiController]
[Route("api/admin/scoresheets")]
[HasPermission(Permissions.MessagesAdmin)]
public class AdminScoresheetController(ScoresheetScanService scans, ScoresheetScanSignal signal) : BaseApiController
{
    /// <summary>Wartende Einlesungen, älteste zuerst (ohne Fotos).</summary>
    [HttpGet("pending")]
    public async Task<ActionResult<List<ExternalPendingScanDto>>> Pending(CancellationToken ct) =>
        Ok(await scans.PendingForExternalAsync(ct));

    /// <summary>Foto einer Seite (ab 1).</summary>
    [HttpGet("{id:int}/photo")]
    public async Task<IActionResult> Photo(int id, [FromQuery] int page = 1, [FromQuery] int view = 0, CancellationToken ct = default) =>
        await scans.PhotoForExternalAsync(id, page, ct, view) is { } p ? File(p.Data, p.ContentType) : NotFound();

    /// <summary>Die Lesung übernehmen (Form der Modell-Antwort im Feld <c>transcription</c>). Seit 1.051.4 nur ANNEHMEN:
    /// geprüft, abgelegt, 202 mit der Einlesung (<c>status</c> = <c>running</c>) — Auflösen, Engine-Prüfung und Partie macht der
    /// Hintergrund-Worker (vorher im Aufruf, bis 93 s; der Proxy brach nach 60 s ab und die Lesung war weg). Dieselbe Einlesung
    /// noch einmal, solange die erste Lesung verarbeitet wird: wieder 202, die erste gilt. 400 <c>reason</c> ∈
    /// notPending (schon fertig/gescheitert)/invalidTranscription, 404 unbekannt.</summary>
    [HttpPost("{id:int}/reading")]
    public async Task<IActionResult> Reading(int id, [FromBody] ExternalReadingRequest req, CancellationToken ct)
    {
        var (scan, reason) = await scans.AcceptReadingAsync(id, req.Transcription.GetRawText(), ct);
        if (reason is null or "accepted") signal.Wake();
        return reason switch
        {
            null or "accepted" => Accepted(scan),
            "notFound" => NotFound(),
            _ => BadRequest(new { reason }),
        };
    }

    /// <summary>Der Leser fängt an: wartend → läuft (die Seite zeigt dann „wird gelesen"). 204; 400 <c>notPending</c>, 404.</summary>
    [HttpPost("{id:int}/start")]
    public async Task<IActionResult> Start(int id, CancellationToken ct) =>
        await scans.StartExternalAsync(id, ct) switch
        {
            null => NoContent(),
            "notFound" => NotFound(),
            var reason => BadRequest(new { reason }),
        };

    /// <summary>Als gescheitert abschließen (<c>reason</c> ∈ unreadable/noMoves/failed, readerFailed = der Leser ist ausgefallen) — der Hochladende bekommt die
    /// übliche Glocke „konnte nicht gelesen werden".</summary>
    [HttpPost("{id:int}/fail")]
    public async Task<IActionResult> Fail(int id, [FromBody] ExternalFailRequest req, CancellationToken ct) =>
        await scans.FailExternalAsync(id, req.Reason, ct) switch
        {
            null => NoContent(),
            "notFound" => NotFound(),
            var reason => BadRequest(new { reason }),
        };

    /// <summary>Aktuelle Aufteilung der Fotos auf Seiten (auch während gelesen wird); 404 unbekannt.</summary>
    [HttpGet("{id:int}/layout")]
    public async Task<ActionResult<ScoresheetLayoutDto>> Layout(int id, CancellationToken ct) =>
        await scans.LayoutAsync(id, ct) is { } l ? Ok(l) : NotFound();

    /// <summary>Fotos einer WARTENDEN Einlesung (pending/running) neu auf Seiten verteilen (Vorfall 2026-11-10, Formular 113):
    /// <c>pages</c> in Seitenreihenfolge, je Seite die Fotos als <c>{ page, view }</c> der BISHERIGEN Aufteilung — das erste wird
    /// Hauptfoto, die weiteren weitere Fotos der Seite. Jedes vorhandene Foto genau einmal. → die neue Aufteilung; 409
    /// <c>notPending</c>, 400 <c>reason</c> ∈ emptyLayout/emptyPage/tooManyPages/tooManyViews/unknownPhoto/duplicatePhoto/
    /// missingPhoto, 404 unbekannt.</summary>
    [HttpPost("{id:int}/layout")]
    public async Task<IActionResult> Rearrange(int id, [FromBody] LayoutRequest? req, CancellationToken ct)
    {
        var (layout, reason) = await scans.RearrangeLayoutAsync(id, req?.Pages, ct);
        return reason switch
        {
            null => Ok(layout),
            "notFound" => NotFound(),
            "notPending" => Conflict(new { reason }),
            _ => BadRequest(new { reason }),
        };
    }

    public sealed record LayoutRequest(List<List<ScoresheetPhotoRef>>? Pages);
    public sealed record ExternalReadingRequest(System.Text.Json.JsonElement Transcription);
    public sealed record ExternalFailRequest(string? Reason);
}
