using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using RookHub.Api.DTOs;
using RookHub.Api.Filters;
using RookHub.Api.Models;
using RookHub.Api.Authorization;
using RookHub.Api.Services;
using RookHub.Api.Services.Chessable;
using RookHub.Api.Services.Repertoires;
using RookHub.Api.Services.Games;
using RookHub.Api.Services.Accounts;
using RookHub.Api.Services.Social;
using RookHub.Api.DTOs.Chessable;
using RookHub.Api.DTOs.Games;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.DTOs.Social;

namespace RookHub.Api.Controllers.Chessable;

[ApiController]
[Route("api/extension")]
[Authorize]
// Eine Stelle statt 17: prüft je Anfrage, dass ein PAT den Scope „extension" trägt (JWT-Nutzer
// haben keinen scope-Claim und dürfen immer). Vorher stand dieselbe Zeile in JEDER Action.
[RequireTokenScope(ApiTokenService.DefaultScope)]
// RepCheck-Nutzungstrichter (1.180.0): Aktivitätstag + Meilensteine je erfolgreichem Token-Aufruf.
[TypeFilter(typeof(ExtensionUsageFilter))]
public partial class ExtensionController : BaseApiController
{
    private readonly RepertoireService _repertoireService;
    private readonly RepertoireAnalyzeService _analyzeService;
    private readonly TrainingGoalService _trainingGoalService;
    private readonly RememberedPositionService _rememberedPositionService;
    private readonly SavedGameService _savedGameService;
    private readonly SharedLineService _sharedLineService;
    private readonly ChessableProxyService _chessableProxy;
    private readonly ChessableImportService _chessableImport;
    private readonly ChessableIngestSessionStore _ingestSessions;
    private readonly ChessableTrainedLineService _trainedLines;
    private readonly ChessableProblemMoveService _problemMoves;
    private readonly ChessableReviewLineService _reviewLines;
    private readonly ChessableSessionMoveService _sessionMoves;
    private readonly ILogger<ExtensionController> _logger;

    public ExtensionController(RepertoireService repertoireService, RepertoireAnalyzeService analyzeService,
        TrainingGoalService trainingGoalService, RememberedPositionService rememberedPositionService,
        SavedGameService savedGameService, SharedLineService sharedLineService,
        ChessableProxyService chessableProxy, ChessableImportService chessableImport,
        ChessableIngestSessionStore ingestSessions, ChessableTrainedLineService trainedLines,
        ChessableProblemMoveService problemMoves, ChessableReviewLineService reviewLines,
        ChessableSessionMoveService sessionMoves,
        ILogger<ExtensionController> logger)
    {
        _repertoireService = repertoireService;
        _analyzeService = analyzeService;
        _trainingGoalService = trainingGoalService;
        _rememberedPositionService = rememberedPositionService;
        _savedGameService = savedGameService;
        _sharedLineService = sharedLineService;
        _chessableProxy = chessableProxy;
        _chessableImport = chessableImport;
        _ingestSessions = ingestSessions;
        _trainedLines = trainedLines;
        _problemMoves = problemMoves;
        _reviewLines = reviewLines;
        _sessionMoves = sessionMoves;
        _logger = logger;
    }

    /// <summary>
    /// Repertoire-Liste fuer Extension-Clients. <paramref name="kind"/> akzeptiert die
    /// String-Repraesentation von <see cref="RepertoireKind"/> (z. B. <c>opening</c>,
    /// case-insensitive). Ohne Filter werden alle Kinds zurueckgegeben.
    /// </summary>
    /// <para>Mit <paramref name="all"/> (1.179.0, RepCheck-Leerzustand) ALLE eigenen Repertoires samt <c>useForExtension</c> je
    /// Eintrag — RepCheck zeigt dann je Repertoire den Schalter „für Prüfung verwenden"; ohne nur die markierten wie bisher.</para>
    [HttpGet("repertoires")]
    public async Task<ActionResult<List<ExtensionRepertoireDto>>> GetRepertoires([FromQuery] string? kind = null, [FromQuery] bool all = false)
    {
        RepertoireKind? kindFilter = null;
        if (!string.IsNullOrWhiteSpace(kind))
        {
            if (!Enum.TryParse<RepertoireKind>(kind, ignoreCase: true, out var parsed))
                return BadRequest(new { message = "Invalid kind. Allowed: None, Opening, Middlegame, Endgame." });
            kindFilter = parsed;
        }
        return Ok(await _repertoireService.GetExtensionListAsync(GetUserId(), kindFilter, all));
    }

