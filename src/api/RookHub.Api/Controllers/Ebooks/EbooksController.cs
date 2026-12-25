using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Authorization;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Ebooks;
using RookHub.Api.Filters;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Accounts;
using RookHub.Api.Services.Ebooks;

namespace RookHub.Api.Controllers.Ebooks;

/// <summary>
/// E-Book-Bibliothek (<c>/ebooks</c>): Übersicht, Hochladen, Metadaten + Freigabe je Buch, Lesestand, Datei und
/// Titelbild. Die beiden DATEI-Endpunkte sind <c>[AllowAnonymous]</c>, weil Bild-Tags, Download-Links und der
/// PDF-Leser keinen Bearer schicken können — sie weisen sich mit <c>?t=</c> aus (<see cref="EbookAccessTokens"/>),
/// und jede Anfrage prüft die Sichtbarkeit des Buchs für genau diesen Nutzer. Ohne Ausweis UND ohne Bearer: 401.
///
/// <para><b>Ohne Anmeldung</b> (0.778.0): Übersicht, Buch, Diagramme, Lesestand, Ausweis, Hochladen und das Verwalten
/// der eigenen anonymen Uploads gehen auch ohne Konto — der Aufrufer ist dann die anonyme Kennung aus <c>X-Visitor-Id</c>
/// (<see cref="EbookCaller"/>). Freigaben und Meldungen bleiben angemeldeten Nutzern vorbehalten. Beim Anmelden holt
/// <c>POST claim-session</c> die anonymen Uploads und Lesestände ins Konto.</para>
/// </summary>
[ApiController]
[Route("api/ebooks")]
[Authorize]
public class EbooksController : BaseApiController
{
    private readonly EbookService _service;
    private readonly EbookAccessTokens _tokens;
    private readonly AppDbContext _db;
    private readonly PermissionResolver? _permissions;

    public EbooksController(EbookService service, EbookAccessTokens tokens, AppDbContext db, PermissionResolver? permissions = null)
    {
        _service = service;
        _tokens = tokens;
        _db = db;
        _permissions = permissions;
    }

    /// <summary>Admin oder <c>ebooks.manage</c>: sieht und verwaltet alles (nur angemeldet).</summary>
    private async Task<bool> ManageAllAsync() => IsSignedIn && await HasPermissionAsync(_permissions, Permissions.EbooksManage);

    private bool IsSignedIn => User?.Identity?.IsAuthenticated == true;

    /// <summary>Angemeldet = Konto, sonst die anonyme Kennung aus <c>X-Visitor-Id</c> (ungültige Form = keine).</summary>
    private EbookCaller Caller =>
        IsSignedIn ? GetUserId() : EbookCaller.Anonymous(Request?.Headers["X-Visitor-Id"].FirstOrDefault());

    [HttpGet]
    [AllowAnonymous]
    public async Task<ActionResult<EbookListDto>> List([FromQuery] EbookQuery query, CancellationToken ct)
        => Ok(await _service.ListAsync(Caller, await ManageAllAsync(), query, ct));

    /// <summary>Gruppen, die der Aufrufer freigeben kann (Verwalter alle, sonst die eigenen + „Everyone"). Literal vor <c>{id}</c>.</summary>
    [HttpGet("groups")]
    public async Task<ActionResult<List<EbookGroupOptionDto>>> GroupOptions(CancellationToken ct)
        => Ok(await _service.GroupOptionsAsync(GetUserId(), await ManageAllAsync(), ct));

    /// <summary>Kurzlebiger Ausweis für <c>…/file</c> und <c>…/cover</c> (12 h).</summary>
    [HttpGet("access-token")]
    [AllowAnonymous]
    public async Task<ActionResult<EbookAccessTokenDto>> AccessToken(CancellationToken ct = default)
    {
        var caller = Caller;
        var (token, expires) = _tokens.Issue(caller,
            caller.UserId is int userId ? await FileAccessTickets.HolderAsync(_db, User, userId, ct) : null);
        return Ok(new EbookAccessTokenDto { Token = token, ExpiresAt = expires });
    }

