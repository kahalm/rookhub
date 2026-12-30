using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Authorization;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Ebooks;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Ebooks;

namespace RookHub.Api.Controllers.Ebooks;

/// <summary>Verwaltung der E-Book-Bibliothek (<c>ebooks.manage</c>): die Bibliothek auf dem Server einlesen.</summary>
[ApiController]
[Route("api/admin/ebooks")]
[HasPermission(Permissions.EbooksManage)]
public class EbooksAdminController : BaseApiController
{
    private readonly EbookLibraryImporter _importer;
    private readonly EbookStorage _storage;
    private readonly AppDbContext _db;
    private readonly EbookService _service;
    private readonly EbookReflowService _reflow;

    public EbooksAdminController(EbookLibraryImporter importer, EbookStorage storage, AppDbContext db, EbookService service, EbookReflowService reflow)
    {
        _importer = importer;
        _storage = storage;
        _db = db;
        _service = service;
        _reflow = reflow;
    }

    /// <summary>Partiensammlungen (0.831.0): Partien eines Buchs setzen und Diagramme darauf zeigen lassen
    /// (<see cref="EbookGamesImportDto"/>) → Zähler. Unbekanntes Buch → 404.</summary>
    [HttpPut("{id:int}/games")]
    public async Task<ActionResult<EbookGamesImportResultDto>> ImportGames(int id, [FromBody] EbookGamesImportDto dto, [FromServices] EbookGameService games, CancellationToken ct)
        => Ok(await games.ImportAsync(id, dto, ct));

    /// <summary>Partie-Erkennung im Buchtext (1.110.0) für ein Buch sofort laufen lassen (auch bei unverändertem Stand) →
    /// Zähler + je Diagramm Partie und Halbzug; <c>dryRun</c> (Standard) speichert nichts. Unbekanntes Buch → <c>not-found</c>.</summary>
    [HttpPost("{id:int}/games/scan")]
    public async Task<ActionResult<EbookGameScanResultDto>> ScanGames(int id, [FromServices] EbookGameScanService scans, CancellationToken ct,
        [FromQuery] bool dryRun = true)
        => Ok(await scans.ScanAsync(id, force: true, dryRun: dryRun, ct: ct));

    /// <summary>Eröffnungsbaum (0.881.0) setzen bzw. ersetzen: <c>{ nodes: [[parentIndex, san], …] }</c> → <c>{ ebookId, nodes }</c>.
    /// Ungültig → 400 <c>ebook_tree_invalid</c>, unbekanntes Buch → 404.</summary>
    [HttpPut("{id:int}/tree")]
    public async Task<IActionResult> SetTree(int id, [FromBody] EbookTreeDto dto, [FromServices] EbookTreeService trees, CancellationToken ct)
        => Ok(new { ebookId = id, nodes = await trees.SetAsync(id, dto, ct) });

    /// <summary>Eröffnungsbaum entfernen → 204 (auch ohne Baum); unbekanntes Buch → 404.</summary>
    [HttpDelete("{id:int}/tree")]
    public async Task<IActionResult> DeleteTree(int id, [FromServices] EbookTreeService trees, CancellationToken ct)
    {
        await trees.DeleteAsync(id, ct);
        return NoContent();
    }

    /// <summary>Gemeldete falsche Diagramme (neueste zuerst, höchstens 500) — Grundlage für Font-Korrekturen.</summary>
    [HttpGet("diagram-reports")]
    public async Task<ActionResult<List<EbookDiagramReportDto>>> DiagramReports(CancellationToken ct)
        => Ok(await _service.ListDiagramReportsAsync(ct));

    /// <summary>„Fehlende Diagramme“ (0.945.0): Leser-Rückfragen und importierte Funde, neueste zuerst; <c>ebookId</c> filtert,
    /// <c>limit</c> 1–500 (Standard 500).</summary>
    [HttpGet("missed-diagrams")]
    public async Task<ActionResult<List<EbookMissedDiagramAdminDto>>> MissedDiagrams([FromQuery] int? ebookId, CancellationToken ct, [FromQuery] int limit = 500)
        => Ok(await _service.ListMissedDiagramsAsync(ebookId, limit, ct));

