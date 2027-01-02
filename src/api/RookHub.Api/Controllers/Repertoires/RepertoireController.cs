using System.ComponentModel.DataAnnotations;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using RookHub.Api.DTOs;
using RookHub.Api.Services;
using RookHub.Api.Services.Chessable;
using RookHub.Api.Services.Courses;
using RookHub.Api.Services.Repertoires;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.DTOs.Chessable;

namespace RookHub.Api.Controllers.Repertoires;

/// <summary>
/// Repertoires: Verwaltung, Dateien, Teilen, Trainer, Stellungssuche, Lochfinder.
///
/// <para>Fängt nichts selbst (Codereview A7-011): die Dienste werfen Domänen-Ausnahmen, der globale
/// <c>DomainExceptionFilter</c> macht daraus <c>{ message }</c> (bzw. <c>{ message, code }</c>) mit
/// 404/400/403. Null-/bool-Rückgaben der Trainer-, Flashcard- und Teilen-Dienste bekommen hier
/// denselben Rumpf — eine Fehlerantwort ohne <c>{ message }</c> gibt es nicht mehr.</para>
/// </summary>
[ApiController]
[Route("api/repertoires")]
[Authorize]
public class RepertoireController : BaseApiController
{
    private readonly RepertoireService _repertoireService;
    private readonly ImportReprocessService _reprocess;
    private readonly IReprocessLauncher _reprocessLauncher;
    private readonly RepertoireTrainingService _training;
    private readonly FlashcardMarkService _flashcards;
    private readonly SharedLineService _sharedLines;
    private readonly RepertoirePositionLookupService _positionLookup;
    private readonly RepertoireSimilarityService _similarity;
    /// <summary>Kurs ⇄ Repertoire — beide Richtungen, siehe <see cref="CourseRepertoireConversionService"/>.</summary>
    private readonly CourseRepertoireConversionService _conversion;

    public RepertoireController(RepertoireService repertoireService, ImportReprocessService reprocess, IReprocessLauncher reprocessLauncher, RepertoireTrainingService training, SharedLineService sharedLines, RepertoirePositionLookupService positionLookup, FlashcardMarkService flashcards, RepertoireSimilarityService similarity, CourseRepertoireConversionService conversion)
    {
        _conversion = conversion;
        _similarity = similarity;
        _repertoireService = repertoireService;
        _reprocess = reprocess;
        _reprocessLauncher = reprocessLauncher;
        _training = training;
        _flashcards = flashcards;
        _sharedLines = sharedLines;
        _positionLookup = positionLookup;
    }

    // Fehlerantworten der Null-/bool-Rückgaben — dieselbe Form { message } wie die Domänen-Ausnahmen.
    private NotFoundObjectResult RepertoireNotFound() => NotFound(new { message = "Repertoire not found." });
    private BadRequestObjectResult FenRequired() => BadRequest(new { message = "FEN is required." });
    private BadRequestObjectResult InvalidSrLevels() => BadRequest(new { message = "Invalid SR levels." });

    // ===== Stellungs-Rückwärtssuche: „In welchen Repertoire-Linien kommt diese Stellung vor?" =====

    /// <summary>Findet alle eigenen Repertoire-Linien (Repertoire → Kapitel → Linie), in denen die
    /// gegebene Stellung vorkommt (Zugumstellungen inklusive). Ohne <c>repertoireId</c> je Repertoire nur die ersten
    /// Linien + Gesamtzahl, mit <c>repertoireId</c> seitenweise (<c>skip</c>/<c>take</c>). Optional <c>color</c> und die
    /// Auswahl des Gesamtbaums (<c>include</c>/<c>exclude</c>). Literale Route MUSS vor `{id}` stehen.</summary>
    [HttpPost("position-lookup")]
    public async Task<ActionResult<PositionLookupResultDto>> PositionLookup([FromBody] PositionLookupRequestDto dto, CancellationToken ct)
    {
        if (dto == null || string.IsNullOrWhiteSpace(dto.Fen)) return FenRequired();
        return Ok(await _positionLookup.LookupAsync(GetUserId(), dto, ct));
    }

    /// <summary>Gesamtbaum: alle Fortsetzungen einer Stellung über die gewählten Repertoires einer Farbe, mit Herkunft je Zug.
    /// Kein eigenes Rate-Limit, wie <c>position-lookup</c>: gelesen wird nur der Stellungsindex, und die Seite fragt bei jedem
    /// Zug neu. Literale Route MUSS vor `{id}` stehen.</summary>
    [HttpPost("merged-tree")]
    public async Task<ActionResult<MergedTreeResultDto>> MergedTree([FromBody] MergedTreeRequestDto dto,
        [FromServices] MergedTreeService tree, CancellationToken ct)
    {
        if (dto == null || string.IsNullOrWhiteSpace(dto.Fen)) return FenRequired();
        return Ok(await tree.GetAsync(GetUserId(), dto, ct));
    }