    /// <summary>Hochladen (Multipart: <c>file</c> + Metadaten). Grenze 1 GiB je Datei — nginx hält dieselbe
    /// (<c>location ^~ /api/ebooks</c>, DeploymentConfigTests). Ohne Konto senkt
    /// <see cref="AnonymousEbookUploadLimitAttribute"/> die Rumpfgrenze VOR dem Lesen auf das anonyme Kontingent (F3-009).</summary>
    [HttpPost]
    [AllowAnonymous]
    [EnableRateLimiting("anonymous-write")]
    [RequestSizeLimit(EbookService.MaxUploadRequestBytes)]
    [RequestFormLimits(MultipartBodyLengthLimit = EbookService.MaxUploadRequestBytes)]
    [AnonymousEbookUploadLimit]
    public async Task<ActionResult<EbookDto>> Upload([FromForm] EbookUploadForm form, CancellationToken ct)
    {
        if (form.File == null || form.File.Length == 0)
            return BadRequest(new { message = "A file is required." });
        var meta = new EbookMetaDto
        {
            Title = form.Title,
            Author = form.Author,
            Year = form.Year,
            Tags = EbookFormats.ParseTagCsv(form.Tags),
            Description = form.Description,
            TargetMinElo = form.TargetMinElo,
            DefaultBoardMode = form.DefaultBoardMode,
            GroupIds = ParseIds(form.GroupIds),
        };
        await using var stream = form.File.OpenReadStream();
        var dto = await _service.UploadAsync(Caller, await ManageAllAsync(), stream, form.File.FileName, form.File.Length, meta, ct, form.ForceNew,
            IpBucket.Key(HttpContext?.Connection.RemoteIpAddress));
        return CreatedAtAction(nameof(Get), new { id = dto.Id }, dto);
    }

    private static List<int> ParseIds(string? csv) =>
        string.IsNullOrWhiteSpace(csv)
            ? []
            : csv.Split([',', ';', ' '], StringSplitOptions.RemoveEmptyEntries)
                .Select(s => int.TryParse(s, out var i) ? i : (int?)null)
                .Where(i => i != null).Select(i => i!.Value).Distinct().ToList();

    /// <summary>Freigabe mehrerer Bücher auf einmal → <c>{ updated }</c>. Literal vor <c>{id}</c>.</summary>
    [HttpPut("groups")]
    public async Task<IActionResult> SetGroups([FromBody] SetEbookGroupsDto dto, CancellationToken ct)
        => Ok(new { updated = await _service.SetGroupsAsync(GetUserId(), await ManageAllAsync(), dto.EbookIds, dto.GroupIds, ct) });

    /// <summary>Anonyme Uploads und Lesestände dieser Kennung ins Konto übernehmen (beim Anmelden) → <c>{ claimed }</c>.
    /// Literal vor <c>{id}</c>.</summary>
    [HttpPost("claim-session")]
    public async Task<IActionResult> ClaimSession([FromBody] ClaimEbookSessionDto dto, CancellationToken ct)
        => Ok(new { claimed = await _service.ClaimAnonymousAsync(GetUserId(), dto.SessionId ?? string.Empty, ct) });

    [HttpGet("{id:int}")]
    [AllowAnonymous]
    public async Task<ActionResult<EbookDto>> Get(int id, CancellationToken ct)
        => Ok(await _service.GetAsync(Caller, await ManageAllAsync(), id, ct));

    [HttpPut("{id:int}")]
    [AllowAnonymous]
    [EnableRateLimiting("anonymous-write")]
    public async Task<ActionResult<EbookDto>> Update(int id, [FromBody] EbookMetaDto meta, CancellationToken ct)
        => Ok(await _service.UpdateAsync(Caller, await ManageAllAsync(), id, meta, ct));

    [HttpDelete("{id:int}")]
    [AllowAnonymous]
    [EnableRateLimiting("anonymous-write")]
    public async Task<IActionResult> Delete(int id, CancellationToken ct)
    {
        await _service.DeleteAsync(Caller, await ManageAllAsync(), id, ct);
        return NoContent();
    }

