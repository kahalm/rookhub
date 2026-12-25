using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Authorization;
using RookHub.Api.Models;
using RookHub.Api.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using RookHub.Api.Data;
using RookHub.Api.DTOs;
using RookHub.Api.Services;
using RookHub.Api.Services.Courses;
using RookHub.Api.Services.Puzzles;
using RookHub.Api.DTOs.Courses;

namespace RookHub.Api.Controllers.Courses;

[ApiController]
[Route("api/book-puzzles")]
[Authorize]   // secure by default; öffentliche Endpoints sind explizit mit [AllowAnonymous] markiert
public class BookPuzzleController : BaseApiController
{
    private static readonly Regex SessionIdPattern = new(ValidationConstants.SessionIdPattern, RegexOptions.Compiled);

    private readonly BookPuzzleService _service;
    private readonly DailyLeaderboardService _leaderboard;
    private readonly HintGenerationService _hints;
    private readonly IHintTaskQueue _hintQueue;
    private readonly AppDbContext _db;
    private readonly ILogger<BookPuzzleController> _logger;
    /// <summary>Kurs-Übersetzung ausliefern (<c>?lang=</c> an Einzel-/Nächste-/Zufalls-Linie im Buch).</summary>
    private readonly CourseCommentLocalizer? _localizer;
    /// <summary>Für <c>SchachBot:StatsSecret</c> (Bot-Signatur der Ergebnis-GETs, <see cref="BotRequestSignature"/>).</summary>
    private readonly IConfiguration? _config;

    // logger/localizer/config optional, damit bestehende Test-Konstruktionen ohne Änderung kompilieren.
    public BookPuzzleController(BookPuzzleService service, DailyLeaderboardService leaderboard,
        HintGenerationService hints, IHintTaskQueue hintQueue, AppDbContext db,
        ILogger<BookPuzzleController>? logger = null, CourseCommentLocalizer? localizer = null,
        IConfiguration? config = null)
    {
        _localizer = localizer;
        _config = config;
        _service = service;
        _leaderboard = leaderboard;
        _hints = hints;
        _hintQueue = hintQueue;
        _db = db;
        _logger = logger ?? Microsoft.Extensions.Logging.Abstractions.NullLogger<BookPuzzleController>.Instance;
    }

    /// <summary>Einzelne Linie per Id. <c>?lang=</c> = Kurs-Übersetzung, wo aktuell (sonst Original). <c>?share=</c> = Token des
    /// Teilen-Links; Aufgaben aus eigenen Partien gibt es ohne Leserecht am Buch nur damit (<see cref="OwnGamePuzzles"/>), sonst 404.</summary>
    [AllowAnonymous]
    [HttpGet("{id:int}")]
    public async Task<IActionResult> GetById(int id, [FromQuery] string? lang = null, CancellationToken ct = default, [FromQuery] string? share = null)
    {
        var dto = await _service.GetByIdAsync(id, GetUserIdOrNull(), IsAdmin, share);
        if (dto == null) return NotFound(new { message = "Book puzzle not found." });
        await LocalizeAsync(dto, lang, ct);
        return Ok(dto);
    }

    /// <summary>Token für den Teilen-Link (<c>/puzzles/book/{id}-{token}</c>); 404 ohne Leserecht am Buch.</summary>
    [HttpPost("{id:int}/share-link")]
    public async Task<IActionResult> CreateShareLink(int id)
    {
        try { return Ok(new { token = await _service.CreateShareTokenAsync(id, GetUserId(), IsAdmin) }); }
        catch (KeyNotFoundException ex) { return NotFound(new { message = ex.Message }); }
    }

    [AllowAnonymous]
    [HttpGet("{id:int}/next")]
    public async Task<IActionResult> GetNextInBook(int id, [FromQuery] string? lang = null, CancellationToken ct = default)
    {
        try
        {
            var dto = await _service.GetNextInBookAsync(id, GetUserIdOrNull(), IsAdmin);
            await LocalizeAsync(dto, lang, ct);
            return Ok(dto);
        }
        catch (KeyNotFoundException ex) { return NotFound(new { message = ex.Message }); }
    }

