using System.IO.Compression;
using System.Security.Cryptography;
using Microsoft.EntityFrameworkCore;

using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.Scoresheet;
using RookHub.Api.Services.Accounts;
using RookHub.Api.Services.Social;

namespace RookHub.Api.Services.League;

/// <summary>
/// Stapel-Upload von Partieformular-Bildern (0.651.0, Wunsch 2026-10-04: „beliebig viele Partien uploaden — diese sollen
/// nicht direkt verarbeitet, sondern nur am Server abgelegt und eine Admin-Nachricht darüber verfasst werden").
/// <para>Ablauf: <see cref="StartAsync"/> legt einen Stapel an und gibt seinen Schlüssel zurück, die Seite schickt jedes Bild
/// einzeln (<see cref="AddFileAsync"/> — so bleibt jede Anfrage unter der Grenze von nginx/Kestrel, egal wie viele Bilder),
/// <see cref="FinishAsync"/> schließt ab und meldet: mit Konto als Admin-Nachricht im Verlauf des Hochladenden, über einen
/// Teilen-Link ohne Konto als Glocke an alle mit <see cref="Permissions.MessagesAdmin"/> (eine Admin-Nachricht braucht ein
/// Konto). Beides verweist auf den Admin-Tab „Uploads" (<c>/admin?tab=uploads</c>): Liste, ZIP, Löschen.</para>
/// <para>Abgelegt in der Datenbank (Entscheidung 04.10.: kein neues Volume). Ein Bild über <see cref="MaxStoredBytes"/> wird
/// wie beim Partieformular verkleinert (eine Zeile über ~16 MB nimmt MariaDB nicht), sonst unverändert. Deckel, weil die
/// Platte knapp ist: <see cref="MaxFiles"/> und <see cref="MaxBatchBytes"/> je Stapel, ohne Konto zusätzlich
/// <see cref="AnonPerIpDailyBytes"/> je Adresse und <see cref="AnonDailyBytes"/> für alle zusammen je Tag; über alles
/// <see cref="MaxTotalBytes"/>. Speicherdauer: <see cref="LeagueBatchRetention"/>.</para>
/// </summary>
public sealed class LeagueBatchUploadService(AppDbContext db, AdminMessageService messages, NotificationService notifications)
{
    public const int MaxFiles = 1000;
    public const long MaxBatchBytes = 2L * 1024 * 1024 * 1024;
    public const long AnonPerIpDailyBytes = 1L * 1024 * 1024 * 1024;
    public const long AnonDailyBytes = 3L * 1024 * 1024 * 1024;
    /// <summary>Alle Stapel zusammen. Zum Vergleich: der ganze Bestand am 24.12.2026 sind rund 22 MB (75 Bilder) — 8 GB sind
    /// gut 25 000 solche Bilder und lassen der Systemplatte Luft (InnoDB gibt gelöschten Platz nicht an sie zurück).</summary>
    public const long MaxTotalBytes = 8L * 1024 * 1024 * 1024;
    /// <summary>Davon höchstens so viel ohne Konto — für die Mitglieder bleibt immer Platz.</summary>
    public const long AnonMaxTotalBytes = 5L * 1024 * 1024 * 1024;
    /// <summary>So lange nach dem Anlegen nimmt ein Stapel ohne Konto Bilder an (die Seite lädt alles in einem Zug hoch).</summary>
    public static readonly TimeSpan AnonAcceptsFor = TimeSpan.FromHours(24);
    /// <summary>Angefangene, nicht abgeschlossene Stapel der letzten 24 h je Adresse — ein Vereinslokal hinter einer Adresse
    /// kommt damit aus, jeder Upload schließt seinen Stapel selbst ab.</summary>
    public const int AnonMaxOpenPerIp = 20;
    /// <summary>Dasselbe je Teilen-Link, über alle Adressen.</summary>
    public const int AnonMaxOpenPerLink = 50;
    public const int MaxStoredBytes = ScoresheetScanService.MaxStoredBytes;
    public const int MaxCommentLength = 1000;
    public const string AdminLink = AdminLinks.Uploads;

