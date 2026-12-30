using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using RookHub.Api.DTOs;
using RookHub.Api.Services;
using RookHub.Api.Services.Courses;
using RookHub.Api.DTOs.Courses;

namespace RookHub.Api.Controllers.Courses;

/// <summary>
/// Kalkulations-Modus über Buch-Stellungen: der Nutzer sieht nur die Stellung (FEN + optionaler
/// Kommentar) und legt am eingefrorenen Brett seinen eigenen Analysebaum an. Es gibt hier keine
/// Lösung — die gespeicherte Zugfolge einer Buchlinie wird von diesen Endpoints NICHT
/// ausgeliefert (siehe <see cref="CalculationService"/>). Zugriff je Buch wie im Kurs
/// (<see cref="CourseAccess"/>); kein Zugriff → 404.
///
/// <para>Fängt nichts selbst (Codereview A7-011): der Dienst wirft Domänen-Ausnahmen, der globale
/// <c>DomainExceptionFilter</c> macht daraus <c>{ message }</c> mit 404/400.</para>
/// </summary>
[ApiController]
[Route("api/calculations")]
[Authorize]
public class CalculationController : BaseApiController
{
    private readonly CalculationService _service;
    /// <summary>Kurs-Übersetzung ausliefern (<c>?lang=</c>); optional wie in den übrigen Kurs-Controllern.</summary>
    private readonly CourseCommentLocalizer? _localizer;

    public CalculationController(CalculationService service, CourseCommentLocalizer? localizer = null)
    {
        _service = service;
        _localizer = localizer;
    }

    /// <summary>Kopf + Stellungsliste eines Buchs (leicht: ohne FEN/Kommentar/Züge), inkl.
    /// „schon bearbeitet"-Markierung je Stellung.</summary>
    [HttpGet("books/{bookId}")]
    public async Task<ActionResult<CalcBookDto>> GetBook(int bookId, CancellationToken ct, [FromQuery] string? lang = null)
    {
        var book = await _service.GetBookAsync(GetUserId(), bookId, IsAdmin, ct);
        if (_localizer is not null) await _localizer.ApplyAsync(book, lang, ct);
        return Ok(book);
    }

    /// <summary>
    /// Stellungen eines ÖFFENTLICH freigegebenen Buchs — OHNE Login. Damit ist ein Kalkulationskurs
    /// über seinen Kurz-Link (<c>/{slug}</c>) ohne Konto durchrechenbar; die Arbeit des Besuchers
    /// (Baum, Festlegung, Zeit, Bewertung) bleibt vollständig LOKAL im Browser.
    ///
    /// <para><b>Bewusst ein eigener Endpoint</b> statt <c>GET books/{bookId}</c> zu öffnen: der
    /// eingeloggte Endpoint ist von Grund auf nutzerbezogen (Zugriffsregel über
    /// <see cref="CourseAccess"/> + Trainings-Werte je Stellung). Ihn zu öffnen hieße, in einem
    /// Pfad, der Nutzerdaten liefert, einen „kein Nutzer"-Sonderfall einzuziehen — genau dort
    /// entstehen Lecks. Hier gibt es stattdessen ein eigenes DTO OHNE Nutzer-Felder und ein hartes
    /// Freigabe-Gate; ein anonymer Aufruf auf ein privates Buch ist schlicht 404.</para>
    ///
    /// <para>Enthält wie der ganze Modus KEINE Lösung (kein <c>BookPuzzle.Moves</c>), höchstens den
    /// Vorlauf bis zum Trainingsstart.</para>
    /// </summary>
    [AllowAnonymous]
    [HttpGet("books/{bookId}/public")]
    public async Task<ActionResult<CalcPublicBookDto>> GetPublicBook(int bookId, CancellationToken ct,
        [FromQuery] string? lang = null)
    {
        var book = await _service.GetPublicBookAsync(bookId, ct);
        if (_localizer is not null) await _localizer.ApplyAsync(book, lang, ct);
        return Ok(book);
    }