    [AllowAnonymous]
    [HttpGet("{id:int}/random")]
    public async Task<IActionResult> GetRandomInBook(int id, [FromQuery] string? lang = null, CancellationToken ct = default)
    {
        try
        {
            var dto = await _service.GetRandomInBookAsync(id, GetUserIdOrNull(), IsAdmin);
            await LocalizeAsync(dto, lang, ct);
            return Ok(dto);
        }
        catch (KeyNotFoundException ex) { return NotFound(new { message = ex.Message }); }
    }

    private Task LocalizeAsync(BookPuzzleDto dto, string? lang, CancellationToken ct)
        => _localizer is null ? Task.CompletedTask : _localizer.ApplyAsync(dto, lang, ct);

    [Authorize]
    [HttpPost("{id:int}/attempt")]
    public async Task<IActionResult> RecordAttempt(int id, [FromBody] RecordBookAttemptDto dto, [FromQuery] string? share = null)
    {
        try { await _service.RecordAttemptAsync(id, GetUserId(), dto, IsAdmin, share); return Ok(); }
        catch (KeyNotFoundException ex) { return NotFound(new { message = ex.Message }); }
    }

    /// <summary>Anonymer Solve (Tagespuzzle-Zähler). Gedrosselt wie die übrigen anonymen Puzzle-Senken — sonst
    /// blähte ein Skript mit frischen Session-Ids den Zähler im Discord-Post auf (A2-003).</summary>
    [AllowAnonymous]
    [Microsoft.AspNetCore.RateLimiting.EnableRateLimiting("anonymous-write")]
    [HttpPost("{id:int}/attempt/anonymous")]
    public async Task<IActionResult> RecordAnonymousAttempt(int id, [FromBody] RecordAnonymousBookAttemptDto dto)
    {
        try { await _service.RecordAnonymousAttemptAsync(id, dto); return Ok(); }
        catch (InvalidOperationException ex) { return BadRequest(new { message = ex.Message }); }
        catch (KeyNotFoundException ex) { return NotFound(new { message = ex.Message }); }
    }

    /// <summary>Löser eines Buch-Puzzles (für den Bot). Discord-Verknüpfung nur für den signierten Bot bzw.
    /// Eingeloggte (<see cref="BotRequestSignature.ResolveDiscordAccess"/>); ungültige Bot-Signatur → 401.
    /// Ohne Bot-Signatur nur für lesbare Bücher bzw. Tagespuzzles (<see cref="BookPuzzleService.CanReadResultsAsync"/>),
    /// sonst 404 wie bei <c>{id}/next</c>. War das Puzzle Tagespuzzle, zählen nur Lösungen von diesem UTC-Tag (jüngster
    /// Termin bzw. der per <paramref name="date"/>, <c>yyyyMMdd</c>, gewählte).</summary>
    [AllowAnonymous]
    [HttpGet("{id:int}/results")]
    public async Task<ActionResult<BookPuzzleResultsDto>> GetResults(int id, [FromQuery] string? since = null, [FromQuery] string? date = null)
    {
        var access = DiscordAccess();
        if (access == DiscordFieldAccess.InvalidSignature) return Unauthorized();
        if (!IsSignedBot() && !await _service.CanReadResultsAsync(id, GetUserIdOrNull(), IsAdmin))
            return NotFound(new { message = "Book puzzle not found." });
        DateOnly? dailyDate = null;
        if (!string.IsNullOrWhiteSpace(date))
        {
            if (!DateOnly.TryParseExact(date, "yyyyMMdd", null, System.Globalization.DateTimeStyles.None, out var day))
                return BadRequest(new { message = "date must be yyyyMMdd." });
            dailyDate = day;
        }
        try
        {
            var dto = await _service.GetResultsAsync(id, since, dailyDate);
            if (access == DiscordFieldAccess.Redact) dto.RemoveDiscordLinks();
            return Ok(dto);
        }
        catch (KeyNotFoundException ex) { return NotFound(new { message = ex.Message }); }
    }

    private DiscordFieldAccess DiscordAccess()
        => BotRequestSignature.ResolveDiscordAccess(HttpContext, _config?[BotRequestSignature.SecretConfigKey], _logger);

    /// <summary>Gültige Bot-Pfad-Signatur (der Bot sieht jedes Puzzle, er postet die Tagespuzzle-Löser).</summary>
    private bool IsSignedBot()
        => BotRequestSignature.CheckPath(HttpContext?.Request, _config?[BotRequestSignature.SecretConfigKey])
           == BotSignatureCheck.Valid;