    /// <summary>Wer hochlädt: ein Konto oder ein Teilen-Link (Hash) samt IP-Hash — und für welchen Verein (Mandanten-Schritt
    /// 2026-10-07: angemeldet der Verein der Anfrage, über einen Link dessen Verein). Ein Stapel gehört genau einem Verein.</summary>
    public sealed record Uploader(int? UserId, string? ShareHash, string? IpHash, int ClubId)
    {
        public static Uploader User(int id, int clubId) => new(id, null, null, clubId);
        public static Uploader Share(string token, string ipHash, int clubId) => new(null, LeagueClubService.ShareHashOf(token), ipHash, clubId);
    }

    public sealed record BatchState(string Key, int Files, long Bytes, bool Finished);

    /// <summary>Annahme nacheinander (die API läuft als EINE Instanz): zwischen dem Zählen der Tages- und Gesamtgrenzen und dem
    /// Speichern kommt so kein zweites Bild dazwischen. Den Stand des Stapels selbst schützt zusätzlich die Datenbank
    /// (<see cref="StoreAsync"/>).</summary>
    private static readonly SemaphoreSlim Admission = new(1, 1);

    /// <summary>Neuer Stapel → sein Schlüssel; ohne Konto <c>tooManyOpen</c>, wenn über die Adresse bzw. den Link schon
    /// <see cref="AnonMaxOpenPerIp"/> bzw. <see cref="AnonMaxOpenPerLink"/> angefangene Stapel offen sind.</summary>
    public async Task<(BatchState? State, string? Reason)> StartAsync(Uploader who, string? comment, CancellationToken ct)
    {
        var c = string.IsNullOrWhiteSpace(comment) ? null : comment.Trim();
        if (c is { Length: > MaxCommentLength }) c = c[..MaxCommentLength];
        var now = DateTime.UtcNow;
        await Admission.WaitAsync(ct);
        try
        {
            if (who.UserId is null)
            {
                await LeagueBatchRetention.ForgetIpHashesAsync(db, now, ct);
                var since = now - AnonAcceptsFor;   // ältere nehmen nichts mehr an und verschwinden mit dem Aufräumlauf
                var open = db.LeagueBatchUploads.Where(x => x.UserId == null && x.FinishedAt == null && x.CreatedAt >= since);
                if (who.IpHash is { } ip && await open.CountAsync(x => x.AnonIpHash == ip, ct) >= AnonMaxOpenPerIp
                    || await open.CountAsync(x => x.ShareHash == who.ShareHash, ct) >= AnonMaxOpenPerLink)
                    return (null, "tooManyOpen");
            }
            var b = new LeagueBatchUpload
            {
                Key = Convert.ToHexString(RandomNumberGenerator.GetBytes(16)).ToLowerInvariant(),
                ClubId = who.ClubId, UserId = who.UserId, ShareHash = who.ShareHash, AnonIpHash = who.IpHash, Comment = c, CreatedAt = now,
            };
            db.LeagueBatchUploads.Add(b);
            await db.SaveChangesAsync(ct);
            return (new BatchState(b.Key, 0, 0, false), null);
        }
        finally { Admission.Release(); }
    }

