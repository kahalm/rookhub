using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;

namespace RookHub.Api.Services.Ebooks;

/// <summary>
/// Frist und Höchstzahl der Lesestände ohne Konto (<see cref="Models.EbookAnonymousProgress"/>). Eigene Schleife statt
/// <see cref="RetentionDelete"/>: die Tabelle hat den zusammengesetzten Schlüssel (Buch, Besucher) und keine <c>Id</c> — gelöscht
/// wird darum in der Datenbank nach Alter (<c>ORDER BY … LIMIT</c>), ohne eine Zeile zu laden.
/// </summary>
public static class EbookAnonymousProgressRetention
{
    /// <summary>Alles vor <paramref name="cutoff"/> weg, danach der Überhang über <paramref name="cap"/>, älteste zuerst.</summary>
    public static async Task<int> PruneAsync(AppDbContext db, DateTime cutoff, int cap, int chunkSize = RetentionDelete.ChunkSize,
        CancellationToken ct = default)
    {
        var removed = 0;
        int n;
        do removed += n = await OldestAsync(db, cutoff, chunkSize, ct);
        while (n >= chunkSize);
        while (true)
        {
            var excess = await db.EbookAnonymousProgresses.CountAsync(ct) - cap;
            if (excess <= 0) return removed;
            n = await OldestAsync(db, null, Math.Min(excess, chunkSize), ct);
            if (n == 0) return removed;
            removed += n;
        }
    }

    private static async Task<int> OldestAsync(AppDbContext db, DateTime? before, int limit, CancellationToken ct)
    {
        if (db.Database.IsRelational())
            return before is { } cutoff
                ? await db.Database.ExecuteSqlAsync($"DELETE FROM `EbookAnonymousProgresses` WHERE `UpdatedAt` < {cutoff} ORDER BY `UpdatedAt` LIMIT {limit}", ct)
                : await db.Database.ExecuteSqlAsync($"DELETE FROM `EbookAnonymousProgresses` ORDER BY `UpdatedAt` LIMIT {limit}", ct);
        var rows = await db.EbookAnonymousProgresses.Where(p => before == null || p.UpdatedAt < before).OrderBy(p => p.UpdatedAt)
            .Take(limit).ToListAsync(ct);   // InMemory (Tests)
        db.EbookAnonymousProgresses.RemoveRange(rows);
        await db.SaveChangesAsync(ct);
        return rows.Count;
    }
}
