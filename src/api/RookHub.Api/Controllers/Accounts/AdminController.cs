using System.Text;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.DependencyInjection;
using RookHub.Api.Authorization;
using RookHub.Api.DTOs;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Courses;
using RookHub.Api.Services.Puzzles;
using RookHub.Api.Services.Accounts;
using RookHub.Api.DTOs.Accounts;
using RookHub.Api.DTOs.Courses;

namespace RookHub.Api.Controllers.Accounts;

[ApiController]
[Route("api/admin")]
[Authorize]
public class AdminController : BaseApiController
{
    private readonly AdminService _admin;
    private readonly BookAdminService _bookAdmin;
    private readonly PuzzleService _puzzleService;
    private readonly PgnImportService _pgnImportService;
    private readonly AuthService _auth;
    private readonly IConfiguration _config;
    private readonly IWebHostEnvironment _env;
    private readonly IBackgroundTaskQueue _taskQueue;

    public AdminController(AdminService admin, BookAdminService bookAdmin, PuzzleService puzzleService, PgnImportService pgnImportService, AuthService auth, IConfiguration config, IWebHostEnvironment env, IBackgroundTaskQueue taskQueue)
    {
        _admin = admin;
        _bookAdmin = bookAdmin;
        _puzzleService = puzzleService;
        _pgnImportService = pgnImportService;
        _auth = auth;
        _config = config;
        _env = env;
        _taskQueue = taskQueue;
    }

    /// <summary>Konfigurationswerte fürs Admin-UI (z. B. Kibana-Link aus dem Server-Env).</summary>
    /// <remarks>
    /// Der zurückgegebene <c>kibanaUrl</c> ist ein Deep-Link direkt auf das jeweilige Logging-Dashboard
    /// (Prod: <c>rookhub-prod-dashboard</c>, Dev: <c>rookhub-dev-dashboard</c> aus <c>init-kibana.sh</c>).
    /// Env-Var bleibt der Kibana-Root.
    /// </remarks>
    [HttpGet("config")]
    [HasPermission(Permissions.UsersManage)]
    public IActionResult GetConfig()
    {
        var root = (_config["Kibana:Url"] ?? string.Empty).TrimEnd('/');
        var dashboardId = _env.IsProduction() ? "rookhub-prod-dashboard" : "rookhub-dev-dashboard";
        var kibanaUrl = string.IsNullOrEmpty(root)
            ? string.Empty
            : $"{root}/app/dashboards#/view/{dashboardId}";
        return Ok(new { kibanaUrl });
    }

    // ---- Benutzer ---------------------------------------------------------

    [HttpGet("users")]
    [HasPermission(Permissions.UsersManage)]
    public async Task<IActionResult> GetUsers([FromQuery] string? search, [FromQuery] int page = 1, [FromQuery] int pageSize = 20,
        [FromQuery] string? sort = null)
    {
        // sort=createdDesc → neueste Konten zuerst (Mitglieder-Vorschläge, F5-010); sonst wie bisher nach Id.
        var order = string.Equals(sort, "createdDesc", StringComparison.OrdinalIgnoreCase) ? AdminUserSort.CreatedDesc : AdminUserSort.Id;
        var (items, totalCount, resolvedPage, resolvedPageSize) = await _admin.GetUsersAsync(search, page, pageSize, order);
        return Ok(new { items, totalCount, page = resolvedPage, pageSize = resolvedPageSize });
    }

    [HttpDelete("users/{id}")]
    [HasPermission(Permissions.UsersManage)]
    public async Task<IActionResult> DeleteUser(int id)
    {
        try
        {
            await _admin.DeleteUserAsync(id, GetUserId(), IsAdmin);
            return NoContent();
        }
        catch (ConflictException ex) { return Conflict(ApiErrorResponses.Body(ex)); }   // Haus-Konto
        catch (InvalidOperationException ex) { return BadRequest(ApiErrorResponses.Body(ex)); }
        catch (UnauthorizedAccessException ex) { return StatusCode(403, new { message = ex.Message }); }
        catch (KeyNotFoundException) { return NotFound(); }
        catch (Microsoft.EntityFrameworkCore.DbUpdateException)
        {
            // Verbleibende FK-Referenzen mit Restrict (statt Cascade) wuerden sonst als
            // unbehandelter 500 enden -> klare 409-Antwort.
            return Conflict(new
            {
                message = "Benutzer konnte nicht geloescht werden: es bestehen noch abhaengige Referenzen.",
                code = ApiErrorCodes.UserDeleteReferences,
            });
        }
    }

