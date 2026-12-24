using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs;
using RookHub.Api.Exceptions;
using RookHub.Api.Services.Chessable;
using RookHub.Api.Services.Repertoires;
using RookHub.Api.DTOs.Courses;
using RookHub.Api.DTOs.Repertoires;

namespace RookHub.Api.Services.Courses;

/// <summary>
/// Kurs ⇄ Repertoire umwandeln — BEIDE Richtungen an EINER Stelle. Sie sind dieselbe Operation mit
/// vertauschten Rollen (Quell-PGN holen, Ziel daraus anlegen, Original entfernen), lagen aber in
/// verschiedenen Schichten: „Kurs → Repertoire" im <see cref="CourseService"/>, „Repertoire → Kurs"
/// ausgeschrieben im <see cref="Controllers.Repertoires.RepertoireController"/> — samt Besitzer-Prüfung,
/// Leer-Prüfung und Reihenfolge des Löschens. Eine Regel, die nur in einem Controller steht, ist für
/// jeden anderen Aufrufer unerreichbar und für einen Service-Test unsichtbar.
/// </summary>
/// <remarks>
/// <para><b>Abhängigkeiten:</b> Dieser Dienst hängt an <see cref="CourseService"/> UND
/// <see cref="RepertoireService"/> und wird nur von den Controllern gerufen — er ist die einzige Stelle,
/// an der sich die zwei Seiten begegnen. Die beiden Fachdienste kennen einander NICHT (der
/// <see cref="CourseService"/> nutzt nur das statische <see cref="RepertoireService.LooksLikePgn"/>);
/// so bleibt es: bekäme einer den anderen injiziert und später umgekehrt, entstünde ein Zyklus, den der
/// Container erst beim ersten Auflösen meldet.</para>
/// <para><b>Beides VERSCHIEBT.</b> Das Original wird erst NACH erfolgreichem Anlegen des Ziels
/// entfernt: scheitert die Umwandlung, steht der Nutzer wieder da, wo er war. Eine Ausnahme ist
/// deshalb hier kein Schönheitsfehler, sondern das, was die Quelle rettet.</para>
/// </remarks>
public class CourseRepertoireConversionService
{
    private readonly AppDbContext _db;
    private readonly CourseService _courses;
    private readonly CoursePgnExportService _pgnExport;
    private readonly RepertoireService _repertoires;
    private readonly BookAdminService _bookAdmin;

    public CourseRepertoireConversionService(AppDbContext db, CourseService courses, CoursePgnExportService pgnExport,
        RepertoireService repertoires, BookAdminService bookAdmin)
    {
        _db = db;
        _courses = courses;
        _pgnExport = pgnExport;
        _repertoires = repertoires;
        _bookAdmin = bookAdmin;
    }

    /// <summary>„Kurs → Repertoire umwandeln" (Verschieben): legt aus dem Kurs-PGN (inkl. Varianten/
    /// Kommentaren, wenn <see cref="Models.BookSource.SourcePgn"/> vorhanden) ein neues Repertoire des Users an und
    /// ENTFERNT den Original-Kurs, sofern es ein persönlicher (eigener) Kurs ist
    /// (<c>Book.OwnerUserId == userId</c>). Geteilte Gruppen-/Admin-Bücher werden NICHT gelöscht (gehören
    /// dem User nicht) — dann bleibt der Kurs bestehen. Zugriff wird geprüft (kein Zugriff → 404).</summary>
    public async Task<RepertoireDto> ConvertCourseToRepertoireAsync(int userId, int bookId, bool isAdmin)
    {
        var (pgn, fileName) = await _pgnExport.GetBookPgnAsync(userId, bookId, isAdmin); // prüft Zugriff + Kalk-Sperre
        var book = await _db.Books.FirstAsync(b => b.Id == bookId);
        var repo = await _repertoires.CreateFromPgnAsync(userId, book.DisplayName ?? "Kurs", fileName, pgn);
        // Verschieben statt Kopieren: eigenen Kurs nach erfolgreicher Umwandlung entfernen.
        if (book.OwnerUserId == userId)
            await _bookAdmin.DeleteBookAsync(bookId);
        return repo;
    }

