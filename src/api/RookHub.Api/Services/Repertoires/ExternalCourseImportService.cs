using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Courses;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// Kurs einer anderen Lernseite (chessiverse.com, chess.com-Kurse, old.chessly.com) als Repertoire ablegen. RepCheck holt das PGN im Browser des
/// Nutzers und schickt es fertig; der Server prüft es wie jeden PGN-Upload (<see cref="RepertoireService.UploadFileAsync"/>).
/// Identität eines Kurses ist die Datei <c><source>-<courseId>.pgn</c> in einem Repertoire des Nutzers: das erste Holen legt
/// ein Repertoire (Art Eröffnung) an, jedes weitere ersetzt genau diese Datei — gleicher Inhalt = nichts geschrieben.
/// Kein Schema nötig, keine Migration.
/// <para><b>Ziel Kurs</b> (1.173.0, <c>target: "course"</c>, Chessly-Taktik-/Mittelspiel-/Endspielkurse): statt eines Repertoires
/// entsteht ein persönlicher RookHub-Kurs (<see cref="Book"/> mit <c>OwnerUserId</c>, privat) über DENSELBEN Import wie das
/// Chessable-Kursbuch und der PGN-Upload (<see cref="PgnImportService.ImportFileAsync"/>). Identität ist der interne Dateiname
/// <c>&lt;source&gt;-u&lt;userId&gt;-&lt;courseId&gt;.pgn</c> (<see cref="CourseFileNameFor"/>, wie <c>chessable-u{userId}-{bid}.pgn</c>); das
/// gesendete PGN liegt unverändert als Quelle des Kurses (<c>BookSource.SourcePgn</c>), sein SHA-256 in
/// <see cref="Book.SourceContentHash"/> — gleicher Hash = nichts geschrieben. Auch hier keine Migration.</para>
/// </summary>
public partial class ExternalCourseImportService
{
    /// <summary>Erlaubte Quellen (klein geschrieben). Neue Quelle = hier eintragen + Test.</summary>
    public static readonly IReadOnlySet<string> Sources = new HashSet<string>(StringComparer.Ordinal) { "chessiverse", "chesscom", "chessly" };

    /// <summary>Ziele (klein geschrieben); leer = Repertoire.</summary>
    public const string TargetRepertoire = "repertoire";
    public const string TargetCourse = "course";

    private readonly AppDbContext _db;
    private readonly RepertoireService _repertoires;
    private readonly PgnImportService _pgnImport;
    private readonly ExternalCourseUploadStore _uploads;

    /// <summary>
    /// Größter Kurs (Zeichen), den course-import annimmt (1.177.0) — über dem allgemeinen PGN-Upload
    /// (<see cref="RepertoireService.MaxFileSize"/>, 10 MB): kommentierte Kurse mit Musterpartien (chessiverse) wurden größer,
    /// und seit dem Teil-Upload ist nicht mehr die Rumpf-Schranke EINER Anfrage die Grenze.
    /// </summary>
    public const int MaxCourseChars = 32 * 1024 * 1024;

    [GeneratedRegex(@"^[A-Za-z0-9][A-Za-z0-9_-]{7,63}$")]
    private static partial Regex UploadIdPattern();

    public ExternalCourseImportService(AppDbContext db, RepertoireService repertoires, PgnImportService pgnImport,
        ExternalCourseUploadStore? uploads = null)
    {
        _db = db;
        _repertoires = repertoires;
        _pgnImport = pgnImport;
        _uploads = uploads ?? new ExternalCourseUploadStore();
    }

    /// <summary>Interner Dateiname des KURSES (Ziel <c>course</c>) — je Nutzer eindeutig, zugleich seine Identität beim erneuten Holen.</summary>
    public static string CourseFileNameFor(string source, int userId, string courseId) => $"{source}-u{userId}-{courseId}.pgn";

    /// <summary>Interner Dateiname eines Kurses aus <c>course-import</c> (<see cref="CourseFileNameFor"/>)?</summary>
    public static bool IsCourseFileName(string? fileName)
        => fileName is not null && CourseFileName().Match(fileName) is { Success: true } m && Sources.Contains(m.Groups[1].Value);

