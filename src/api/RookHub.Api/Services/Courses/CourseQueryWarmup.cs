using System.Diagnostics;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Services.Ebooks;

namespace RookHub.Api.Services.Courses;

/// <summary>
/// Wärmt nach dem Start die Abfragen vor, die beim Öffnen eines Kurses laufen (<c>/next</c>, <c>/puzzles</c>,
/// <c>/ebook-refs</c>, <c>/link</c>, <c>/translations</c>, Kapitel, ✓/✗-Stand).
///
/// <para><b>Warum</b> (1.088.1, „warum lädt /courses/253/chapter/9/sequential so lang?"): EF Core übersetzt jede
/// Abfrageform beim ERSTEN Aufruf im Prozess (LINQ → SQL + Materialisierer kompilieren) und hält sie danach im Cache. Der
/// Solver-Weg <c>/next</c> besteht aus gut einem Dutzend solcher Formen mit NOT-EXISTS-Unterabfragen. Auf Prod kostete der
/// erste Kursaufruf nach einem Neustart (Deploy 09:07 UTC, Klick 09:33) so <c>/next</c> 5,4 s, <c>/puzzles</c> 2,2 s und
/// <c>/ebook-refs</c> 2,1 s, der zweite <c>/next</c> 0,48 s — die SQL selbst braucht auf der Prod-DB je unter 10 ms. Auf
/// einem ausgelasteten Rechner (Last 45–58 auf 16 Kernen) wiegt das Übersetzen mehrfach. Der Cache hängt an der FORM,
/// nicht an den Werten: ein Lauf mit einem beliebigen Buch und der Nutzer-Id 0 (gibt es nicht) wärmt jeden Kurs vor
/// (Dev: kalter Kursaufruf 1,2–1,5 s → 0,19 s).</para>
///
/// <para>Nur lesend: die Schreibteile (LastMode-Upsert) laufen NICHT mit, Nutzer 0 hat keinen Fortschritt. Fehler werden
/// nur geloggt — ein Hintergrunddienst, der wirft, beendet den ganzen Host (<see cref="Startup.BackgroundServicesSetup"/>).
/// Schalter <c>CourseWarmup:Enabled</c> (Vorgabe an), Wartezeit nach dem Start <c>CourseWarmup:DelaySeconds</c> (Vorgabe 20).</para>
/// </summary>
public sealed class CourseQueryWarmup(IServiceScopeFactory scopeFactory, IConfiguration config, ILogger<CourseQueryWarmup> logger)
    : BackgroundService
{
    /// <summary>Kein echtes Konto — die Abfragen finden für ihn keine Zeilen, übersetzt werden sie trotzdem.</summary>
    internal const int NobodyUserId = 0;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!config.GetValue("CourseWarmup:Enabled", true)) return;
        try
        {
            await Task.Delay(TimeSpan.FromSeconds(Math.Max(0, config.GetValue("CourseWarmup:DelaySeconds", 20))), stoppingToken);
            var sw = Stopwatch.StartNew();
            var (bookId, steps) = await RunAsync(scopeFactory, logger, stoppingToken);
            if (bookId is not null)
                logger.LogInformation("Kurs-Abfragen vorgewärmt: {Steps} Schritte mit Buch {BookId} in {Ms} ms",
                    steps, bookId, sw.ElapsedMilliseconds);
        }
        catch (OperationCanceledException)
        {
            // Herunterfahren während des Wartens/Laufs.
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Kurs-Abfragen vorwärmen fehlgeschlagen");
        }
    }

    /// <summary>Führt jeden Schritt in einem eigenen Scope aus (ein fehlgeschlagener vergiftet den nächsten DbContext
    /// nicht). → (Beispielbuch oder <c>null</c> ohne Kurse, Zahl der gelungenen Schritte).</summary>
    internal static async Task<(int? BookId, int Steps)> RunAsync(IServiceScopeFactory scopeFactory, ILogger logger,
        CancellationToken ct)
    {
        int? bookId;
        using (var scope = scopeFactory.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            // Irgendein Kurs mit Quiz-Linien, kein Kalkulationsbuch (das hat einen eigenen Weg ohne /next).
            bookId = await db.BookPuzzles
                .Where(bp => bp.BookId != null && !bp.IsInfoOnly && !bp.Book!.IsCalculation)
                .OrderBy(bp => bp.Id)
                .Select(bp => bp.BookId)
                .FirstOrDefaultAsync(ct);
        }
        if (bookId is not int book) return (null, 0);

        const int u = NobodyUserId;
        var steps = 0;
        int? firstLine = null;
        async Task Step(string name, Func<IServiceProvider, Task> run)
        {
            ct.ThrowIfCancellationRequested();
            using var scope = scopeFactory.CreateScope();
            try
            {
                await run(scope.ServiceProvider);
                steps++;
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                logger.LogDebug(ex, "Kurs-Vorwärmen: Schritt {Step} fehlgeschlagen", name);
            }
        }

        // Zugriffsprüfung als Nicht-Admin (die große ODER-Abfrage über Gruppen/Freigaben) — Nutzer 0 darf nichts.
        await Step("access", sp => sp.GetRequiredService<CourseService>().CanAccessAsync(u, book, false));
        // /next: sequenziell im Kapitel, buchweit, mit „Weiter"-Cursor; zufällig mit und ohne Ausschluss.
        await Step("next-seq-chapter", async sp =>
        {
            var next = await sp.GetRequiredService<CourseService>().PickNextForWarmupAsync(u, book, "sequential", null, null, 0);
            firstLine = next.Puzzle?.Id;
            await sp.GetRequiredService<CourseCommentLocalizer>().ApplyAsync(next.Puzzle, "de", ct);
        });
        await Step("next-seq-book", sp => sp.GetRequiredService<CourseService>().PickNextForWarmupAsync(u, book, "sequential", null, null, null));
        await Step("next-seq-after", sp => sp.GetRequiredService<CourseService>().PickNextForWarmupAsync(u, book, "sequential", firstLine ?? 0, null, 0));
        await Step("next-random", sp => sp.GetRequiredService<CourseService>().PickNextForWarmupAsync(u, book, "random", null, firstLine ?? 0, 0));
        await Step("next-random-book", sp => sp.GetRequiredService<CourseService>().PickNextForWarmupAsync(u, book, "random", null, null, null));
        // Was der Solver beim Öffnen sonst noch holt (als Admin, damit die Zugriffsprüfung durchlässt).
        await Step("puzzles", async sp =>
        {
            var lines = await sp.GetRequiredService<CourseService>().GetAllPuzzlesAsync(u, book, true);
            await sp.GetRequiredService<CourseCommentLocalizer>().ApplyAsync(lines, "de", ct);
        });
        await Step("chapters", async sp =>
        {
            var chapters = await sp.GetRequiredService<CourseService>().GetChaptersAsync(u, book, true);
            await sp.GetRequiredService<CourseCommentLocalizer>().ApplyAsync(book, chapters, "de", ct);
        });
        await Step("line-status", sp => sp.GetRequiredService<CourseService>().GetLineStatusAsync(u, book, true));
        await Step("link", sp => sp.GetRequiredService<CourseService>().GetLinkAsync(u, book, true));
        await Step("ebook-refs", sp => sp.GetRequiredService<CourseEbookLinker>().GetRefsAsync(u, book, true, ct));
        await Step("translations", sp => sp.GetRequiredService<CourseTranslationJobService>().GetOverviewAsync(book, u, true, ct));
        return (book, steps);
    }
}