    /// <summary>Erkannte Diagramme (Lage als Seitenanteil, FEN, Nummer, Überschrift) — für die Doppelklick-Zonen des Lesers.</summary>
    [HttpGet("{id:int}/diagrams")]
    [AllowAnonymous]
    public async Task<ActionResult<EbookDiagramListDto>> GetDiagrams(int id, [FromServices] EbookGameScanService scans, CancellationToken ct)
    {
        var list = await _service.GetDiagramsAsync(Caller, await ManageAllAsync(), id, ct);
        // Partien im Buchtext (1.110.0): einmal je Diagrammstand erkennen — beim Öffnen eingereiht, auch für alte Bücher.
        list.GamesPending = await scans.RequestIfStale(id, list.Items, ct);
        return Ok(list);
    }

    /// <summary>Stand der Partie-Erkennung im Buchtext (1.110.0): <c>{ pending, diagramIds }</c> — der Leser fragt nach,
    /// solange <c>pending</c>, und gibt danach den Diagrammen mit Partie den Modus „Partie“.</summary>
    [HttpGet("{id:int}/game-links")]
    [AllowAnonymous]
    public async Task<ActionResult<EbookGameLinksDto>> GetGameLinks(int id, [FromServices] EbookGameScanService scans, CancellationToken ct)
        => Ok(await scans.LinksAsync(Caller, await ManageAllAsync(), id, ct));

    /// <summary>Partiensammlungen (0.831.0): die Partie zu einem Diagramm (Kopf, Hauptlinie als SAN, Halbzug der
    /// Diagrammstellung) für den Brett-Modus „Partie“; ohne hinterlegte Partie 404.</summary>
    [HttpGet("{id:int}/diagrams/{diagramId:int}/game")]
    [AllowAnonymous]
    public async Task<ActionResult<EbookGameDto>> GetDiagramGame(int id, int diagramId, [FromServices] EbookGameService games, CancellationToken ct)
        => Ok(await games.GetForDiagramAsync(Caller, await ManageAllAsync(), id, diagramId, ct));

    /// <summary>Eröffnungsbaum (0.881.0) für den Brett-Modus „Baum“ → <c>{ nodes: [[parentIndex, san], …] }</c>; Zugriff wie
    /// bei den Diagrammen, ohne Baum 404. Der gespeicherte JSON-Text geht unverändert hinaus (bis 200 000 Knoten).</summary>
    [HttpGet("{id:int}/tree")]
    [AllowAnonymous]
    public async Task<IActionResult> GetTree(int id, [FromServices] EbookTreeService trees, CancellationToken ct)
        => Content("{\"nodes\":" + await trees.GetNodesJsonAsync(Caller, await ManageAllAsync(), id, ct) + "}", "application/json");

    // ── Sammlungen (0.787.0) — Literal-Routen, verwalten nur mit ebooks.manage ─────────────────────────

    [HttpGet("collections")]
    public async Task<ActionResult<List<EbookCollectionDto>>> Collections([FromServices] EbookCollectionService collections, CancellationToken ct)
        => Ok(await collections.ListAsync(await ManageAllAsync(), ct));

    /// <summary>Bücher einer (neuen) Sammlung zuordnen oder herausnehmen.</summary>
    [HttpPut("collections/assign")]
    public async Task<ActionResult<EbookCollectionDto?>> AssignCollection([FromBody] EbookCollectionAssignDto dto, [FromServices] EbookCollectionService collections, CancellationToken ct)
        => Ok(await collections.AssignAsync(await ManageAllAsync(), dto, ct));

    [HttpPut("collections/{collectionId:int}")]
    public async Task<ActionResult<EbookCollectionDto>> RenameCollection(int collectionId, [FromBody] EbookCollectionRenameDto dto, [FromServices] EbookCollectionService collections, CancellationToken ct)
        => Ok(await collections.RenameAsync(await ManageAllAsync(), collectionId, dto.Name, ct));

    /// <summary>Sammlung auflösen — die Bücher bleiben.</summary>
    [HttpDelete("collections/{collectionId:int}")]
    public async Task<IActionResult> DeleteCollection(int collectionId, [FromServices] EbookCollectionService collections, CancellationToken ct)
    {
        await collections.DeleteAsync(await ManageAllAsync(), collectionId, ct);
        return NoContent();
    }

