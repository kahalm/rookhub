using System.Collections.Concurrent;
using System.Text.Json;
using System.Threading.Channels;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.UserVideos;
using RookHub.Api.Models;

namespace RookHub.Api.Services.UserVideos;

/// <summary>Warteschlange der abgeschlossenen Uploads (nur Speicher; der Zustand steht in <c>meta.json</c>).</summary>
public sealed class UserVideoProcessingQueue
{
    private readonly Channel<(int UserId, string UploadId)> _channel = Channel.CreateUnbounded<(int, string)>();
    private readonly ConcurrentDictionary<string, byte> _active = new();

    public bool IsActive(string uploadId) => _active.ContainsKey(uploadId);

    public void Enqueue(int userId, string uploadId)
    {
        if (_active.TryAdd(uploadId, 0)) _channel.Writer.TryWrite((userId, uploadId));
    }

    public ValueTask<(int UserId, string UploadId)> DequeueAsync(CancellationToken ct) => _channel.Reader.ReadAsync(ct);

    public void Done(string uploadId) => _active.TryRemove(uploadId, out _);
}

/// <summary>
/// Fügt einen abgeschlossenen Upload zusammen: gibt es dieselbe Datei schon (Spur-Anfang passt), wird nur verknüpft;
/// sonst Spuren → mp4 (<see cref="IUserVideoMuxer"/>), Länge prüfen, Datei, Spur-Anfang und Untertitel nach
/// <c>files/&lt;quelle&gt;/</c>, Zeilen in <c>VideoFiles</c> + <c>UserVideos</c>, Upload-Spuren löschen. Fehler → <c>failed</c> mit Grund
/// (der Upload bleibt liegen; RepCheck kann ihn verwerfen und neu beginnen).
/// </summary>
public sealed class UserVideoFinalizer
{
    private readonly AppDbContext _db;
    private readonly UserVideoPaths _paths;
    private readonly IUserVideoMuxer _muxer;
    private readonly ILogger<UserVideoFinalizer> _logger;

    public UserVideoFinalizer(AppDbContext db, UserVideoPaths paths, IUserVideoMuxer muxer, ILogger<UserVideoFinalizer> logger)
    {
        _db = db;
        _paths = paths;
        _muxer = muxer;
        _logger = logger;
    }

    public async Task RunAsync(int userId, string uploadId, CancellationToken ct)
    {
        var dir = _paths.UploadDir(userId, uploadId);
        var gate = UserVideoUploadService.LockFor(uploadId);
        await gate.WaitAsync(ct);
        try
        {
            var meta = UserVideoUploadMeta.Load(dir);
            if (meta == null || meta.State != UserVideoUploadMeta.Processing) return;
            try
            {
                meta.VideoId = await FinalizeAsync(userId, meta, dir, ct);
                meta.State = UserVideoUploadMeta.Done;
                meta.Error = null;
                foreach (var t in meta.Tracks) TryDelete(UserVideoUploadMeta.TrackFile(dir, t));
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                throw;   // Herunterfahren: bleibt processing, der nächste Statusabruf reiht neu ein
            }
            catch (Exception e)
            {
                _logger.LogWarning(e, "Video-Upload {UploadId} (Konto {UserId}) gescheitert", uploadId, userId);
                meta.State = UserVideoUploadMeta.Failed;
                meta.Error = e is UserVideoRejectedException ? e.Message : "Zusammenfügen gescheitert: " + Short(e.Message);
            }
            meta.UpdatedAt = DateTime.UtcNow;
            meta.Save(dir);
        }
        finally
        {
            gate.Release();
        }
    }