    /// <summary>Prüfliste „Korrigierte Stellungen“ (1.151.0): wer hat wann welche Stellung korrigiert, neueste zuerst, seitenweise.
    /// <c>status</c> <c>open</c> (Vorgabe) oder <c>all</c>; <c>ebookId</c> filtert.</summary>
    [HttpGet("diagram-corrections")]
    public async Task<ActionResult<EbookDiagramCorrectionListDto>> DiagramCorrections([FromServices] EbookPositionCorrector corrector, CancellationToken ct,
        [FromQuery] string status = "open", [FromQuery] int? ebookId = null, [FromQuery] int page = 1, [FromQuery] int pageSize = 10)
        => Ok(await corrector.ListAsync(status == "all", ebookId, page, pageSize, ct));

    /// <summary>Korrektur als geprüft abhaken <c>{ reviewed: true }</c> bzw. wieder öffnen → die Zeile; unbekannt → 404.</summary>
    [HttpPut("diagram-corrections/{correctionId:int}/reviewed")]
    public async Task<ActionResult<EbookDiagramCorrectionDto>> ReviewDiagramCorrection(int correctionId, [FromBody] EbookCorrectionReviewedDto dto,
        [FromServices] EbookPositionCorrector corrector, CancellationToken ct)
        => Ok(await corrector.SetReviewedAsync(GetUserId(), correctionId, dto.Reviewed, ct));

    /// <summary>Korrektur zurücksetzen: das Diagramm zeigt wieder die alte Stellung → die Zeile. Zeigt es inzwischen eine andere
    /// Stellung als die dieser Korrektur → 409; unbekannt → 404.</summary>
    [HttpPost("diagram-corrections/{correctionId:int}/revert")]
    public async Task<ActionResult<EbookDiagramCorrectionDto>> RevertDiagramCorrection(int correctionId,
        [FromServices] EbookPositionCorrector corrector, CancellationToken ct)
        => Ok(await corrector.RevertAsync(GetUserId(), correctionId, ct));

    /// <summary>Diagramm-Erkennung aller PDF-Bücher neu anstoßen (nach neuen Font-Belegungen) → <c>{ queued }</c>.</summary>
    [HttpPost("diagrams/rescan")]
    public async Task<IActionResult> RescanDiagrams(CancellationToken ct)
        => Ok(new { queued = await _service.RescanDiagramsAsync(ct) });

    /// <summary>Massenkorrektur von Diagrammstellungen (1.041.0): <c>{ items: [{ diagramId, fen, sideKnown }], reason?, dryRun? }</c>
    /// (höchstens 2000) → Ergebnis je Eintrag (<c>ok</c>/<c>invalid</c>/<c>notfound</c>/<c>unchanged</c>) + neu eingereihte Bücher.
    /// Wie „Stellung korrigieren“, aber Zugrecht aus dem Auftrag und Buch NICHT kuratiert.</summary>
    [HttpPost("diagrams/positions")]
    public async Task<ActionResult<EbookBulkPositionsResultDto>> BulkCorrectPositions([FromBody] EbookBulkPositionsDto dto, [FromServices] EbookPositionCorrector corrector, CancellationToken ct)
        => Ok(await corrector.BulkCorrectDiagramPositionsAsync(GetUserId(), dto, ct));

    /// <summary>Bildzuordnung (EPUB-Bild + Kapitel) vorhandener PDF-Diagramme berichtigen oder leeren
    /// (<see cref="EbookImageRefCorrector"/>): <c>{ items: [{ diagramId, oldImageRef, imageRef, epubChapter }], reason?, dryRun? }</c>
    /// (höchstens 2000) → Ergebnis je Eintrag (<c>ok</c>/<c>unchanged</c>/<c>conflict</c>/<c>invalid</c>/<c>notfound</c>); je Buch alles oder nichts.</summary>
    [HttpPost("diagrams/image-refs")]
    public async Task<ActionResult<EbookBulkImageRefsResultDto>> BulkSetImageRefs([FromBody] EbookBulkImageRefsDto dto, [FromServices] EbookImageRefCorrector corrector, CancellationToken ct)
        => Ok(await corrector.ApplyAsync(GetUserId(), dto, ct));