    /// <summary>Gesamtbaum: die Kommentare der gewählten Repertoires einer Farbe zu dieser Stellung, mit Herkunft. Liest das PGN der
    /// gefundenen Linien (Zeitbudget im Dienst) — daher Rate-Limit je Konto. Literale Route MUSS vor `{id}` stehen.</summary>
    [HttpPost("position-comments")]
    [EnableRateLimiting(RateLimitPartitions.RepertoireScanPolicy)]
    public async Task<ActionResult<PositionCommentsResultDto>> PositionComments([FromBody] PositionCommentsRequestDto dto,
        [FromServices] PositionCommentService comments, CancellationToken ct)
    {
        if (dto == null || string.IsNullOrWhiteSpace(dto.Fen)) return FenRequired();
        return Ok(await comments.GetAsync(GetUserId(), dto, ct));
    }

    /// <summary>Baummodus derselben Suche: wie geht das Repertoire ab dieser Stellung weiter?
    /// Liefert je Repertoire einen über alle Linien UND Varianten zusammengeführten Zugbaum.
    /// Rechnet je Anfrage über alle Linien (Zeitbudget im Dienst) — daher Rate-Limit je Konto.
    /// Literale Route MUSS vor `{id}` stehen.</summary>
    [HttpPost("position-tree")]
    [EnableRateLimiting(RateLimitPartitions.RepertoireScanPolicy)]
    public async Task<ActionResult<PositionTreeResultDto>> PositionTree([FromBody] PositionTreeRequestDto dto, CancellationToken ct)
    {
        if (dto == null || string.IsNullOrWhiteSpace(dto.Fen)) return FenRequired();
        return Ok(await _positionLookup.TreeAsync(GetUserId(), dto.Fen, dto.MaxDepth, ct));
    }

    /// <summary>Ähnlichkeitssuche: „wo in meinen Repertoires habe ich schon mal so etwas gespielt?"
    /// Vergleicht Bauerngerüst/Material/Figurenplatzierung/König (siehe <see cref="PositionSimilarity"/>)
    /// statt auf exakte Gleichheit zu prüfen. Optional darf die Anfrage einen erwogenen ZUG mitbringen
    /// (<c>move</c>): Treffer, an denen dieser Zug auch der Repertoirezug ist, rücken nach vorn
    /// (<c>moveMatch</c> + Bonus, siehe <see cref="RepertoireSimilarityService"/>); <c>onlyWithMove</c>
    /// blendet die übrigen aus. Rechnet je Anfrage über alle Linien (Zeitbudget im Dienst) — daher
    /// Rate-Limit je Konto. Literale Route MUSS vor `{id}` stehen.</summary>
    [HttpPost("similar-positions")]
    [EnableRateLimiting(RateLimitPartitions.RepertoireScanPolicy)]
    public async Task<ActionResult<SimilarPositionsResultDto>> SimilarPositions([FromBody] SimilarPositionsRequestDto dto, CancellationToken ct)
    {
        if (dto == null || string.IsNullOrWhiteSpace(dto.Fen)) return FenRequired();
        return Ok(await _similarity.FindAsync(GetUserId(), dto, ct));
    }

    /// <summary>„Schreiben in“: macht das eigene Repertoire zum Schreibziel der Farbe(n) bzw. mit <c>none</c> zu keinem.
    /// Fremd oder nur geteilt 404, Gegner-Vorbereitung 400 <c>write_target_prep</c>, gesperrt 409 <c>own_edits_locked</c>.</summary>
    [HttpPut("{id:int}/write-target")]
    public async Task<IActionResult> SetWriteTarget(int id, [FromBody] SetWriteTargetDto dto,
        [FromServices] RepertoireWriteTargetService targets, CancellationToken ct)
    {
        await targets.SetAsync(GetUserId(), id, dto.Color!.Value, ct);
        return NoContent();
    }

    /// <summary>Kapitel je erkannter Farbe <c>{ white, black }</c>, für den Hinweis beim Festlegen der Farbe.</summary>
    [HttpGet("{id:int}/detected-colors")]
    public async Task<ActionResult<DetectedColorsDto>> DetectedColors(int id, CancellationToken ct) =>
        await _repertoireService.DetectedColorsAsync(id, GetUserId(), ct) is { } colors ? Ok(colors) : RepertoireNotFound();

    // ===== Einzelne Linie öffentlich teilen (Nur-Ansehen-Link /l/{token}) =====

    /// <summary>Öffentliche Sicht einer geteilten Linie über das Token — kein Login nötig.
    /// Literale Route MUSS vor den `{id}`-Routen stehen.</summary>
    [HttpGet("shared-line/{token}")]
    [AllowAnonymous]
    public async Task<ActionResult<SharedLineDto>> GetSharedLine(string token, CancellationToken ct)
    {
        var dto = await _sharedLines.GetByTokenAsync(token, ct);
        return dto == null ? NotFound(new { message = "Shared line not found." }) : Ok(dto);
    }

