using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using RookHub.Api.Authorization;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Games;

namespace RookHub.Api.Controllers.Games;

/// <summary>Warteschlange der Zusammenfassungen eigener Partien (0.923.0) für den Formular-Watcher, wie
/// <c>api/admin/club-game-summaries</c>, dazu die Lese-Wege der Partie. Nur Admins.</summary>
[ApiController]
[Route("api/admin/own-game-summaries")]
[HasPermission(Permissions.AdminOnly)]
public class AdminOwnGameSummaryController(OwnGameSummaries summaries) : BaseApiController
{
    /// <summary>Offene Aufträge → <c>[{ savedGameId, userId, requestedAt, lang, sourceLang }]</c> (Sprachen seit 1.150.0, wie bei
    /// <c>api/admin/club-game-summaries</c>).</summary>
    [HttpGet]
    public async Task<IActionResult> Queue(CancellationToken ct) => Ok(await summaries.QueueAsync(ct));

    /// <summary>Auftrag übernehmen; <c>?lang=</c> (ohne: Deutsch) an <c>start</c>, <c>text</c>, abliefern und <c>fail</c>.</summary>
    [HttpPost("{id:int}/start")]
    public async Task<IActionResult> Start(int id, [FromQuery] string? lang, CancellationToken ct) =>
        SummaryLanguages.OfWatcher(lang) is { } l ? Result(await summaries.StartAsync(id, l, ct)) : BadLang();

    /// <summary>Fertiger Text in <c>?lang=</c> als Quelle einer Übersetzung → <c>{ lang, markdown }</c>; 404 keiner.</summary>
    [HttpGet("{id:int}/text")]
    public async Task<IActionResult> Text(int id, [FromQuery] string? lang, CancellationToken ct) =>
        SummaryLanguages.OfWatcher(lang) is not { } l ? BadLang()
            : await summaries.TextAsync(id, l, ct) is { } md ? Ok(new { lang = l, markdown = md }) : NotFound();

    public sealed record CompleteRequest(string? Markdown, string? Model);

    [HttpPut("{id:int}")]
    public async Task<IActionResult> Complete(int id, [FromQuery] string? lang, [FromBody] CompleteRequest body, CancellationToken ct) =>
        SummaryLanguages.OfWatcher(lang) is { } l ? Result(await summaries.CompleteAsync(id, body?.Markdown, body?.Model, l, ct)) : BadLang();

    public sealed record FailRequest(string? Error);

    [HttpPut("{id:int}/fail")]
    public async Task<IActionResult> Fail(int id, [FromQuery] string? lang, [FromBody] FailRequest? body, CancellationToken ct) =>
        SummaryLanguages.OfWatcher(lang) is { } l ? Result(await summaries.FailAsync(id, body?.Error, l, ct)) : BadLang();

    private BadRequestObjectResult BadLang() => BadRequest(new { reason = "unsupported-language" });

    /// <summary>Partie in der Form von <c>GET api/league/club/games/{id}</c>, soweit der Watcher sie liest.</summary>
    [HttpGet("{id:int}/game")]
    public async Task<IActionResult> Game(int id, CancellationToken ct) =>
        await summaries.WatcherGameAsync(id, ct) is { } g ? Ok(g) : NotFound();

    [HttpGet("{id:int}/evals")]
    public async Task<IActionResult> Evals(int id, CancellationToken ct) =>
        await summaries.WatcherEvalsAsync(id, ct) is { } e ? Ok(e) : NotFound();

    [HttpGet("{id:int}/comparisons")]
    public async Task<IActionResult> Comparisons(int id, CancellationToken ct) =>
        await summaries.ComparisonsAsync(null, id, ct) is { } c ? Ok(c) : NotFound();

    private IActionResult Result(OwnGameSummaries.Outcome o) => o switch
    {
        OwnGameSummaries.Outcome.Ok => NoContent(),
        OwnGameSummaries.Outcome.NotFound => NotFound(),
        OwnGameSummaries.Outcome.Conflict => Conflict(),
        _ => BadRequest(new { reason = "invalid" }),
    };
}