    /// <summary>Gedruckte Buchlösungen setzen (<see cref="EbookSolutionImport"/>): <c>{ items: [{ diagramId, uci, text?, page?, fen? }],
    /// reason?, dryRun? }</c> (höchstens 2000) → Ergebnis je Eintrag (<c>ok</c>/<c>invalid</c>/<c>notfound</c>/<c>unchanged</c>).</summary>
    [HttpPost("diagrams/solutions")]
    public async Task<ActionResult<EbookBulkSolutionsResultDto>> BulkSetSolutions([FromBody] EbookBulkSolutionsDto dto, CancellationToken ct)
        => Ok(await EbookSolutionImport.ApplyAsync(_db, GetUserId(), dto, ct));

    /// <summary>Gespeicherte Stockfish-Linien hinten kürzen (<see cref="EbookSolutionShorten"/>): <c>{ items: [{ diagramId, uci, plies }], dryRun? }</c>
    /// (höchstens 2000) → Ergebnis je Eintrag (<c>ok</c>/<c>invalid</c>/<c>notfound</c>/<c>unchanged</c>).</summary>
    [HttpPost("diagrams/solutions/shorten")]
    public async Task<ActionResult<EbookShortenSolutionsResultDto>> ShortenSolutions([FromBody] EbookShortenSolutionsDto dto, CancellationToken ct)
        => Ok(await EbookSolutionShorten.ApplyAsync(_db, GetUserId(), dto, ct));

    /// <summary>Kürzungen zurücknehmen: <c>{ diagramIds, dryRun? }</c>.</summary>
    [HttpPost("diagrams/solutions/shorten/restore")]
    public async Task<ActionResult<EbookShortenSolutionsResultDto>> RestoreSolutions([FromBody] EbookRestoreSolutionsDto dto, CancellationToken ct)
        => Ok(await EbookSolutionShorten.RestoreAsync(_db, dto, ct));

    /// <summary>Nicht zur Stellung passende Stockfish-Linien ersetzen oder entfernen (<see cref="EbookSolutionRenew"/>):
    /// <c>{ items: [{ diagramId, fen, uci, newUci?, engineEval? }], dryRun? }</c> (höchstens 2000) → Ergebnis je Eintrag.</summary>
    [HttpPost("diagrams/solutions/renew")]
    public async Task<ActionResult<EbookShortenSolutionsResultDto>> RenewSolutions([FromBody] EbookRenewSolutionsDto dto, CancellationToken ct)
        => Ok(await EbookSolutionRenew.ApplyAsync(_db, GetUserId(), dto, ct));

    /// <summary>Ersetzungen zurücknehmen: <c>{ diagramIds, dryRun? }</c>.</summary>
    [HttpPost("diagrams/solutions/renew/restore")]
    public async Task<ActionResult<EbookShortenSolutionsResultDto>> RestoreRenewedSolutions([FromBody] EbookRestoreSolutionsDto dto, CancellationToken ct)
        => Ok(await EbookSolutionRenew.RestoreAsync(_db, dto, ct));