    /// <summary>„Track solves" eines per Link geteilten Puzzles: erfasst den Erstversuch des Besuchers
    /// (eingeloggt via Token, sonst via anonymer SessionId) und liefert die aktuellen Zähler.
    /// <c>solved=false</c> deckt Fehlzug/Aufgeben/Reset ab. Pro Besucher zählt nur der erste Versuch.</summary>
    [AllowAnonymous]
    [Microsoft.AspNetCore.RateLimiting.EnableRateLimiting("anonymous-write")]
    [HttpPost("{id:int}/track")]
    public async Task<ActionResult<SharedPuzzleCountsDto>> Track(int id, [FromBody] RecordSharedAttemptDto dto, [FromQuery] string? share = null)
    {
        var userId = GetUserIdOrNull();
        string identityKey;
        if (userId is int uid)
        {
            identityKey = $"u:{uid}";
        }
        else
        {
            if (!SessionIdPattern.IsMatch(dto.SessionId ?? ""))
                return BadRequest(new { message = "Invalid sessionId." });
            identityKey = $"s:{dto.SessionId}";
        }
        try { return Ok(await _service.RecordSharedAttemptAsync(id, identityKey, dto.Solved, dto.HintsUsed, userId, IsAdmin, share)); }
        catch (KeyNotFoundException ex) { return NotFound(new { message = ex.Message }); }
    }

    /// <summary>Aktuelle „Track solves"-Zähler (solved/failed, Erstversuch je Besucher) eines geteilten Puzzles.</summary>
    [AllowAnonymous]
    [HttpGet("{id:int}/track-counts")]
    public async Task<ActionResult<SharedPuzzleCountsDto>> TrackCounts(int id, [FromQuery] string? share = null)
    {
        try { return Ok(await _service.GetSharedCountsAsync(id, GetUserIdOrNull(), IsAdmin, share)); }
        catch (KeyNotFoundException ex) { return NotFound(new { message = ex.Message }); }
    }

    /// <summary>
    /// Monats-Wertung des Tagespuzzles. <paramref name="month"/> als <c>yyyy-MM</c> (Default:
    /// laufender UTC-Monat). Punkte = 10 je Erstversuch-Lösung + Tages-Rang-Bonus (5/3/1).
    /// Literal-Route — steht bewusst vor <c>daily/{date}</c>.
    /// </summary>
    [AllowAnonymous]
    [HttpGet("daily/leaderboard")]
    public async Task<IActionResult> GetDailyLeaderboard([FromQuery] string? month = null)
    {
        var access = DiscordAccess();
        if (access == DiscordFieldAccess.InvalidSignature) return Unauthorized();
        int year, mon;
        if (string.IsNullOrWhiteSpace(month))
        {
            var now = DateTime.UtcNow;
            year = now.Year;
            mon = now.Month;
        }
        else if (!TryParseMonth(month, out year, out mon))
        {
            return BadRequest(new { message = "month must be yyyy-MM." });
        }

        try
        {
            var ladder = await _leaderboard.GetDailyLadderAsync(year, mon);
            if (access == DiscordFieldAccess.Redact) ladder.RemoveDiscordLinks();
            return Ok(ladder);
        }
        catch (InvalidOperationException ex) { return BadRequest(new { message = ex.Message }); }
    }

    /// <summary>
    /// All-time Hall of Fame des Tagespuzzles (meiste Lösungen, meiste 🥇, schnellste Lösung).
    /// <paramref name="top"/> begrenzt die Listenlänge (1–25). Literal-Route vor <c>daily/{date}</c>.
    /// </summary>
    [AllowAnonymous]
    [HttpGet("daily/hall-of-fame")]
    public async Task<IActionResult> GetDailyHallOfFame([FromQuery] int top = 5)
    {
        var access = DiscordAccess();
        if (access == DiscordFieldAccess.InvalidSignature) return Unauthorized();
        var hof = await _leaderboard.GetDailyHallOfFameAsync(Math.Clamp(top, 1, 25));
        if (access == DiscordFieldAccess.Redact) hof.RemoveDiscordLinks();
        return Ok(hof);
    }

    /// <summary>Parst <c>yyyy-MM</c> (Jahr 2000–9999, Monat 1–12).</summary>
    private static bool TryParseMonth(string s, out int year, out int month)
    {
        year = 0;
        month = 0;
        var parts = s.Split('-');
        return parts.Length == 2
            && int.TryParse(parts[0], out year) && year is >= 2000 and <= 9999
            && int.TryParse(parts[1], out month) && month is >= 1 and <= 12;
    }

