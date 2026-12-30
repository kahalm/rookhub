using System.Security.Cryptography;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.Scoresheet;

namespace RookHub.Api.Services.League;

/// <summary>
/// Speicherdauer der Stapel-Uploads (<see cref="LeagueBatchUpload"/>, Entscheidung des Betreibers 24.12.2026), Teil des
/// täglichen Aufräumlaufs. Fristen in <see cref="RetentionOptions"/>, Übersicht <c>docs/api/speicherdauer.md</c>:
/// <list type="bullet">
/// <item><b>nicht abgeschlossen</b>: 3 Tage nach dem Anlegen (nicht, solange in den letzten 24 h noch ein Bild kam);</item>
/// <item><b>ohne Konto</b> (Teilen-Link): 14 Tage, auch abgeschlossene;</item>
/// <item><b>erledigt, mit Konto</b>: 90 Tage nach „Erledigt“, wenn jedes Bild nachweislich im Archiv der Einlesungen liegt
/// (<see cref="AllImagesArchivedAsync"/>), sonst 365 Tage;</item>
/// <item><b>abgeschlossen, noch nicht erledigt, mit Konto</b>: bleibt.</item>
/// </list>
/// Ein Stapel, aus dem gerade eine Einlesung wartet oder gelesen wird, bleibt in jedem Fall. Der Prüfwert der IP-Adresse geht
/// nach zwei Tagen (<see cref="ForgetIpHashesAsync"/>) — da nimmt der Stapel längst keine Bilder mehr an.
/// </summary>
public static class LeagueBatchRetention
{
    /// <summary>Nach dieser Zeit wird der Prüfwert der IP-Adresse geleert: Bilder kommen höchstens einen Tag lang dazu
    /// (<see cref="LeagueBatchUploadService.AnonAcceptsFor"/>), die Tagesgrenze schaut einen Tag zurück.</summary>
    public static readonly TimeSpan IpHashFor = TimeSpan.FromDays(2);

    /// <summary>Kam in dieser Zeit noch ein Bild, gilt ein offener Stapel als laufender Upload.</summary>
    public static readonly TimeSpan StillUploading = TimeSpan.FromHours(24);

    /// <summary>Bilder je DELETE (bis zu 12 MB je Zeile).</summary>
    internal const int FileChunk = 20;

    /// <summary>Ein Durchlauf → (gelöschte Stapel, geleerte Prüfwerte).</summary>
    public static async Task<(int Batches, int IpHashes)> PruneAsync(AppDbContext db, DateTime nowUtc, RetentionOptions o,
        CancellationToken ct = default)
    {
        var hashes = await ForgetIpHashesAsync(db, nowUtc, ct);
        var open = nowUtc.AddDays(-o.LeagueBatchOpenDays);
        var anonymous = nowUtc.AddDays(-o.LeagueBatchAnonymousDays);
        var archived = nowUtc.AddDays(-o.LeagueBatchDoneArchivedDays);
        var done = nowUtc.AddDays(-o.LeagueBatchDoneDays);
        var uploading = nowUtc - StillUploading;
        var due = await db.LeagueBatchUploads.AsNoTracking()
            .Where(b => (b.FinishedAt == null && b.CreatedAt < open && !b.Files.Any(f => f.CreatedAt >= uploading))
                || (b.UserId == null && b.CreatedAt < anonymous)
                || (b.UserId != null && b.FinishedAt != null && b.DoneAt != null && (b.DoneAt < archived || b.DoneAt < done)))
            .OrderBy(b => b.Id)
            .Select(b => new { b.Id, b.UserId, b.FinishedAt, b.DoneAt, b.FileCount, b.ReadScanIds }).ToListAsync(ct);
        var removed = 0;
        foreach (var b in due)
        {
            var scans = LeagueBatchReadService.ParseIds(b.ReadScanIds);
            if (await ReadingAsync(db, scans, ct)) continue;
            // Mit Konto und erledigt: vor der langen Frist nur, wenn die Bilder im Archiv liegen.
            if (b is { UserId: not null, FinishedAt: not null } && b.DoneAt >= done
                && !await AllImagesArchivedAsync(db, b.Id, b.FileCount, scans, nowUtc, ct)) continue;
            if (await DeleteAsync(db, b.Id, ct)) removed++;
        }
        return (removed, hashes);
    }

