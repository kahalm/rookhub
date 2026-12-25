using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;

namespace RookHub.Api.Services.TournamentDirectory;

/// <summary>
/// Letzter Schritt des Nachtlaufs: welche Quelle hat seit Tagen NICHTS mehr geliefert?
///
/// <para>Der einzelne Schritt meldet nur seinen eigenen Fehlschlag, und die Meldung vom Vortag liest
/// niemand mehr. Hier steht je veralteter Quelle eine Zeile mit dem Tag, an dem sie zuletzt etwas brachte — egal,
/// ob sie leer war, scheiterte oder gar nicht lief. Es wird nichts geaendert.</para>
/// </summary>
internal static class DirectorySourceFreshness
{
    /// <summary>So lange darf eine Quelle schweigen, bevor sie auffaellt (Tage).</summary>
    internal const int StaleAfterDays = 3;

    /// <returns>Die veralteten Quellen.</returns>
    public static async Task<List<DirectorySourceKind>> WarnStaleAsync(
        AppDbContext db, DateTime now, ILogger log, CancellationToken ct)
    {
        var today = DateOnly.FromDateTime(now);
        // Nur Vermerke an kuenftigen Eintraegen: Vergangenes liefert keine Quelle mehr, und eine Quelle, von
        // der nichts Kuenftiges mehr da ist, hat nichts zu veralten.
        var sources = await db.TournamentDirectorySources.AsNoTracking()
            .Where(s => s.Kind != DirectorySourceKind.Manual && s.Kind != DirectorySourceKind.Unknown
                        && s.Entry.RemovedAt == null && s.Entry.StartDate > today)
            .GroupBy(s => s.Kind)
            .Select(g => new { Kind = g.Key, LastSeenAt = g.Max(s => s.LastSeenAt), Entries = g.Count() })
            .ToListAsync(ct);

        var stale = sources.Where(s => s.LastSeenAt < now.AddDays(-StaleAfterDays)).OrderBy(s => s.LastSeenAt).ToList();
        foreach (var s in stale)
            log.LogWarning(
                "Turnierverzeichnis: Quelle {Kind} liefert seit {LastSeenAt:yyyy-MM-dd} nichts mehr — {Entries} kuenftige Eintraege sind auf diesem Stand",
                s.Kind, s.LastSeenAt, s.Entries);
        return [.. stale.Select(s => s.Kind)];
    }
}
