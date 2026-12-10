using System.Text;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.DTOs.Tournaments;
using RookHub.Api.Filters;
using RookHub.Api.Services;
using RookHub.Api.Services.EngineBroker;
using RookHub.Api.Services.Tournaments.Live;

namespace RookHub.Api.Controllers.Tournaments;

/// <summary>
/// Engine-Link der Live-Bretter (1.133.0, Wunsch 2026-12-10, <c>docs/api/live-bretter.md</c> „Engine im Link“): wer am großen Brett
/// eine eigene Engine (z. B. Lc0) gewählt hat, gibt sie mit der Adresse (<c>?engine=&lt;Marke&gt;</c>) für die Stellungen DIESER
/// Partie frei — auch Gäste ohne Konto sehen dann ihre Linien. Gerechnet wird auf dem Server (<see cref="LiveEngineShareHub"/>:
/// eine Suche je Engine für alle Zuschauer, Besitzer hat Vorrang, Ergebnis gecacht). Eigener Pfad unter <c>/api/live-boards/</c>
/// (nginx ungepuffert).
/// </summary>
[ApiController]
[Route("api/live-boards/engine-shares")]
[Authorize]
[TypeFilter(typeof(CrawlerExceptionFilter))]
public class LiveEngineSharesController : BaseApiController
{
    private static readonly TimeSpan EngineTtl = TimeSpan.FromSeconds(30);
    private static readonly TimeSpan PositionsTtl = TimeSpan.FromSeconds(10);
    internal static TimeSpan Heartbeat { get; set; } = TimeSpan.FromSeconds(15);

    private readonly LiveEngineShareTokens _tokens;
    private readonly IMemoryCache _cache;

    public LiveEngineSharesController(LiveEngineShareTokens tokens, IMemoryCache cache)
    {
        _tokens = tokens;
        _cache = cache;
    }

    private CancellationToken RequestCt => HttpContext?.RequestAborted ?? default;

