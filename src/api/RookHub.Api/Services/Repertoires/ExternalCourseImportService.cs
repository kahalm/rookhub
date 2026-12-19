using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// Kurs einer anderen Lernseite (bisher nur chessiverse.com) als Repertoire ablegen. RepCheck holt das PGN im Browser des
/// Nutzers und schickt es fertig; der Server prüft es wie jeden PGN-Upload (<see cref="RepertoireService.UploadFileAsync"/>).
/// Identität eines Kurses ist die Datei <c><source>-<courseId>.pgn</c> in einem Repertoire des Nutzers: das erste Holen legt
/// ein Repertoire (Art Eröffnung) an, jedes weitere ersetzt genau diese Datei — gleicher Inhalt = nichts geschrieben.
/// Kein Schema nötig, keine Migration.
/// </summary>
public partial class ExternalCourseImportService
{
    /// <summary>Erlaubte Quellen (klein geschrieben). Neue Quelle = hier eintragen + Test.</summary>
    public static readonly IReadOnlySet<string> Sources = new HashSet<string>(StringComparer.Ordinal) { "chessiverse" };

    private readonly AppDbContext _db;
    private readonly RepertoireService _repertoires;

    public ExternalCourseImportService(AppDbContext db, RepertoireService repertoires)
    {
        _db = db;
        _repertoires = repertoires;
    }

    [GeneratedRegex(@"^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$")]
    private static partial Regex CourseIdPattern();

    [GeneratedRegex(@"^\s*\[Event\s+""", RegexOptions.Multiline)]
    private static partial Regex EventTag();

    /// <summary>Dateiname, unter dem der Kurs im Repertoire liegt — zugleich seine Identität beim erneuten Holen.</summary>
    public static string FileNameFor(string source, string courseId) => $"{source}-{courseId}.pgn";

    public async Task<ExternalCourseImportResultDto> ImportAsync(int userId, ExternalCourseImportInputDto dto)
    {
        var source = (dto.Source ?? string.Empty).Trim().ToLowerInvariant();
        if (!Sources.Contains(source))
            throw new DomainValidationException("Unknown source.");
        var courseId = (dto.CourseId ?? string.Empty).Trim();
        if (!CourseIdPattern().IsMatch(courseId))
            throw new DomainValidationException("Invalid course id.");
        var pgn = dto.Pgn ?? string.Empty;
        if (string.IsNullOrWhiteSpace(pgn) || !RepertoireService.LooksLikePgn(pgn))
            throw new DomainValidationException("The content does not look like a valid PGN.");
        if (pgn.Length > RepertoireService.MaxFileSize)
            throw new DomainValidationException($"File content exceeds maximum of {RepertoireService.MaxFileSize / 1024 / 1024} MB.");

        var fileName = UploadFileName.Sanitize(FileNameFor(source, courseId));
        var games = Math.Max(1, EventTag().Matches(pgn).Count);

        var existing = await _db.RepertoireFiles
            .Where(f => f.FileName == fileName && f.Repertoire.UserId == userId)
            .OrderByDescending(f => f.Id)
            .Select(f => new { f.Id, f.RepertoireId, f.PgnContent, RepName = f.Repertoire.Name })
            .FirstOrDefaultAsync();

        if (existing is null)
        {
            var name = (dto.CourseName ?? string.Empty).Trim();
            if (name.Length == 0) name = courseId;
            var created = await _repertoires.CreateFromPgnAsync(userId, name, fileName, pgn, RepertoireKind.Opening);
            return new ExternalCourseImportResultDto { RepertoireId = created.Id, Name = created.Name, Created = true, Games = games };
        }

        if (existing.PgnContent == pgn)
            return new ExternalCourseImportResultDto { RepertoireId = existing.RepertoireId, Name = existing.RepName, Unchanged = true, Games = games };

        // Erst die neue Datei (prüft Inhalt, Größe, Verschachtelung), dann die alte weg — scheitert das Hochladen, bleibt der alte Stand.
        using (var stream = new MemoryStream(System.Text.Encoding.UTF8.GetBytes(pgn)))
            await _repertoires.UploadFileAsync(existing.RepertoireId, userId, fileName, stream);
        await _repertoires.DeleteFileAsync(existing.RepertoireId, existing.Id, userId);
        return new ExternalCourseImportResultDto { RepertoireId = existing.RepertoireId, Name = existing.RepName, Games = games };
    }
}
