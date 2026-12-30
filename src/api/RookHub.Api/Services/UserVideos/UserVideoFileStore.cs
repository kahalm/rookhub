using System.Security.Cryptography;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;

namespace RookHub.Api.Services.UserVideos;

/// <summary>
/// Gemeinsame Videodateien (1.181.0): Spur-Anfang ablegen, Nachweise prüfen, Dateien freigeben, sobald keine Verknüpfung
/// mehr auf sie zeigt. Eine Datei ohne Verknüpfung, die hier nicht wegkam (Wettlauf, Neustart), räumt
/// <see cref="UserVideoOrphanSweep"/> ab.
/// </summary>
public static class UserVideoFileStore
{
    /// <summary>So viel vom Anfang der Video-Spur bleibt als <c>&lt;stamm&gt;.head</c> liegen (Init-Segment bzw. erstes Segment passt hinein).</summary>
    public const long MaxHeadBytes = 16L * 1024 * 1024;

    public const string HeadExtension = ".head";

    /// <summary>Kopiert die ersten höchstens <see cref="MaxHeadBytes"/> Bytes einer Spur nach <paramref name="headPath"/>.</summary>
    public static async Task<long> SaveHeadAsync(string trackPath, string headPath, CancellationToken ct)
    {
        await using var src = new FileStream(trackPath, FileMode.Open, FileAccess.Read, FileShare.Read);
        await using var dst = new FileStream(headPath, FileMode.Create, FileAccess.Write, FileShare.None);
        var buf = new byte[81920];
        long left = Math.Min(MaxHeadBytes, src.Length), written = 0;
        while (left > 0)
        {
            var n = await src.ReadAsync(buf.AsMemory(0, (int)Math.Min(buf.Length, left)), ct);
            if (n == 0) break;
            await dst.WriteAsync(buf.AsMemory(0, n), ct);
            left -= n;
            written += n;
        }
        return written;
    }