    /// <summary>Ohne Anmeldung gerechnete Stellungen übernehmen (1.020.3, beim Anmelden) → <c>{ claimed }</c>; Stellungen mit
    /// eigenem Konto-Stand bleiben unberührt.</summary>
    [HttpPost("claim-local")]
    public async Task<IActionResult> ClaimLocal([FromBody] List<ClaimCalcEntryDto> entries, CancellationToken ct)
        => Ok(new { claimed = await _service.ClaimLocalAsync(GetUserId(), entries ?? [], IsAdmin, ct) });

    /// <summary>Kapitel-Uhr des Buchs (1.020.1) → <c>{ Kapitel: Sekunden }</c>.</summary>
    [HttpGet("books/{bookId}/chapter-times")]
    public async Task<ActionResult<Dictionary<string, int>>> GetChapterTimes(int bookId, [FromServices] CalcChapterTimeService times, CancellationToken ct)
        => Ok(await times.GetAsync(GetUserId(), bookId, IsAdmin, ct));

    /// <summary>Kapitelzeiten übernehmen <c>{ Kapitel: Sekunden }</c> (je Kapitel der höhere Wert) → gültiger Stand.</summary>
    [HttpPut("books/{bookId}/chapter-times")]
    public async Task<ActionResult<Dictionary<string, int>>> SetChapterTimes(int bookId, [FromBody] Dictionary<string, int> body,
        [FromServices] CalcChapterTimeService times, CancellationToken ct)
        => Ok(await times.SetAsync(GetUserId(), bookId, IsAdmin, body ?? new(), ct));

    /// <summary>Eine Stellung inkl. eigenem Analysebaum.</summary>
    [HttpGet("positions/{bookPuzzleId}")]
    public async Task<ActionResult<CalcPositionDto>> GetPosition(int bookPuzzleId, CancellationToken ct,
        [FromQuery] string? lang = null)
    {
        var position = await _service.GetPositionAsync(GetUserId(), bookPuzzleId, IsAdmin, ct);
        if (_localizer is not null) await _localizer.ApplyAsync(position, lang, ct);
        return Ok(position);
    }

    /// <summary>Eigenen Analysebaum zu einer Stellung speichern (Upsert); die drei Trainings-Werte
    /// (Festlegung/Rechenzeit/Bewertungsstufe) dürfen im selben Aufruf mitkommen.</summary>
    [HttpPut("positions/{bookPuzzleId}")]
    public async Task<ActionResult<CalcPositionStateDto>> SaveTree(int bookPuzzleId, [FromBody] SaveCalcTreeDto dto,
        CancellationToken ct)
        => Ok(await _service.SaveTreeAsync(GetUserId(), bookPuzzleId, dto, IsAdmin, ct));

    /// <summary>
    /// Nur die drei Trainings-Werte einer Stellung ändern — ohne den (u. U. großen) Baum erneut zu
    /// schicken: sich festlegen, Rechenzeit nachtragen (Delta, wird addiert), sich nach dem Prüfen
    /// der Lösung selbst bewerten. Absichtlich ein eigener Endpoint neben dem Baum-PUT, weil diese
    /// Aktionen unabhängig vom Baum passieren und ein Baum-PUT ohne Baum-Änderung sonst 256 KB
    /// JSON pro Klick übertragen würde.
    /// </summary>
    [HttpPatch("positions/{bookPuzzleId}")]
    public async Task<ActionResult<CalcPositionStateDto>> PatchMeta(int bookPuzzleId, [FromBody] PatchCalcMetaDto dto,
        CancellationToken ct)
        => Ok(await _service.PatchMetaAsync(GetUserId(), bookPuzzleId, dto, IsAdmin, ct));

    /// <summary>Eigenen Analysebaum zu einer Stellung verwerfen (idempotent).</summary>
    [HttpDelete("positions/{bookPuzzleId}")]
    public async Task<IActionResult> DeleteTree(int bookPuzzleId, CancellationToken ct,
        [FromQuery] string? treeWriteId = null)
    {
        await _service.DeleteTreeAsync(GetUserId(), bookPuzzleId, IsAdmin, ct, treeWriteId);
        return NoContent();
    }
}