    /// <summary>
    /// „Für Prüfung verwenden" aus RepCheck (1.179.0, Leerzustand im Popup): setzt <c>UseForExtension</c> eines EIGENEN
    /// Repertoires (Konto oder Gast) über denselben Weg wie der Bearbeiten-Dialog (<see cref="RepertoireService.UpdateAsync"/>,
    /// verwirft das Positions-Set). Fremdes oder unbekanntes Repertoire → 404, fehlender Wert → 400.
    /// </summary>
    [HttpPut("repertoires/{id:int}/use-for-extension")]
    public async Task<ActionResult<ExtensionUseForExtensionDto>> SetUseForExtension(int id, [FromBody] ExtensionUseForExtensionInputDto? dto)
    {
        if (dto?.UseForExtension is not bool value) return BadRequest(new { message = "useForExtension required." });
        try
        {
            var rep = await _repertoireService.UpdateAsync(id, GetUserId(), new UpdateRepertoireDto { UseForExtension = value });
            return Ok(new ExtensionUseForExtensionDto { Id = rep.Id, UseForExtension = rep.UseForExtension });
        }
        catch (RookHub.Api.Exceptions.NotFoundException)
        {
            return NotFound(new { message = "Repertoire not found." });
        }
    }

    [HttpGet("repertoires/{id}/pgn")]
    public async Task<IActionResult> GetPgn(int id)
    {
        try
        {
            var pgn = await _repertoireService.GetCombinedPgnAsync(id, GetUserId());
            return Content(pgn, "text/plain");
        }
        catch (KeyNotFoundException ex)
        {
            return NotFound(new { message = ex.Message });
        }
    }

    /// <summary>
    /// Server-seitige Partie-Analyse: Client schickt die SAN-Zugliste der aktuellen Partie,
    /// Server vergleicht ply-weise gegen das (gecachte) Positions-Set des Users und liefert
    /// Abweichungs-Index, Zugumstellungen und FEN-vor-Abweichung zurueck. Vermeidet, dass das
    /// ganze Repertoire-PGN zur Extension wandern muss. Je Konto gedrosselt (ein Neuaufbau des Sets ist teuer); laufen
    /// im Prozess schon zu viele Neuaufbauten, 429 mit <c>reason: busy</c> (siehe <see cref="PositionSetBuildGate"/>).
    /// </summary>
    [HttpPost("analyze-game")]
    [EnableRateLimiting(RateLimitPartitions.ExtensionAnalyzePolicy)]
    public async Task<ActionResult<AnalyzeGameResponseDto>> AnalyzeGame([FromBody] AnalyzeGameRequestDto dto)
    {
        if (dto == null) return BadRequest(new { message = "Body required." });
        if (dto.Moves == null) dto.Moves = new();
        if (dto.Moves.Count > 600)
            return BadRequest(new { message = "Too many moves (max 600 plies)." });
        try
        {
            return Ok(await _analyzeService.AnalyzeAsync(GetUserId(), dto));
        }
        catch (PositionSetBusyException)
        {
            return StatusCode(StatusCodes.Status429TooManyRequests,
                new { reason = "busy", message = "Too many repertoire checks are being prepared right now. Try again in a few seconds." });
        }
    }

    /// <summary>
    /// Meldet ein Häppchen AKTIVER Chessable-Trainingszeit (von der RepCheck-Extension/dem Userscript auf
    /// chessable.com gemessen). Append-only; fließt in die eigene Kategorie „Chessable" des Trainingsziele-
    /// Trackers. Zeitstempel wird serverseitig gesetzt; <see cref="ChessableActivityInputDto.SecondsActive"/>
    /// ist auf 1–3600 s je Aufruf begrenzt (die Extension flusht in kleinen Intervallen).
    /// </summary>
    [HttpPost("training-activity")]
    // Je Konto gedrosselt wie die Roh-Senken (R4-019); Tagesdeckel beim Schreiben (ChessableActivityLog).
    [EnableRateLimiting("extension-sink")]
    public async Task<IActionResult> RecordTrainingActivity([FromBody] ChessableActivityInputDto dto)
    {
        if (dto == null || dto.SecondsActive <= 0)
            return BadRequest(new { message = "secondsActive required and > 0." });
        await _trainingGoalService.RecordChessableActivityAsync(GetUserId(), dto);
        return Ok(new { recorded = true });
    }

