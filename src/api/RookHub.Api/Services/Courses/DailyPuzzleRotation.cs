using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Courses;

/// <summary>Zeitfenster eines Tagespuzzle-Termins (UTC): der eine Kalendertag, an dem das Puzzle Tagespuzzle war —
/// <paramref name="Start"/> einschließlich, <paramref name="End"/> ausschließlich.</summary>
public readonly record struct DailyTerm(DateTime Start, DateTime End)
{
    public static DailyTerm Of(DateOnly date)
    {
        var start = date.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
        return new DailyTerm(start, start.AddDays(1));
    }

    public bool Contains(DateTime utc) => utc >= Start && utc < End;
}

/// <summary>
/// Auswahl und Termine des Tagespuzzles: ein Puzzle pausiert nach seinem Termin <see cref="MinRepeatDays"/> Tage, unter den
/// übrigen kommen die am seltensten gezeigten zuerst; gezählt werden nur die Löser des jeweiligen Tages.
/// </summary>
public static class DailyPuzzleRotation
{
    /// <summary>So lange kommt ein Puzzle nach seinem Termin nicht wieder (zwei Jahre). Die Rundenregel allein reicht nicht:
    /// am Rundenwechsel oder nach einem neuen Buch im Pool käme ein Puzzle sonst nach wenigen Tagen erneut. Jedes heutige
    /// Tagespuzzle-Buch (913–1047 Aufgaben, Pool 3 967 am 23.12.2026) trägt die Pause auch allein.</summary>
    public const int MinRepeatDays = 730;

    /// <summary>Tagespuzzle-Pool: Bücher mit <c>ForDaily</c>, ohne ausgemusterte und Info-/Erklärlinien.</summary>
    internal static IQueryable<BookPuzzle> Pool(AppDbContext db) =>
        db.BookPuzzles.Include(bp => bp.Book)
            .Where(bp => bp.Book != null && bp.Book.ForDaily && !bp.Retired && !bp.IsInfoOnly);

    /// <summary>Puzzles ohne Termin in den letzten <see cref="MinRepeatDays"/> Tagen vor <paramref name="date"/>.</summary>
    internal static IQueryable<BookPuzzle> Rested(AppDbContext db, IQueryable<BookPuzzle> pool, DateOnly date)
    {
        var since = date.AddDays(-MinRepeatDays);
        return pool.Where(bp => !db.DailyPuzzles.Any(d => d.BookPuzzleId == bp.Id && d.Date > since));
    }

    /// <summary>Der Pool, das am längsten zurückliegende Tagespuzzle zuerst.</summary>
    internal static IQueryable<BookPuzzle> LongestAgoFirst(AppDbContext db, IQueryable<BookPuzzle> pool) =>
        pool.OrderBy(bp => db.DailyPuzzles.Where(d => d.BookPuzzleId == bp.Id).Max(d => (DateOnly?)d.Date)).ThenBy(bp => bp.Id);

    /// <summary>Kleinste Zahl bisheriger Termine im Pool (0 = es gibt noch nie gezogene) — als Sortierung statt MIN über
    /// eine Unterabfrage, damit das SQL einfach bleibt. Leerer Pool → keine Zeile.</summary>
    internal static IQueryable<int?> FewestTerms(AppDbContext db, IQueryable<BookPuzzle> pool) =>
        pool.Select(bp => (int?)db.DailyPuzzles.Count(d => d.BookPuzzleId == bp.Id)).OrderBy(n => n).Take(1);

    /// <summary>Puzzles des Pools mit genau <paramref name="terms"/> bisherigen Terminen.</summary>
    internal static IQueryable<BookPuzzle> WithTerms(AppDbContext db, IQueryable<BookPuzzle> pool, int terms) =>
        pool.Where(bp => db.DailyPuzzles.Count(d => d.BookPuzzleId == bp.Id) == terms);

    /// <summary>
    /// Zieht das Tagespuzzle für <paramref name="date"/>: zufällig unter den ausgeruhten Puzzles (<see cref="Rested"/>) mit den
    /// wenigsten bisherigen Terminen. Ist der Pool zu klein für die Pause, kommt das am längsten zurückliegende dran.
    /// Nimmt ein paralleler Aufruf zwischen den Abfragen das letzte Puzzle weg, wird neu gezählt statt fälschlich
    /// „Pool leer“ gemeldet. Leerer Pool → <see cref="KeyNotFoundException"/> (404).
    /// </summary>
    public static async Task<BookPuzzle> PickAsync(AppDbContext db, DateOnly date, int? excludeId = null)
    {
        var pool = Pool(db);
        if (excludeId is int excluded) pool = pool.Where(bp => bp.Id != excluded);

        var rested = Rested(db, pool, date);
        for (var attempt = 0; attempt < 3; attempt++)
        {
            if (await FewestTerms(db, rested).FirstOrDefaultAsync() is not int fewest) break;
            var candidates = WithTerms(db, rested, fewest);
            var count = await candidates.CountAsync();
            if (count == 0) continue;
            var picked = await candidates.OrderBy(bp => bp.Id).Skip(Random.Shared.Next(count)).FirstOrDefaultAsync();
            if (picked != null) return picked;
        }
        return await LongestAgoFirst(db, pool).FirstOrDefaultAsync()
            ?? throw new KeyNotFoundException("No book puzzle available for pool 'daily'.");
    }

    /// <summary>Fenster des jüngsten Termins eines Puzzles, bzw. des Termins <paramref name="date"/>;
    /// <c>null</c> = war nie (bzw. nicht an diesem Tag) Tagespuzzle.</summary>
    public static async Task<DailyTerm?> TermAsync(AppDbContext db, int bookPuzzleId, DateOnly? date = null)
    {
        var day = await db.DailyPuzzles
            .Where(d => d.BookPuzzleId == bookPuzzleId && (date == null || d.Date == date))
            .MaxAsync(d => (DateOnly?)d.Date);
        return day is DateOnly found ? DailyTerm.Of(found) : null;
    }
}