    /// <summary>SHA-256 (hex, klein) der ersten <paramref name="length"/> Bytes einer Datei; zu kurz → <c>null</c>.</summary>
    public static async Task<string?> HashPrefixAsync(string path, long length, CancellationToken ct)
    {
        if (length <= 0 || length > MaxHeadBytes || !File.Exists(path)) return null;
        await using var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read);
        if (length > fs.Length) return null;
        using var sha = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        var buf = new byte[81920];
        var left = length;
        while (left > 0)
        {
            var n = await fs.ReadAsync(buf.AsMemory(0, (int)Math.Min(buf.Length, left)), ct);
            if (n == 0) return null;
            sha.AppendData(buf, 0, n);
            left -= n;
        }
        return Convert.ToHexStringLower(sha.GetHashAndReset());
    }

    /// <summary>64 Hex-Zeichen → klein geschrieben, sonst <c>null</c>.</summary>
    public static string? NormalizeSha256(string? hex)
    {
        var s = hex?.Trim().ToLowerInvariant();
        return s is { Length: 64 } && s.All(c => c is >= '0' and <= '9' or >= 'a' and <= 'f') ? s : null;
    }

    /// <summary>Pfad des gespeicherten Spur-Anfangs einer Datei (oder <c>null</c>).</summary>
    public static string? HeadPath(UserVideoPaths paths, VideoFile file)
    {
        var mp4 = paths.Resolve(file.FileName);
        return mp4 == null ? null : Path.ChangeExtension(mp4, null) + HeadExtension;
    }

    /// <summary>Taugt die Datei überhaupt zum Teilen (Spur-Anfang oder fester Nachweis vorhanden)?</summary>
    public static bool Shareable(VideoFile f) => f.HeadBytes > 0 || f.ProofSha256 != null;

    /// <summary>
    /// Die Dateien eines Videos, an die sich ein weiteres Konto hängen darf — die ÄLTESTE zuerst. Alle Wege (nachsehen, mit
    /// Nachweis übernehmen, gleicher Upload) nehmen dieselbe Reihenfolge; eine später dazugekommene Datei gilt nur, wenn die
    /// ältere nicht passt.
    /// </summary>
    public static IQueryable<VideoFile> Candidates(AppDbContext db, string source, string vimeoId) =>
        db.VideoFiles.AsNoTracking()
            .Where(f => f.Source == source && f.VimeoId == vimeoId && (f.HeadBytes > 0 || f.ProofSha256 != null))
            .OrderBy(f => f.Id);

    /// <summary>
    /// Passt der Nachweis (SHA-256 der ersten <paramref name="bytes"/> Bytes der Spur) zu dieser Datei? Er muss den ganzen
    /// Dateikopf abdecken (<see cref="UserVideoTrackFormat.HeaderBytes"/>). Nachgerechnet am gespeicherten Spur-Anfang, sonst
    /// gegen den festen Nachweis genau gleicher Länge.
    /// </summary>
    public static async Task<bool> ProofMatchesAsync(UserVideoPaths paths, VideoFile file, string sha, long bytes, CancellationToken ct)
    {
        if (bytes is <= 0 or > MaxHeadBytes) return false;
        if (file.HeadBytes >= bytes && HeadPath(paths, file) is { } head
            && UserVideoTrackFormat.HeaderBytes(head) is { } header && bytes >= header
            && SameHash(await HashPrefixAsync(head, bytes, ct), sha))
            return true;
        return FixedProofCoversHeader(file.ProofBytes) && file.ProofBytes == bytes && SameHash(file.ProofSha256, sha);
    }

    /// <summary>
    /// Ist die hochgeladene Spur dieselbe wie die gespeicherte? Entweder stimmt der ganze gespeicherte Anfang (bis
    /// <see cref="MaxHeadBytes"/>, eine kürzere Spur ganz) überein, oder der feste Nachweis passt, deckt den Kopf der Spur ab und die
    /// angegebene Länge stimmt.
    /// </summary>
    public static async Task<bool> SameTrackAsync(UserVideoPaths paths, VideoFile file, string trackPath, double? durationSec, CancellationToken ct)
    {
        if (!File.Exists(trackPath)) return false;
        if (durationSec is > 0 && !UserVideoLimits.DurationMatches(file.DurationSec, durationSec)) return false;
        var start = Math.Min(MaxHeadBytes, new FileInfo(trackPath).Length);
        if (file.HeadBytes == start && HeadPath(paths, file) is { } head
            && await HashPrefixAsync(trackPath, start, ct) is { } h && SameHash(await HashPrefixAsync(head, start, ct), h))
            return true;
        return durationSec is > 0 && FixedProofCoversHeader(file.ProofBytes)
            && UserVideoTrackFormat.HeaderBytes(trackPath) is { } header && file.ProofBytes >= header
            && SameHash(await HashPrefixAsync(trackPath, file.ProofBytes!.Value, ct), file.ProofSha256);
    }

    /// <summary>Ist ein fester Nachweis lang genug für einen Dateikopf? (Beim Speichern und beim Prüfen.)</summary>
    public static bool FixedProofCoversHeader(long? bytes) => bytes is >= UserVideoTrackFormat.MinFixedProofBytes and <= MaxHeadBytes;

    private static bool SameHash(string? a, string? b) => a != null && b != null && CryptographicOperations.FixedTimeEquals(
        System.Text.Encoding.ASCII.GetBytes(a), System.Text.Encoding.ASCII.GetBytes(b));

    /// <summary>
    /// Nach dem Entfernen einer Verknüpfung: hängt niemand mehr an der Datei, gehen Zeile und Dateien. Kommt gleichzeitig
    /// eine neue Verknüpfung dazu, scheitert das Löschen am Fremdschlüssel — dann bleibt alles stehen.
    /// </summary>
    public static async Task ReleaseAsync(AppDbContext db, UserVideoPaths paths, int videoFileId, CancellationToken ct)
    {
        if (await db.UserVideos.AnyAsync(v => v.VideoFileId == videoFileId, ct)) return;
        var file = await db.VideoFiles.FirstOrDefaultAsync(f => f.Id == videoFileId, ct);
        if (file == null) return;
        db.VideoFiles.Remove(file);
        try
        {
            await db.SaveChangesAsync(ct);
        }
        catch (DbUpdateException)
        {
            db.ChangeTracker.Clear();   // wieder verknüpft: bleibt
            return;
        }
        DeleteFiles(paths, file.FileName);
    }

    /// <summary>mp4, Spur-Anfang und alle Untertitel einer gespeicherten Datei (gleicher Stamm) löschen.</summary>
    public static void DeleteFiles(UserVideoPaths paths, string? fileName)
    {
        var path = paths.Resolve(fileName);
        if (path != null)
            UserVideoFinalizer.DeleteFiles(Path.GetDirectoryName(path)!, Path.GetFileNameWithoutExtension(path));
    }
}