    private async Task<int> FinalizeAsync(int userId, UserVideoUploadMeta meta, string dir, CancellationToken ct)
    {
        var req = meta.Request;
        var existing = await OwnLinkAsync(userId, req, ct);
        if (existing != null) return existing.Value;

        var track = UserVideoUploadMeta.TrackFile(dir, "video");

        // Dasselbe Video liegt schon da (gleicher Spur-Anfang bzw. fester Nachweis passt): nur verknüpfen, nicht muxen.
        var same = await FindSameAsync(req, track, ct);
        if (same != null) return await LinkAsync(userId, req, same.Value, ct);

        var sharedDir = _paths.SharedDir(req.Source!);
        Directory.CreateDirectory(sharedDir);
        var stem = Guid.NewGuid().ToString("N");
        var tmp = Path.Combine(dir, "out.mp4");
        var audio = meta.Tracks.Contains("audio") ? UserVideoUploadMeta.TrackFile(dir, "audio") : null;
        var result = await _muxer.MuxAsync(track, audio, tmp, ct);
        if (!UserVideoLimits.DurationMatches(result.DurationSec, req.DurationSec))
        {
            TryDelete(tmp);
            throw new UserVideoRejectedException(
                FormattableString.Invariant($"Länge passt nicht: {result.DurationSec:0.#} s statt {req.DurationSec:0.#} s — Video unvollständig?"));
        }

        var final = Path.Combine(sharedDir, stem + ".mp4");
        File.Move(tmp, final);
        var headBytes = await UserVideoFileStore.SaveHeadAsync(track, Path.Combine(sharedDir, stem + UserVideoFileStore.HeadExtension), ct);
        string? transcript = null;
        foreach (var lang in meta.Subtitles)
        {
            var src = UserVideoUploadMeta.SubtitleFile(dir, lang);
            if (!File.Exists(src)) continue;
            File.Copy(src, Path.Combine(sharedDir, stem + "." + lang + ".vtt"), overwrite: true);
            transcript ??= UserVideoVtt.ToText(await File.ReadAllTextAsync(src, ct));
        }

        // Fester Nachweis nur von Admins (Import-Werkzeug); sonst zählt allein der gespeicherte Spur-Anfang.
        var fixedProof = req.FirstSegmentSha256 != null && req.FirstSegmentBytes > 0
            && await _db.AppUsers.AnyAsync(u => u.Id == userId && u.IsAdmin, ct);
        var file = new VideoFile
        {
            Source = req.Source!,
            VimeoId = req.VimeoId!,
            FileName = Path.GetRelativePath(_paths.RequireRoot(), final),
            DurationSec = Math.Round(result.DurationSec, 1),
            Height = result.Height ?? req.Height,
            SizeBytes = new FileInfo(final).Length,
            SubtitleLangs = meta.Subtitles.Count > 0 ? string.Join(',', meta.Subtitles) : null,
            Transcript = string.IsNullOrWhiteSpace(transcript) ? null : transcript,
            HeadBytes = headBytes > 0 ? headBytes : null,
            ProofSha256 = fixedProof ? req.FirstSegmentSha256 : null,
            ProofBytes = fixedProof ? req.FirstSegmentBytes : null,
            CreatedAt = DateTime.UtcNow,
        };
        var row = NewLink(userId, req, 0);
        row.File = file;
        _db.UserVideos.Add(row);
        try
        {
            await _db.SaveChangesAsync(ct);
        }
        catch (DbUpdateException)
        {
            // Gleichzeitig schon verknüpft (eindeutiger Index): die vorhandene Zeile gilt, unsere Dateien weg.
            _db.ChangeTracker.Clear();
            DeleteFiles(sharedDir, stem);
            return await OwnLinkAsync(userId, req, ct) ?? throw new InvalidOperationException("Video konnte nicht gespeichert werden.");
        }
        _logger.LogInformation("Video {VideoId} fertig: Konto {UserId}, Datei {FileId}, {Source} {VimeoId}, {Seconds:0} s, {Mb:0.0} MB",
            row.Id, userId, file.Id, file.Source, file.VimeoId, file.DurationSec, file.SizeBytes / 1e6);
        return row.Id;
    }

    private Task<int?> OwnLinkAsync(int userId, UserVideoUploadCreateDto req, CancellationToken ct) =>
        _db.UserVideos.Where(v => v.UserId == userId && v.Source == req.Source && v.VimeoId == req.VimeoId)
            .Select(v => (int?)v.Id).FirstOrDefaultAsync(ct);