    /// <summary>Veraltet (F5-013): schaltet um statt einen Soll-Wert zu setzen. Bleibt eine Version für noch
    /// zwischengespeicherte Oberflächen (PWA); die aktuelle nutzt <see cref="SetAdmin"/>.</summary>
    [HttpPost("users/{id}/toggle-admin")]
    [HasPermission(Permissions.UsersManage)]
    public async Task<IActionResult> ToggleAdmin(int id)
    {
        try { return Ok(await _admin.ToggleAdminAsync(id, GetUserId(), IsAdmin)); }
        catch (InvalidOperationException ex) { return BadRequest(ApiErrorResponses.Body(ex)); }
        catch (UnauthorizedAccessException ex) { return StatusCode(403, new { message = ex.Message }); }
        catch (KeyNotFoundException) { return NotFound(); }
    }

    /// <summary>Admin-Recht auf einen Soll-Wert setzen (<c>{ isAdmin: true|false }</c>) — idempotent: ein Doppelklick
    /// oder eine veraltete Liste entzieht nicht wieder, was gerade vergeben wurde (F5-013). Fehlt der Wert: 400.</summary>
    [HttpPut("users/{id}/admin")]
    [HasPermission(Permissions.UsersManage)]
    public async Task<IActionResult> SetAdmin(int id, [FromBody] SetAdminDto? dto)
    {
        if (dto?.IsAdmin is not bool isAdmin) return BadRequest(new { message = "isAdmin is required." });
        try { return Ok(await _admin.SetAdminAsync(id, GetUserId(), isAdmin, IsAdmin)); }
        catch (InvalidOperationException ex) { return BadRequest(ApiErrorResponses.Body(ex)); }
        catch (UnauthorizedAccessException ex) { return StatusCode(403, new { message = ex.Message }); }
        catch (KeyNotFoundException) { return NotFound(); }
    }

    /// <summary>Sperrt einen Nutzer bis <c>until</c> (UTC; <c>null</c>/leer = unbefristet) statt ihn zu löschen (F5-011),
    /// optional mit <c>reason</c> fürs Protokoll (P-4):
    /// laufende Sitzungen enden sofort, Anmelden geht erst nach Ablauf bzw. Entsperren wieder.</summary>
    [HttpPost("users/{id}/lock")]
    [HasPermission(Permissions.UsersManage)]
    public async Task<IActionResult> LockUser(int id, [FromBody] LockUserDto? dto)
    {
        try { return Ok(await _admin.LockUserAsync(id, GetUserId(), dto?.Until, IsAdmin, dto?.Reason)); }
        catch (InvalidOperationException ex) { return BadRequest(new { message = ex.Message }); }
        catch (UnauthorizedAccessException ex) { return StatusCode(403, new { message = ex.Message }); }
        catch (KeyNotFoundException) { return NotFound(); }
    }

    /// <summary>Hebt die Sperre auf (idempotent).</summary>
    [HttpDelete("users/{id}/lock")]
    [HasPermission(Permissions.UsersManage)]
    public async Task<IActionResult> UnlockUser(int id)
    {
        try { return Ok(await _admin.UnlockUserAsync(id, GetUserId(), IsAdmin)); }
        catch (UnauthorizedAccessException ex) { return StatusCode(403, new { message = ex.Message }); }
        catch (KeyNotFoundException) { return NotFound(); }
    }

