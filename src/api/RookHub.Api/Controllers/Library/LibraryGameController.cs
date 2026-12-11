using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.AspNetCore.Mvc;
using RookHub.Api.DTOs;
using RookHub.Api.Services;
using RookHub.Api.Services.Library;
using RookHub.Api.DTOs.Library;

namespace RookHub.Api.Controllers.Library;

/// <summary>
/// Der Rohbestand kommentierter Meisterpartien als Nachschlagewerk: suchen und einzelne Partien
/// zum Rechnen anfordern.
///
/// <para><b>Suchen darf jeder, anfordern nur angemeldet</b> (seit 0.475.5). Die Suche liefert
/// Kopfdaten — Spieler, Turnier, Jahr, Kommentator, Kommentardichte — und ausdruecklich KEINE
/// Zuege und keine Anmerkungen; das ist derselbe Zuschnitt, den der Eroeffnungsbaum
/// (<see cref="GuessTreeController"/>) ohnehin anonym ausliefert, und ohne ihn fuehrte der
/// Stellungsfilter fuer einen anonymen Besucher in eine leere Liste. Das ANFORDERN bleibt
/// angemeldet: es verbraucht Rechenzeit, die jemandem gehoert.</para>
/// </summary>
[ApiController]
[Route("api/library-games")]
[Authorize]
public class LibraryGameController : BaseApiController
{
    private readonly LibraryGameService _service;

    private readonly CommentSearchService _comments;

    private readonly LibraryGameSearchService _search;

    public LibraryGameController(LibraryGameService service, CommentSearchService comments, LibraryGameSearchService search)
    {
        _service = service;
        _comments = comments;
        _search = search;
    }

    /// <summary>
    /// Meisterpartien-Suche (1.038.0, Seite <c>/master-games</c>): Spieler (egal welche Farbe), Turnier, Jahr(esbereich),
    /// Ergebnis, ECO und Freitext — geblättert, ohne Züge. Offen wie die Namenssuche daneben und mit derselben Drossel;
    /// die Züge liefert erst <see cref="View"/> (angemeldet).
    /// </summary>
    [AllowAnonymous]
    [EnableRateLimiting("anonymous-puzzle")]
    [HttpGet("search")]
    public async Task<ActionResult<LibraryGameSearchPageDto>> Find([FromQuery] LibraryGameSearchQuery query, CancellationToken ct)
        => Ok(await _search.SearchAsync(query, ct));

    /// <summary>„Frag die Kommentare" (0.536.0): semantische Suche über die Anmerkungen — je Partie die passendsten
    /// Stellen. Wie die Namenssuche ohne Anmeldung (nur Kopfdaten und Kommentar-Auszüge, keine Züge).</summary>
    [AllowAnonymous]
    [EnableRateLimiting("anonymous-puzzle")]
    [HttpGet("semantic")]
    public async Task<ActionResult<LibrarySemanticPageDto>> Semantic([FromQuery] string? q, [FromQuery] int take = 20,
        CancellationToken ct = default)
        => Ok(await _comments.SearchAsync(GetUserIdOrNull() ?? 0, q, take, ct));

    /// <summary>
    /// Eine Seite der Bestandssuche, nach Eignungsnote sortiert. OHNE die Zuege.
    ///
    /// <para>Auch ohne Anmeldung. Der angemeldete Nutzer bekommt zusaetzlich die Vermerke
    /// „schon angefordert" und „liegt im Bestand" — anonym bleibt nur der zweite uebrig, weil
    /// <c>MarkKnownAsync</c> die eigene Anforderung an der UserId erkennt und die gibt es hier
    /// nicht.</para>
    /// </summary>
    [AllowAnonymous]
    [EnableRateLimiting("anonymous-puzzle")]
    [HttpGet]
    public async Task<ActionResult<LibraryGamePageDto>> Search([FromQuery] string? q, [FromQuery] string? language,
        [FromQuery] int? minCommentedPlies, [FromQuery] int page = 1,
        [FromQuery] int pageSize = LibraryGameService.DefaultPageSize, CancellationToken ct = default,
        [FromQuery] string? line = null, [FromQuery] bool byPosition = false, [FromQuery] string? fen = null)
        => Ok(await _service.SearchAsync(GetUserIdOrNull() ?? 0, q, language, minCommentedPlies,
                                         page, pageSize, ct, line, byPosition, fen));

    /// <summary>
    /// „Anschauen" (0.567.0): die Partie mit ihren Anmerkungen in <paramref name="lang"/> als PGN — ohne Rechnen. Nur
    /// angemeldet, wie das Anfordern: die Suche liefert bewusst keine Zuege und keine Anmerkungen (gekaufte Sammlung),
    /// und angemeldet bekommt man sie ohnehin, sobald man die Partie anfordert und nachspielt.
    /// </summary>
    [HttpGet("{id:int}/view")]
    public async Task<ActionResult<LibraryGameViewDto>> View(int id, [FromQuery] string? lang, CancellationToken ct)
    {
        var view = await _service.ViewAsync(id, lang, ct);
        return view is null ? NotFound() : Ok(view);
    }

    /// <summary>
    /// Diese Partie rechnen lassen. Antwortet mit der Analyse — der neuen oder, wenn sie schon
    /// spielbar ist, der vorhandenen (dann <c>alreadyPlayable</c>).
    ///
    /// <para>400 mit einem <c>reason</c> aus <see cref="LibraryRequestReason"/>; die Seite
    /// formuliert daraus den Satz in der Sprache des Nutzers.</para>
    /// </summary>
    [HttpPost("{id:int}/request")]
    public async Task<ActionResult<object>> Request(int id, CancellationToken ct)
    {
        var result = await _service.RequestAsync(GetUserId(), id, ct);
        if (result.Analysis is null)
            return result.Reason == LibraryRequestReason.NotFound
                ? NotFound(new { reason = result.Reason, message = "Game not found." })
                : BadRequest(new { reason = result.Reason, message = "Game could not be requested." });

        return Ok(new { analysis = result.Analysis, alreadyPlayable = result.AlreadyPlayable });
    }
}