    [GeneratedRegex(@"^([a-z]+)-u\d+-.+\.pgn$")]
    private static partial Regex CourseFileName();

    /// <summary>Ziel prüfen: leer/<c>repertoire</c> → Repertoire, <c>course</c> → Kurs, sonst DomainValidationException.</summary>
    public static string NormalizeTarget(string? target)
    {
        var t = (target ?? string.Empty).Trim().ToLowerInvariant();
        if (t.Length == 0 || t == TargetRepertoire) return TargetRepertoire;
        if (t == TargetCourse) return TargetCourse;
        throw new DomainValidationException("Unknown target. Allowed: repertoire, course.");
    }

    /// <summary>
    /// Thema des Kurses aus der Art der Quelle (Trainingsziel-Themen, <see cref="Book.Themes"/>): <c>tactics</c>/<c>middlegame</c>/
    /// <c>endgame</c>/<c>opening</c>, sonst <c>null</c> (Vorgabe Taktik). Die Buchart ist immer Studienbuch wie jeder persönliche Kurs —
    /// so bleiben die Kapitelnamen ganz (ein Puzzle-Buch kürzte „Chapter 1: Forks" auf „Chapter 1").
    /// </summary>
    public static string? CourseThemeFor(string? kind) => (kind ?? string.Empty).Trim().ToLowerInvariant() switch
    {
        "tactics" => "tactics",
        "middlegame" => "middlegame",
        "endgame" => "endgame",
        "opening" => "opening",
        _ => null,
    };

