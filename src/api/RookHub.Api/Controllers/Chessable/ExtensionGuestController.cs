using System.Text;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Authorization;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Accounts;
using RookHub.Api.Exceptions;
using RookHub.Api.Services;
using RookHub.Api.Services.Accounts;
using RookHub.Api.Services.Chessable;
using RookHub.Api.Services.Courses;
using RookHub.Api.Services.Repertoires;

namespace RookHub.Api.Controllers.Chessable;

/// <summary>
/// RepCheck ohne RookHub-Anmeldung (1.171.0): Gastprofil anlegen, „wer bin ich", Übernahme eines Gastprofils ins echte
/// Konto und „PGN herunterladen" je Kurs. Eigener Controller neben <see cref="ExtensionController"/> (gleiche Route
/// <c>api/extension</c>, gleicher Scope-Filter), damit dessen Konstruktor nicht weiter wächst.
/// </summary>
[ApiController]
[Route("api/extension")]
[Authorize]
[RequireTokenScope(ApiTokenService.DefaultScope)]
[TypeFilter(typeof(RookHub.Api.Filters.ExtensionUsageFilter))]
public partial class ExtensionGuestController : BaseApiController
{
    private readonly GuestAccountService _guests;
    private readonly AppDbContext _db;
    private readonly ExternalCourseImportService _externalCourses;

    public ExtensionGuestController(GuestAccountService guests, AppDbContext db, ExternalCourseImportService externalCourses)
    {
        _guests = guests;
        _db = db;
        _externalCourses = externalCourses;
    }

    /// <summary>Anonymes Gastprofil + Extension-Token. Ohne Kontingent je Gast (Vorgabe des Users); es gilt nur die
    /// allgemeine Drossel <c>auth</c> je Adresse wie bei der Registrierung.</summary>
    [HttpPost("guest")]
    [AllowAnonymous]
    [EnableRateLimiting("auth")]
    public async Task<ActionResult<GuestCreatedDto>> CreateGuest([FromBody] GuestCreateInputDto? dto, CancellationToken ct)
        => Ok(await _guests.CreateAsync(dto?.Client, ct, dto?.InstallId));

    /// <summary>
    /// RepCheck ≥ 1.86.0 (RookHub 1.180.0): verknüpft die anonyme Installations-Kennung mit dem Token-Inhaber (Konto oder Gast),
    /// damit eine spätere Deinstallation (Abschiedsseite) im RepCheck-Trichter einem Konto zugeordnet werden kann. Idempotent;
    /// eine Kennung hängt am zuletzt verbundenen Konto. Ungültige Kennung → 400.
    /// </summary>
    [HttpPost("install")]
    [EnableRateLimiting("extension-sink")]
    public async Task<IActionResult> RegisterInstall([FromBody] RookHub.Api.DTOs.Chessable.ExtensionInstallInputDto? dto, CancellationToken ct)
        => await ExtensionUsage.RegisterInstallAsync(_db, GetUserId(), dto?.InstallId, dto?.Version, dto?.Browser, DateTime.UtcNow, ct)
            ? Ok(new { linked = true })
            : BadRequest(new { message = "Invalid installId." });

    /// <summary>Wem gehört der Token? RepCheck zeigt damit den Gast-Zustand an.</summary>
    [HttpGet("whoami")]
    public async Task<ActionResult<ExtensionWhoAmIDto>> WhoAmI(CancellationToken ct)
    {
        var id = GetUserId();
        var user = await _db.AppUsers.AsNoTracking().Where(u => u.Id == id)
            .Select(u => new ExtensionWhoAmIDto { Username = u.Username, Guest = u.IsGuest })
            .FirstOrDefaultAsync(ct);
        return user is null ? Unauthorized() : Ok(user);
    }

    /// <summary>Gastprofil ins Konto des Aufrufers übernehmen (Besitznachweis = Rohwert des Gast-Tokens), danach Gast-Tokens widerrufen.</summary>
    [HttpPost("guest/merge")]
    [EnableRateLimiting("extension-sink")]
    public async Task<ActionResult<GuestMergeResultDto>> MergeGuest([FromBody] GuestMergeInputDto dto, CancellationToken ct)
    {
        if (RequireRealAccountAttribute.IsGuest(User)) return RequireRealAccountAttribute.Forbidden();
        try
        {
            return Ok(await _guests.MergeAsync(GetUserId(), dto?.GuestToken, ct));
        }
        catch (GuestMergeException ex) when (ex.Code == GuestAccountService.ErrCallerIsGuest)
        {
            return RequireRealAccountAttribute.Forbidden();
        }
        catch (GuestMergeException ex)
        {
            return BadRequest(new { code = ex.Code, message = ex.Message });
        }
    }

    [System.Text.RegularExpressions.GeneratedRegex(@"^\d{1,12}$")]
    private static partial System.Text.RegularExpressions.Regex BidPattern();