    /// <summary>Ein Bild dazu → Stand, oder ein Grund: <c>notFound</c>, <c>finished</c>, <c>expired</c> (ohne Konto älter als
    /// <see cref="AnonAcceptsFor"/>), <c>type</c> (kein Bild/PDF), <c>tooMany</c>, <c>tooLarge</c> (Bild bzw. Stapel),
    /// <c>dailyLimit</c> (ohne Konto), <c>storageFull</c> (alle Stapel zusammen).</summary>
    public async Task<(BatchState? State, string? Reason)> AddFileAsync(Uploader who, string key, byte[] data, string? contentType,
        string? fileName, CancellationToken ct)
    {
        var b = await FindAsync(who, key, ct);
        if (b is null) return (null, "notFound");
        if (Refusal(b, 0) is { } early) return (null, early);
        var type = (contentType ?? "").Trim().ToLowerInvariant();
        if (!(type.StartsWith("image/") || type == "application/pdf")) return (null, "type");

        if (data.Length > MaxStoredBytes)
        {
            var smaller = type == "application/pdf" ? null : ScoresheetImage.Prepare(data, ScoresheetScanService.StoredEdge, 90);
            if (smaller is null || smaller.Length > MaxStoredBytes) return (null, "tooLarge");
            data = smaller;
            type = "image/jpeg";
            fileName = Path.ChangeExtension(fileName ?? "bild", ".jpg");
        }
        if (Refusal(b, data.Length) is { } reason) return (null, reason);

        var name = Path.GetFileName(string.IsNullOrWhiteSpace(fileName) ? $"bild-{b.FileCount + 1}" : fileName.Trim());
        if (name.Length > 200) name = name[^200..];
        await Admission.WaitAsync(ct);
        try
        {
            if (await QuotaReasonAsync(b, data.Length, ct) is { } full) return (null, full);
            var state = await StoreAsync(b.Id, () => new LeagueBatchUploadFile
            {
                BatchId = b.Id, FileName = name, ContentType = type.Length > 60 ? type[..60] : type, Data = data, Size = data.Length,
                CreatedAt = DateTime.UtcNow,
            }, ct);
            if (state is not null) return (state, null);
            // Inzwischen abgeschlossen, gelöscht oder voll: den Grund am heutigen Stand nennen.
            return await FindAsync(who, key, ct) is { } current ? (null, Refusal(current, data.Length) ?? "tooLarge") : (null, "notFound");
        }
        finally { Admission.Release(); }
    }

    /// <summary>Nimmt der Stapel nach seinem eigenen Stand noch ein Bild dieser Größe an?</summary>
    private static string? Refusal(LeagueBatchUpload b, int size) =>
        b.FinishedAt is not null ? "finished"
        : b.UserId is null && b.CreatedAt < DateTime.UtcNow - AnonAcceptsFor ? "expired"
        : b.FileCount >= MaxFiles ? "tooMany"
        : b.TotalBytes + size > MaxBatchBytes ? "tooLarge" : null;

    /// <summary>Tagesgrenze ohne Konto und Gesamtgrenze. Der Tag zählt nach dem Zeitpunkt der BILDER, nicht des Stapels; die
    /// Bilddaten werden dafür nie gelesen (Index über Zeitpunkt, Stapel und Größe).</summary>
    private async Task<string?> QuotaReasonAsync(LeagueBatchUpload b, int size, CancellationToken ct)
    {
        if (b.UserId is null)
        {
            var since = DateTime.UtcNow.AddDays(-1);
            var today = db.LeagueBatchUploadFiles.Where(f => f.CreatedAt >= since && f.Batch.UserId == null);
            if (await today.SumAsync(f => (long)f.Size, ct) + size > AnonDailyBytes) return "dailyLimit";
            if (b.AnonIpHash is { } ip && await today.Where(f => f.Batch.AnonIpHash == ip).SumAsync(f => (long)f.Size, ct) + size > AnonPerIpDailyBytes)
                return "dailyLimit";
            if (await db.LeagueBatchUploads.Where(x => x.UserId == null).SumAsync(x => x.TotalBytes, ct) + size > AnonMaxTotalBytes)
                return "storageFull";
        }
        return await db.LeagueBatchUploads.SumAsync(x => x.TotalBytes, ct) + size > MaxTotalBytes ? "storageFull" : null;
    }

