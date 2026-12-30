using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Accounts;

namespace RookHub.Api.Services.Courses;

/// <summary>
/// Kapitel-Uhr des Kalkulations-Modus im Konto (1.020.1, <see cref="CalcChapterTime"/>). Gespeichert wird der
/// aufsummierte Wert; der höhere gewinnt (zwei Geräte zählen nicht gegeneinander zurück, ein altes Gerät setzt nichts
/// herab). Zugriff wie bei den Stellungen (<see cref="CourseAccess"/>). Namen, die für die Datenbank derselbe Schlüssel sind
/// (Groß-/Kleinschreibung, Akzente, Leerzeichen am Ende), teilen sich eine Uhr.
/// </summary>
public class CalcChapterTimeService
{
    public const int MaxChapterLength = 200;
    /// <summary>Höchstens so viele Kapitel je Anfrage.</summary>
    public const int MaxChaptersPerRequest = 500;
    /// <summary>Obergrenze je Kapitel (1000 h) — gegen Unsinn aus dem Browser.</summary>
    public const int MaxSeconds = 3_600_000;

    private readonly AppDbContext _db;

    public CalcChapterTimeService(AppDbContext db) => _db = db;

    public async Task<Dictionary<string, int>> GetAsync(int userId, int bookId, bool isAdmin, CancellationToken ct = default)
    {
        await EnsureAccessAsync(userId, bookId, isAdmin, ct);
        return await _db.CalcChapterTimes.AsNoTracking()
            .Where(t => t.UserId == userId && t.BookId == bookId)
            .ToDictionaryAsync(t => t.Chapter, t => t.Seconds, StringComparer.Ordinal, ct);
    }

    /// <summary>Kapitelzeiten übernehmen (je Kapitel der höhere Wert) → der danach gültige Stand des Buchs.</summary>
    public async Task<Dictionary<string, int>> SetAsync(int userId, int bookId, bool isAdmin, IReadOnlyDictionary<string, int> times,
        CancellationToken ct = default)
    {
        if (times.Count > MaxChaptersPerRequest)
            throw new DomainValidationException($"At most {MaxChaptersPerRequest} chapters per request.");
        foreach (var (chapter, seconds) in times)
        {
            if (chapter is null || chapter.Length > MaxChapterLength) throw new DomainValidationException("Chapter name too long.");
            if (seconds < 0) throw new DomainValidationException("Seconds must not be negative.");
        }
        await EnsureAccessAsync(userId, bookId, isAdmin, ct);
        var capped = times.ToDictionary(kv => kv.Key, kv => Math.Min(kv.Value, MaxSeconds), StringComparer.Ordinal);
        Dictionary<string, CalcChapterTime> rows;
        try { rows = await SaveTogetherAsync(userId, bookId, capped, ct); }
        catch (DbUpdateException ex) when (AuthService.IsUniqueViolation(ex))
        {
            // Dieselbe Zeile gibt es schon: ein zweites Gerät war schneller, oder zwei Namen der Anfrage sind für die Datenbank
            // derselbe Schlüssel. Genau EIN zweiter Anlauf, Kapitel für Kapitel; scheitert auch der, geht der Fehler hinaus.
            _db.ChangeTracker.Clear();
            rows = await SaveOneByOneAsync(userId, bookId, capped, ct);
        }
        return rows.ToDictionary(kv => kv.Key, kv => kv.Value.Seconds, StringComparer.Ordinal);
    }

    /// <summary>Der Regelfall: alle Kapitel in einem Speichern.</summary>
    private async Task<Dictionary<string, CalcChapterTime>> SaveTogetherAsync(int userId, int bookId, Dictionary<string, int> times,
        CancellationToken ct)
    {
        var rows = await RowsAsync(userId, bookId, ct);
        var missing = times.Keys.Where(k => !rows.ContainsKey(k)).ToList();
        // Ein Name ohne eigene Zeile kann für die Datenbank trotzdem ein vorhandener sein (Groß-/Kleinschreibung, Akzente,
        // Leerzeichen am Ende): dann teilen sich die Schreibweisen eine Zeile. Was gleich ist, entscheidet nur die Datenbank.
        if (missing.Count > 0 && rows.Count > 0
            && await _db.CalcChapterTimes.AnyAsync(t => t.UserId == userId && t.BookId == bookId && missing.Contains(t.Chapter), ct))
            foreach (var chapter in missing)
                if (await FindAsync(userId, bookId, chapter, ct) is { } same) rows[chapter] = same;
        foreach (var (chapter, seconds) in times) Raise(userId, bookId, chapter, seconds, rows);
        await _db.SaveChangesAsync(ct);
        return rows;
    }

    private async Task<Dictionary<string, CalcChapterTime>> SaveOneByOneAsync(int userId, int bookId, Dictionary<string, int> times,
        CancellationToken ct)
    {
        var rows = await RowsAsync(userId, bookId, ct);
        foreach (var (chapter, seconds) in times)
        {
            if (!rows.ContainsKey(chapter) && await FindAsync(userId, bookId, chapter, ct) is { } same) rows[chapter] = same;
            Raise(userId, bookId, chapter, seconds, rows);
            await _db.SaveChangesAsync(ct);
        }
        return rows;
    }

    private Task<Dictionary<string, CalcChapterTime>> RowsAsync(int userId, int bookId, CancellationToken ct)
        => _db.CalcChapterTimes.Where(t => t.UserId == userId && t.BookId == bookId)
            .ToDictionaryAsync(t => t.Chapter, StringComparer.Ordinal, ct);

    private Task<CalcChapterTime?> FindAsync(int userId, int bookId, string chapter, CancellationToken ct)
        => _db.CalcChapterTimes.FirstOrDefaultAsync(t => t.UserId == userId && t.BookId == bookId && t.Chapter == chapter, ct);

    /// <summary>Die Zeile des Kapitels auf den höheren Wert setzen bzw. anlegen.</summary>
    private void Raise(int userId, int bookId, string chapter, int seconds, Dictionary<string, CalcChapterTime> rows)
    {
        if (!rows.TryGetValue(chapter, out var row))
        {
            row = new CalcChapterTime { UserId = userId, BookId = bookId, Chapter = chapter, Seconds = seconds, UpdatedAt = DateTime.UtcNow };
            _db.CalcChapterTimes.Add(row);
            rows[chapter] = row;
        }
        else if (seconds > row.Seconds)
        {
            row.Seconds = seconds;
            row.UpdatedAt = DateTime.UtcNow;
        }
    }

    private async Task EnsureAccessAsync(int userId, int bookId, bool isAdmin, CancellationToken ct)
    {
        if (!await CourseAccess.CanAccessAsync(_db, userId, bookId, isAdmin, ct))
            throw new NotFoundException("Book not found.");
    }
}