    /// <summary>Eine vorhandene Datei derselben Quelle + Vimeo-Kennung mit gleichem Spur-Anfang (und passender Länge)?</summary>
    private async Task<int?> FindSameAsync(UserVideoUploadCreateDto req, string track, CancellationToken ct)
    {
        var candidates = await _db.VideoFiles.AsNoTracking()
            .Where(f => f.Source == req.Source && f.VimeoId == req.VimeoId && (f.HeadBytes > 0 || f.ProofSha256 != null))
            .ToListAsync(ct);
        if (candidates.Count == 0 || !File.Exists(track)) return null;
        var trackLen = new FileInfo(track).Length;
        foreach (var c in candidates)
        {
            if (req.DurationSec is > 0 && !UserVideoLimits.DurationMatches(c.DurationSec, req.DurationSec)) continue;
            // Gespeicherter Anfang: der kürzere von beiden muss ganz übereinstimmen.
            var n = Math.Min(c.HeadBytes ?? 0, trackLen);
            if (n > 0 && (n == c.HeadBytes || n == trackLen)
                && await UserVideoFileStore.HashPrefixAsync(track, n, ct) is { } h
                && await UserVideoFileStore.ProofMatchesAsync(_paths, c, h, n, ct))
                return c.Id;
            if (c.ProofSha256 != null && c.ProofBytes is > 0 and var pb && pb <= trackLen
                && await UserVideoFileStore.HashPrefixAsync(track, pb, ct) == c.ProofSha256)
                return c.Id;
        }
        return null;
    }

    private async Task<int> LinkAsync(int userId, UserVideoUploadCreateDto req, int fileId, CancellationToken ct)
    {
        var row = NewLink(userId, req, fileId);
        _db.UserVideos.Add(row);
        try
        {
            await _db.SaveChangesAsync(ct);
        }
        catch (DbUpdateException)
        {
            _db.ChangeTracker.Clear();
            return await OwnLinkAsync(userId, req, ct) ?? throw new InvalidOperationException("Video konnte nicht verknüpft werden.");
        }
        _logger.LogInformation("Video {VideoId}: Upload von Konto {UserId} gleicht Datei {FileId} — nur verknüpft ({Source} {VimeoId})",
            row.Id, userId, fileId, req.Source, req.VimeoId);
        return row.Id;
    }

    /// <summary>Verknüpfung eines Kontos mit einer Datei, mit seinen eigenen Kurs-/Lektionsangaben und Sprungmarken.</summary>
    internal static UserVideo NewLink(int userId, UserVideoUploadCreateDto req, int fileId) => new()
    {
        UserId = userId,
        VideoFileId = fileId,
        Source = req.Source!,
        VimeoId = req.VimeoId!,
        Title = req.Title ?? ("Vimeo " + req.VimeoId),
        CourseId = req.CourseId,
        CourseTitle = req.CourseTitle,
        ChapterId = req.ChapterId,
        ChapterTitle = req.ChapterTitle,
        ChapterNo = req.ChapterNo,
        LessonId = req.LessonId,
        LessonTitle = req.LessonTitle,
        LessonNo = req.LessonNo,
        MarkersJson = req.Markers is { Count: > 0 } ? JsonSerializer.Serialize(req.Markers, new JsonSerializerOptions(JsonSerializerDefaults.Web)) : null,
        CreatedAt = DateTime.UtcNow,
    };

    internal static void DeleteFiles(string userDir, string stem)
    {
        if (!Directory.Exists(userDir)) return;
        foreach (var f in Directory.EnumerateFiles(userDir, stem + ".*")) TryDelete(f);
    }

    private static void TryDelete(string path)
    {
        try { if (File.Exists(path)) File.Delete(path); }
        catch (IOException) { /* egal */ }
        catch (UnauthorizedAccessException) { /* egal */ }
    }

    private static string Short(string s) => s.Length > 300 ? s[..300] : s;
}

/// <summary>Fachliche Ablehnung beim Zusammenfügen (Text geht wörtlich an RepCheck).</summary>
public sealed class UserVideoRejectedException(string message) : Exception(message);

/// <summary>Arbeitet die Warteschlange ab — ein Video zur Zeit (ffmpeg -c copy ist I/O-gebunden).</summary>
public sealed class UserVideoProcessingWorker : BackgroundService
{
    private readonly UserVideoProcessingQueue _queue;
    private readonly IServiceScopeFactory _scopes;
    private readonly ILogger<UserVideoProcessingWorker> _logger;