    /// <summary>Zähler des Stapels und Bild in einer Transaktion: der Zähler steigt in der Datenbank (nicht aus einem vorher
    /// gelesenen Wert) und nur, solange der Stapel offen ist und Platz hat — gleichzeitige Bilder zählen alle. <c>null</c> =
    /// nicht mehr angenommen.</summary>
    private async Task<BatchState?> StoreAsync(int batchId, Func<LeagueBatchUploadFile> file, CancellationToken ct)
    {
        if (!db.Database.IsRelational())   // InMemory (Tests) kennt weder ExecuteUpdate noch Transaktionen
        {
            var added = file();
            var row = await db.LeagueBatchUploads.FirstOrDefaultAsync(x => x.Id == batchId, ct);
            if (row is null || Refusal(row, added.Size) is not null) return null;
            db.LeagueBatchUploadFiles.Add(added);
            row.FileCount++;
            row.TotalBytes += added.Size;
            await db.SaveChangesAsync(ct);
            return new BatchState(row.Key, row.FileCount, row.TotalBytes, false);
        }
        return await db.Database.CreateExecutionStrategy().ExecuteAsync(async () =>
        {
            db.ChangeTracker.Clear();
            var added = file();
            await using var tx = await db.Database.BeginTransactionAsync(ct);
            var taken = await db.LeagueBatchUploads
                .Where(x => x.Id == batchId && x.FinishedAt == null && x.FileCount < MaxFiles && x.TotalBytes + added.Size <= MaxBatchBytes)
                .ExecuteUpdateAsync(s => s.SetProperty(x => x.FileCount, x => x.FileCount + 1)
                    .SetProperty(x => x.TotalBytes, x => x.TotalBytes + added.Size), ct);
            if (taken == 0) return null;
            db.LeagueBatchUploadFiles.Add(added);
            await db.SaveChangesAsync(ct);
            var state = await db.LeagueBatchUploads.AsNoTracking().Where(x => x.Id == batchId)
                .Select(x => new BatchState(x.Key, x.FileCount, x.TotalBytes, false)).SingleAsync(ct);
            await tx.CommitAsync(ct);
            return state;
        });
    }

    /// <summary>Abschließen und melden (einmal; ein zweiter Aufruf meldet nicht noch einmal). Ein leerer Stapel wird gelöscht
    /// → <c>empty</c>.</summary>
    public async Task<(BatchState? State, string? Reason)> FinishAsync(Uploader who, string key, CancellationToken ct)
    {
        LeagueBatchUpload? b;
        await Admission.WaitAsync(ct);   // nicht zwischen Zählen und Speichern eines Bildes
        try
        {
            b = await FindAsync(who, key, ct, tracked: true);
            if (b is null) return (null, "notFound");
            if (b.FinishedAt is not null) return (new BatchState(b.Key, b.FileCount, b.TotalBytes, true), null);
            if (b.FileCount == 0)
            {
                db.LeagueBatchUploads.Remove(b);
                await db.SaveChangesAsync(ct);
                return (null, "empty");
            }
            b.FinishedAt = DateTime.UtcNow;
            await db.SaveChangesAsync(ct);
        }
        finally { Admission.Release(); }
        var clubName = await db.LeagueClubs.AsNoTracking().Where(c => c.Id == b.ClubId).Select(c => c.Name).FirstOrDefaultAsync(ct);
        if (b.UserId is { } uid) await messages.SendFromUserAsync(uid, MessageBody(b, clubName));
        else
        {
            var admins = await PermissionResolver.UserIdsWithPermissionAsync(db, Permissions.MessagesAdmin);
            await notifications.CreateManyAsync(admins, NotificationType.LeagueBatchUploaded,
                new Dictionary<string, string> { ["count"] = b.FileCount.ToString(), ["club"] = clubName ?? "" }, AdminLink);
        }
        return (new BatchState(b.Key, b.FileCount, b.TotalBytes, true), null);
    }

    internal static string MessageBody(LeagueBatchUpload b, string? clubName = null)
    {
        var text = $"LeagueHub-Stapel-Upload{(clubName is null ? "" : $" ({clubName})")}: {b.FileCount} {(b.FileCount == 1 ? "Bild" : "Bilder")} ({Mb(b.TotalBytes)}) abgelegt, "
            + $"nicht eingelesen. Herunterladen im Admin-Bereich unter „Uploads“ ({AdminLink}), Stapel #{b.Id}.";
        return b.Comment is { } c ? $"{text}\n\nKommentar: {c}" : text;
    }

    private static string Mb(long bytes) => $"{bytes / 1024.0 / 1024.0:0.#} MB".Replace('.', ',');