    /// <summary>„Meine Teilen-Links": alle eigenen Linien-Links (A2-006). Literale Route MUSS vor `{id}` stehen.</summary>
    [HttpGet("shared-lines")]
    public async Task<ActionResult<List<OwnSharedLineDto>>> ListSharedLines(CancellationToken ct)
        => Ok(await _sharedLines.ListOwnAsync(GetUserId(), ct));

    /// <summary>Widerruft einen eigenen Linien-Link — danach liefert <c>/l/{token}</c> 404 (A2-006). 404 auch für fremde.</summary>
    [HttpDelete("shared-lines/{lineId:int}")]
    public async Task<IActionResult> DeleteSharedLine(int lineId, CancellationToken ct)
        => await _sharedLines.DeleteOwnAsync(GetUserId(), lineId, ct)
            ? NoContent() : NotFound(new { message = "Shared line not found." });

    /// <summary>Erzeugt einen öffentlichen Nur-Ansehen-Link für eine Linie des Repertoires.
    /// Nur der Besitzer; liefert bei erneutem Teilen derselben Linie denselben Link.
    /// 400 bei übergroßem PGN (Cap in <see cref="SharedLineService.MaxPgnChars"/>).</summary>
    [HttpPost("{id:int}/share-line")]
    public async Task<ActionResult<ShareLineResultDto>> ShareLine(int id, [FromBody] ShareLineInputDto dto, CancellationToken ct)
    {
        var res = await _sharedLines.CreateAsync(GetUserId(), id, dto, ct);
        return res == null ? RepertoireNotFound() : Ok(res);
    }

    // ===== Lochfinder + Linien-Häufigkeiten (Lichess-Explorer) =====

    /// <summary>Welche Explorer-Quellen es gibt (online immer, lokal nur mit <c>LichessExplorer:LocalUrl</c>).</summary>
    [HttpGet("explorer/sources")]
    public ActionResult<ExplorerSourcesDto> ExplorerSources([FromServices] RepertoireExplorerService explorer) =>
        Ok(explorer.Sources());

    /// <summary>Welche häufigen Gegnerzüge fehlen im Repertoire, und wie oft erreicht man jede Linie?
    /// Antwortet nach höchstens ~20 s Abfragezeit mit dem bisherigen Stand (<c>complete = false</c>) — der Client
    /// fragt dann erneut, das schon Abgefragte liegt im Speicher. Lesend: Besitzer ODER Freigabe-Empfänger.
    /// Der Dienst kommt per <c>[FromServices]</c>, damit der Konstruktor (und seine Tests) unberührt bleibt.</summary>
    [HttpPost("{id:int}/explorer-analysis")]
    public async Task<ActionResult<ExplorerAnalysisResultDto>> ExplorerAnalysis(
        int id, [FromBody] ExplorerAnalysisRequestDto dto, [FromServices] RepertoireExplorerService explorer, CancellationToken ct,
        [FromServices] ExplorerOnlineQuota? quota = null)
    {
        // Online gedeckelt je Konto, zusammen mit /api/explorer/position|games (N7-003); lokal frei.
        if (quota is not null && await quota.RejectAsync(HttpContext, GetUserId(), dto.Source, ct)) return new EmptyResult();
        return Ok(await explorer.AnalyzeAsync(GetUserId(), id, dto, ct));
    }

    /// <summary>Lochfinder über die Auswahl des Gesamtbaums: welche häufigen Gegnerzüge beantwortet KEINES der gewählten Repertoires?
    /// Ablauf in Runden wie bei einem einzelnen.</summary>
    [HttpPost("explorer-analysis")]
    public async Task<ActionResult<ExplorerAnalysisResultDto>> SelectionAnalysis(
        [FromBody] SelectionAnalysisRequestDto dto, [FromServices] RepertoireExplorerService explorer, CancellationToken ct,
        [FromServices] ExplorerOnlineQuota? quota = null)
    {
        if (quota is not null && await quota.RejectAsync(HttpContext, GetUserId(), dto.Source, ct)) return new EmptyResult();
        return Ok(await explorer.AnalyzeSelectionAsync(GetUserId(), dto, ct));
    }

    // ===== Repertoire-Trainer (Spaced Repetition, 9-Stufen-Leiter) =====
    // Brett-/Baumlogik + Linien-Schlüssel liegen im Frontend; hier nur der Linien-SR-Zustand
    // (Stufe/Fälligkeit) + die Intervall-Konfiguration (global + pro-Repertoire-Override).

    /// <summary>Globale (per-User) Standard-Intervalle der 9 Stufen — die literale Route MUSS vor
    /// den `{id}`-Routen stehen.</summary>
    [HttpGet("training/sr-config")]
    public async Task<ActionResult<List<SrLevelDto>>> GetUserSrConfig(CancellationToken ct)
        => Ok(await _training.GetUserConfigAsync(GetUserId(), ct));