    /// <summary>
    /// Merkt eine auf chessable.com angezeigte Stellung (Button „Remember line"): FEN + Kontext
    /// (Kurs-ID, Seiten-URL) werden append-only gespeichert. Verwendungszweck noch offen.
    /// </summary>
    [HttpPost("remember-line")]
    public async Task<ActionResult<RememberedPositionDto>> RememberLine([FromBody] RememberLineInputDto dto)
    {
        if (dto == null || !RememberedPositionService.LooksLikeFen(dto.Fen))
            return BadRequest(new { message = "Valid fen required." });
        return Ok(await _rememberedPositionService.SaveAsync(GetUserId(), dto));
    }

    /// <summary>Listet die gemerkten Stellungen des Users (neueste zuerst).</summary>
    [HttpGet("remembered-lines")]
    public async Task<ActionResult<List<RememberedPositionDto>>> GetRememberedLines([FromQuery] int take = 200)
    {
        return Ok(await _rememberedPositionService.ListAsync(GetUserId(), take));
    }

    /// <summary>Löscht eine gemerkte Stellung des Users (idempotent).</summary>
    [HttpDelete("remembered-lines/{id:int}")]
    public async Task<IActionResult> DeleteRememberedLine(int id)
    {
        return await _rememberedPositionService.DeleteAsync(GetUserId(), id) ? NoContent() : NotFound();
    }

    /// <summary>
    /// „Trennen" in RepCheck: widerruft GENAU den API-Token, mit dem diese Anfrage kommt — ohne Id, ein
    /// Extension-Token kann nur sich selbst widerrufen (die übrigen verwaltet das Profil, das der Scope-Zaun
    /// für Tokens sperrt). 204 auch, wenn der Token inzwischen schon weg war; 400 ohne API-Token (JWT), da gibt
    /// es nichts „selbst" zu widerrufen. Der Dienst kommt per <c>[FromServices]</c>, damit der Konstruktor nicht wächst.
    /// </summary>
    [HttpDelete("token/self")]
    public async Task<IActionResult> RevokeOwnToken([FromServices] ApiTokenService tokens)
    {
        if (!int.TryParse(User.FindFirst(ApiTokenAuthenticationHandler.TokenIdClaim)?.Value,
                System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out var tokenId))
            return BadRequest(new { message = "Only an API token can revoke itself." });
        try
        {
            await tokens.RevokeAsync(GetUserId(), tokenId);
        }
        catch (KeyNotFoundException)
        {
            // schon widerrufen (paralleles „Trennen", Profil) — das Ziel ist erreicht
        }
        return NoContent();
    }

