using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Exceptions;

namespace RookHub.Api.Services.Courses;

/// <summary>Fertiges Kurs-E-Book: <see cref="Content"/> ist eine Temp-Datei, die sich beim Schließen selbst löscht.</summary>
public sealed record CourseEpubFile(Stream Content, string FileName, CourseEpubStats Stats);

/// <summary>
/// „Kurs als E-Book (EPUB) herunterladen“ (Wunsch 03.12.2026), Inhalt siehe <see cref="CourseEpubBuilder"/>.
/// <para><b>Zugriff:</b> sehen dürfen (<see cref="CourseAccess.CanAccessAsync"/>, sonst 404) UND Besitzer oder Admin
/// (<see cref="CourseAccess.LoadManageableAsync"/>, sonst 403) — strenger als der PGN-Download: Chessable-Kurse sind
/// lizenzierte Inhalte, ein fertiges E-Book wäre die bequemste Weitergabe an beliebige Nutzer. Kalkulationsbücher
/// → 404 wie beim PGN (das E-Book enthielte alle Lösungen).</para>
/// <para><b>Größe:</b> das EPUB entsteht in einer Temp-Datei (große Kurse ≈ 30 MB je 1000 Aufgaben) und wird von dort
/// gestreamt; höchstens <see cref="MaxConcurrent"/> Erzeugungen laufen gleichzeitig (Brettbilder kosten CPU).</para>
/// </summary>
public class CourseEpubExportService
{
    public const int MaxConcurrent = 2;
    private static readonly SemaphoreSlim Gate = new(MaxConcurrent, MaxConcurrent);
    private readonly AppDbContext _db;
    private readonly ILogger<CourseEpubExportService> _logger;

    public CourseEpubExportService(AppDbContext db, ILogger<CourseEpubExportService> logger)
    {
        _db = db;
        _logger = logger;
    }

    /// <summary><paramref name="mode"/>: <c>alternate</c>, <c>lines</c> oder leer/<c>auto</c> (Übungskurs → Wechsel,
    /// sonst Linien). <paramref name="lang"/> = Sprache der Beschriftungen (de, sonst Englisch).</summary>
    public async Task<CourseEpubFile> ExportAsync(int userId, int bookId, bool isAdmin, string? mode, string? lang,
        CancellationToken ct = default)
    {
        var book = await CourseAccess.LoadManageableAsync(_db, userId, bookId, isAdmin, ct);
        if (book.IsCalculation) throw new NotFoundException("Book not found.");
        CourseEpubMode? wanted = (mode ?? "").Trim().ToLowerInvariant() switch
        {
            "" or "auto" => null,
            "alternate" => CourseEpubMode.Alternate,
            "lines" => CourseEpubMode.Lines,
            _ => throw new DomainValidationException("Unknown mode (alternate, lines or auto)."),
        };
        var lines = await _db.BookPuzzles.AsNoTracking().Where(bp => bp.BookId == bookId).InReadingOrder().ToListAsync(ct);
        if (lines.Count == 0) throw new DomainValidationException("The course has no lines yet.");
        var effective = wanted ?? CourseEpubBuilder.DetectMode(lines);

        await Gate.WaitAsync(ct);
        FileStream? file = null;
        try
        {
            var started = DateTime.UtcNow;
            file = new FileStream(Path.Combine(Path.GetTempPath(), $"rookhub-epub-{Guid.NewGuid():N}.epub"), FileMode.CreateNew,
                FileAccess.ReadWrite, FileShare.None, 1 << 16, FileOptions.DeleteOnClose);
            var stats = await Task.Run(() => CourseEpubBuilder.Write(file, $"{book.Id}", book.DisplayName, book.CommentLanguage,
                lang ?? "en", lines, effective, ct), ct);
            file.Position = 0;
            _logger.LogInformation("Kurs-EPUB {BookId} ({Mode}): {Exercises} Aufgaben, {Boards} Bretter, {Bytes} Bytes in {Ms} ms",
                bookId, stats.Mode, stats.Exercises, stats.Boards, file.Length, (int)(DateTime.UtcNow - started).TotalMilliseconds);
            return new CourseEpubFile(file, FileName(book.DisplayName), stats);
        }
        catch
        {
            file?.Dispose();
            throw;
        }
        finally
        {
            Gate.Release();
        }
    }

    /// <summary>Dateiname aus dem Kurstitel: Buchstaben/Ziffern, alles andere als ein „_“.</summary>
    internal static string FileName(string? title)
    {
        var chars = (title ?? "").Select(c => char.IsLetterOrDigit(c) ? c : '_').ToArray();
        var name = System.Text.RegularExpressions.Regex.Replace(new string(chars), "_+", "_").Trim('_');
        if (name.Length > 80) name = name[..80].TrimEnd('_');
        return $"{(name.Length == 0 ? "course" : name)}.epub";
    }
}