    /// <summary>Setzt die globalen Nutzer-Intervalle (`levels`=null → auf Defaults zurücksetzen).</summary>
    [HttpPut("training/sr-config")]
    public async Task<IActionResult> SetUserSrConfig([FromBody] SetSrConfigRequest req, CancellationToken ct)
        => await _training.SetUserConfigAsync(GetUserId(), req.Levels, ct) ? NoContent() : InvalidSrLevels();

    /// <summary>Als Flashcard markierte Linien-Schlüssel des Users. 404 ohne Zugriff.</summary>
    [HttpGet("{id:int}/flashcards")]
    public async Task<IActionResult> GetFlashcardMarks(int id, CancellationToken ct)
    {
        var keys = await _flashcards.GetRepertoireMarksAsync(GetUserId(), id, ct);
        return keys is null ? RepertoireNotFound() : Ok(new { lineKeys = keys });
    }

    /// <summary>Markiert eine Repertoire-Linie (LineKey) als Flashcard (idempotent).</summary>
    [HttpPost("{id:int}/flashcards/{lineKey}")]
    public async Task<IActionResult> MarkFlashcard(int id, string lineKey, CancellationToken ct)
    {
        var res = await _flashcards.SetRepertoireMarkAsync(GetUserId(), id, lineKey, marked: true, ct);
        return res is null ? RepertoireNotFound() : Ok(new { marked = true });
    }

    /// <summary>Entfernt die Flashcard-Markierung einer Repertoire-Linie (idempotent).</summary>
    [HttpDelete("{id:int}/flashcards/{lineKey}")]
    public async Task<IActionResult> UnmarkFlashcard(int id, string lineKey, CancellationToken ct)
    {
        var res = await _flashcards.SetRepertoireMarkAsync(GetUserId(), id, lineKey, marked: false, ct);
        return res is null ? RepertoireNotFound() : Ok(new { marked = false });
    }

    /// <summary>Alle Linien-SR-Zustände (Stufe/Fälligkeit) des Users für dieses Repertoire — das Frontend
    /// ermittelt daraus die fälligen Linien. Erlaubt für Besitzer ODER Freigabe-Empfänger (jeder mit eigenem
    /// Fortschritt, <see cref="RepertoireAccess.CanReadAsync"/>); 404 ohne Lesezugriff bzw. bei unbekanntem
    /// Repertoire.</summary>
    [HttpGet("{id:int}/training/lines")]
    public async Task<ActionResult<List<LineStateDto>>> TrainingLines(int id, CancellationToken ct)
    {
        var lines = await _training.GetLineStatesAsync(GetUserId(), id, ct);
        return lines is null ? RepertoireNotFound() : Ok(lines);
    }

    /// <summary>Lernstand je Stellung und eigenem Zug, soweit das Repertoire die Stellung enthält (Issue #7), über alle Repertoires des Nutzers.
    /// 404 ohne Zugriff.</summary>
    [HttpGet("{id:int}/training/positions")]
    public async Task<ActionResult<List<PositionStateDto>>> TrainingPositions(int id, CancellationToken ct)
    {
        var positions = await _training.GetPositionStatesAsync(GetUserId(), id, ct);
        return positions is null ? RepertoireNotFound() : Ok(positions);
    }

    /// <summary>Diese Linien nach ihren Stellungen zählen statt nach dem Stand der Linie: der Trainer hat für jede Stellung einen gefunden.
    /// 404 ohne Zugriff.</summary>
    [HttpPost("{id:int}/training/by-position")]
    public async Task<IActionResult> TrainingByPosition(int id, [FromBody] PromoteLinesRequest req, CancellationToken ct)
    {
        var n = await _training.CountByPositionAsync(GetUserId(), id, req.LineKeys, ct);
        return n is null ? RepertoireNotFound() : Ok(new { affected = n });
    }

    /// <summary>Steht ein im Training gespielter Zug (<c>fen</c> → <c>after</c>) in einem ANDEREN eigenen Repertoire? <c>name = null</c> = nein.
    /// 404 ohne Zugriff.</summary>
    [HttpGet("{id:int}/training/move-elsewhere")]
    public async Task<ActionResult<MoveElsewhereDto>> TrainingMoveElsewhere(int id, [FromQuery, Required, MaxLength(100)] string fen,
        [FromQuery, Required, MaxLength(100)] string after, CancellationToken ct)
    {
        var found = await _training.GetMoveElsewhereAsync(GetUserId(), id, fen, after, ct);
        return found is null ? RepertoireNotFound() : Ok(found);
    }