    /// <summary>Wartet eine Einlesung aus dem Stapel noch oder wird sie gerade gelesen? (Verworfene behalten ihren Status.)</summary>
    private static async Task<bool> ReadingAsync(AppDbContext db, List<int> scanIds, CancellationToken ct) =>
        scanIds.Count > 0 && await db.ScoresheetScans.AnyAsync(s => scanIds.Contains(s.Id) && s.FileName != ScoresheetScanRows.DiscardedMark
            && (s.Status == ScoresheetScanStatus.Pending || s.Status == ScoresheetScanStatus.Running), ct);

    /// <summary>
    /// Liegt JEDES Bild des Stapels unverändert im Archiv seiner Einlesungen (<see cref="ScoresheetScanArchive"/>, nicht
    /// abgelaufen)? Verglichen wird der Inhalt (SHA-256), nicht nur die Zahl: übersprungene Dateien (PDF, HEIC) und doppelt
    /// angelegte Einlesungen fielen sonst nicht auf. Erst die billigen Vorprüfungen; geladen wird ein Bild nach dem anderen.
    /// </summary>
    internal static async Task<bool> AllImagesArchivedAsync(AppDbContext db, int batchId, int fileCount, List<int> scanIds, DateTime nowUtc,
        CancellationToken ct)
    {
        if (scanIds.Count == 0) return false;
        var archive = await db.ScoresheetScanArchives.AsNoTracking().Where(a => scanIds.Contains(a.ScoresheetScanId) && a.ExpiresAt > nowUtc)
            .Select(a => a.Id).ToListAsync(ct);
        var files = await db.LeagueBatchUploadFiles.AsNoTracking().Where(f => f.BatchId == batchId).Select(f => f.Id).ToListAsync(ct);
        if (files.Count == 0 || archive.Count < Math.Max(files.Count, fileCount)) return false;
        var kept = new HashSet<string>(StringComparer.Ordinal);
        foreach (var id in archive)
            kept.Add(Hash(await db.ScoresheetScanArchives.AsNoTracking().Where(a => a.Id == id).Select(a => a.Photo).FirstOrDefaultAsync(ct)));
        foreach (var id in files)
            if (!kept.Contains(Hash(await db.LeagueBatchUploadFiles.AsNoTracking().Where(f => f.Id == id).Select(f => f.Data).FirstOrDefaultAsync(ct))))
                return false;
        return true;
    }

    private static string Hash(byte[]? data) => Convert.ToHexString(SHA256.HashData(data ?? []));

    /// <summary>Einen Stapel löschen: erst die Bilder in kleinen Portionen (bis zu 2 GB in EINER Transaktion wären zu viel),
    /// dann der Stapel. <c>false</c> = gibt es nicht.</summary>
    public static async Task<bool> DeleteAsync(AppDbContext db, int batchId, CancellationToken ct)
    {
        await RetentionDelete.AllAsync(db, db.LeagueBatchUploadFiles.Where(f => f.BatchId == batchId), FileChunk, ct);
        return await RetentionDelete.AllAsync(db, db.LeagueBatchUploads.Where(b => b.Id == batchId), 1, ct) > 0;
    }

    /// <summary>Prüfwert der IP-Adresse bei Stapeln leeren, die älter als <see cref="IpHashFor"/> sind.</summary>
    public static async Task<int> ForgetIpHashesAsync(AppDbContext db, DateTime nowUtc, CancellationToken ct)
    {
        var cutoff = nowUtc - IpHashFor;
        var old = db.LeagueBatchUploads.Where(b => b.AnonIpHash != null && b.CreatedAt < cutoff);
        if (db.Database.IsRelational()) return await old.ExecuteUpdateAsync(s => s.SetProperty(b => b.AnonIpHash, (string?)null), ct);
        var rows = await old.ToListAsync(ct);
        foreach (var b in rows) b.AnonIpHash = null;
        await db.SaveChangesAsync(ct);
        return rows.Count;
    }
}
