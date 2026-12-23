using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Chessable;
using RookHub.Api.DTOs.UserVideos;
using RookHub.Api.Models;
using RookHub.Api.Services.Chessable;

namespace RookHub.Api.Services.UserVideos;

/// <summary>
/// Einmaliger Fülllauf der gemeinsamen Kursvideo-Ablage (1.196.0): geht alle Kurse im Kurs-Cache von piratechess und alle gespeicherten
/// Video-Listen durch, EIN Kurs je Takt. Nur lesend am Cache, nie ein Chessable-Abruf. Der Stand liegt in <c>SystemSettings</c>
/// (<see cref="SettingKey"/>): nach einem Neustart der API geht ein laufender Lauf von selbst weiter. Wiederholen zählt nichts doppelt
/// (Regeln in <see cref="CourseVideoNumberStore"/>). Stand und Logs enthalten nie Kennungen oder Konten.
/// </summary>
public sealed class CourseVideoBackfill(IServiceScopeFactory scopes, ILogger<CourseVideoBackfill> logger)
{
    public const string SettingKey = "CourseVideos.Backfill";
    internal const int MaxFailedCourses = 20;

    /// <summary>So viele Kurse in Folge nicht abrufbar → der Cache ist gestört: anhalten und später dort weitermachen.</summary>
    internal const int MaxFailuresInARow = 5;

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping,   // Platz: SystemSettings.Value fasst 2000 Zeichen
    };

    private sealed record Saved(CourseVideoBackfillDto Status, string? Cursor);

    private readonly SemaphoreSlim _gate = new(1, 1);
    private Saved? _state;                 // null = noch nicht aus der Datenbank gelesen
    private List<string>? _courses;        // Arbeitsliste des laufenden Laufs, sortiert
    private Saved? _beforeFailures;
    private int _failuresInARow;

    public async Task<CourseVideoBackfillDto> StatusAsync(CancellationToken ct) => (await StateAsync(ct)).Status;

    /// <summary>
    /// Starten; <c>null</c> = es läuft schon einer. Ein angehaltener Lauf derselben Art wird fortgesetzt, außer mit <paramref name="restart"/>.
    /// </summary>
    public async Task<CourseVideoBackfillDto?> StartAsync(bool dryRun, bool restart, CancellationToken ct)
    {
        await _gate.WaitAsync(ct);
        try
        {
            var old = await LoadAsync(ct);
            if (old.Status.State == "running") return null;
            var now = DateTime.UtcNow;
            var next = !restart && old.Status.State == "stopped" && old.Status.DryRun == dryRun
                ? old with { Status = old.Status with { State = "running", StopReason = null, UpdatedAt = now } }
                : new Saved(new CourseVideoBackfillDto { State = "running", DryRun = dryRun, StartedAt = now, UpdatedAt = now }, null);
            (_courses, _beforeFailures, _failuresInARow) = (null, null, 0);
            await SaveAsync(next, ct);
            return next.Status;
        }
        finally { _gate.Release(); }
    }

    /// <summary>Laufenden Lauf anhalten (wartet auf den gerade bearbeiteten Kurs); sonst ohne Wirkung.</summary>
    public async Task<CourseVideoBackfillDto> StopAsync(CancellationToken ct)
    {
        await _gate.WaitAsync(ct);
        try
        {
            var s = await LoadAsync(ct);
            if (s.Status.State == "running") await SaveAsync(Stopped(s, "cancelled"), ct);
            return _state!.Status;
        }
        finally { _gate.Release(); }
    }

    /// <summary>Ein Takt: höchstens ein Kurs. Ohne laufenden Lauf kostet er keine Datenbankabfrage.</summary>
    internal async Task StepAsync(CancellationToken ct)
    {
        if (_state is { Status.State: not "running" }) return;
        await _gate.WaitAsync(ct);
        try
        {
            var s = await LoadAsync(ct);
            if (s.Status.State != "running") return;
            using var scope = scopes.CreateScope();
            var sp = scope.ServiceProvider;

            if (_courses is null)
            {
                try { _courses = await ListAsync(sp, ct); }
                catch (Exception ex) when (!ct.IsCancellationRequested && ex is HttpRequestException or OperationCanceledException or JsonException)
                {
                    logger.LogWarning("Kursvideo-Fülllauf: Kurs-Cache nicht erreichbar ({Error}), Lauf angehalten.", ex.GetType().Name);
                    await SaveAsync(Stopped(s, "cache_unreachable"), ct);
                    return;
                }
            }
            var key = _courses.FirstOrDefault(c => s.Cursor is null || string.CompareOrdinal(c, s.Cursor) > 0);
            if (key is null)
            {
                var now = DateTime.UtcNow;
                await SaveAsync(s with { Status = s.Status with { State = "done", Total = _courses.Count, UpdatedAt = now, FinishedAt = now } }, ct);
                logger.LogInformation("Kursvideo-Fülllauf fertig (Probe: {DryRun}): {Checked} Kurse geprüft, {WithVideos} mit Videos, {Errors} Fehler.",
                    s.Status.DryRun, s.Status.Checked, s.Status.WithVideos, s.Status.Errors);
                _courses = null;
                return;
            }
            await SaveAsync(await CourseAsync(sp, s, key, ct), ct);
        }
        finally { _gate.Release(); }
    }

    /// <summary>Schlüssel <c>quelle|kurs</c>, ordinal sortiert: danach wird nach einem Neustart weitergemacht.</summary>
    private static async Task<List<string>> ListAsync(IServiceProvider sp, CancellationToken ct)
    {
        var keys = (await sp.GetRequiredService<ChessableProxyService>().ListCachedCoursesAsync(ct)).Select(b => UserVideoSources.Chessable + "|" + b)
            .Concat((await sp.GetRequiredService<UserCourseVideoListService>().StoredCoursesAsync(ct)).Select(c => c.Source + "|" + c.CourseId))
            .Distinct(StringComparer.Ordinal).ToList();
        keys.Sort(StringComparer.Ordinal);
        return keys;
    }

    private async Task<Saved> CourseAsync(IServiceProvider sp, Saved s, string key, CancellationToken ct)
    {
        var (source, courseId) = (key[..key.IndexOf('|')], key[(key.IndexOf('|') + 1)..]);
        var st = s.Status with { Total = _courses!.Count, Checked = s.Status.Checked + 1, UpdatedAt = DateTime.UtcNow };
        try
        {
            ChessableCourseVideosDto? index = null;
            var fromCache = source == UserVideoSources.Chessable && ChessableProxyService.IsCourseBid(courseId);
            if (fromCache) index = await sp.GetRequiredService<ChessableProxyService>().ReadCourseVideosAsync(courseId, ct);

            var store = sp.GetRequiredService<CourseVideoNumberStore>();
            await sp.GetRequiredService<UserCourseVideoListService>().ShareStoredAsync(source, courseId, !st.DryRun, ct);
            if (index is not null) await store.BackfillCacheAsync(courseId, index, !st.DryRun, ct);
            var n = await store.CountSlotsAsync(source, courseId, ct);

            (_beforeFailures, _failuresInARow) = (null, 0);
            return new Saved(st with
            {
                WithVideos = st.WithVideos + (n.Slots > 0 ? 1 : 0),
                Unreadable = st.Unreadable + (fromCache && index is null ? 1 : 0),
                Slots = st.Slots + n.Slots, Full = st.Full + n.Full, Preview = st.Preview + n.Preview, Unresolved = st.Unresolved + n.Open,
            }, key);
        }
        catch (HttpRequestException ex) when (ex.StatusCode == System.Net.HttpStatusCode.NotFound)
        {
            logger.LogWarning("Kursvideo-Fülllauf: piratechess kennt den Endpunkt für Video-Angaben nicht (zu alte Fassung), Lauf angehalten.");
            return Stopped(s, "cache_outdated");
        }
        catch (Exception ex) when (!ct.IsCancellationRequested)
        {
            // Nur die Fehlerart: der Text einer Ausnahme könnte Inhalte tragen.
            logger.LogWarning("Kursvideo-Fülllauf: Kurs {CourseId} nicht verarbeitet ({Error}).", courseId, ex.GetType().Name);
            _beforeFailures ??= s;
            if (++_failuresInARow >= MaxFailuresInARow)
            {
                var back = _beforeFailures;
                (_beforeFailures, _failuresInARow) = (null, 0);
                return Stopped(back, "cache_unreachable");
            }
            return new Saved(st with
            {
                Errors = st.Errors + 1,
                FailedCourses = st.FailedCourses.Count < MaxFailedCourses ? [.. st.FailedCourses, courseId.Length > 40 ? courseId[..40] : courseId] : st.FailedCourses,
            }, key);
        }
    }

    private static Saved Stopped(Saved s, string reason)
        => s with { Status = s.Status with { State = "stopped", StopReason = reason, UpdatedAt = DateTime.UtcNow } };

    private async Task<Saved> StateAsync(CancellationToken ct)
    {
        if (_state is { } known) return known;   // der Stand ist auch während eines langen Kurses sofort lesbar
        await _gate.WaitAsync(ct);
        try { return await LoadAsync(ct); }
        finally { _gate.Release(); }
    }

    private async Task<Saved> LoadAsync(CancellationToken ct)
    {
        if (_state is not null) return _state;
        using var scope = scopes.CreateScope();
        var value = await scope.ServiceProvider.GetRequiredService<AppDbContext>().SystemSettings.AsNoTracking()
            .Where(x => x.Key == SettingKey).Select(x => x.Value).FirstOrDefaultAsync(ct);
        return _state = value is null ? new Saved(new CourseVideoBackfillDto(), null) : JsonSerializer.Deserialize<Saved>(value, Json)!;
    }

    private async Task SaveAsync(Saved s, CancellationToken ct)
    {
        using var scope = scopes.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var row = await db.SystemSettings.FirstOrDefaultAsync(x => x.Key == SettingKey, ct);
        if (row is null) db.SystemSettings.Add(row = new SystemSetting { Key = SettingKey });
        (row.Value, row.UpdatedAt) = (JsonSerializer.Serialize(s, Json), DateTime.UtcNow);
        await db.SaveChangesAsync(ct);
        _state = s;
    }
}

/// <summary>Treibt <see cref="CourseVideoBackfill"/>: 2 s Pause zwischen zwei Kursen; hält beim Schalter „Hintergrundjobs pausieren“ an.</summary>
public sealed class CourseVideoBackfillWorker(IServiceScopeFactory scopeFactory, CourseVideoBackfill backfill, ILogger<CourseVideoBackfillWorker> logger)
    : PeriodicWorker(scopeFactory, logger)
{
    protected override WorkerSchedule Schedule => WorkerSchedule.Every(TimeSpan.FromSeconds(2));
    protected override WorkerStart Start => new(TimeSpan.FromSeconds(30));
    protected override void LogFailure(Exception ex) => Logger.LogError("Kursvideo-Fülllauf: Takt fehlgeschlagen ({Error})", ex.GetType().Name);
    protected override Task StepAsync(IServiceProvider services, CancellationToken ct) => backfill.StepAsync(ct);
}