    /// <summary>Chessable-Fehler je Linie dieses Repertoires (0.886.0, Wunsch 2026-11-07: „wenn ich einen falschen zug mache schreib
    /// wie oft der schon falsch war"): <c>{ "&lt;oid&gt;": [{ mid, mode, count, last }] }</c> aus den Mitschnitten der Extension, nur
    /// Linien mit <c>[ChessableOid]</c> und Fehlern; eine Abfrage je Repertoire. 404 ohne Lesezugriff.</summary>
    [HttpGet("{id:int}/training/chessable-misses")]
    public async Task<ActionResult<Dictionary<string, List<ChessableLineHistory.RawMiss>>>> ChessableMisses(int id,
        [FromServices] ChessableLineHistory history, CancellationToken ct)
    {
        var pgn = await _repertoireService.GetCombinedPgnAsync(id, GetUserId());
        var oids = ChessableLineHistory.OidsIn(pgn);
        return Ok(oids.Count == 0 ? new Dictionary<string, List<ChessableLineHistory.RawMiss>>() : await history.MissesByOidAsync(GetUserId(), oids, ct));
    }

    /// <summary>Bewertet eine geübte Linie (richtig → +1 Stufe, falsch → Stufe 1) und plant sie neu.</summary>
    [HttpPost("{id:int}/training/line-review")]
    public async Task<ActionResult<LineStateDto>> TrainingLineReview(int id, [FromBody] LineReviewRequest req, CancellationToken ct)
    {
        if (!ModelState.IsValid || string.IsNullOrWhiteSpace(req.LineKey))
            return BadRequest(new { message = "Line key is required." });
        var dto = await _training.ReviewLineAsync(GetUserId(), id, req, ct);
        return dto is null ? RepertoireNotFound() : Ok(dto);
    }

    /// <summary>Effektive SR-Konfiguration dieses Repertoires (Override &gt; global &gt; Default) +
    /// beide Ebenen für die Bearbeitung. 404 wenn nicht eigenes Repertoire.</summary>
    [HttpGet("{id:int}/training/config")]
    public async Task<ActionResult<SrConfigDto>> TrainingConfig(int id, CancellationToken ct)
    {
        var cfg = await _training.GetConfigAsync(GetUserId(), id, ct);
        return cfg is null ? RepertoireNotFound() : Ok(cfg);
    }

    /// <summary>Setzt den pro-Repertoire-Intervall-Override (`levels`=null → Override löschen =
    /// wieder globale Defaults). 404 nicht eigenes Repertoire, 400 ungültige Stufen.</summary>
    [HttpPut("{id:int}/training/config")]
    public async Task<IActionResult> SetTrainingConfig(int id, [FromBody] SetSrConfigRequest req, CancellationToken ct)
    {
        var res = await _training.SetRepertoireConfigAsync(GetUserId(), id, req.Levels, ct);
        return res is null ? RepertoireNotFound() : res.Value ? NoContent() : InvalidSrLevels();
    }

    /// <summary>Reihenfolge der Linien im Trainer für den anfragenden Nutzer und dieses Repertoire (0.996.0) — Besitzer
    /// ODER Freigabe-Empfänger, jeder mit eigenem Wert; gelesen wird sie mit <c>GET …/training/config</c>
    /// (<c>lineOrder</c>). 404 ohne Lesezugriff, 400 bei einem Wert außerhalb von <see cref="RepertoireLineOrders.All"/> und bei
    /// <c>opponent</c> für ein Repertoire ohne gespeicherten Gegner.</summary>
    [HttpPut("{id:int}/training/line-order")]
    public async Task<IActionResult> SetTrainingLineOrder(int id, [FromBody] SetLineOrderRequest req, CancellationToken ct)
    {
        var res = await _training.SetLineOrderAsync(GetUserId(), id, req.Order, ct);
        return res is null ? RepertoireNotFound() : res.Value ? NoContent() : BadRequest(new { message = "Line order is not available for this repertoire." });
    }

    /// <summary>Eigene Trainingsfarben je Kapitel (1.020.2) <c>{ colors: { Kapitel: "w"|"b"|"auto" } }</c> — je Nutzer und Repertoire
    /// (Besitzer ODER Freigabe-Empfänger), zusammengeführt; gelesen mit <c>GET …/training/config</c> (<c>chapterColors</c>).
    /// 404 ohne Lesezugriff, 400 ungültig.</summary>
    [HttpPut("{id:int}/training/chapter-colors")]
    public async Task<IActionResult> SetChapterColors(int id, [FromBody] SetChapterColorsRequest req, CancellationToken ct)
    {
        var res = await _training.SetChapterColorsAsync(GetUserId(), id, req.Colors, ct);
        return res is null ? RepertoireNotFound() : res.Value ? NoContent() : BadRequest(new { message = "Invalid chapter colors." });
    }

    /// <summary>Kapitel, die der Trainer beim Lernen auslässt <c>{ chapters: [Name] }</c> — je Nutzer und Repertoire (Besitzer ODER
    /// Freigabe-Empfänger); ersetzt die Liste, leer = alle lernen. Gelesen mit <c>GET …/training/config</c>
    /// (<c>skippedChapters</c>). 404 ohne Lesezugriff, 400 ungültig.</summary>
    [HttpPut("{id:int}/training/skipped-chapters")]
    public async Task<IActionResult> SetSkippedChapters(int id, [FromBody] SetSkippedChaptersRequest req, CancellationToken ct)
    {
        var res = await _training.SetSkippedChaptersAsync(GetUserId(), id, req.Chapters, ct);
        return res is null ? RepertoireNotFound() : res.Value ? NoContent() : BadRequest(new { message = "Invalid chapters." });
    }

