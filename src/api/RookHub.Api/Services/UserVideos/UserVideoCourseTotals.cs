using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;

namespace RookHub.Api.Services.UserVideos;

/// <summary>Zahl und Gesamtlänge (Sekunden) der gesicherten Videos eines Kurses.</summary>
public readonly record struct UserVideoTotal(int Count, double Seconds);

/// <summary>
/// Wie viel Video ein Konto zu seinen Kursen gesichert hat — nur ZAHLEN (Anzahl, Gesamtlänge), nie Kennungen, Titel oder
/// Dateien. Der Katalog zeigt damit vor dem Anfordern, wie viel Video ein Kurs bzw. Repertoire mitbringt; es sind genau die
/// Videos, die man nach der Freigabe über <see cref="UserVideoAccess"/> sieht (Besitzer von Kurs und Video = dasselbe Konto,
/// Zuordnung über den Dateinamen, <see cref="UserVideoService.CourseKeyFromFileName"/>).
/// </summary>
public static class UserVideoCourseTotals
{
    /// <summary>Summen je (Besitzer, Quelle, Kurs) für die Videos dieser Konten; Kurs-Kennung klein geschrieben.</summary>
    public static async Task<Dictionary<UserVideoCourseKey, UserVideoTotal>> OfOwnersAsync(
        AppDbContext db, List<int> ownerIds, CancellationToken ct = default)
    {
        var totals = new Dictionary<UserVideoCourseKey, UserVideoTotal>();
        if (ownerIds.Count == 0) return totals;
        var rows = await (
            from v in db.UserVideos.AsNoTracking()
            join f in db.VideoFiles.AsNoTracking() on v.VideoFileId equals f.Id
            where ownerIds.Contains(v.UserId) && v.CourseId != null
            group f.DurationSec by new { v.UserId, v.Source, v.CourseId } into g
            select new { g.Key.UserId, g.Key.Source, g.Key.CourseId, Count = g.Count(), Seconds = g.Sum() }).ToListAsync(ct);
        foreach (var r in rows)
        {
            // Die Kennung im Dateinamen kann anders geschrieben sein als am Video (wie UserVideoAccess: klein vergleichen).
            var key = new UserVideoCourseKey(r.UserId, r.Source, r.CourseId!.ToLowerInvariant());
            var have = totals.GetValueOrDefault(key);
            totals[key] = new UserVideoTotal(have.Count + r.Count, have.Seconds + r.Seconds);
        }
        return totals;
    }

    /// <summary>
    /// Summe über die Kurse, auf die diese Dateinamen des Besitzers zeigen (Kurs: sein Buch, Repertoire: seine Dateien); jeder
    /// Kurs zählt einmal. Namen ohne Kursbezug oder mit fremdem Konto zählen nicht.
    /// </summary>
    public static UserVideoTotal ForFiles(IReadOnlyDictionary<UserVideoCourseKey, UserVideoTotal> totals, int ownerId, IEnumerable<string?> fileNames)
    {
        if (totals.Count == 0) return default;
        var seen = new HashSet<UserVideoCourseKey>();
        int count = 0;
        double seconds = 0;
        foreach (var name in fileNames)
        {
            if (UserVideoService.CourseKeyFromFileName(name, ownerId) is not { } k) continue;
            var key = new UserVideoCourseKey(ownerId, k.Source, k.CourseId.ToLowerInvariant());
            if (!seen.Add(key) || !totals.TryGetValue(key, out var t)) continue;
            count += t.Count;
            seconds += t.Seconds;
        }
        return new UserVideoTotal(count, seconds);
    }
}