    /// <summary>Einzelne übersehene Diagramme mit Seite, Lage und Stellung anlegen (<see cref="EbookDiagramAdder"/>), vorhandene bleiben:
    /// <c>{ ebookId?, items: [{ nr?, page, x, y, w, h, fen, sideKnown, label?, caption?, imageRef?, epubChapter?, gameKey?, gamePly?,
    /// solution? }], games?, dryRun? }</c> (höchstens 500) → Ergebnis je Eintrag (<c>ok</c>/<c>unchanged</c>/<c>conflict</c>/<c>invalid</c>);
    /// alles oder nichts. Unbekanntes Buch → 404, Erkennung steht noch aus → 409.</summary>
    [HttpPost("{id:int}/diagrams")]
    public async Task<ActionResult<EbookAddDiagramsResultDto>> AddDiagrams(int id, [FromBody] EbookAddDiagramsDto dto, [FromServices] EbookDiagramAdder adder, CancellationToken ct)
        => Ok(await adder.AddAsync(GetUserId(), id, dto, ct));

    /// <summary>
    /// Diagramme EINES Buchs ergänzen statt ersetzen (0.811.0): die Erkennung läuft erneut (auch bei kuratierten Büchern),
    /// vorhandene Diagramme bleiben unverändert, neue kommen nur an freien Stellen dazu; unplausible Lesungen werden als
    /// <c>FontFamily = "unread"</c> aufgehoben (für Nutzer unsichtbar). 202 <c>{ ebookId, queued }</c>, unbekannt → 404.
    /// </summary>
    [HttpPost("{id:int}/diagrams/supplement")]
    public async Task<IActionResult> SupplementDiagrams(int id, CancellationToken ct)
    {
        await _service.QueueDiagramSupplementAsync(id, ct);
        return Accepted(new { ebookId = id, queued = true });
    }

    /// <summary>Zugrecht aus „White/Black to move“ unter den Brettern nachtragen (0.823.0) — nur Diagramme ohne Zugrecht,
    /// das Buch gilt danach NICHT als kuratiert → <c>{ ebookId, checked, set, changed }</c>; unbekannt → 404.</summary>
    [HttpPost("{id:int}/diagrams/side-from-captions")]
    public async Task<ActionResult<EbookSideFromCaptions.Outcome>> SideFromCaptions(int id, CancellationToken ct)
        => Ok(await EbookSideFromCaptions.ApplyAsync(_db, _storage, id, ct));

    /// <summary>
    /// Fließtext-EPUB aus dem Text-PDF des Buchs bauen (0.802.0, Prototyp; synchron, ~10–20 s für 400 Seiten): abgeleitete
    /// Datei <c>converted/{id}.epub</c>, Diagramme als Brettbilder, ein zweiter Aufruf ersetzt sie. 400
    /// <c>ebook_reflow_unsupported</c> ohne Original-PDF, mit echtem EPUB, vor der Diagrammerkennung oder bei einem Scan.
    /// </summary>
    [HttpPost("{id:int}/reflow")]
    public async Task<ActionResult<EbookReflowResultDto>> Reflow(int id, CancellationToken ct)
    {
        var r = await _reflow.ConvertAsync(id, ct);
        return Ok(new EbookReflowResultDto
        {
            EbookId = r.EbookId, FileId = r.FileId, SizeBytes = r.SizeBytes, Pages = r.Pages, Chapters = r.Chapters,
            Paragraphs = r.Paragraphs, Diagrams = r.Diagrams, DiagramsLinked = r.DiagramsLinked,
        });
    }

    /// <summary>
    /// PDF-Diagramme mit dem EPUB verknüpfen, das dem Buch NACH der Erkennung angehängt wurde (1.073.0,
    /// <see cref="EbookEpubRelinker"/>). <c>id</c> = ein Buch, ohne = alle betroffenen (PDF + echtes EPUB + PDF-Diagramme, weniger als die
    /// Hälfte verknüpft). <c>dryRun</c> (Vorgabe <c>true</c>) rechnet nur. Läuft im Hintergrund, ein Buch je Takt → 202 mit dem Stand
    /// (wie <c>GET</c>); läuft schon ein Lauf → 409. Unbekanntes Buch → 404.
    /// </summary>
    [HttpPost("relink-epub")]
    public async Task<ActionResult<EbookEpubRelinkJobDto>> StartEpubRelink([FromServices] EbookEpubRelinkQueue queue, CancellationToken ct,
        [FromQuery] int? id = null, [FromQuery] bool dryRun = true)
    {
        List<int> ids;
        if (id is int one)
        {
            if (!await _db.Ebooks.AnyAsync(b => b.Id == one, ct)) throw new NotFoundException("E-book not found.");
            ids = [one];
        }
        else ids = await EbookEpubRelinker.AffectedIds(_db).ToListAsync(ct);
        var started = queue.TryStart(ids, dryRun, id)
            ?? throw new ConflictException("An EPUB relink run is already in progress — see GET /api/admin/ebooks/relink-epub.");
        return Accepted(started);
    }

