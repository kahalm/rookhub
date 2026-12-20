using System.Collections.Concurrent;
using System.Text.Json;
using System.Threading.Channels;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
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
/// Fügt einen abgeschlossenen Upload zusammen: Spuren → mp4 (<see cref="IUserVideoMuxer"/>), Länge prüfen, Datei und
/// Untertitel in den Ordner des Kontos, Zeile in <c>UserVideos</c>, Upload-Spuren löschen. Fehler → <c>failed</c> mit Grund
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
        var existing = await _db.UserVideos.Where(v => v.UserId == userId && v.Source == req.Source && v.VimeoId == req.VimeoId)
            .Select(v => (int?)v.Id).FirstOrDefaultAsync(ct);
        if (existing != null) return existing.Value;

        var userDir = _paths.UserVideoDir(userId);
        Directory.CreateDirectory(userDir);
        var stem = Guid.NewGuid().ToString("N");
        var tmp = Path.Combine(dir, "out.mp4");
        var audio = meta.Tracks.Contains("audio") ? UserVideoUploadMeta.TrackFile(dir, "audio") : null;
        var result = await _muxer.MuxAsync(UserVideoUploadMeta.TrackFile(dir, "video"), audio, tmp, ct);
        if (!UserVideoLimits.DurationMatches(result.DurationSec, req.DurationSec))
        {
            TryDelete(tmp);
            throw new UserVideoRejectedException(
                FormattableString.Invariant($"Länge passt nicht: {result.DurationSec:0.#} s statt {req.DurationSec:0.#} s — Video unvollständig?"));
        }

        var final = Path.Combine(userDir, stem + ".mp4");
        File.Move(tmp, final);
        string? transcript = null;
        foreach (var lang in meta.Subtitles)
        {
            var src = UserVideoUploadMeta.SubtitleFile(dir, lang);
            if (!File.Exists(src)) continue;
            File.Copy(src, Path.Combine(userDir, stem + "." + lang + ".vtt"), overwrite: true);
            transcript ??= UserVideoVtt.ToText(await File.ReadAllTextAsync(src, ct));
        }

        var row = new UserVideo
        {
            UserId = userId,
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
            DurationSec = Math.Round(result.DurationSec, 1),
            Height = result.Height ?? req.Height,
            SizeBytes = new FileInfo(final).Length,
            FileName = Path.GetRelativePath(_paths.RequireRoot(), final),
            SubtitleLangs = meta.Subtitles.Count > 0 ? string.Join(',', meta.Subtitles) : null,
            Transcript = string.IsNullOrWhiteSpace(transcript) ? null : transcript,
            MarkersJson = req.Markers is { Count: > 0 } ? JsonSerializer.Serialize(req.Markers, new JsonSerializerOptions(JsonSerializerDefaults.Web)) : null,
            CreatedAt = DateTime.UtcNow,
        };
        _db.UserVideos.Add(row);
        try
        {
            await _db.SaveChangesAsync(ct);
        }
        catch (DbUpdateException)
        {
            // Gleichzeitig schon angelegt (eindeutiger Index): die vorhandene Zeile gilt, unsere Dateien weg.
            _db.ChangeTracker.Clear();
            DeleteFiles(userDir, stem);
            var id = await _db.UserVideos.Where(v => v.UserId == userId && v.Source == req.Source && v.VimeoId == req.VimeoId)
                .Select(v => (int?)v.Id).FirstOrDefaultAsync(ct);
            return id ?? throw new InvalidOperationException("Video konnte nicht gespeichert werden.");
        }
        _logger.LogInformation("Video {VideoId} fertig: Konto {UserId}, {Source} {VimeoId}, {Seconds:0} s, {Mb:0.0} MB",
            row.Id, userId, row.Source, row.VimeoId, row.DurationSec, row.SizeBytes / 1e6);
        return row.Id;
    }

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
/// Räumt Dateien ohne Zeile weg: Video-Ordner von Konten, die keine Videos (mehr) haben bzw. gelöscht sind, einzelne
/// Dateien ohne Zeile, Upload-Ordner gelöschter Konten. Alles erst ab einer Stunde Alter (ein laufender Abschluss legt die
/// Datei vor der Zeile an).
/// </summary>
public static class UserVideoOrphanSweep
{
    public static async Task<int> RunAsync(AppDbContext db, UserVideoPaths paths, DateTime nowUtc, CancellationToken ct)
    {
        var root = paths.Root;
        if (root == null || !Directory.Exists(root)) return 0;
        var cutoff = nowUtc.AddHours(-1);
        var removed = 0;
        var files = (await db.UserVideos.Select(v => v.FileName).ToListAsync(ct))
            .Select(f => Path.GetFileNameWithoutExtension(f)).ToHashSet(StringComparer.Ordinal);
        var liveUsers = (await db.AppUsers.Where(u => u.DeletedAt == null).Select(u => u.Id).ToListAsync(ct)).ToHashSet();

        foreach (var dir in Directory.EnumerateDirectories(root))
        {
            if (!int.TryParse(Path.GetFileName(dir), out _)) continue;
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