    /// <summary>„Nicht erkanntes Diagramm?“ — Antwort auf die Rückfrage beim Doppelklick auf eine leere Buchstelle.</summary>
    [HttpPost("{id:int}/missed-diagram")]
    public async Task<IActionResult> MissedDiagram(int id, [FromBody] EbookMissedDiagramDto dto, CancellationToken ct)
    {
        await _service.RecordMissedDiagramAsync(GetUserId(), await ManageAllAsync(), id, dto, ct);
        return NoContent();
    }

    /// <summary>„Stellung korrigieren“ (0.798.0): neue FEN eines Diagramms → das aktualisierte Diagramm. Seit 1.151.0 für jeden
    /// Angemeldeten, der das Buch lesen darf (anonym 401, Buch unsichtbar 404). Wird immer als Korrektur mit Nutzer mitgeschrieben und
    /// steht, wenn sie nicht von einem Verwalter stammt, in der Prüfliste; das Buch gilt danach als kuratiert.</summary>
    [HttpPut("{id:int}/diagrams/{diagramId:int}/position")]
    [EnableRateLimiting("user-flag")]
    public async Task<ActionResult<EbookDiagramDto>> CorrectDiagramPosition(int id, int diagramId, [FromBody] EbookDiagramPositionDto dto, [FromServices] EbookPositionCorrector corrector, CancellationToken ct)
        => Ok(await corrector.CorrectDiagramPositionAsync(GetUserId(), await ManageAllAsync(), id, diagramId, dto.Fen, ct));

    /// <summary>„Als Kurs anlegen“ (0.785.0): persönlicher Kurs aus den Diagrammen des Buchs. Hat der Aufrufer schon einen
    /// Kurs aus diesem Buch, wird DIESER aktualisiert bzw. als aktuell gemeldet (1.100.0), mit <c>?keepExisting=true</c> unverändert zurückgegeben → <see cref="EbookCourseResultDto"/>.</summary>
    [HttpPost("{id:int}/course")]
    public async Task<ActionResult<EbookCourseResultDto>> CreateCourse(int id, [FromServices] EbookCourseBuilder builder, CancellationToken ct,
        [FromQuery] bool keepExisting = false)
        => Ok(await builder.CreateCourseAsync(Caller, await ManageAllAsync(), id, ct, keepExisting));

    /// <summary>„Diagramm falsch" melden → <c>{ reported: true }</c>; optional <c>{ note }</c>.</summary>
    [HttpPost("{id:int}/diagrams/{diagramId:int}/report")]
    public async Task<IActionResult> ReportDiagram(int id, int diagramId, [FromBody] EbookDiagramReportRequest? body, CancellationToken ct)
        => Ok(new { reported = await _service.ReportDiagramAsync(GetUserId(), await ManageAllAsync(), id, diagramId, true, body?.Note, ct) });

    /// <summary>Eigene Meldung zurücknehmen → <c>{ reported: false }</c>.</summary>
    [HttpDelete("{id:int}/diagrams/{diagramId:int}/report")]
    public async Task<IActionResult> WithdrawDiagramReport(int id, int diagramId, CancellationToken ct)
        => Ok(new { reported = await _service.ReportDiagramAsync(GetUserId(), await ManageAllAsync(), id, diagramId, false, null, ct) });

    /// <summary>Eigene Kalkulation am Diagramm (nur angemeldet, 1.019.0) → <c>{ tree, at }</c> bzw. 204 ohne Stand.</summary>
    [HttpGet("{id:int}/diagrams/{diagramId:int}/calc")]
    public async Task<IActionResult> GetCalc(int id, int diagramId, [FromServices] EbookCalcService calc, CancellationToken ct)
    {
        var dto = await calc.GetAsync(GetUserId(), await ManageAllAsync(), id, diagramId, ct);
        return dto == null ? NoContent() : Ok(dto);
    }