    private Task<LeagueBatchUpload?> FindAsync(Uploader who, string key, CancellationToken ct, bool tracked = false) =>
        string.IsNullOrEmpty(key) || key.Length != 32 ? Task.FromResult<LeagueBatchUpload?>(null)
        : (tracked ? db.LeagueBatchUploads : db.LeagueBatchUploads.AsNoTracking()).FirstOrDefaultAsync(b => b.Key == key && b.ClubId == who.ClubId
            && (who.UserId != null ? b.UserId == who.UserId : b.UserId == null && b.ShareHash == who.ShareHash), ct);

    // ── Admin ──

    /// <param name="Club">Name des Vereins, für den hochgeladen wurde (Mandanten-Schritt 2026-10-07).</param>
    /// <param name="DownloadName">Dateiname des ZIP (0.901.0): <see cref="DownloadNameOf"/>.</param>
    /// <param name="ReadQueuedAt">Zuletzt direkt eingelesen (<see cref="LeagueBatchReadService"/>, 0.901.0).</param>
    /// <param name="ReadScanIds">Die daraus entstandenen Einlesungen.</param>
    /// <param name="DoneAt">Als erledigt markiert (Wunsch 2026-11-08), <c>null</c> = offen.</param>
    public sealed record AdminRow(int Id, DateTime CreatedAt, DateTime? FinishedAt, string? User, bool ViaShare, int Files, long Bytes,
        string? Comment, int ClubId = 0, string? Club = null, string DownloadName = "", DateTime? ReadQueuedAt = null,
        List<int>? ReadScanIds = null, DateTime? DoneAt = null);

    public async Task<List<AdminRow>> ListAsync(CancellationToken ct)
    {
        var rows = await db.LeagueBatchUploads.AsNoTracking().OrderByDescending(b => b.CreatedAt)
            .Select(b => new { b.Id, b.CreatedAt, b.FinishedAt, b.UserId, b.ShareHash, b.FileCount, b.TotalBytes, b.Comment, b.ClubId,
                b.ReadQueuedAt, b.ReadScanIds, b.DoneAt })
            .ToListAsync(ct);
        var ids = rows.Where(r => r.UserId != null).Select(r => r.UserId!.Value).Distinct().ToList();
        var names = await db.AppUsers.AsNoTracking().Where(u => ids.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.Username, ct);
        var clubs = await db.LeagueClubs.AsNoTracking().ToDictionaryAsync(c => c.Id, c => c.Name, ct);
        var files = DownloadNames(rows.Select(r => (r.Id, r.CreatedAt, r.UserId is { } u ? names.GetValueOrDefault(u) : null)));
        return rows.Select(r => new AdminRow(r.Id, r.CreatedAt, r.FinishedAt, r.UserId is { } u ? names.GetValueOrDefault(u) : null,
            r.UserId is null, r.FileCount, r.TotalBytes, r.Comment, r.ClubId, clubs.GetValueOrDefault(r.ClubId), files[r.Id],
            r.ReadQueuedAt, LeagueBatchReadService.ParseIds(r.ReadScanIds), r.DoneAt)).ToList();
    }

    /// <summary>Dateiname des ZIP eines Stapels (ohne „.zip"), <c>null</c> = gibt es nicht.</summary>
    public async Task<string?> DownloadNameAsync(int id, CancellationToken ct) =>
        (await ListAsync(ct)).FirstOrDefault(r => r.Id == id)?.DownloadName;

    private static readonly TimeZoneInfo Vienna = TimeZoneInfo.FindSystemTimeZoneById(QuietHours.DefaultTimeZone);