    [Authorize]
    [HttpPost("claim-session")]
    public async Task<IActionResult> ClaimSession([FromBody] ClaimBookSessionDto dto)
    {
        var transferred = await _service.ClaimSessionAsync(GetUserId(), dto.SessionId);
        return Ok(new { transferred });
    }

    [AllowAnonymous]
    [HttpGet("random")]
    public async Task<IActionResult> GetRandom([FromQuery] string pool = "random", [FromQuery] string? exclude = null, [FromQuery] int? bookId = null)
    {
        try { return Ok(await _service.GetRandomAsync(pool, exclude, bookId, GetUserIdOrNull(), IsAdmin)); }
        catch (InvalidOperationException ex) { return BadRequest(new { message = ex.Message }); }
        catch (KeyNotFoundException ex) { return NotFound(new { message = ex.Message }); }
    }

    /// <summary>
    /// Tagespuzzle fuer ein bestimmtes UTC-Datum. <paramref name="date"/> als <c>yyyyMMdd</c>
    /// oder das Literal <c>today</c>. Zukuenftige Daten geben 400 zurueck; fuer heute und
    /// vergangene Tage wird ggf. on-demand eine Zuordnung angelegt und persistiert.
    /// </summary>
    [AllowAnonymous]
    [HttpGet("daily/{date}")]
    public async Task<IActionResult> GetDaily(string date)
    {
        DateOnly parsed;
        if (string.Equals(date, "today", StringComparison.OrdinalIgnoreCase))
        {
            parsed = DateOnly.FromDateTime(DateTime.UtcNow);
        }
        else if (!DateOnly.TryParseExact(date, "yyyyMMdd", null,
                     System.Globalization.DateTimeStyles.None, out parsed))
        {
            return BadRequest(new { message = "date must be yyyyMMdd or 'today'." });
        }

        try
        {
            var dto = await _service.GetOrAssignDailyAsync(parsed);
            // Serverzeit statt Browserzeit für die Tageswertung (A2-014): signierte Startmarke fürs heutige Puzzle.
            dto.StartToken = _service.DailyStartTokenFor(GetUserIdOrNull(), parsed);
            return Ok(dto);
        }
        catch (InvalidOperationException ex) { return BadRequest(new { message = ex.Message }); }
        catch (KeyNotFoundException ex) { return NotFound(new { message = ex.Message }); }
    }

    [AllowAnonymous]
    [HttpGet("by-line-id")]
    public async Task<IActionResult> GetByLineId([FromQuery] string lineId)
    {
        try { return Ok(new { id = await _service.GetIdByLineIdAsync(lineId, GetUserIdOrNull(), IsAdmin) }); }
        catch (InvalidOperationException ex) { return BadRequest(new { message = ex.Message }); }
        catch (KeyNotFoundException ex) { return NotFound(new { message = ex.Message }); }
    }

    /// <summary>Buch-Liste — nur die für den (ggf. anonymen) Aufrufer lesbaren Bücher
    /// (öffentlich/offener Pool bzw. eigene/geteilte/gruppen-freigegebene; siehe <see cref="BookAccess"/>).</summary>
    [AllowAnonymous]
    [HttpGet("books")]
    public async Task<IActionResult> GetBooks() => Ok(await _service.GetBooksAsync(GetUserIdOrNull(), IsAdmin));

    [HttpPost("/api/admin/book-puzzles/import")]
    [HasPermission(Permissions.BooksManage)]
    [RequestSizeLimit(50 * 1024 * 1024)]
    public async Task<IActionResult> Import([FromBody] List<BookPuzzleImportDto> puzzles)
    {
        try
        {
            var (imported, skipped) = await _service.ImportAsync(puzzles);
            return Ok(new { imported, skipped });
        }
        catch (InvalidOperationException ex) { return BadRequest(new { message = ex.Message }); }
    }