    /// <summary>Eigene Kalkulation speichern <c>{ tree, at }</c> → der danach gültige Stand (ein älterer überschreibt nicht).</summary>
    [HttpPut("{id:int}/diagrams/{diagramId:int}/calc")]
    public async Task<ActionResult<EbookCalcSavedDto>> SetCalc(int id, int diagramId, [FromBody] EbookCalcDto dto, [FromServices] EbookCalcService calc, CancellationToken ct)
        => Ok(await calc.SetAsync(GetUserId(), await ManageAllAsync(), id, diagramId, dto, ct));

    /// <summary>Ungesicherte Kalkulationen auf einmal (vor dem Abmelden) → <c>{ saved }</c>.</summary>
    [HttpPost("calc/bulk")]
    public async Task<IActionResult> SetCalcBulk([FromBody] List<EbookCalcBulkItemDto> items, [FromServices] EbookCalcService calc, CancellationToken ct)
    {
        var saved = await calc.SetManyAsync(GetUserId(), await ManageAllAsync(), items ?? [], ct);
        return Ok(new { saved = saved.Count, items = saved });
    }

    [HttpGet("{id:int}/progress")]
    [AllowAnonymous]
    public async Task<ActionResult<EbookProgressDto?>> GetProgress(int id, CancellationToken ct)
        => Ok(await _service.GetProgressAsync(Caller, await ManageAllAsync(), id, ct));

    [HttpPut("{id:int}/progress")]
    [AllowAnonymous]
    [EnableRateLimiting("anonymous-write")]
    public async Task<ActionResult<EbookProgressDto>> SetProgress(int id, [FromBody] EbookProgressUpdateDto dto, CancellationToken ct)
        => Ok(await _service.SetProgressAsync(Caller, await ManageAllAsync(), id, dto.Page, dto.PageCount, ct, dto.Locator));

    /// <summary>Wer fragt: Bearer (angemeldet) oder Ausweis <c>?t=</c> (Konto oder anonyme Kennung); <c>null</c> = weder noch.</summary>
    private async Task<(EbookCaller Caller, bool ManageAll)?> ResolveCallerAsync(string? token, CancellationToken ct)
    {
        if (IsSignedIn)
            return (GetUserId(), await ManageAllAsync());
        if (!_tokens.TryRead(token, out var tokenCaller, out var holder)) return null;
        if (tokenCaller.UserId is not int userId) return (tokenCaller, false);
        var user = await FileAccessTickets.FindAsync(_db, holder, ct);
        if (user == null) return null;
        var manageAll = user.IsAdmin || (_permissions != null && (await _permissions.GetAsync(userId)).Has(Permissions.EbooksManage));
        return (userId, manageAll);
    }

    /// <summary>Die Datei (Hauptdatei oder <c>?fileId=</c>), mit Bereichsanfragen für den PDF-Leser; <c>?download=1</c>
    /// als Anhang mit dem ursprünglichen Namen.</summary>
    [HttpGet("{id:int}/file")]
    [AllowAnonymous]
    [EnableRateLimiting(RateLimitPartitions.EbookFilePolicy)]
    public async Task<IActionResult> GetFile(int id, [FromQuery] int? fileId, [FromQuery(Name = "t")] string? token,
        [FromQuery] bool download = false, CancellationToken ct = default)
    {
        var caller = await ResolveCallerAsync(token, ct);
        if (caller == null) return Unauthorized();
        var (ebook, file, fullPath) = await _service.ResolveFileAsync(caller.Value.Caller, caller.Value.ManageAll, id, fileId, ct);
        Response.Headers.CacheControl = "private, max-age=3600";
        var contentType = EbookFormats.ContentType(file.Format);
        if (download)
            return PhysicalFile(fullPath, contentType, DownloadName(ebook, file), enableRangeProcessing: true);
        // Inline: PDF zeigt der Browser/der Leser; der Dateiname steht trotzdem im Header (Speichern-unter).
        Response.Headers.ContentDisposition = $"inline; filename*=UTF-8''{Uri.EscapeDataString(DownloadName(ebook, file))}";
        return PhysicalFile(fullPath, contentType, enableRangeProcessing: true);
    }