    /// <summary>„Als Nutzer einsteigen": liefert ein Token, mit dem der Admin als Zielnutzer agiert.</summary>
    [HttpPost("users/{id}/impersonate")]
    [HasPermission(Permissions.UsersManage)]
    // Kein Einstieg aus einem Einstieg (R1-005): imp-Claim und Audit-Zeile nennten sonst das Zwischenkonto statt des Admins.
    [DenyWhileImpersonating]
    public async Task<IActionResult> Impersonate(int id)
    {
        var adminName = User.Identity?.Name ?? string.Empty;
        try { return Ok(await _auth.ImpersonateAsync(GetUserId(), adminName, id, IsAdmin)); }
        catch (InvalidOperationException ex) { return BadRequest(new { message = ex.Message }); }
        catch (UnauthorizedAccessException ex) { return StatusCode(403, new { message = ex.Message }); }
        catch (KeyNotFoundException) { return NotFound(); }
    }

    /// <summary>Einmaliger Reset-Link (24 h) für Konten ohne E-Mail (UX-002 / P-2): der Admin gibt ihn weiter, die
    /// Person setzt selbst ein neues Passwort. Admin-Konten nur durch Admins (403). Der Dienst kommt per
    /// <c>[FromServices]</c>, damit der Konstruktor nicht wächst.</summary>
    [HttpPost("users/{id}/password-reset-link")]
    [HasPermission(Permissions.UsersManage)]
    public async Task<IActionResult> CreatePasswordResetLink(int id, [FromServices] PasswordResetService resets, CancellationToken ct)
    {
        try
        {
            var (link, expiresAt) = await resets.IssueAdminResetLinkAsync(id, GetUserId(), IsAdmin, ct);
            return Ok(new PasswordResetLinkDto { Link = link, ExpiresAt = expiresAt });
        }
        catch (UnauthorizedAccessException ex) { return StatusCode(403, new { message = ex.Message }); }
        catch (KeyNotFoundException) { return NotFound(); }
    }

    // ---- Puzzles ----------------------------------------------------------

    [HttpPost("puzzles/import")]
    [HasPermission(Permissions.PuzzlesManage)]
    [RequestSizeLimit(500 * 1024 * 1024)]
    public async Task<IActionResult> ImportPuzzles(
        IFormFile file,
        [FromQuery] int? minRating,
        [FromQuery] int? maxRating,
        [FromQuery] int? maxCount,
        CancellationToken ct)
    {
        if (file == null || file.Length == 0)
            return BadRequest(new { message = "No file provided." });

        if (file.Length > 500 * 1024 * 1024)
            return BadRequest(new { message = "File exceeds 500 MB limit." });

        using var stream = file.OpenReadStream();
        // { imported, rejectedInvalidMoves, rejectedLineNumbers } — `imported` wie bisher (E2E-Setup liest es).
        return Ok(await _puzzleService.ImportFromCsvAsync(stream, minRating, maxRating, maxCount, ct));
    }

    [HttpGet("puzzles/count")]
    [HasPermission(Permissions.PuzzlesManage)]
    public async Task<IActionResult> GetPuzzleCount() => Ok(new { count = await _admin.GetPuzzleCountAsync() });

    /// <summary>
    /// Stößt den einmaligen Backfill der normalisierten PuzzleTags-Tabelle an (Hintergrund-Job).
    /// Nötig EINMAL nach dem Deploy, damit der schnelle Themen-Filter („schwächste Themen") greift —
    /// danach pflegt der Import die Tags automatisch mit. Idempotent (überspringt bereits Verknüpftes).
    /// </summary>
    [HttpPost("puzzles/backfill-tags")]
    [HasPermission(Permissions.PuzzlesManage)]
    public async Task<IActionResult> BackfillPuzzleTags()
    {
        await _taskQueue.EnqueueAsync(async (sp, ct) =>
        {
            var svc = sp.GetRequiredService<PuzzleTaggingService>();
            await svc.BackfillPuzzleTagsAsync(ct: ct);
        });
        return Accepted(new { message = "PuzzleTags-Backfill gestartet (läuft im Hintergrund; Fortschritt im Log)." });
    }