    /// <summary>
    /// Admin: Tagespuzzle eines UTC-Datums neu generieren. Datum/Link bleiben gleich, nur das
    /// dahinterliegende Puzzle wechselt; das bisherige wird ausgemustert (nie wieder Daily/Random/Blind).
    /// <paramref name="date"/> als <c>yyyyMMdd</c> oder das Literal <c>today</c>.
    /// </summary>
    [HttpPost("/api/admin/book-puzzles/daily/{date}/regenerate")]
    [HasPermission(Permissions.DailyManage)]
    public async Task<IActionResult> RegenerateDaily(string date)
    {
        DateOnly parsed;
        if (string.Equals(date, "today", StringComparison.OrdinalIgnoreCase))
        {
            parsed = DateOnly.FromDateTime(DateTime.UtcNow);
        }
        else if (!DateOnly.TryParseExact(date, "yyyyMMdd", null,
                     System.Globalization.DateTimeStyles.None, out parsed))
        {
            return BadRequest(new { message = "date must be yyyyMMdd or 'today'." });
        }

        try { return Ok(await _service.RegenerateDailyAsync(parsed)); }
        catch (InvalidOperationException ex) { return BadRequest(new { message = ex.Message }); }
        catch (KeyNotFoundException ex) { return NotFound(new { message = ex.Message }); }
    }

    /// <summary>Admin: Tipps eines einzelnen Buch-Puzzles (neu) generieren — synchron, fürs Testen.
    /// 400 wenn kein API-Key konfiguriert ist; 404 wenn das Puzzle fehlt; sonst die generierten Tipps.</summary>
    [HttpPost("/api/admin/book-puzzles/{id:int}/regenerate-hints")]
    [HasPermission(Permissions.BooksManage)]
    public async Task<IActionResult> RegenerateHints(int id)
    {
        if (!_hints.IsAvailable) return BadRequest(new { message = "Anthropic:TextApiKey not configured (the account key serves the scoresheet reader only)." });
        var ok = await _hints.GenerateForPuzzleAsync(id, force: true, HttpContext.RequestAborted);
        if (!ok) return NotFound(new { message = "Puzzle not found or no hints generated." });
        return Ok(new { hints = await _service.StoredHintsAsync(id) });
    }

    /// <summary>Markiert die Tipps eines Buch-Puzzles als „dumm/schlecht" (oder hebt das auf) —
    /// Review-Flag fürs spätere gezielte Neu-Generieren. Darf jeder eingeloggte User setzen —
    /// pro User gedrosselt („user-flag") und mit Audit-Log (das Flag ist global, ein Missbrauch
    /// muss dem Verursacher zuordenbar sein). 404 wenn das Puzzle fehlt.</summary>
    [HttpPost("{id:int}/flag-hints")]
    [Authorize]
    [Microsoft.AspNetCore.RateLimiting.EnableRateLimiting("user-flag")]
    public async Task<IActionResult> FlagHints(int id, [FromBody] FlagHintsDto body)
    {
        BookPuzzle bp;
        try { bp = await _service.RequireVisibleAsync(id, GetUserId(), IsAdmin); }
        catch (KeyNotFoundException) { return NotFound(new { message = "Puzzle not found." }); }
        bp.HintsFlagged = body.Flagged;
        await _db.SaveChangesAsync();
        _logger.LogInformation("HintsFlagged: BookPuzzle {PuzzleId} → {Flagged} durch User {UserId}",
            bp.Id, body.Flagged, GetUserId());
        return Ok(new { id = bp.Id, hintsFlagged = bp.HintsFlagged });
    }

    /// <summary>Admin: Tipps für ein ganzes Buch im Hintergrund (neu) generieren. <paramref name="force"/>
    /// regeneriert auch bereits vorhandene; sonst nur fehlende/veraltete.</summary>
    [HttpPost("/api/admin/books/{bookId}/generate-hints")]
    [HasPermission(Permissions.BooksManage)]
    public async Task<IActionResult> GenerateBookHints(int bookId, [FromQuery] bool force = false)
    {
        if (!_hints.IsAvailable) return BadRequest(new { message = "Anthropic:TextApiKey not configured (the account key serves the scoresheet reader only)." });
        var ids = await _db.BookPuzzles.Where(bp => bp.BookId == bookId).Select(bp => bp.Id).ToListAsync();
        if (ids.Count == 0) return NotFound(new { message = "No puzzles for this book." });
        // Auf der Tipp-Queue, nicht der allgemeinen: ein ganzes Buch hält den Consumer sonst stundenlang fest (A4-002).
        await _hintQueue.EnqueueAsync(async (sp, ct) =>
            await sp.GetRequiredService<HintGenerationService>().GenerateForPuzzlesAsync(ids, force, ct));
        return Ok(new { queued = ids.Count });
    }
}