    public UserVideoProcessingWorker(UserVideoProcessingQueue queue, IServiceScopeFactory scopes, ILogger<UserVideoProcessingWorker> logger)
    {
        _queue = queue;
        _scopes = scopes;
        _logger = logger;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        _ = Task.Run(() => SweepLoopAsync(stoppingToken), stoppingToken);
        while (!stoppingToken.IsCancellationRequested)
        {
            (int UserId, string UploadId) job;
            try
            {
                job = await _queue.DequeueAsync(stoppingToken);
            }
            catch (OperationCanceledException)
            {
                return;
            }
            try
            {
                using var scope = _scopes.CreateScope();
                await scope.ServiceProvider.GetRequiredService<UserVideoFinalizer>().RunAsync(job.UserId, job.UploadId, stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                return;
            }
            catch (Exception e)
            {
                _logger.LogError(e, "Video-Verarbeitung {UploadId} abgebrochen", job.UploadId);
            }
            finally
            {
                _queue.Done(job.UploadId);
            }
        }
    }

    /// <summary>Beim Start (nach 2 min) und dann täglich: Dateien ohne Zeile wegräumen (gelöschte Konten).</summary>
    private async Task SweepLoopAsync(CancellationToken ct)
    {
        try
        {
            await Task.Delay(TimeSpan.FromMinutes(2), ct);
            while (!ct.IsCancellationRequested)
            {
                try
                {
                    using var scope = _scopes.CreateScope();
                    var removed = await UserVideoOrphanSweep.RunAsync(scope.ServiceProvider.GetRequiredService<AppDbContext>(),
                        scope.ServiceProvider.GetRequiredService<UserVideoPaths>(), DateTime.UtcNow, ct);
                    if (removed > 0) _logger.LogInformation("Video-Archiv: {Count} verwaiste Dateien/Ordner entfernt", removed);
                }
                catch (Exception e) when (e is not OperationCanceledException)
                {
                    _logger.LogWarning(e, "Video-Archiv: Aufräumen gescheitert");
                }
                await Task.Delay(TimeSpan.FromDays(1), ct);
            }
        }
        catch (OperationCanceledException) { /* Herunterfahren */ }
    }
}

/// <summary>
/// Räumt ab: gemeinsame Dateien, an denen keine Verknüpfung mehr hängt (gelöschte Konten, Wettläufe beim Löschen), Dateien
/// ohne Zeile in den Konto-Ordnern (Altbestand) und unter <c>files/&lt;quelle&gt;/</c>, Upload-Ordner gelöschter Konten.
/// Alles erst ab einer Stunde Alter (ein laufender Abschluss legt die Datei vor der Zeile an).
/// </summary>
public static class UserVideoOrphanSweep
{
    public static async Task<int> RunAsync(AppDbContext db, UserVideoPaths paths, DateTime nowUtc, CancellationToken ct)
    {
        var root = paths.Root;
        if (root == null || !Directory.Exists(root)) return 0;
        var cutoff = nowUtc.AddHours(-1);
        var removed = 0;

        var unlinked = await db.VideoFiles.Where(f => f.CreatedAt < cutoff && !db.UserVideos.Any(v => v.VideoFileId == f.Id))
            .Select(f => f.Id).ToListAsync(ct);
        foreach (var id in unlinked)
        {
            await UserVideoFileStore.ReleaseAsync(db, paths, id, ct);
            removed++;
        }

        var files = (await db.VideoFiles.Select(f => f.FileName).ToListAsync(ct))
            .Select(f => Path.GetFileNameWithoutExtension(f)).ToHashSet(StringComparer.Ordinal);
        var liveUsers = (await db.AppUsers.Where(u => u.DeletedAt == null).Select(u => u.Id).ToListAsync(ct)).ToHashSet();

        var fileDirs = Directory.EnumerateDirectories(root).Where(d => int.TryParse(Path.GetFileName(d), out _)).ToList();
        var shared = Path.Combine(root, UserVideoPaths.SharedFolder);
        if (Directory.Exists(shared)) fileDirs.AddRange(Directory.EnumerateDirectories(shared));
        foreach (var dir in fileDirs)
        {
            foreach (var f in Directory.EnumerateFiles(dir))
            {
                var stem = Path.GetFileName(f).Split('.')[0];
                if (files.Contains(stem) || File.GetLastWriteTimeUtc(f) > cutoff) continue;
                try { File.Delete(f); removed++; } catch (IOException) { } catch (UnauthorizedAccessException) { }
            }
        }
        var uploads = Path.Combine(root, "uploads");
        if (Directory.Exists(uploads))
        {
            foreach (var dir in Directory.EnumerateDirectories(uploads))
            {
                if (!int.TryParse(Path.GetFileName(dir), out var uid) || liveUsers.Contains(uid)) continue;
                if (Directory.GetLastWriteTimeUtc(dir) > cutoff) continue;
                UserVideoUploadService.TryDeleteDir(dir);
                removed++;
            }
        }
        return removed;
    }
}