    /// <summary>
    /// Dateinamen der ZIPs (0.901.0, Wunsch 2026-11-08): Absender + Tag statt „leaguehub-stapel-&lt;id&gt;" —
    /// <c>kahalm-2026-10-11</c>, ohne Konto <c>anonym-…</c>. Mehrere Stapel desselben Absenders am selben Tag (Wiener Zeit)
    /// bekommen in Upload-Reihenfolge <c>-1</c>, <c>-2</c> …; ein einzelner bleibt ohne Nummer.
    /// </summary>
    internal static Dictionary<int, string> DownloadNames(IEnumerable<(int Id, DateTime CreatedAt, string? User)> batches)
    {
        var result = new Dictionary<int, string>();
        var groups = batches.Select(b => (b.Id, b.CreatedAt, Base: DownloadNameOf(b.User, DateOnly.FromDateTime(
                TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(b.CreatedAt, DateTimeKind.Utc), Vienna)))))
            .GroupBy(b => b.Base, StringComparer.OrdinalIgnoreCase);
        foreach (var g in groups)
        {
            var ordered = g.OrderBy(b => b.CreatedAt).ThenBy(b => b.Id).ToList();
            for (var i = 0; i < ordered.Count; i++)
                result[ordered[i].Id] = ordered.Count == 1 ? ordered[i].Base : $"{ordered[i].Base}-{i + 1}";
        }
        return result;
    }

    /// <summary>„&lt;absender&gt;-&lt;jjjj-mm-tt&gt;", dateinamensicher: Umlaute umschrieben, alles außer Buchstaben, Ziffern,
    /// Punkt und Unterstrich → „-".</summary>
    internal static string DownloadNameOf(string? user, DateOnly day)
    {
        var name = (user ?? "").Trim().Replace("ä", "ae").Replace("ö", "oe").Replace("ü", "ue").Replace("Ä", "Ae")
            .Replace("Ö", "Oe").Replace("Ü", "Ue").Replace("ß", "ss");
        name = System.Text.RegularExpressions.Regex.Replace(name, "[^A-Za-z0-9._]+", "-").Trim('-', '.');
        if (name.Length > 60) name = name[..60].Trim('-', '.');
        return $"{(name.Length == 0 ? "anonym" : name)}-{day:yyyy-MM-dd}";
    }

    /// <summary>Den Stapel als ZIP in <paramref name="output"/> schreiben (Bild für Bild aus der Datenbank, nicht alles auf
    /// einmal im Speicher). Doppelte Dateinamen bekommen „-2", „-3" … → false, wenn es den Stapel nicht gibt.</summary>
    public async Task<bool> WriteZipAsync(int id, Stream output, CancellationToken ct)
    {
        if (!await db.LeagueBatchUploads.AnyAsync(b => b.Id == id, ct)) return false;
        var fileIds = await db.LeagueBatchUploadFiles.AsNoTracking().Where(f => f.BatchId == id).OrderBy(f => f.Id)
            .Select(f => f.Id).ToListAsync(ct);
        var used = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        using var zip = new ZipArchive(output, ZipArchiveMode.Create, leaveOpen: true);
        foreach (var fid in fileIds)
        {
            var f = await db.LeagueBatchUploadFiles.AsNoTracking().Where(x => x.Id == fid)
                .Select(x => new { x.FileName, x.Data }).SingleAsync(ct);
            var name = f.FileName;
            for (var n = 2; !used.Add(name); n++)
                name = $"{Path.GetFileNameWithoutExtension(f.FileName)}-{n}{Path.GetExtension(f.FileName)}";
            var entry = zip.CreateEntry(name, CompressionLevel.NoCompression);   // Fotos sind schon gepackt
            await using var s = entry.Open();
            await s.WriteAsync(f.Data, ct);
        }
        return true;
    }

    /// <summary>Als erledigt markieren bzw. wieder öffnen; ein zweites „erledigt" behält die erste Zeit. → die Zeit oder
    /// <c>null</c> (offen); <c>false</c> im ersten Feld, wenn es den Stapel nicht gibt.</summary>
    public async Task<(bool Found, DateTime? DoneAt)> SetDoneAsync(int id, bool done, CancellationToken ct)
    {
        var b = await db.LeagueBatchUploads.FirstOrDefaultAsync(x => x.Id == id, ct);
        if (b is null) return (false, null);
        b.DoneAt = done ? b.DoneAt ?? DateTime.UtcNow : null;
        await db.SaveChangesAsync(ct);
        return (true, b.DoneAt);
    }

    public Task<bool> DeleteAsync(int id, CancellationToken ct) => LeagueBatchRetention.DeleteAsync(db, id, ct);
}
