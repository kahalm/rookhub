using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using RookHub.Api.Authorization;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.League;

namespace RookHub.Api.Controllers.League;

/// <summary>
/// Warteschlange der Partie-Zusammenfassungen (0.913.0, <see cref="ClubGameSummaries"/>) für den Formular-Watcher
/// (<c>~/claude/formulare-bot/watch.sh</c>, Schiene <c>summary</c>, Konto <c>claude-prod</c>). Nur Admins. Die Daten der
/// Partie liest der Watcher über die normalen Wege (<c>GET api/league/club/games/{id}</c>, <c>…/evals</c>,
/// <c>…/comparisons</c> mit <c>?club=</c>).
/// </summary>
[ApiController]
[Route("api/admin/club-game-summaries")]
[HasPermission(Permissions.AdminOnly)]
public class AdminClubGameSummaryController(ClubGameSummaries summaries) : BaseApiController
{
    /// <summary>Offene Aufträge, älteste zuerst → <c>[{ clubGameId, clubId, requestedAt, requestedByUserId, lang, sourceLang }]</c>
    /// (1.150.0: <c>lang</c> = Zielsprache, <c>sourceLang</c> = vorhandener Text zum Übersetzen oder <c>null</c>).</summary>
    [HttpGet]
    public async Task<IActionResult> Queue(CancellationToken ct) => Ok(await summaries.QueueAsync(ct));

    /// <summary>Auftrag übernehmen (<c>?lang=</c>, ohne: Deutsch) → <c>{ movesHash }</c>, der Zug-Stand der Partie für die Ablieferung;
    /// 409, wenn er nicht (mehr) offen ist.</summary>
    [HttpPost("{gameId:int}/start")]
    public async Task<IActionResult> Start(int gameId, [FromQuery] string? lang, CancellationToken ct) =>
        SummaryLanguages.OfWatcher(lang) is not { } l ? BadLang()
            : await summaries.StartAsync(gameId, l, ct) is var o && o != ClubGameSummaries.Outcome.Ok ? Result(o)
            : Ok(new { movesHash = await summaries.MovesHashAsync(gameId, ct) });

    /// <summary>Fertiger Text in <c>?lang=</c> als Quelle einer Übersetzung → <c>{ lang, markdown }</c>; 404 keiner.</summary>
    [HttpGet("{gameId:int}/text")]
    public async Task<IActionResult> Text(int gameId, [FromQuery] string? lang, CancellationToken ct) =>
        SummaryLanguages.OfWatcher(lang) is not { } l ? BadLang()
            : await summaries.TextAsync(gameId, l, ct) is { } md ? Ok(new { lang = l, markdown = md }) : NotFound();

    /// <summary><c>MovesHash</c> = Zug-Stand aus <c>start</c>; fehlt er (Handlauf), zählt nur der Stand des Auftrags.</summary>
    public sealed record CompleteRequest(string? Markdown, string? Model, string? MovesHash = null);

    /// <summary>Fertigen Text abliefern (Markdown, siehe docs/api/partie-zusammenfassung.md), <c>?lang=</c> wie <c>start</c>; 400 leer oder zu lang,
    /// 409, wenn die Züge der Partie seit dem <c>start</c> geändert wurden (der Auftrag steht wieder an).</summary>
    [HttpPut("{gameId:int}")]
    public async Task<IActionResult> Complete(int gameId, [FromQuery] string? lang, [FromBody] CompleteRequest body, CancellationToken ct) =>
        SummaryLanguages.OfWatcher(lang) is { } l ? Result(await summaries.CompleteAsync(gameId, body?.Markdown, body?.Model, l, ct, body?.MovesHash)) : BadLang();

    public sealed record FailRequest(string? Error, string? MovesHash = null);

    /// <summary>Fehlschlag melden (<c>?lang=</c> wie <c>start</c>); eine ältere fertige Fassung bleibt lesbar; 409 wie beim Abliefern.</summary>
    [HttpPut("{gameId:int}/fail")]
    public async Task<IActionResult> Fail(int gameId, [FromQuery] string? lang, [FromBody] FailRequest? body, CancellationToken ct) =>
        SummaryLanguages.OfWatcher(lang) is { } l ? Result(await summaries.FailAsync(gameId, body?.Error, l, ct, body?.MovesHash)) : BadLang();

    /// <summary>Sprache aus <c>?lang=</c>: fehlt sie, Deutsch (Watcher vor 1.150.0); unbekannt → <c>null</c> (400, nie still Deutsch).</summary>
    internal static string? LangOf(string? lang) =>
        string.IsNullOrWhiteSpace(lang) ? SummaryLanguages.Default : SummaryLanguages.Normalize(lang);

    private BadRequestObjectResult BadLang() => BadRequest(new { reason = "unsupported-language" });

    private IActionResult Result(ClubGameSummaries.Outcome o) => o switch
    {
        ClubGameSummaries.Outcome.Ok => NoContent(),
        ClubGameSummaries.Outcome.NotFound => NotFound(),
        ClubGameSummaries.Outcome.Conflict => Conflict(),
        _ => BadRequest(new { reason = "invalid" }),
    };
}