    /// <summary>
    /// Stößt den Scan an, der das Theme <c>enPassantPossible</c> an Standard-Puzzles vergibt, in deren
    /// Lösung ein En-passant-Schlag möglich war, aber nicht gespielt wurde (Hintergrund-Job). Schreibt in
    /// den Themes-String UND die normalisierte PuzzleTags-Tabelle. Idempotent (überspringt bereits Getaggtes).
    /// </summary>
    [HttpPost("puzzles/tag-en-passant")]
    [HasPermission(Permissions.PuzzlesManage)]
    public async Task<IActionResult> TagEnPassantPossible()
    {
        await _taskQueue.EnqueueAsync(async (sp, ct) =>
        {
            var svc = sp.GetRequiredService<PuzzleTaggingService>();
            await svc.TagEnPassantPossibleAsync(ct: ct);
        });
        return Accepted(new { message = "En-passant-Theme-Scan gestartet (läuft im Hintergrund; Fortschritt im Log)." });
    }

    // ---- Buch-Puzzles: Upload + Verwaltung -------------------------------

    /// <summary>Lädt eine oder mehrere PGN-Dateien als Bücher hoch (serverseitiges Parsing).</summary>
    [HttpPost("books/import")]
    [HasPermission(Permissions.BooksManage)]
    [RequestSizeLimit(200 * 1024 * 1024)]
    public async Task<IActionResult> ImportBooks([FromForm] List<IFormFile> files, CancellationToken ct)
    {
        if (files == null || files.Count == 0)
            return BadRequest(new { message = "No files provided." });

        var result = new BookImportResultDto();
        foreach (var file in files)
        {
            if (file.Length == 0) continue;
            string text;
            using (var reader = new StreamReader(file.OpenReadStream(), Encoding.UTF8))
                text = await reader.ReadToEndAsync(ct);

            var item = await _pgnImportService.ImportFileAsync(file.FileName, text, ct);
            result.Books.Add(item);
            result.TotalImported += item.Imported;
            result.TotalSkipped += item.Skipped;
            result.TotalInvalid += item.Invalid;
        }
        return Ok(result);
    }

    [HttpGet("books")]
    [HasPermission(Permissions.BooksManage)]
    public async Task<IActionResult> GetBooks() => Ok(await _bookAdmin.GetBooksAsync());

    /// <summary>Gruppen-Ids, die dieses Buch als Kurs sehen dürfen.</summary>
    [HttpGet("books/{id}/groups")]
    [HasPermission(Permissions.BooksManage)]
    public async Task<IActionResult> GetBookGroups(int id)
    {
        try { return Ok(await _bookAdmin.GetBookGroupsAsync(id)); }
        catch (KeyNotFoundException ex) { return NotFound(new { message = ex.Message }); }
    }

    /// <summary>Setzt die vollständige Gruppen-Freigabe eines Buchs (ersetzt bestehende Einträge).</summary>
    [HttpPut("books/{id}/groups")]
    [HasPermission(Permissions.BooksManage)]
    public async Task<IActionResult> SetBookGroups(int id, [FromBody] SetBookGroupsDto dto)
    {
        try { return Ok(await _bookAdmin.SetBookGroupsAsync(id, dto)); }
        catch (KeyNotFoundException ex) { return NotFound(new { message = ex.Message }); }
    }

    [HttpPut("books/{id}")]
    [HasPermission(Permissions.BooksManage)]
    public async Task<IActionResult> UpdateBook(int id, [FromBody] UpdateBookDto dto)
    {
        try { return Ok(await _bookAdmin.UpdateBookAsync(id, dto)); }
        catch (KeyNotFoundException ex) { return NotFound(new { message = ex.Message }); }
        catch (ArgumentException ex) { return BadRequest(new { message = ex.Message }); }
    }

    [HttpDelete("books/{id}")]
    [HasPermission(Permissions.BooksManage)]
    public async Task<IActionResult> DeleteBook(int id)
    {
        try { await _bookAdmin.DeleteBookAsync(id); return NoContent(); }
        catch (KeyNotFoundException ex) { return NotFound(new { message = ex.Message }); }
    }
}