    /// <summary>
    /// Ein einzelner Eintrag aus dem EPUB-ZIP (<see cref="EbookEpubEntries"/>): der EPUB-Leser öffnet das Buch als Ordner
    /// unter <c>…/epub/{token}/</c> und holt nur Container, OPF, Navigation, das gezeigte Kapitel und dessen Bilder. Der
    /// Ausweis steht im PFAD, damit epub.js relative Adressen (Bilder, CSS, Kapitel) ohne Query-Parameter auflösen kann;
    /// Prüfung wie bei <see cref="GetFile"/> (Bearer oder Ausweis, Sichtbarkeit je Anfrage). Fehlender Eintrag und Skript-Einträge (<c>.js</c>) → 404; jede Antwort trägt die Sandbox-CSP (<see cref="IsolateEpubEntryResponse"/>).
    /// </summary>
    [HttpGet("{id:int}/epub/{token}/{**path}")]
    [AllowAnonymous]
    [EnableRateLimiting(RateLimitPartitions.EbookEntriesPolicy)]
    public async Task<IActionResult> GetEpubEntry(int id, string token, string? path, CancellationToken ct)
    {
        IsolateEpubEntryResponse();
        var caller = await ResolveCallerAsync(token, ct);
        if (caller == null) return Unauthorized();
        var file = await _service.ResolveEpubAsync(caller.Value.Caller, caller.Value.ManageAll, id, ct);
        var entry = await EbookEpubEntries.ReadAsync(file, path, ct);
        if (entry == null) return NotFound();
        // Der Inhalt eines Buchs ändert sich nicht; der Ausweis im Pfad wechselt ohnehin alle 12 h.
        Response.Headers.CacheControl = "private, max-age=86400";
        return File(entry.Bytes, entry.ContentType);
    }

    /// <summary>
    /// Übersetzung (0.876.0): ein Eintrag aus dem übersetzten EPUB, wie <see cref="GetEpubEntry"/> — der Leser schaltet
    /// „Original / English“ um und öffnet dann dieses Archiv als Ordner. Gleiche Pfade wie im Original (Bilder, Kapitel),
    /// darum gelten die Diagramm-Verweise weiter. Keine fertige Übersetzung → 404.
    /// </summary>
    [HttpGet("{id:int}/translations/{lang}/epub/{token}/{**path}")]
    [AllowAnonymous]
    [EnableRateLimiting(RateLimitPartitions.EbookEntriesPolicy)]
    public async Task<IActionResult> GetTranslatedEpubEntry(int id, string lang, string token, string? path, CancellationToken ct)
    {
        IsolateEpubEntryResponse();
        var caller = await ResolveCallerAsync(token, ct);
        if (caller == null) return Unauthorized();
        var (_, file) = await _service.ResolveTranslationAsync(caller.Value.Caller, caller.Value.ManageAll, id, lang, ct);
        var entry = await EbookEpubEntries.ReadAsync(file, path, ct);
        if (entry == null) return NotFound();
        // Kürzer als beim Original: eine Übersetzung wird erneuert, wenn sich die Quelle ändert.
        Response.Headers.CacheControl = "private, max-age=3600";
        return File(entry.Bytes, entry.ContentType);
    }

    /// <summary>Auf JEDE Antwort der beiden Eintrags-Routen (auch 401/404, unabhängig von der Endung): Sandbox-CSP + nosniff
    /// (R3-001, <see cref="EbookEpubEntries.EntryContentSecurityPolicy"/>). Die serverweiten nginx-Header bleiben daneben
    /// stehen; der Browser wendet beide CSPs an.</summary>
    private void IsolateEpubEntryResponse()
    {
        Response.Headers.ContentSecurityPolicy = EbookEpubEntries.EntryContentSecurityPolicy;
        Response.Headers.XContentTypeOptions = "nosniff";
    }