    /// <summary>„Repertoire → Kurs umwandeln" (Verschieben): legt aus dem kombinierten Repertoire-PGN
    /// einen persönlichen Kurs an und ENTFERNT anschließend das Original-Repertoire. Die eigene Datei
    /// (<see cref="Models.RepertoireFile.IsOwnLines"/>) kommt nicht in den Kurs; enthält sie Linien, bleibt das ganze
    /// Repertoire bestehen (<see cref="ConvertedCourseDto.RepertoireKept"/>). Funktioniert nur mit
    /// Puzzle-PGN im Chessable-Stil (FEN + Round + Trainingsmarker je Zug); ein reines Eröffnungs-
    /// Repertoire ohne Puzzle-Marker wirft <see cref="DomainValidationException"/> (→ 400) — dann bleibt
    /// das Repertoire erhalten. Ein noch LEERES Repertoire (nie eine PGN importiert) wirft eine
    /// <see cref="CourseConversionException"/> mit <c>Code = "repertoire_empty"</c>.</summary>
    /// <exception cref="NotFoundException">Das Repertoire gehört dem Nutzer nicht (→ 404).</exception>
    public async Task<ConvertedCourseDto> ConvertRepertoireToCourseAsync(int userId, int repertoireId)
    {
        // Umwandeln VERSCHIEBT (löscht das Original) → nur der Besitzer, nicht ein Freigabe-Empfänger.
        if (!await _repertoires.IsOwnerAsync(repertoireId, userId))
            throw new NotFoundException("Repertoire not found.");

        var detail = await _repertoires.GetByIdAsync(repertoireId, userId);
        var pgn = await _repertoires.GetCombinedPgnAsync(repertoireId, userId, withoutOwnLines: true);

        // Ein LEERES Repertoire (angelegt, aber nie eine PGN importiert) ist ein anderer Fall als
        // „PGN vorhanden, aber ohne Puzzle-Linien". Ohne eigenen Code landen beide in derselben
        // 400-Meldung des Frontends („keine Puzzle-Linien"), die dem Nutzer das falsche Problem
        // nennt und den eigentlichen nächsten Schritt (PGN hochladen / Kurs über die Extension
        // holen) verschweigt. Siehe docs/todo-archiv.md, Fund aus den Prod-Logs vom 2026-09-05.
        if (string.IsNullOrWhiteSpace(pgn) && await HasOwnLinesAsync(repertoireId))
            throw new DomainValidationException("The repertoire only contains your own lines.") { Code = ApiErrorCodes.CourseNoLines };
        if (string.IsNullOrWhiteSpace(pgn))
            throw new CourseConversionException("Repertoire is empty - import a PGN first.", "repertoire_empty");

        // Die Kurs-Id des Chessable-Repertoires: nur mit ihr gibt der Linien-Cache den fehlenden Trainingsstart heraus.
        var bid = ImportReprocessService.ResolveRepertoireBid(detail.ChessableCourseId, detail.Files.Select(f => f.FileName));
        var course = await _courses.UploadPersonalCourseAsync(userId, detail.Name + ".pgn", pgn, detail.Name, chessableBid: bid);
        // Verschieben statt Kopieren: das Original-Repertoire nach erfolgreicher Umwandlung entfernen — außer es trägt
        // eigene Linien, die stehen nicht im Kurs und gingen sonst verloren.
        var kept = await HasOwnLinesAsync(repertoireId);
        if (!kept) await _repertoires.DeleteAsync(repertoireId, userId);
        return new ConvertedCourseDto
        {
            BookId = course.BookId, DisplayName = course.DisplayName, IsOwned = course.IsOwned, PuzzleCount = course.PuzzleCount,
            RepertoireKept = kept,
        };
    }

    private Task<bool> HasOwnLinesAsync(int repertoireId) =>
        _db.RepertoireFiles.AnyAsync(f => f.RepertoireId == repertoireId && f.IsOwnLines && f.FileSize > 0);
}

/// <summary>
/// Eine gescheiterte Umwandlung, deren Grund das Frontend UNTERSCHEIDEN können muss — der Text
/// allein reicht dafür nicht (er ist übersetzbar und ändert sich). Eine
/// <see cref="DomainValidationException"/> mit Pflicht-<see cref="DomainValidationException.Code"/>
/// (heute nur <c>repertoire_empty</c>, Teil des HTTP-Vertrags): der globale <c>DomainExceptionFilter</c>
/// liefert daraus 400 <c>{ message, code }</c> — vorher fing der Controller sie dafür eigens vor dem
/// allgemeinen 400-Zweig (Codereview A7-011).
/// </summary>
public class CourseConversionException : DomainValidationException
{
    public CourseConversionException(string message, string code) : base(message) => Code = code;
}