    /// <summary>Entscheidungen, wo das Repertoire mehrere eigene Züge hat <c>{ choices: { Stellung: UCI | "" }, lines: { Schlüssel: bool } }</c>
    /// — je Nutzer und Repertoire (Besitzer ODER Freigabe-Empfänger); ersetzt die gespeicherten. Gelesen mit
    /// <c>GET …/training/config</c> (<c>decisions</c>). 404 ohne Lesezugriff, 400 ungültig.</summary>
    [HttpPut("{id:int}/training/decisions")]
    public async Task<IActionResult> SetDecisions(int id, [FromBody] RepertoireDecisionsDto req, CancellationToken ct)
    {
        var res = await _training.SetDecisionsAsync(GetUserId(), id, req, ct);
        return res is null ? RepertoireNotFound() : res.Value ? NoContent() : BadRequest(new { message = "Invalid decisions." });
    }

    /// <summary>Entscheidungen einzelner Stellungen ändern <c>{ choices: { Stellung: "UCI UCI" | "" | null } }</c>, die übrigen bleiben.
    /// Fehler wie beim Ersetzen.</summary>
    [HttpPatch("{id:int}/training/decisions")]
    public async Task<IActionResult> PatchDecisions(int id, [FromBody] PatchDecisionsRequest req, CancellationToken ct)
    {
        var res = await _training.PatchDecisionsAsync(GetUserId(), id, req.Choices, ct);
        return res is null ? RepertoireNotFound() : res.Value ? NoContent() : BadRequest(new { message = "Invalid decisions." });
    }

    /// <summary>Alle eigenen Entscheidungen, je Repertoire-Id.</summary>
    [HttpGet("training/decisions")]
    public async Task<ActionResult<Dictionary<int, RepertoireDecisionsDto>>> AllDecisions(CancellationToken ct)
        => Ok(await _training.GetAllDecisionsAsync(GetUserId(), ct));

    /// <summary>Pausiert/aktiviert Linien (Kapitel = alle seine Linien-Schlüssel) — pausierte Linien
    /// fallen NICHT in den Übungspool. 404 nicht eigenes Repertoire.</summary>
    [HttpPost("{id:int}/training/pause")]
    public async Task<IActionResult> TrainingPause(int id, [FromBody] SetPausedRequest req, CancellationToken ct)
    {
        var n = await _training.SetPausedAsync(GetUserId(), id, req.LineKeys ?? new(), req.Paused, ct);
        return n is null ? RepertoireNotFound() : Ok(new { affected = n });
    }

    /// <summary>Nimmt Linien in den Übungspool auf (Learn/manuell; Kapitel/Kurs = deren Linien-
    /// Schlüssel) — sofort fällig. 404 nicht eigenes Repertoire.</summary>
    [HttpPost("{id:int}/training/promote")]
    public async Task<IActionResult> TrainingPromote(int id, [FromBody] PromoteLinesRequest req, CancellationToken ct)
    {
        var n = await _training.PromoteAsync(GetUserId(), id, req.LineKeys ?? new(), ct, req.Learned);
        return n is null ? RepertoireNotFound() : Ok(new { affected = n });
    }

    /// <summary>Macht Pool-Linien sofort fällig + hebt Pause auf (leere Liste = ganzer Kurs). 404 nicht
    /// eigenes Repertoire.</summary>
    [HttpPost("{id:int}/training/make-due")]
    public async Task<IActionResult> TrainingMakeDue(int id, [FromBody] MakeDueRequest req, CancellationToken ct)
    {
        var n = await _training.MakeDueAsync(GetUserId(), id, req.LineKeys ?? new(), ct);
        return n is null ? RepertoireNotFound() : Ok(new { affected = n });
    }

    /// <summary>Löscht ALLE Linien-SR-Zustände des eigenen Users für dieses Repertoire — der Trainer
    /// startet danach mit frischem Fortschritt (alle Linien wieder fällig). 404 wenn Repertoire nicht
    /// existiert / nicht dem User gehört.</summary>
    [HttpDelete("{id:int}/training/reset")]
    public async Task<ActionResult<int>> TrainingReset(int id, CancellationToken ct)
    {
        var deleted = await _training.ResetAsync(GetUserId(), id, ct);
        return deleted is null ? RepertoireNotFound() : Ok(new { deleted });
    }