    /// <summary>
    /// Speichert die aktuell auf chess.com/lichess angeschaute Partie (Button „Partie speichern").
    /// Der Client schickt die SAN-Zugliste + Best-Effort-Metadaten; der Server baut das PGN und
    /// vergibt ein ShareToken. Dedup über (User, Source, ExternalId). Sichtbar im Bereich „Partien".
    /// </summary>
    // Seit 1.179.0 auch für Gastprofile (Vorgabe des Users 20.12.2026: „Gäste dürfen vorerst alles"); guest/merge zieht die
    // Partien samt Analyse und Teilen-Link ins Konto um.
    [HttpPost("games")]
    public async Task<ActionResult<SavedGameDetailDto>> SaveGame([FromBody] SaveGameInputDto dto, CancellationToken ct = default)
    {
        if (dto == null) return BadRequest(new { message = "Body required." });
        try
        {
            var saved = await _savedGameService.SaveAsync(GetUserId(), dto);
            // Jede über die Erweiterung gespeicherte Partie wird gleich analysiert (0.667.0, Wunsch 2026-10-05; vorher nur mit
            // <c>analyze</c> aus der Übersicht, das Flag bleibt der Verträglichkeit halber). Wiederholtes Speichern rechnet nichts
            // doppelt (<see cref="SavedGameService.AnalyzeAsync"/> nutzt eine vorhandene Analyse). Scheitert es (keine Engine,
            // Deckel), bleibt die Partie trotzdem gespeichert — die Seite zeigt dann den Analysieren-Knopf.
            try { await _savedGameService.AnalyzeAsync(GetUserId(), saved.Id, ct); }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                _logger.LogWarning(ex, "Analyse nach dem Speichern von Partie {Id} nicht gestartet", saved.Id);
            }
            return Ok(saved);
        }
        catch (ArgumentException ex)
        {
            return BadRequest(new { message = ex.Message });
        }
    }

    /// <summary>
    /// Teilt die aktuell auf chess.com/lichess gespielte Zugfolge als öffentliche Nur-Ansehen-Line
    /// (<c>/l/{token}</c>) — für die „Sharebar" im Extension-Popup. Der Server baut aus der SAN-Liste
    /// ein PGN; dieselbe Zugfolge desselben Users liefert denselben Link (Dedup). 400 bei leerer Liste,
    /// illegalem oder zu langem Zug und zu großem PGN; der Rumpf ist auf 64 KB gedeckelt (600 Züge sind ~6 KB).
    /// </summary>
    [HttpPost("share-line")]
    [RequestSizeLimit(ShareLineRequestLimit)]
    public async Task<ActionResult<ShareLineResultDto>> ShareLine([FromBody] ShareExtensionLineInputDto dto, CancellationToken ct)
    {
        if (dto == null) return BadRequest(new { message = "Body required." });
        try
        {
            var res = await _sharedLineService.CreateStandaloneAsync(GetUserId(), dto.Moves, dto.Title, ct);
            return res == null ? BadRequest(new { message = "No moves." }) : Ok(res);
        }
        catch (ArgumentException ex)
        {
            return BadRequest(new { message = ex.Message });
        }
    }

    /// <summary>Rumpf-Deckel von share-line (Codereview N8-003) — vorher galten Kestrels 30 MB bzw. nginx' 15 MB.</summary>
    internal const long ShareLineRequestLimit = 64 * 1024;

    /// <summary>
    /// Kurs einer anderen Lernseite als Repertoire (RepCheck „Kurs holen" auf chessiverse.com): <c>{ source, courseId,
    /// courseName?, kind?, target?, pgn }</c>. Das erste Holen legt ein Repertoire an, jedes weitere ersetzt die Datei dieses Kurses
    /// (<see cref="ExternalCourseImportService"/>); mit <c>target: "course"</c> (1.173.0) entsteht statt dessen ein persönlicher
    /// RookHub-Kurs, den jedes weitere Holen aktualisiert. Unbekannte Quelle/Ziel, ungültige Kurs-Id oder kein PGN → 400. Der Dienst kommt
    /// per <c>[FromServices]</c>, damit der Konstruktor nicht wächst.
    /// </summary>
    [HttpPost("course-import")]
    [RequestSizeLimit(CourseImportRequestLimit)]
    [EnableRateLimiting("extension-sink")]
    public async Task<ActionResult<ExternalCourseImportResultDto>> ImportExternalCourse(
        [FromBody] ExternalCourseImportInputDto dto, [FromServices] ExternalCourseImportService import, CancellationToken ct)
    {
        if (dto == null) return BadRequest(new { message = "Body required." });
        return Ok(await import.ImportAsync(GetUserId(), dto, ct));
    }

    /// <summary>Rumpf-Deckel EINER course-import-Anfrage (DoS-Schranke). Größere Kurse schickt RepCheck ≥ 1.84.0 in Teilen
    /// (<see cref="ExternalCourseUploadStore"/>, 1.177.0); ältere bekommen 413 als JSON mit <c>code: course_too_large</c>
    /// (<see cref="ApiErrorResponses.WriteUnhandledAsync"/>). Der Frontend-nginx lässt diesen Pfad bis 16 MB durch, damit die
    /// API und nicht nginx (HTML-413 → „invalid json“ in der Erweiterung) antwortet.</summary>
    internal const long CourseImportRequestLimit = 12 * 1024 * 1024;

    /// <summary>
    /// Gespeicherter Stand eines Kurses aus &lt;c&gt;course-import&lt;/c&gt; (RepCheck ≥ 1.77.0, „Kurs holen" auf chess.com): die zuletzt
    /// geschickte Kursdatei, damit die Erweiterung schon importierte Varianten überspringt. Nichts da → &lt;c&gt;found: false&lt;/c&gt;.
    /// </summary>
    [HttpGet("course-import")]
    public async Task<ActionResult<ExternalCourseStoredDto>> GetExternalCourse(
        [FromQuery] string? source, [FromQuery] string? courseId, [FromServices] ExternalCourseImportService import,
        [FromQuery] bool meta = false)
        => Ok(await import.GetAsync(GetUserId(), source, courseId, meta));

    /// <summary>Methoden einer Quellseite, zu denen RepCheck eine unerwartete Antwort melden darf (Literalliste, Test spiegelt sie).</summary>
    internal static readonly HashSet<string> ExternalUnexpectedEndpoints =
        new(StringComparer.Ordinal)
        {
            // chess.com-Kurse (RepCheck lib/chesscom-course.js RPC_METHODS)
            "GetCourseLearningSession", "GetCourseTrainingForLearning",
            // old.chessly.com (RepCheck lib/chessly-course.js ENDPOINTS, 1.170.0)
            "ChesslyLicenses", "ChesslyCourse", "ChesslyLesson",
        };

    /// <summary>
    /// RepCheck hat beim „Kurs holen" auf chess.com eine unerwartete Antwort bekommen (Sperre, Cloudflare-Prüfseite, fremdes
    /// Format) und den Abruf gestoppt — Gegenstück zu &lt;c&gt;chessable/unexpected-response&lt;/c&gt;: Log + Admin-Nachricht mit
    /// derselben Entprellung (&lt;see cref="ChessableResponseAlertService.ReportExternalAsync"/&gt;).
    /// </summary>
    [HttpPost("course-import/unexpected-response")]
    [EnableRateLimiting("user-message")]
    public async Task<IActionResult> ExternalCourseUnexpectedResponse([FromBody] ExternalCourseUnexpectedResponseInputDto dto,
        [FromServices] ChessableResponseAlertService alerts, CancellationToken ct)
    {
        if (dto is null) return BadRequest(new { message = "Body required." });
        var (source, courseId) = ExternalCourseImportService.Validate(dto.Source, dto.CourseId);
        if (!ExternalUnexpectedEndpoints.Contains(dto.Endpoint ?? ""))
            return BadRequest(new { message = "Unknown endpoint." });
        if (dto.VariationId != null && !Guid.TryParse(dto.VariationId, out _))
            return BadRequest(new { message = "Invalid variation id." });
        dto.Source = source;
        dto.CourseId = courseId;
        return Ok(await alerts.ReportExternalAsync(GetUserId(), dto, ct));
    }

    /// <summary>
    /// Welche Partien der Uebersicht (chess.com/lichess) liegen schon bei RookHub? Die Erweiterung zeigt
    /// dort dann ein Haekchen statt des Sende-Knopfs — und, wenn eine Analyse laeuft, deren Fortschritt.
    /// </summary>
    [HttpPost("games/known")]
    public async Task<ActionResult<List<KnownGameDto>>> KnownGames([FromBody] KnownGamesInputDto dto, CancellationToken ct)
    {
        if (dto == null) return BadRequest(new { message = "Body required." });
        if (dto.ExternalIds.Count > SavedGameService.MaxKnownLookup)
            return BadRequest(new { message = $"At most {SavedGameService.MaxKnownLookup} ids per request." });
        return Ok(await _savedGameService.KnownAsync(GetUserId(), dto.Source, dto.ExternalIds, ct));
    }

    /// <summary>
    /// „In RookHub analysieren" aus der Uebersicht auf chess.com/lichess — fuer eine Partie, die schon bei
    /// RookHub liegt, aber nie gerechnet wurde (etwa ueber 💾 gespeichert, bevor es „gleich analysieren"
    /// gab). Derselbe Weg und dieselbe Antwort wie <c>POST /api/games/{id}/analyze</c>; eine eigene Route,
    /// weil das API-Token der Erweiterung nur die Extension-Flaeche erreicht (<c>PatScopeFenceMiddleware</c>).
    /// </summary>
    [HttpPost("games/{id:int}/analyze")]
    public async Task<ActionResult<GameAnalyzeResultDto>> AnalyzeSavedGame(int id, CancellationToken ct)
    {
        var result = await _savedGameService.AnalyzeAsync(GetUserId(), id, ct);
        if (result is null) return NotFound();
        if (result.Reason is not null)
            return BadRequest(new { reason = result.Reason, message = "Game could not be accepted." });
        return Ok(result);
    }
}