    /// <summary>
    /// „PGN herunterladen" in RepCheck: das fertige PGN eines Kurses des Aufrufers (Gast oder Konto). <c>format=lines</c>
    /// (Standard) = wie gespeichert, eine Partie je Linie; <c>format=tree</c> = alle Linien als ein Zugbaum je Startstellung
    /// (<see cref="PgnTreeMerger"/>), mit <c>scope=chapter</c> (1.175.0) je Kapitel ein Baum. <c>chessable</c>:
    /// das Repertoire des Kurses (ohne ausgeblendete Partien), sonst das Kursbuch (<c>chessable-u{id}-{bid}.pgn</c>, seine
    /// Quelle bzw. aus den Linien gebaut); andere Quellen: die Datei aus <c>course-import</c>. Nichts da → 404 <c>{ found: false }</c>.
    /// </summary>
    [HttpGet("course-pgn")]
    public async Task<IActionResult> CoursePgn([FromQuery] string? source, [FromQuery] string? courseId, CancellationToken ct,
        [FromQuery] string? format = null, [FromQuery] string? scope = null)
    {
        var userId = GetUserId();
        var fmt = string.IsNullOrWhiteSpace(format) ? "lines" : format.Trim().ToLowerInvariant();
        if (fmt is not ("lines" or "tree")) return BadRequest(new { message = "Invalid format. Allowed: lines, tree." });
        if (!PgnTreeMerger.TryParseScope(scope, out var perChapter)) return BadRequest(new { message = PgnTreeMerger.InvalidScopeMessage });
        var src = (source ?? string.Empty).Trim().ToLowerInvariant();
        string? pgn;
        string? name;
        if (src == "chessable")
        {
            var bid = (courseId ?? string.Empty).Trim();
            if (!BidPattern().IsMatch(bid)) return BadRequest(new { message = "Invalid course id." });
            (pgn, name) = await ChessablePgnAsync(userId, bid, ct);
            name ??= "chessable-" + bid;
        }
        else
        {
            try
            {
                var stored = await _externalCourses.GetAsync(userId, src, courseId);
                pgn = stored.Found ? stored.Pgn : null;
                name = stored.Name ?? $"{src}-{courseId}";
            }
            catch (DomainValidationException ex)
            {
                return BadRequest(new { message = ex.Message });
            }
        }
        if (string.IsNullOrWhiteSpace(pgn)) return NotFound(new { found = false, code = "not_imported", message = "Course not imported yet." });
        if (fmt == "tree")
            return File(Encoding.UTF8.GetBytes(await PgnConversionGate.Shared.RunAsync(
                    () => PgnTreeMerger.ToTree(PgnParser.ForDownload(pgn), name, perChapter), ct)), "application/x-chess-pgn",
                DownloadName(name + (perChapter ? " chapters tree" : " tree")));
        return File(Encoding.UTF8.GetBytes(pgn), "application/x-chess-pgn", DownloadName(name));
    }

    /// <summary>Dateiname für den Download: Kursname ohne Sonderzeichen, höchstens 80 Zeichen, Endung .pgn.</summary>
    internal static string DownloadName(string? name)
    {
        var sb = new StringBuilder();
        foreach (var ch in (name ?? string.Empty).Trim())
            sb.Append(char.IsLetterOrDigit(ch) || ch is '-' or '_' or '.' ? ch : ch == ' ' ? '_' : '-');
        var s = sb.ToString().Trim('-', '_', '.');
        if (s.Length > 80) s = s[..80];
        return (s.Length == 0 ? "course" : s) + ".pgn";
    }

    private async Task<(string? Pgn, string? Name)> ChessablePgnAsync(int userId, string bid, CancellationToken ct)
    {
        var repFile = ChessableImportTargets.RepertoireFileName(bid);
        var rep = await _db.Repertoires.AsNoTracking().Include(r => r.Files)
            .Where(r => r.UserId == userId && (r.ChessableCourseId == bid || r.Files.Any(f => f.FileName == repFile)))
            .OrderBy(r => r.Id).FirstOrDefaultAsync(ct);
        if (rep is not null)
        {
            var text = string.Join("\n\n", rep.Files.OrderBy(f => f.Id)
                .Select(f => RepertoirePgnCleanup.WithoutHidden(f.PgnContent).Trim())
                .Where(t => t.Length > 0));
            if (text.Length > 0) return (text + "\n", rep.Name);
        }

        var bookFile = ChessableImportTargets.BookFileName(userId, bid);
        var book = await _db.Books.AsNoTracking().Include(b => b.Source)
            .FirstOrDefaultAsync(b => b.FileName == bookFile && b.OwnerUserId == userId, ct);
        if (book is null) return (null, null);
        var bookName = book.DisplayName;
        if (ChessableImportTargets.IsFileNameDerived(bookName, book.FileName))
            bookName = await _db.ChessableImports.AsNoTracking()
                .Where(i => i.UserId == userId && i.Bid == bid && i.CourseName != "")
                .OrderByDescending(i => i.Id).Select(i => i.CourseName).FirstOrDefaultAsync(ct)
                ?? ChessableImportTargets.DisplayName(null, bid);
        if (!string.IsNullOrWhiteSpace(book.Source?.SourcePgn)) return (book.Source!.SourcePgn, bookName);
        var puzzles = await _db.BookPuzzles.AsNoTracking().Where(p => p.BookId == book.Id).OrderBy(p => p.Id).ToListAsync(ct);
        return (puzzles.Count == 0 ? null : CoursePgnExporter.ToPgn(bookName, puzzles), bookName);
    }
}