    /// <summary>Löscht die SR-Zustände des eigenen Users nur für die genannten Linien (Kapitel zurücksetzen). Eine leere
    /// Liste ist 400 — nicht „ganzer Kurs" wie bei make-due. 404 ohne Zugriff auf das Repertoire.</summary>
    [HttpPost("{id:int}/training/reset-lines")]
    public async Task<IActionResult> TrainingResetLines(int id, [FromBody] ResetLinesRequest req, CancellationToken ct)
    {
        var deleted = await _training.ResetLinesAsync(GetUserId(), id, req.LineKeys, ct);
        return deleted is null ? RepertoireNotFound() : Ok(new { deleted });
    }

    [HttpGet]
    public async Task<ActionResult<List<RepertoireDto>>> GetAll()
    {
        return Ok(await _repertoireService.GetAllAsync(GetUserId()));
    }

    /// <summary>Status der Aufbereitungs-Versionierung der eigenen Repertoires (Basis für den
    /// „Repertoires aktualisieren (N)"-Knopf); <c>fromCache</c> = Chessable-Repertoires mit oids, deren Zugtexte
    /// aus dem Linien-Cache kommen. Ohne PGN-Text gerechnet (Projektion + SQL-LIKE).</summary>
    [HttpGet("reprocess/status")]
    public async Task<ActionResult<ReprocessStatusDto>> ReprocessStatus(CancellationToken ct)
        => Ok(ReprocessRun.ApplyTo(await _reprocess.GetRepertoireStatusAsync(GetUserId(), IsAdmin, ct),
            _reprocessLauncher.CurrentRun(ReprocessLauncher.Repertoires, GetUserId())));

    /// <summary>Bereitet veraltete eigene Repertoires auf. <paramref name="localOnly"/>=true („Aus Cache")
    /// alles ohne Chessable-Abruf: Versions-Mark und Chessable-Repertoires mit oids aus dem Linien-Cache; false
    /// („Alle") holt zusätzlich Chessable-Repertoires ohne oids frisch. Läuft im HINTERGRUND → antwortet sofort
    /// 202 (kein Request-Timeout bei vielen Chessable-Re-Fetches); Fortschritt über das Status-Banner / die
    /// Import-Anzeige.</summary>
    [HttpPost("reprocess")]
    public IActionResult Reprocess([FromQuery] bool localOnly)
    {
        // Läuft schon einer (zweiter Klick, zweiter Tab), startet nichts Neues — das Banner zeigt den laufenden.
        var started = _reprocessLauncher.CurrentRun(ReprocessLauncher.Repertoires, GetUserId()) == null;
        if (started) _reprocessLauncher.LaunchRepertoires(GetUserId(), IsAdmin, localOnly);
        return Accepted(new { started });
    }

    [HttpPost]
    public async Task<ActionResult<RepertoireDto>> Create([FromBody] CreateRepertoireDto dto)
    {
        var result = await _repertoireService.CreateAsync(GetUserId(), dto);
        return CreatedAtAction(nameof(GetById), new { id = result.Id }, result);
    }

    [HttpGet("{id}")]
    public async Task<ActionResult<RepertoireDetailDto>> GetById(int id)
    {
        return Ok(await _repertoireService.GetByIdAsync(id, GetUserId()));
    }

    [HttpPut("{id}")]
    public async Task<ActionResult<RepertoireDto>> Update(int id, [FromBody] UpdateRepertoireDto dto)
    {
        return Ok(await _repertoireService.UpdateAsync(id, GetUserId(), dto));
    }

    [HttpDelete("{id}")]
    public async Task<IActionResult> Delete(int id)
    {
        await _repertoireService.DeleteAsync(id, GetUserId());
        return NoContent();
    }

    [HttpPost("{id}/files")]
    [RequestSizeLimit(11 * 1024 * 1024)]  // 10-MB-PGN-Limit + etwas Multipart-Overhead; lehnt zu grosse Bodies ab, bevor sie gepuffert werden
    public async Task<ActionResult<RepertoireFileDto>> UploadFile(int id, IFormFile file, [FromQuery] bool splitLines = false)
    {
        if (file == null || file.Length == 0)
            return BadRequest(new { message = "No file provided." });

        if (!Path.GetExtension(file.FileName).Equals(".pgn", StringComparison.OrdinalIgnoreCase))
            return BadRequest(new { message = "Only .pgn files are allowed." });

        if (file.Length > RepertoireService.MaxFileSize)
            return BadRequest(new { message = $"File size exceeds maximum of {RepertoireService.MaxFileSize / 1024 / 1024} MB." });

        await _repertoireService.EnsureOwnEditsAllowedAsync(id, GetUserId());
        using var stream = file.OpenReadStream();
        return Ok(await _repertoireService.UploadFileAsync(id, GetUserId(), file.FileName, stream, splitLines));
    }

    [HttpGet("{id}/files/{fileId}")]
    public async Task<IActionResult> DownloadFile(int id, int fileId)
    {
        var (fileName, content) = await _repertoireService.DownloadFileAsync(id, fileId, GetUserId());
        return File(System.Text.Encoding.UTF8.GetBytes(content), "application/x-chess-pgn", fileName);
    }

