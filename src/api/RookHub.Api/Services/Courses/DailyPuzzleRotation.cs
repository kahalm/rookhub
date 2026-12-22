using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Courses;

/// <summary>Zeitfenster eines Tagespuzzle-Termins (UTC): ab <paramref name="Start"/> (einschließlich) bis zum nächsten
/// Termin DESSELBEN Puzzles (<paramref name="End"/>, ausschließlich; <c>null</c> = kein späterer Termin).</summary>
public readonly record struct DailyTerm(DateTime Start, DateTime? End);

/// <summary>
/// Rundenlogik des Tagespuzzles: ein Puzzle kommt erst wieder dran, wenn alle Puzzles des Pools gleich oft dran waren
/// (vorher zog der Zufall einzelne nach wenigen Tagen erneut), und jeder Termin zählt seine Löser für sich.
/// </summary>
public static class DailyPuzzleRotation
{
    /// <summary>Tagespuzzle-Pool: Bücher mit <c>ForDaily</c>, ohne ausgemusterte und Info-/Erklärlinien.</summary>
    internal static IQueryable<BookPuzzle> Pool(AppDbContext db) =>
        db.BookPuzzles.Include(bp => bp.Book)
            .Where(bp => bp.Book != null && bp.Book.ForDaily && !bp.Retired && !bp.IsInfoOnly);

    /// <summary>Kleinste Zahl bisheriger Termine im Pool (0 = es gibt noch nie gezogene) — als Sortierung statt MIN über
    /// eine Unterabfrage, damit das SQL einfach bleibt. Leerer Pool → keine Zeile.</summary>
    internal static IQueryable<int?> FewestTerms(AppDbContext db, IQueryable<BookPuzzle> pool) =>
        pool.Select(bp => (int?)db.DailyPuzzles.Count(d => d.BookPuzzleId == bp.Id)).OrderBy(n => n).Take(1);

    /// <summary>Puzzles des Pools mit genau <paramref name="terms"/> bisherigen Terminen.</summary>
    internal static IQueryable<BookPuzzle> WithTerms(AppDbContext db, IQueryable<BookPuzzle> pool, int terms) =>
        pool.Where(bp => db.DailyPuzzles.Count(d => d.BookPuzzleId == bp.Id) == terms);

    /// <summary>
    /// Zieht zufällig unter den Puzzles mit den wenigsten bisherigen Terminen. Nimmt ein paralleler Aufruf zwischen
    /// den Abfragen das letzte Puzzle der Runde weg, wird neu gezählt statt fälschlich „Pool leer“ gemeldet.
    /// Leerer Pool → <see cref="KeyNotFoundException"/> (404).
    /// </summary>
    public static async Task<BookPuzzle> PickAsync(AppDbContext db, int? excludeId = null)
    {
        var pool = Pool(db);
        if (excludeId is int excluded) pool = pool.Where(bp => bp.Id != excluded);

        for (var attempt = 0; attempt < 3; attempt++)
        {
            if (await FewestTerms(db, pool).FirstOrDefaultAsync() is not int fewest) break;
            var candidates = WithTerms(db, pool, fewest);
            var count = await candidates.CountAsync();
            if (count == 0) continue;
            var picked = await candidates.OrderBy(bp => bp.Id).Skip(Random.Shared.Next(count)).FirstOrDefaultAsync();
            if (picked != null) return picked;
        }
        throw new KeyNotFoundException("No book puzzle available for pool 'daily'.");
    }

    /// <summary>Fenster des jüngsten Termins eines Puzzles, bzw. des Termins <paramref name="date"/>;
    /// <c>null</c> = war nie (bzw. nicht an diesem Tag) Tagespuzzle.</summary>
    public static async Task<DailyTerm?> TermAsync(AppDbContext db, int bookPuzzleId, DateOnly? date = null)
    {
        var dates = await db.DailyPuzzles.Where(d => d.BookPuzzleId == bookPuzzleId)
            .OrderBy(d => d.Date).Select(d => d.Date).ToListAsync();
        var index = date is DateOnly day ? dates.IndexOf(day) : dates.Count - 1;
        if (index < 0) return null;
        return new DailyTerm(StartOf(dates[index]), index + 1 < dates.Count ? StartOf(dates[index + 1]) : null);
    }

    /// <summary>Beginn des jüngsten Termins je Puzzle (nur Puzzles, die je Tagespuzzle waren).</summary>
    public static async Task<Dictionary<int, DateTime>> LatestTermStartsAsync(AppDbContext db, IReadOnlyCollection<int> bookPuzzleIds)
    {
        var latest = await db.DailyPuzzles.Where(d => bookPuzzleIds.Contains(d.BookPuzzleId))
            .GroupBy(d => d.BookPuzzleId)
            .Select(g => new { Id = g.Key, Date = g.Max(d => d.Date) })
            .ToListAsync();
        return latest.ToDictionary(x => x.Id, x => StartOf(x.Date));
    }

    private static DateTime StartOf(DateOnly date) => date.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
}