    /// <summary>Link anlegen: nur für die EIGENE Engine (404 sonst) und eine gültige Live-Partie (400).</summary>
    [HttpPost]
    [EnableRateLimiting(RateLimitPartitions.LiveViewWritePolicy)]
    public async Task<IActionResult> Create([FromBody] CreateLiveEngineShareRequest? req, [FromServices] EngineRegistry registry)
    {
        var round = req?.RoundId?.Trim() ?? "";
        var game = req?.GameId?.Trim() ?? "";
        var engineId = req?.EngineId?.Trim() ?? "";
        if (!ExternalRoundRegistry.IsRoundId(round) || !ExternalRoundRegistry.IsGameIdFor(round, game) || engineId.Length is 0 or > 64)
            return BadRequest(new { message = "Invalid round, game or engine.", code = "live_share_invalid" });
        var userId = GetUserId();
        EngineLookup lookup;
        try { lookup = await registry.ResolveAsync(userId, engineId, RequestCt); }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException && !RequestCt.IsCancellationRequested)
        {
            return StatusCode(StatusCodes.Status502BadGateway, new { message = "Lichess unreachable" });
        }
        if (lookup.Engine is not { } engine) return NotFound(new { message = "Engine not found", code = "live_share_engine_not_found" });
        return Ok(new { token = _tokens.Seal(userId, engine.Id, engine.Name, round, game), engineName = engine.Name });
    }

    /// <summary>Was der Link freigibt (auch Gäste): Partie und Engine-Name; <c>mine</c> = der Aufrufer ist der Besitzer (dann mit
    /// <c>engineId</c> — er rechnet direkt auf seiner Engine). 404 <c>live_share_not_found</c> = kaputt/abgelaufen.</summary>
    [HttpGet("{token}")]
    [AllowAnonymous]
    [EnableRateLimiting(RateLimitPartitions.DirectoryReadPolicy)]
    public IActionResult Get(string token)
    {
        if (_tokens.Open(token) is not { } s) return NotFound(new { message = "Engine link not found.", code = "live_share_not_found" });
        var mine = GetUserIdOrNull() == s.OwnerUserId;
        return Ok(new { roundId = s.RoundId, gameId = s.GameId, engineName = s.EngineName, mine, engineId = mine ? s.EngineId : null,
            expires = s.Expires.UtcDateTime });
    }

    /// <summary>
    /// Linien der Engine des Teilenden für EINE Stellung der freigegebenen Partie, als ndjson wie
    /// <c>POST /api/engine/external/{id}/analyse</c>. 404 Marke, 422 <c>live_share_position</c> (Stellung nicht aus der Partie),
    /// 503 <c>live_share_offline</c> (Engine nicht erreichbar), 429 <c>live_share_busy</c> (rechnet gerade anderes — später wieder).
    /// </summary>
    [HttpPost("{token}/analyse")]
    [AllowAnonymous]
    [EnableRateLimiting(RateLimitPartitions.DirectoryReadPolicy)]
    public async Task<IActionResult> Analyse(string token, [FromBody] LiveEngineShareAnalyseRequest? req, [FromServices] LiveEngineShareHub hub,
        [FromServices] ExternalRoundRegistry ext, [FromServices] BroadcastLiveHub live, [FromServices] EngineRegistry registry)
    {
        if (_tokens.Open(token) is not { } share) return NotFound(new { message = "Engine link not found.", code = "live_share_not_found" });
        var fen = req?.Fen?.Trim();
        if (string.IsNullOrEmpty(fen) || fen.Length > 120 || WorkSanitizer.PositionError(fen) is not null)
            return BadRequest(new { message = "Invalid position.", code = "live_share_invalid" });
        var positions = await PositionsAsync(share, ext, live);
        if (!positions.Contains(LiveEngineShareHub.PositionKey(fen)!))
            return UnprocessableEntity(new { message = "Only positions of the shared game.", code = "live_share_position" });
        var engine = await EngineAsync(share, registry);
        if (engine is null || engine.Online == false)
            return StatusCode(StatusCodes.Status503ServiceUnavailable, new { message = "Engine offline.", code = "live_share_offline" });

        using var stream = hub.Open(share, engine, fen, Math.Clamp(req?.MultiPv ?? 2, 1, 5));
        if (stream.Status == LiveEngineShareStream.Kind.Busy)
            return StatusCode(StatusCodes.Status429TooManyRequests, new { message = "Engine busy.", code = "live_share_busy" });

        Response.StatusCode = StatusCodes.Status200OK;
        Response.ContentType = "application/x-ndjson";
        Response.Headers.CacheControl = "no-cache";
        Response.Headers["X-Accel-Buffering"] = "no";
        HttpContext.Features.Get<IHttpResponseBodyFeature>()?.DisableBuffering();
        var ct = RequestCt;
        var reader = stream.Lines!;
        try
        {
            while (true)
            {
                using var wait = CancellationTokenSource.CreateLinkedTokenSource(ct);
                wait.CancelAfter(Heartbeat);
                bool more;
                try { more = await reader.WaitToReadAsync(wait.Token); }
                catch (OperationCanceledException) when (!ct.IsCancellationRequested)
                {
                    await Response.Body.WriteAsync("\n"u8.ToArray(), ct);   // Lebenszeichen (NPM kappt nach 60 s Stille)
                    await Response.Body.FlushAsync(ct);
                    continue;
                }
                if (!more) break;
                while (reader.TryRead(out var line))
                    await Response.Body.WriteAsync(Encoding.UTF8.GetBytes(line + "\n"), ct);
                await Response.Body.FlushAsync(ct);
            }
        }
        catch (OperationCanceledException) { /* Gast weg (Zugwechsel, Seite zu) */ }
        catch (IOException) { /* Verbindung abgerissen */ }
        return new EmptyResult();
    }

    private async Task<HashSet<string>> PositionsAsync(LiveEngineShare s, ExternalRoundRegistry ext, BroadcastLiveHub live)
    {
        var key = $"live-share-pos:{s.RoundId}.{s.GameId}";
        if (_cache.TryGetValue(key, out HashSet<string>? hit) && hit is not null) return hit;
        string? pgn = null;
        try { pgn = await ext.GamePgnAsync(s.RoundId, s.GameId, live, RequestCt); }
        catch (Exception e) when (e is ChessComUnavailableException or LichessRateLimitedException) { /* nur Grundstellung */ }
        var keys = LiveEngineSharePositions.KeysOf(pgn);
        _cache.Set(key, keys, PositionsTtl);
        return keys;
    }

    private async Task<EngineRef?> EngineAsync(LiveEngineShare s, EngineRegistry registry)
    {
        var key = $"live-share-engine:{s.OwnerUserId}:{s.EngineId}";
        if (_cache.TryGetValue(key, out EngineRef? hit)) return hit;
        EngineRef? engine;
        try { engine = (await registry.ResolveAsync(s.OwnerUserId, s.EngineId, RequestCt)).Engine; }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException && !RequestCt.IsCancellationRequested) { engine = null; }
        _cache.Set(key, engine, EngineTtl);
        return engine;
    }
}