    /// <summary>Stand des laufenden bzw. letzten Laufs (seit dem Start der API) mit dem Ergebnis je Buch.</summary>
    [HttpGet("relink-epub")]
    public ActionResult<EbookEpubRelinkJobDto> EpubRelinkStatus([FromServices] EbookEpubRelinkQueue queue)
        => Ok(queue.Snapshot());

    /// <summary>Laufenden Lauf anhalten (das gerade bearbeitete Buch wird fertig) → <c>{ cancelled }</c>.</summary>
    [HttpPost("relink-epub/cancel")]
    public IActionResult CancelEpubRelink([FromServices] EbookEpubRelinkQueue queue)
        => Ok(new { cancelled = queue.Cancel() });

    /// <summary>Buch-Übersetzung (0.876.0): Übersicht — Sprachen der Bücher, Stand je Zielsprache, laufendes Buch mit
    /// Restdauer, die nächsten in der Reihe, zuletzt gescheiterte. Literal vor <c>{id}</c>.</summary>
    [HttpGet("translations")]
    public async Task<ActionResult<EbookTranslationStatusDto>> TranslationStatus([FromServices] EbookTranslationService translations, CancellationToken ct)
        => Ok(await translations.StatusAsync(ct));

    /// <summary>Gescheiterte und unvollständige Übersetzungen wieder einreihen → <c>{ queued }</c>.</summary>
    [HttpPost("translations/retry-failed")]
    public async Task<IActionResult> RetryFailedTranslations([FromServices] EbookTranslationService translations, CancellationToken ct)
        => Ok(new { queued = await translations.RetryFailedAsync(ct) });

    /// <summary>Ein Buch vorziehen bzw. neu übersetzen lassen (nächster Lauf außerhalb der Sperrzeit) → die Zeile.
    /// Buch schon in der Sprache → 400, unbekannt → 404.</summary>
    [HttpPost("{id:int}/translations/{lang}")]
    public async Task<ActionResult<EbookTranslationItemDto>> EnqueueTranslation(int id, string lang, [FromServices] EbookTranslationService translations, CancellationToken ct)
        => Ok(await translations.EnqueueAsync(id, lang, ct));

    /// <summary>Ist die Bibliothek konfiguriert, wie viel ist eingelesen, wie viele Titelbilder stehen noch aus.</summary>
    [HttpGet("library")]
    public async Task<ActionResult<EbookLibraryStatusDto>> LibraryStatus(CancellationToken ct)
        => Ok(new EbookLibraryStatusDto
        {
            Configured = _storage.LibraryEnabled,
            UploadsEnabled = _storage.UploadsEnabled,
            Imported = await _db.Ebooks.CountAsync(b => b.Source == EbookSource.Library, ct),
            CoversPending = await _db.Ebooks.CountAsync(b => b.CoverState == EbookCoverState.Pending, ct),
            DiagramsPending = await _db.Ebooks.CountAsync(b => b.DiagramState == EbookDiagramState.Pending, ct),
        });

    /// <summary>Bibliothek einlesen (idempotent; Dateien bleiben an Ort und Stelle). Titelbilder folgen im Hintergrund.</summary>
    [HttpPost("library/import")]
    public async Task<ActionResult<EbookLibraryImportResultDto>> ImportLibrary(CancellationToken ct)
        => Ok(await _importer.ImportAsync(GetUserId(), ct));
}