    /// <summary>Das übersetzte EPUB als Datei (Leser-Rückfall „ganzes Archiv“ bzw. <c>?download=true</c>).</summary>
    [HttpGet("{id:int}/translations/{lang}/file")]
    [AllowAnonymous]
    [EnableRateLimiting(RateLimitPartitions.EbookFilePolicy)]
    public async Task<IActionResult> GetTranslatedFile(int id, string lang, [FromQuery(Name = "t")] string? token,
        [FromQuery] bool download = false, CancellationToken ct = default)
    {
        var caller = await ResolveCallerAsync(token, ct);
        if (caller == null) return Unauthorized();
        var (ebook, fullPath) = await _service.ResolveTranslationAsync(caller.Value.Caller, caller.Value.ManageAll, id, lang, ct);
        Response.Headers.CacheControl = "private, max-age=3600";
        var name = DownloadName(ebook, new EbookFile { Format = "epub", FileName = ebook.Title + ".epub" });
        name = name[..^5] + " (" + lang.ToLowerInvariant() + ").epub";
        if (download) return PhysicalFile(fullPath, EbookFormats.ContentType("epub"), name, enableRangeProcessing: true);
        Response.Headers.ContentDisposition = $"inline; filename*=UTF-8''{Uri.EscapeDataString(name)}";
        return PhysicalFile(fullPath, EbookFormats.ContentType("epub"), enableRangeProcessing: true);
    }

    private const string UnsafeNameChars = "<>:\"/\\|?*";

    /// <summary>Dateiname fürs Speichern: Titel + Format (sicher für Dateisysteme), sonst der Originalname.</summary>
    internal static string DownloadName(Ebook ebook, EbookFile file)
    {
        var baseName = string.IsNullOrWhiteSpace(ebook.Title) ? Path.GetFileNameWithoutExtension(file.FileName) : ebook.Title;
        // Feste Liste statt Path.GetInvalidFileNameChars(): die kennt unter Linux nur „/" und NUL — der Download landet
        // aber meist auf Windows/Android, wo „:" und „?" im Namen scheitern.
        var cleaned = new string(baseName.Select(c => c < ' ' || UnsafeNameChars.Contains(c) ? '_' : c).ToArray()).Trim();
        if (cleaned.Length > 120) cleaned = cleaned[..120].TrimEnd();
        return (cleaned.Length == 0 ? "ebook" : cleaned) + "." + file.Format;
    }

    /// <summary>Titelbild (JPEG/PNG, wie es gerendert wurde) oder 404, solange keines da ist.</summary>
    [HttpGet("{id:int}/cover")]
    [AllowAnonymous]
    [EnableRateLimiting(RateLimitPartitions.EbookFilePolicy)]
    public async Task<IActionResult> GetCover(int id, [FromQuery(Name = "t")] string? token, CancellationToken ct)
    {
        var caller = await ResolveCallerAsync(token, ct);
        if (caller == null) return Unauthorized();
        var path = await _service.ResolveCoverAsync(caller.Value.Caller, caller.Value.ManageAll, id, ct);
        if (path == null) return NotFound();
        Response.Headers.CacheControl = "private, max-age=86400";
        return PhysicalFile(path, SniffImageType(path));
    }

    /// <summary>JPEG/PNG/WebP/GIF an den ersten Bytes erkennen — die Datei heißt immer <c>.cover</c>.</summary>
    internal static string SniffImageType(string path)
    {
        try
        {
            Span<byte> head = stackalloc byte[12];
            using var fs = System.IO.File.OpenRead(path);
            var n = fs.Read(head);
            if (n >= 3 && head[0] == 0xFF && head[1] == 0xD8) return "image/jpeg";
            if (n >= 8 && head[0] == 0x89 && head[1] == 0x50 && head[2] == 0x4E && head[3] == 0x47) return "image/png";
            if (n >= 6 && head[0] == (byte)'G' && head[1] == (byte)'I' && head[2] == (byte)'F') return "image/gif";
            if (n >= 12 && head[0] == (byte)'R' && head[1] == (byte)'I' && head[2] == (byte)'F' && head[3] == (byte)'F'
                && head[8] == (byte)'W' && head[9] == (byte)'E' && head[10] == (byte)'B' && head[11] == (byte)'P') return "image/webp";
        }
        catch (IOException) { /* unten */ }
        return "application/octet-stream";
    }
}