    internal static string ContentHash(string pgn)
        => Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(pgn))).ToLowerInvariant();

    [GeneratedRegex(@"^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$")]
    private static partial Regex CourseIdPattern();

    // Leerraum nur innerhalb der Zeile (alles außer \n): so wird jede Zeile einmal gelesen, auch bei vielen leeren Zeilen.
    [GeneratedRegex(@"^[^\S\n]*\[Event\s+""", RegexOptions.Multiline)]
    private static partial Regex EventTag();

    /// <summary>Zahl der Partien eines Kurses: <c>[Event "</c> am Zeilenanfang, Leerraum davor erlaubt.</summary>
    internal static int CountEventHeaders(string pgn) => EventTag().Count(pgn);

    /// <summary>Dateiname, unter dem der Kurs im Repertoire liegt — zugleich seine Identität beim erneuten Holen.</summary>
    public static string FileNameFor(string source, string courseId) => $"{source}-{courseId}.pgn";

    /// <summary>Quelle und Kurs-Id prüfen und normalisieren (Quelle klein, Id getrimmt); ungültig → DomainValidationException.</summary>
    public static (string Source, string CourseId) Validate(string? source, string? courseId)
    {
        var s = (source ?? string.Empty).Trim().ToLowerInvariant();
        if (!Sources.Contains(s))
            throw new DomainValidationException("Unknown source.");
        var id = (courseId ?? string.Empty).Trim();
        if (!CourseIdPattern().IsMatch(id))
            throw new DomainValidationException("Invalid course id.");
        return (s, id);
    }

    /// <summary>
    /// Gespeicherter Stand eines Kurses (RepCheck ≥ 1.77.0, „Kurs holen" auf chess.com): die zuletzt geschickte Kursdatei,
    /// damit die Erweiterung schon importierte Varianten überspringt und neue an den alten Stand anhängt. Nichts da →
    /// <c>Found = false</c>.
    /// </summary>
    public async Task<ExternalCourseStoredDto> GetAsync(int userId, string? sourceIn, string? courseIdIn, bool metaOnly = false)
    {
        var dto = await GetFullAsync(userId, sourceIn, courseIdIn);
        if (dto.Found && dto.Pgn is not null)
        {
            dto.Hash = ContentHash(dto.Pgn);
            dto.Length = dto.Pgn.Length;
            if (metaOnly) dto.Pgn = null;
        }
        return dto;
    }

    private async Task<ExternalCourseStoredDto> GetFullAsync(int userId, string? sourceIn, string? courseIdIn)
    {
        var (source, courseId) = Validate(sourceIn, courseIdIn);
        var fileName = UploadFileName.Sanitize(FileNameFor(source, courseId));
        var row = await _db.RepertoireFiles
            .Where(f => f.FileName == fileName && f.Repertoire.UserId == userId && !f.IsOwnLines)
            .OrderByDescending(f => f.Id)
            .Select(f => new { f.RepertoireId, f.PgnContent, f.UploadedAt, RepName = f.Repertoire.Name })
            .FirstOrDefaultAsync();
        var courseFile = CourseFileNameFor(source, userId, courseId);
        var course = await _db.Books
            .Where(b => b.FileName == courseFile && b.OwnerUserId == userId)
            .Select(b => new { b.Id, b.DisplayName, b.UpdatedAt })
            .FirstOrDefaultAsync();
        // Beides da (erst als Repertoire, später als Kurs geholt): der jüngere Stand gilt.
        if (course is not null && (row is null || course.UpdatedAt >= row.UploadedAt))
        {
            // Roh-PGN EINES Kurses per Projektion (kein Include in Listen) — genau dieser Text ist die Antwort.
            var text = await _db.BookSources.Where(s => s.Id == course.Id).Select(s => s.SourcePgn).FirstOrDefaultAsync();
            if (!string.IsNullOrEmpty(text))
                return new ExternalCourseStoredDto
                {
                    Found = true, Target = TargetCourse, CourseId = course.Id, Name = course.DisplayName, Pgn = text,
                    Games = Math.Max(1, CountEventHeaders(text)),
                };
        }
        if (row is null) return new ExternalCourseStoredDto();
        return new ExternalCourseStoredDto
        {
            Found = true, Target = TargetRepertoire, RepertoireId = row.RepertoireId, Name = row.RepName, Pgn = row.PgnContent,
            Games = Math.Max(1, CountEventHeaders(row.PgnContent ?? string.Empty)),
        };
    }

    /// <summary>
    /// Art des neu angelegten Repertoires (RookHub 1.170.0, RepCheck „Kurs holen" auf old.chessly.com: Endspiel-/Mittelspielkurse):
    /// <c>middlegame</c>/<c>endgame</c>, sonst — auch leer oder unbekannt — Eröffnung. Gilt nur beim ersten Holen; ein bestehendes
    /// Repertoire behält seine Art.
    /// </summary>
    public static RepertoireKind KindFor(string? kind) => (kind ?? string.Empty).Trim().ToLowerInvariant() switch
    {
        "middlegame" => RepertoireKind.Middlegame,
        "endgame" => RepertoireKind.Endgame,
        _ => RepertoireKind.Opening,
    };

    /// <summary>
    /// Ganzer Kurs in einer Anfrage ODER ein Teil eines Teil-Uploads (<see cref="ExternalCourseImportInputDto.UploadId"/>,
    /// 1.177.0): Teile sammelt <see cref="ExternalCourseUploadStore"/>; erst mit dem letzten läuft derselbe Import wie für eine
    /// ganze Anfrage. Bis dahin <c>Pending</c>. Ein wiederholter Teil eines schon abgeschlossenen oder gerade laufenden Uploads bekommt dessen Ergebnis.
    /// </summary>
    public async Task<ExternalCourseImportResultDto> ImportAsync(int userId, ExternalCourseImportInputDto dto, CancellationToken ct = default)
    {
        var (source, courseId) = Validate(dto.Source, dto.CourseId);
        var target = NormalizeTarget(dto.Target);
        if (dto.UploadId is null && dto.Part is null && dto.Parts is null && dto.PgnPart is null)
            return await ImportWholeAsync(userId, source, courseId, target, dto, dto.Pgn ?? string.Empty, ct);

        var uploadId = (dto.UploadId ?? string.Empty).Trim();
        if (!UploadIdPattern().IsMatch(uploadId))
            throw new DomainValidationException("Invalid upload id.");
        if (dto.Part is not int part || dto.Parts is not int parts)
            throw new DomainValidationException("part and parts are required for a partial upload.");
        if (string.IsNullOrEmpty(dto.PgnPart))
            throw new DomainValidationException("pgnPart is empty.");
        var added = _uploads.Add(userId, source, courseId, uploadId, part, parts, dto.PgnPart);
        if (added.Finished is not null) return added.Finished;
        if (added.Running is not null) return await added.Running.WaitAsync(ct);
        if (added.Pgn is null)
            return new ExternalCourseImportResultDto
            {
                Target = target, Name = dto.CourseName ?? courseId, Pending = true, Received = added.Received, Parts = added.Parts,
            };
        try
        {
            // Alle Teile sind da: ab hier ohne das Token der Anfrage — bricht der Client ab und schickt den Teil noch einmal,
            // bekommt er das Ergebnis dieses Imports.
            var res = await ImportWholeAsync(userId, source, courseId, target, dto, added.Pgn, CancellationToken.None);
            res.Parts = parts;
            res.Received = parts;
            _uploads.Complete(userId, source, courseId, uploadId, res);
            return res;
        }
        catch (Exception ex) when (ex is IApiErrorCode and not ServerBusyException)
        {
            _uploads.Abort(userId, source, courseId, uploadId, ex);
            throw;
        }
        catch (Exception ex)
        {
            _uploads.Release(userId, source, courseId, uploadId, ex);
            throw;
        }
    }

    private async Task<ExternalCourseImportResultDto> ImportWholeAsync(int userId, string source, string courseId, string target,
        ExternalCourseImportInputDto dto, string pgn, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(pgn) || !RepertoireService.LooksLikePgn(pgn))
            throw new DomainValidationException("The content does not look like a valid PGN.");
        if (pgn.Length > MaxCourseChars)
            throw new DomainValidationException($"The course exceeds the maximum of {MaxCourseChars / 1024 / 1024} MB.")
                { Code = ApiErrorCodes.CourseTooLarge };
        RepertoireService.EnsureVariationDepth(pgn);   // für beide Ziele, bevor etwas angelegt ist

        var games = Math.Max(1, CountEventHeaders(pgn));
        if (target == TargetCourse)
            return await ImportAsCourseAsync(userId, source, courseId, dto, pgn, games, ct);

        var fileName = UploadFileName.Sanitize(FileNameFor(source, courseId));
        var existing = await _db.RepertoireFiles
            .Where(f => f.FileName == fileName && f.Repertoire.UserId == userId && !f.IsOwnLines)
            .OrderByDescending(f => f.Id)
            .Select(f => new { f.Id, f.RepertoireId, f.PgnContent, RepName = f.Repertoire.Name })
            .FirstOrDefaultAsync();

        if (existing is null)
        {
            var name = (dto.CourseName ?? string.Empty).Trim();
            if (name.Length == 0) name = courseId;
            var created = await _repertoires.CreateFromPgnAsync(userId, name, fileName, pgn, KindFor(dto.Kind), MaxCourseChars);
            // RepCheck-Einstellung (1.179.0): nur beim ANLEGEN, nur Eröffnung (MarkNewForExtensionAsync prüft die Art).
            if (dto.UseForExtension == true) await _repertoires.MarkNewForExtensionAsync(userId, [created.Id], ct);
            return new ExternalCourseImportResultDto { RepertoireId = created.Id, Name = created.Name, Created = true, Games = games };
        }

        if (existing.PgnContent == pgn)
            return new ExternalCourseImportResultDto { RepertoireId = existing.RepertoireId, Name = existing.RepName, Unchanged = true, Games = games };

        // Erst die neue Datei (prüft Inhalt, Größe, Verschachtelung), dann die alte weg — scheitert das Hochladen, bleibt der alte Stand.
        using (var stream = new MemoryStream(System.Text.Encoding.UTF8.GetBytes(pgn)))
            await _repertoires.UploadFileAsync(existing.RepertoireId, userId, fileName, stream, maxSize: MaxCourseChars,
                replacedFileIds: [existing.Id]);
        await _repertoires.DeleteFileAsync(existing.RepertoireId, existing.Id, userId);
        return new ExternalCourseImportResultDto { RepertoireId = existing.RepertoireId, Name = existing.RepName, Games = games };
    }

    /// <summary>
    /// Ziel <c>course</c>: persönlicher Kurs des Nutzers, angelegt bzw. aktualisiert über <see cref="PgnImportService.ImportFileAsync"/>
    /// (derselbe Weg wie Chessable-Kursbuch und PGN-Upload). Linien werden über Lektion und Inhalt wiedererkannt
    /// (<see cref="CourseLineIdentity"/>), nicht über die Rundennummer: neue kommen dazu, vorhandene behalten Zeile und
    /// Fortschritt; fehlt eine im neuen PGN, bleibt sie samt ihrer Partie in der Quelle (<c>Kept</c>). Gleicher Hash wie zuletzt →
    /// <c>Unchanged</c>, nichts geschrieben. Eine überarbeitete Linie wird IN-PLACE aktualisiert (<c>updateExisting</c>, 1.176.0),
    /// eine andere Zugfolge unter derselben Nummer ist eine neue Linie.
    /// </summary>
    private async Task<ExternalCourseImportResultDto> ImportAsCourseAsync(int userId, string source, string courseId,
        ExternalCourseImportInputDto dto, string pgn, int games, CancellationToken ct)
    {
        var fileName = CourseFileNameFor(source, userId, courseId);
        var hash = ContentHash(pgn);
        var book = await _db.Books.FirstOrDefaultAsync(b => b.FileName == fileName && b.OwnerUserId == userId, ct);
        if (book is not null && book.SourceContentHash == hash)
            return new ExternalCourseImportResultDto
            {
                Target = TargetCourse, CourseId = book.Id, Name = book.DisplayName, Unchanged = true, Games = games,
                Lines = await _db.BookPuzzles.CountAsync(bp => bp.BookId == book.Id && !bp.IsInfoOnly, ct), Invalid = 0,
            };

        var created = book is null;
        if (book is null)
        {
            var name = (dto.CourseName ?? string.Empty).Trim();
            if (name.Length == 0) name = courseId;
            var now = DateTime.UtcNow;
            // Vor dem Import anlegen, damit Art/Besitzer schon beim Einlesen gelten (Kapitelnamen eines Studienbuchs bleiben ganz,
            // die Tipp-Deckelung kennt den Besitzer). Privat: sichtbar nur für den Besitzer (und Admins), wie ein Chessable-Kursbuch.
            book = new Book
            {
                FileName = fileName,
                OwnerUserId = userId,
                DisplayName = name.Length > 200 ? name[..200] : name,
                Kind = BookKind.Study,
                Themes = CourseThemeFor(dto.Kind),
                Tags = source,
                CreatedAt = now,
                UpdatedAt = now,
                Source = new BookSource(),
            };
            _db.Books.Add(book);
            await _db.SaveChangesAsync(ct);
        }

        // Eigener Kurs: Linien aus der Grundstellung sind spielbarer Inhalt (wie beim PGN-Upload, CourseCreationService).
        var res = await _pgnImport.ImportFileAsync(fileName, pgn, ct, playFromStartPosition: true, ownerUserId: userId,
            updateExisting: !created);
        var lines = await _db.BookPuzzles.CountAsync(bp => bp.BookId == book.Id && !bp.IsInfoOnly, ct);
        if (created && lines == 0)
        {
            // Nichts Spielbares → kein leerer Kurs (wie CourseCreationService.UploadPersonalCourseAsync).
            await BookPuzzleDependents.RemoveForLinesAsync(_db, _db.BookPuzzles.Where(bp => bp.BookId == book.Id).Select(bp => bp.Id), ct);
            _db.BookPuzzles.RemoveRange(_db.BookPuzzles.Where(bp => bp.BookId == book.Id));
            _db.Books.Remove(book);
            await _db.SaveChangesAsync(ct);
            throw new DomainValidationException("No playable lines found in the PGN.") { Code = ApiErrorCodes.CourseNoLines };
        }

        book.SourceContentHash = hash;
        book.UpdatedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync(ct);
        return new ExternalCourseImportResultDto
        {
            Target = TargetCourse, CourseId = book.Id, Name = book.DisplayName, Created = created, Games = games,
            Lines = lines, Invalid = res.Invalid, Added = created ? null : res.Imported, Kept = created ? null : res.Kept,
        };
    }
}