    [HttpDelete("{id}/files/{fileId}")]
    public async Task<IActionResult> DeleteFile(int id, int fileId)
    {
        await _repertoireService.EnsureOwnEditsAllowedAsync(id, GetUserId());
        await _repertoireService.DeleteFileAsync(id, fileId, GetUserId());
        return NoContent();
    }

    /// <summary>Kombiniertes PGN aller Dateien. <c>format=tree</c> (1.172.0, „Als Baum herunterladen“): ohne interne Marker
    /// (<see cref="PgnParser.ForDownload"/>) zu einem Zugbaum je Startstellung zusammengeführt (<see cref="PgnTreeMerger"/>);
    /// ohne <c>format</c> bzw. <c>lines</c> unverändert (Viewer/Trainer brauchen die Marker). <c>scope=chapter</c> (1.175.0):
    /// je Kapitel (<c>[Black]</c>) ein eigener Baum statt eines für das ganze Repertoire. <c>part=course|own</c>: nur das Original oder nur
    /// die Ergänzung (eigene Datei); ohne <c>part</c> beides, eigene Linien mit <see cref="RepertoireService.OwnLineTag"/>.</summary>
    [HttpGet("{id}/pgn")]
    public async Task<IActionResult> GetCombinedPgn(int id, [FromQuery] string? format = null, [FromQuery] string? scope = null,
        [FromQuery] string? part = null, CancellationToken ct = default)
    {
        var fmt = string.IsNullOrWhiteSpace(format) ? "lines" : format.Trim().ToLowerInvariant();
        if (fmt is not ("lines" or "tree")) return BadRequest(new { message = "Invalid format. Allowed: lines, tree." });
        if (!PgnTreeMerger.TryParseScope(scope, out var perChapter)) return BadRequest(new { message = PgnTreeMerger.InvalidScopeMessage });
        if (part is not (null or "course" or "own")) return BadRequest(new { message = "Invalid part. Allowed: course, own." });
        var pgn = await _repertoireService.GetCombinedPgnAsync(id, GetUserId(), withoutOwnLines: part == "course",
            onlyOwnLines: part == "own", tagOwn: fmt == "lines" && part == null);
        if (fmt == "tree")
            return Content(await PgnConversionGate.Shared.RunAsync(
                () => PgnTreeMerger.ToTree(PgnParser.ForDownload(pgn), null, perChapter), ct), "text/plain");
        return Content(pgn, "text/plain");
    }

    /// <summary>„Repertoire → Kurs umwandeln" (Verschieben): legt aus dem Repertoire-PGN einen
    /// persönlichen Kurs an und ENTFERNT anschließend das Original-Repertoire, außer es enthält eigene Linien
    /// (<c>repertoireKept: true</c>). Funktioniert nur mit
    /// Puzzle-PGN im Chessable-Stil (FEN + Round + Trainingsmarker je Zug); ein reines Eröffnungs-
    /// Repertoire ohne Puzzle-Marker liefert 400 (kein quiz-barer Inhalt) — dann bleibt das Repertoire
    /// erhalten (Löschung passiert erst NACH erfolgreicher Kurs-Erstellung). Ein noch leeres Repertoire
    /// (keine PGN importiert) liefert ebenfalls 400, aber mit <c>code = "repertoire_empty"</c>, damit das
    /// Frontend den Unterschied zeigen kann (<see cref="CourseConversionException"/> → Filter).</summary>
    [HttpPost("{id}/convert-to-course")]
    public async Task<IActionResult> ConvertToCourse(int id)
        => Ok(await _conversion.ConvertRepertoireToCourseAsync(GetUserId(), id));

    /// <summary>Teilt ein eigenes Repertoire mit ausgewählten (befreundeten) Nutzern (Batch).
    /// Antwortet <c>{ shared, skipped[] }</c> (übersprungene Empfänger mit Grund).</summary>
    [HttpPost("{id}/share")]
    public async Task<ActionResult<RepertoireShareResultDto>> Share(int id, [FromBody] ShareRepertoireInputDto dto)
        => Ok(await _repertoireService.ShareAsync(GetUserId(), id, dto.RecipientUserIds ?? new List<int>(), IsAdmin));

    /// <summary>Mit welchen Nutzern ist dieses eigene Repertoire aktuell geteilt? (Für den Teilen-Dialog.)</summary>
    [HttpGet("{id}/shares")]
    public async Task<ActionResult<List<RepertoireShareRecipientDto>>> Shares(int id)
        => Ok(await _repertoireService.GetShareRecipientsAsync(GetUserId(), id));

    /// <summary>Nimmt die Freigabe des eigenen Repertoires für einen Empfänger zurück (idempotent).</summary>
    [HttpDelete("{id}/share/{recipientId}")]
    public async Task<IActionResult> Unshare(int id, int recipientId)
    {
        await _repertoireService.UnshareAsync(GetUserId(), id, recipientId);
        return NoContent();
    }
}
