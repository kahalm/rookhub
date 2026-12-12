using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using RookHub.Api.Exceptions;
using RookHub.Api.Services.Games;
using RookHub.Api.Services.Puzzles;

namespace RookHub.Api.Controllers.Games;

/// <summary>Zusammenfassung und Fehler-Vergleiche einer EIGENEN Partie (0.923.0, <see cref="OwnGameSummaries"/>). Nur der Besitzer.</summary>
[ApiController]
[Route("api/games")]
[Authorize]
public class GameSummaryController(OwnGameSummaries summaries) : BaseApiController
{
    /// <summary>Stand → <c>{ status, markdown, doneAt, requestedAt, stale, model, error, readiness, source, quotaLeft, quotaLimit, lang,
    /// languages, translation }</c>; 404 unbekannt/fremd. <c>?lang=</c> (1.150.0) = gewünschte Sprache, sonst die beste vorhandene.</summary>
    [HttpGet("{id:int}/summary")]
    public async Task<IActionResult> Get(int id, [FromQuery] string? lang, CancellationToken ct) =>
        await summaries.GetAsync(GetUserId(), id, IsAdmin, ct, lang) is { } dto ? Ok(dto) : NotFound();

    /// <summary>Teilen-Link <c>/g/{token}</c>, ohne Anmeldung, nur lesend → <c>{ status: done|none, markdown, doneAt, stale, model }</c>; 404 unbekannter Link.
    /// Kein eigener Rate-Limiter: derselbe globale je IP wie die übrigen <c>shared/{token}</c>-Endpunkte.</summary>
    [HttpGet("shared/{token}/summary")]
    [AllowAnonymous]
    public async Task<IActionResult> GetShared(string token, [FromQuery] string? lang, CancellationToken ct) =>
        await summaries.GetSharedAsync(token, ct, lang) is { } dto ? Ok(dto) : NotFound();

    /// <summary>„Anonym teilen" der Zusammenfassung (<see cref="AnonGameShares"/>): legt das Token bei Bedarf an →
    /// <c>{ token, summaryAvailable }</c>; 404 unbekannt/fremd. Widerruf über <c>DELETE api/games/{id}/share</c> (beide Links).</summary>
    [HttpPost("{id:int}/summary/anon-share")]
    public async Task<IActionResult> AnonShare(int id, [FromServices] AnonGameShares anon, CancellationToken ct) =>
        await anon.CreateAsync(GetUserId(), id, ct) is { } dto ? Ok(dto) : NotFound();

    /// <summary>Anonymer Link <c>/ga/{token}/summary</c>, ohne Anmeldung: die Partie ohne Kopfdaten → <c>{ pgn, result, ownerSide }</c>;
    /// 404 unbekannter oder widerrufener Link. Globaler Rate-Limiter je IP wie die <c>shared/{token}</c>-Endpunkte.</summary>
    [HttpGet("anon/{token}")]
    [AllowAnonymous]
    public async Task<IActionResult> GetAnon(string token, [FromServices] AnonGameShares anon, CancellationToken ct) =>
        await anon.ReadAsync(token, ct) is { } dto ? Ok(dto) : NotFound();

    /// <summary>Text hinter dem anonymen Link, ohne Spielernamen → <c>{ status: done|none, markdown, doneAt, stale, model }</c>; 404 unbekannter Link.</summary>
    [HttpGet("anon/{token}/summary")]
    [AllowAnonymous]
    public async Task<IActionResult> GetAnonSummary(string token, [FromQuery] string? lang, [FromServices] AnonGameShares anon, CancellationToken ct) =>
        await anon.SummaryAsync(token, ct, lang) is { } dto ? Ok(dto) : NotFound();

    /// <summary>Bewertungen hinter dem anonymen Link (1.055.0): Balken und Zahl an den Brettern der Zusammenfassung. Dieselbe Form
    /// wie <c>shared/{token}/evals</c>, aber ohne <c>analysisId</c> und Buchzüge — Züge und Zahlen, keine Namen; 404 unbekannter Link.</summary>
    [HttpGet("anon/{token}/evals")]
    [AllowAnonymous]
    public async Task<IActionResult> GetAnonEvals(string token, [FromServices] SavedGameService games, CancellationToken ct) =>
        await games.GetAnonEvalsAsync(token, ct) is { } dto ? Ok(dto) : NotFound();

    /// <summary>Empfohlene Übungen zur Partie (0.960.0, <see cref="GameExercises"/>) → <c>{ groups }</c>; 404 unbekannt/fremd.</summary>
    [HttpGet("{id:int}/summary/exercises")]
    public async Task<IActionResult> Exercises(int id, [FromServices] GameExercises exercises, CancellationToken ct) =>
        await exercises.ForOwnGameAsync(GetUserId(), id, ct, await EbookViewerAsync()) is { } dto ? Ok(dto) : NotFound();

    /// <summary>Dasselbe über den Teilen-Link <c>/g/{token}</c>, ohne Anmeldung; 404 unbekannter Link.</summary>
    [HttpGet("shared/{token}/summary/exercises")]
    [AllowAnonymous]
    public async Task<IActionResult> SharedExercises(string token, [FromServices] GameExercises exercises, CancellationToken ct) =>
        await exercises.ForSharedOwnGameAsync(token, ct, await EbookViewerAsync()) is { } dto ? Ok(dto) : NotFound();

    public sealed record RequestBody(string? Lang);

    /// <summary>Anfordern, Body <c>{ lang }</c> = Sprache der Zusammenfassung (1.150.0; ohne: Deutsch) → Stand in dieser Sprache; 404 unbekannt/fremd, 429 <c>code summary_quota</c> Tageskontingent verbraucht,
    /// 409 <c>summary_analysis_unavailable</c>, 400 <c>summary_unsupported_start</c>.</summary>
    [HttpPost("{id:int}/summary")]
    public async Task<IActionResult> Request(int id, [FromBody] RequestBody? body, CancellationToken ct)
    {
        var (dto, error) = await summaries.RequestAsync(GetUserId(), id, IsAdmin, body?.Lang, ct);
        return error switch
        {
            OwnGameSummaries.RequestError.None => Ok(dto),
            OwnGameSummaries.RequestError.NotFound => NotFound(),
            OwnGameSummaries.RequestError.QuotaExceeded => StatusCode(StatusCodes.Status429TooManyRequests, new { message = "Daily summary quota used up.", code = ApiErrorCodes.SummaryQuota }),
            OwnGameSummaries.RequestError.UnsupportedStart => BadRequest(new { message = "Only games from the starting position.", code = ApiErrorCodes.SummaryUnsupportedStart }),
            _ => Conflict(new { message = "No analysis available.", code = ApiErrorCodes.SummaryAnalysisUnavailable }),
        };
    }

    /// <summary>Zugvergleiche zu den Fehlern → <c>[{ ply, playedUci, analysisBestUci, comparison }]</c>; 404 unbekannt/fremd.</summary>
    [HttpGet("{id:int}/comparisons")]
    public async Task<IActionResult> Comparisons(int id, CancellationToken ct) =>
        await summaries.ComparisonsAsync(GetUserId(), id, ct) is { } list ? Ok(list) : NotFound();

    /// <summary>EIN Zugvergleich der Partie (volle Vergleichsseite); 404 unbekannt/fremd.</summary>
    [HttpGet("{id:int}/comparisons/{comparisonId:int}")]
    public async Task<IActionResult> Comparison(int id, int comparisonId, CancellationToken ct) =>
        await summaries.ComparisonAsync(GetUserId(), id, comparisonId, ct) is { } dto ? Ok(dto) : NotFound();
}
