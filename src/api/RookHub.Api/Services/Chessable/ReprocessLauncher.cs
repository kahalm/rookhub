using System.Collections.Concurrent;

namespace RookHub.Api.Services.Chessable;

/// <summary>
/// Stößt das Neu-Aufbereiten von Kursen/Repertoires (<see cref="ImportReprocessService"/>) im
/// HINTERGRUND an und kehrt sofort zurück. Nötig, weil ein Massen-Reprocess (viele Chessable-Kurse:
/// Batch-Cache-Abruf + Dedup/Enqueue je Kurs) länger als das HTTP-Request-/Proxy-Timeout (~60 s)
/// laufen kann — der synchrone Endpoint lief dann in ein „operation was canceled"-500 (Kunde/Proxy
/// bricht ab), obwohl die Arbeit selbst korrekt weiterlief. Die eigentliche Arbeit ist idempotent
/// (lokal in-place per LineId; Chessable-Re-Fetch als persistierte Import-Jobs), darf also gefahrlos
/// entkoppelt vom Request laufen.
/// <para>Eigener DI-Scope pro Lauf (frischer <see cref="Data.AppDbContext"/>), da der Request-Scope
/// nach der 202-Antwort entsorgt wird.</para>
/// </summary>
public interface IReprocessLauncher
{
    void LaunchCourses(int userId, bool isAdmin, bool localOnly);
    void LaunchRepertoires(int userId, bool isAdmin, bool localOnly);

    /// <summary>Der laufende Lauf des Nutzers in dieser Sektion (<see cref="ReprocessLauncher.Courses"/> /
    /// <see cref="ReprocessLauncher.Repertoires"/>), sonst null. Ein zweiter Launch während eines Laufs startet NICHTS.</summary>
    ReprocessRun? CurrentRun(string section, int userId);
}

public class ReprocessLauncher : IReprocessLauncher
{
    public const string Courses = "courses";
    public const string Repertoires = "repertoires";

    private readonly IServiceScopeFactory _scopeFactory;
    private readonly ILogger<ReprocessLauncher> _logger;
    /// <summary>Laufende Läufe je (Sektion, Nutzer) — nur im Speicher; ein Neustart beendet die Läufe ohnehin.</summary>
    private readonly ConcurrentDictionary<(string Section, int UserId), ReprocessRun> _runs = new();

    public ReprocessLauncher(IServiceScopeFactory scopeFactory, ILogger<ReprocessLauncher> logger)
    {
        _scopeFactory = scopeFactory;
        _logger = logger;
    }

    public void LaunchCourses(int userId, bool isAdmin, bool localOnly) =>
        Run(Courses, userId, (svc, run, ct) => svc.ReprocessCoursesAsync(userId, isAdmin, localOnly, ct, run));

    public void LaunchRepertoires(int userId, bool isAdmin, bool localOnly) =>
        Run(Repertoires, userId, (svc, run, ct) => svc.ReprocessRepertoiresAsync(userId, isAdmin, localOnly, ct, run));

    public ReprocessRun? CurrentRun(string section, int userId) =>
        _runs.TryGetValue((section, userId), out var run) ? run : null;

    private void Run(string section, int userId, Func<ImportReprocessService, ReprocessRun, CancellationToken, Task> work)
    {
        // Je Nutzer und Sektion höchstens EIN Lauf: ein zweiter Klick (oder ein zweiter Tab) ginge sonst dieselben
        // veralteten Datensätze parallel durch. Eingetragen VOR dem Task.Run, damit der Status gleich nach der
        // 202-Antwort „läuft" meldet.
        var run = new ReprocessRun();
        if (!_runs.TryAdd((section, userId), run)) return;
        // Fire-and-forget mit eigenem Scope; kein Request-Token (CancellationToken.None), damit
        // Wegnavigieren/Timeout die Aufbereitung nicht abbricht. Fehler nur loggen (unbeobachtete
        // Task-Exceptions dürfen den Prozess nicht crashen).
        _ = Task.Run(async () =>
        {
            try
            {
                using var scope = _scopeFactory.CreateScope();
                var svc = scope.ServiceProvider.GetRequiredService<ImportReprocessService>();
                await work(svc, run, CancellationToken.None);
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Hintergrund-Reprocess ({Section}) für User {UserId} fehlgeschlagen", section, userId);
            }
            finally
            {
                _runs.TryRemove(new KeyValuePair<(string, int), ReprocessRun>((section, userId), run));
            }
        });
    }
}
