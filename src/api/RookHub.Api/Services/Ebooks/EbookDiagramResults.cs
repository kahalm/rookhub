using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Ebooks;

/// <summary>
/// Der SPEICHER-Teil der Diagramm-Erkennung (0.870.0 aus dem <see cref="EbookDiagramWorker"/> herausgezogen): was nach einer
/// Erkennung mit dem Buch passiert — neu lesen (<see cref="EbookDiagramReplace"/>) oder (Ergänzen-Modus, <see cref="Ebook.DiagramSupplement"/>) zusammenführen, Zählung,
/// Stand, Stockfish-Prüfung einreihen, Kurs-Verweise umhängen, Fließtext-EPUB, Benachrichtigung. Der eigene Worker und der
/// Ergebnis-Endpunkt der externen Worker (<c>POST /api/diagram-worker/jobs/{job}/result</c>) gehen durch DENSELBEN Code.
/// Jeder Abschluss löscht Leihe, Vorrang und die Fehlermarke der externen Worker (<see cref="EndRun"/>).
/// </summary>
public sealed class EbookDiagramResults
{
    private readonly IServiceProvider _services;
    private readonly ILogger _logger;

    public EbookDiagramResults(IServiceProvider services, ILogger logger)
    {
        _services = services;
        _logger = logger;
    }

    private AppDbContext Db => _services.GetRequiredService<AppDbContext>();

    /// <summary>Lauf abgeschlossen: Leihe, Vorrang (<see cref="Ebook.DiagramPriority"/>) und Fehlermarke der externen Worker weg.</summary>
    internal static void EndRun(AppDbContext db, Ebook ebook)
    {
        EbookDiagramLease.Clear(db, ebook);
        ebook.DiagramPriority = false;
        ebook.DiagramExternalFailed = false;
    }

    /// <summary>Nachgetragene Diagramme (Opus/Hand) nie überschreiben — nur den Stand zurücksetzen.</summary>
    public async Task CuratedSkippedAsync(Ebook ebook, CancellationToken ct)
    {
        var db = Db;
        ebook.DiagramCount = await db.EbookDiagrams.Where(d => d.EbookId == ebook.Id).Readable().CountAsync(ct);
        ebook.DiagramState = EbookDiagramState.Done;
        EndRun(db, ebook);
        Failures?.End(ebook.Id);
        await db.SaveChangesAsync(ct);
        _logger.LogInformation("E-Book {EbookId}: Diagramme nachgetragen, Neuerkennung übersprungen", ebook.Id);
    }

    /// <summary>Kein lesbares Format (kein PDF, kein echtes EPUB).</summary>
    public async Task NoFileAsync(Ebook ebook, CancellationToken ct)
    {
        var db = Db;
        EndRun(db, ebook);
        if (ebook.DiagramSupplement) { await FinishSupplementAsync(db, ebook, null, ct); return; }
        ebook.DiagramState = await db.EbookDiagrams.Where(d => d.EbookId == ebook.Id).Readable().AnyAsync(ct) ? EbookDiagramState.Done : EbookDiagramState.Unsupported;
        await db.SaveChangesAsync(ct);
        await EbookProcessing.NotifyIfReadyAsync(_services, ebook, ct);
    }

    /// <summary>Die Datei fehlt auf der Platte (Laufwerk kurz weg?).</summary>
    public async Task FileMissingAsync(Ebook ebook, CancellationToken ct)
    {
        if (!ebook.DiagramSupplement) { await FailedAsync(ebook, "file is missing", ct); return; }
        var db = Db;
        EndRun(db, ebook);
        await FinishSupplementAsync(db, ebook, null, ct);
    }

    /// <summary>Erkennung gelungen: ergänzen oder über die vorhandenen legen (<see cref="EbookDiagramReplace"/>), dann Kurs-Verweise,
    /// Fließtext-EPUB, Benachrichtigung. Ein unvollständiger Lauf (<see cref="EbookDiagramExtractor.Result.Incomplete"/>) ersetzt
    /// keine vorhandenen Diagramme, sondern gilt dann als gescheitert — auch, wenn er gar nichts fand. Ein Buch, das während des Laufs
    /// kuratiert wurde, bleibt unverändert.</summary>
    public async Task SucceededAsync(Ebook ebook, EbookDiagramExtractor.Result result, CancellationToken ct)
    {
        var db = Db;
        if (!ebook.DiagramSupplement)
        {
            // Die Erkennung kann Stunden dauern: was inzwischen am Buch gesetzt wurde, gilt.
            var now = await db.Ebooks.AsNoTracking().Where(b => b.Id == ebook.Id).Select(b => new { b.DiagramsCurated, b.DiagramSupplement }).FirstOrDefaultAsync(ct);
            if (now?.DiagramSupplement == true) ebook.DiagramSupplement = true;
            else if (now?.DiagramsCurated == true) { await CuratedSkippedAsync(ebook, ct); return; }
        }
        if (ebook.DiagramSupplement)
        {
            EndRun(db, ebook);
            if (result.Pages > 0 && ebook.PageCount == null) ebook.PageCount = result.Pages;
            await FinishSupplementAsync(db, ebook, result, ct);
            if (ebook.DiagramState == EbookDiagramState.Done) await ReflowAsync(ebook, ct);
            await EbookProcessing.NotifyIfReadyAsync(_services, ebook, ct);
            return;
        }
        var existing = await db.EbookDiagrams.Where(d => d.EbookId == ebook.Id).ToListAsync(ct);
        if (result.Incomplete != null && (existing.Count > 0 || result.Diagrams.Count == 0)) { await FailedAsync(ebook, result.Incomplete, ct); return; }
        EndRun(db, ebook);
        Failures?.End(ebook.Id);
        foreach (var d in result.Diagrams) d.EbookId = ebook.Id;
        var pinned = existing.Count == 0 ? [] : await PinnedAsync(db, ebook.Id, existing, ct);
        // Zuletzt gelesen: eine Kalkulation, die während der Erkennung entstand, zählt mit.
        var withCalc = existing.Count == 0 ? [] : (await db.EbookDiagramCalcs.Where(c => c.Diagram!.EbookId == ebook.Id).Select(c => c.DiagramId).Distinct().ToListAsync(ct)).ToHashSet();
        var plan = EbookDiagramReplace.Apply(existing, result.Diagrams, pinned, withCalc, (result.UnreadPages ?? []).ToHashSet(),
            (result.UnreadImages ?? []).ToHashSet(StringComparer.Ordinal));
        db.EbookDiagrams.RemoveRange(plan.Removed);
        db.EbookDiagrams.AddRange(plan.Added);
        var all = existing.Except(plan.Removed).Concat(plan.Added).ToList();
        ebook.DiagramCount = all.Count(EbookDiagramVisibility.IsReadable);
        ebook.DiagramState = result.FontFound || all.Count > 0 ? EbookDiagramState.Done : EbookDiagramState.Unsupported;
        ebook.SolutionCheckState = EbookDiagramState.Pending;   // neue Diagramme → Stockfish prüft (nur ungeprüfte rechnen neu)
        ebook.SolutionCheckQueuedAt = DateTime.UtcNow;
        if (result.Pages > 0 && ebook.PageCount == null) ebook.PageCount = result.Pages;
        await SavedAsync(ebook, ct);
        if (existing.Count > 0)
            _logger.LogInformation("E-Book {EbookId}: neu erkannt — {Added} neu, {Updated} wiedergefunden, {Removed} entfallen, {Kept} trotz anderer oder fehlender Lesung behalten (Kalkulation, Berichtigung, Partie, unlesbare Seite)",
                ebook.Id, plan.Added.Count, plan.Updated, plan.Removed.Count, plan.Kept);
    }

    /// <summary>Diagramme, deren Angaben nicht aus der Erkennung stammen: nachgetragen oder von Hand gelesen, per Editor oder Auftrag
    /// berichtigt (außer zurückgesetzt), mit fester Lösung oder mit einer Partie von außen (deren Zuordnung die Stellung belegt).</summary>
    private static async Task<HashSet<int>> PinnedAsync(AppDbContext db, int ebookId, List<EbookDiagram> existing, CancellationToken ct)
    {
        var pinned = existing.Where(d => d.SolutionFixed || d.FontFamily is "hand" or "opus").Select(d => d.Id).ToHashSet();
        var corrections = await db.EbookDiagramCorrections.Where(c => c.EbookId == ebookId).Select(c => new { c.Id, c.DiagramId, c.Reason }).ToListAsync(ct);
        foreach (var c in corrections.GroupBy(c => c.DiagramId).Select(g => g.MaxBy(c => c.Id)!))
            if (c.Reason != EbookDiagramCorrection.RevertReason) pinned.Add(c.DiagramId);
        var own = (await db.EbookGames.Where(g => g.EbookId == ebookId).Select(g => new { g.Id, g.Source }).ToListAsync(ct))
            .Where(g => g.Source?.StartsWith(EbookGameScanService.SourcePrefix, StringComparison.Ordinal) != true).Select(g => g.Id).ToHashSet();
        pinned.UnionWith(existing.Where(d => d.GameId is int g && own.Contains(g)).Select(d => d.Id));
        return pinned;
    }

    /// <summary>Wartezeit nach dem 1. und 2. gescheiterten Lauf (nach <see cref="EbookDiagramAttempts.MaxAttempts"/> ist Schluss).</summary>
    private static readonly TimeSpan[] RetryAfter = [TimeSpan.FromMinutes(10), TimeSpan.FromHours(2)];

    private EbookDiagramAttempts? Failures =>
        _services.GetService<EbookStorage>()?.Root is { } root ? new EbookDiagramAttempts(root, EbookDiagramAttempts.DiagramFailures) : null;

    /// <summary>Erkennung gescheitert: die vorhandenen Diagramme bleiben, wie sie sind. Ohne Ergänzen wird der Lauf nach einer
    /// Wartezeit wiederholt (<paramref name="retry"/>, höchstens <see cref="EbookDiagramAttempts.MaxAttempts"/> Läufe); danach ist ein Buch
    /// mit Diagrammen wieder <see cref="EbookDiagramState.Done"/> (kein „Failed“ über einem fertigen Buch), sonst
    /// <see cref="EbookDiagramState.Failed"/>. Der Tracker wird geleert und das Buch frisch geladen.</summary>
    public async Task FailedAsync(Ebook ebook, string reason, CancellationToken ct, bool retry = true)
    {
        var db = Db;
        db.ChangeTracker.Clear();
        var fresh = await db.Ebooks.Include(b => b.Files).FirstAsync(b => b.Id == ebook.Id, ct);
        if (fresh.DiagramSupplement)
        {
            EndRun(db, fresh);
            await FinishSupplementAsync(db, fresh, null, ct);
            return;
        }
        var failures = Failures;
        var failed = (failures?.Interrupted(fresh.Id) ?? 0) + 1;
        // Lässt sich der Zähler nicht schreiben, gibt es keine Wiederholung — sie wäre nicht begrenzt.
        if (retry && failed < EbookDiagramAttempts.MaxAttempts && failures!.TryBegin(fresh.Id) && failures.Interrupted(fresh.Id) == failed)
        {
            var wait = RetryAfter[Math.Min(failed, RetryAfter.Length) - 1];
            EbookDiagramLease.Postpone(db, fresh, DateTime.UtcNow + wait);
            await db.SaveChangesAsync(ct);
            _logger.LogWarning("E-Book {EbookId}: Diagramm-Erkennung gescheitert ({Reason}) — Versuch {Failed} von {Max}, nächster in {Wait}; vorhandene Diagramme bleiben",
                fresh.Id, reason, failed, EbookDiagramAttempts.MaxAttempts, wait);
            return;
        }
        failures?.End(fresh.Id);
        EndRun(db, fresh);
        var readable = await db.EbookDiagrams.Where(d => d.EbookId == fresh.Id).Readable().CountAsync(ct);
        if (readable > 0) fresh.DiagramCount = readable;
        fresh.DiagramState = readable > 0 ? EbookDiagramState.Done : EbookDiagramState.Failed;
        await db.SaveChangesAsync(ct);
        _logger.LogWarning("E-Book {EbookId}: Diagramm-Erkennung endgültig gescheitert ({Reason}); {Count} vorhandene Diagramme bleiben", fresh.Id, reason, readable);
        await EbookProcessing.NotifyIfReadyAsync(_services, fresh, ct);
    }

    private async Task SavedAsync(Ebook ebook, CancellationToken ct)
    {
        var db = Db;
        await db.SaveChangesAsync(ct);
        // Kurs-Verweise auf die neuen Diagramme umhängen (gleiche Stellung, nächste Seite) — sonst zeigte „Im Buch“
        // nach jedem Neulesen ins Leere.
        if (ebook.DiagramState == EbookDiagramState.Done) await CourseEbookLinker.RelinkEbookAsync(db, ebook.Id, ct);
        if (ebook.DiagramState == EbookDiagramState.Done) await ReflowAsync(ebook, ct);
        await EbookProcessing.NotifyIfReadyAsync(_services, ebook, ct);
    }

    /// <summary>
    /// Ergänzen-Modus abschließen (0.811.0, <see cref="Ebook.DiagramSupplement"/>): vorhandene Diagramme bleiben, neue aus
    /// <paramref name="result"/> kommen nur an freien Stellen dazu (<see cref="EbookDiagramMerge"/>). Danach ist das Feld
    /// gelöscht, der Stand <see cref="EbookDiagramState.Done"/> (sobald es überhaupt Diagramme gibt), die Zählung neu und —
    /// wenn etwas dazukam — die Stockfish-Prüfung eingereiht. <see cref="Ebook.DiagramsCurated"/> bleibt, wie es war.
    /// <paramref name="result"/> = <c>null</c>: Erkennung war nicht möglich, nur abschließen.
    /// </summary>
    public async Task FinishSupplementAsync(AppDbContext db, Ebook ebook, EbookDiagramExtractor.Result? result, CancellationToken ct)
    {
        var existing = await db.EbookDiagrams.Where(d => d.EbookId == ebook.Id).ToListAsync(ct);
        var outcome = result == null ? new EbookDiagramMerge.Outcome([], 0) : EbookDiagramMerge.Merge(existing, result.Diagrams);
        foreach (var d in outcome.Added) d.EbookId = ebook.Id;
        db.EbookDiagrams.AddRange(outcome.Added);
        ebook.DiagramSupplement = false;
        // Auch wenn das Buch mit altem Stand geladen wurde: das Feld ist danach in der Datenbank gelöscht.
        if (db.Entry(ebook).State is EntityState.Unchanged or EntityState.Modified) db.Entry(ebook).Property(b => b.DiagramSupplement).IsModified = true;
        EndRun(db, ebook);
        var any = existing.Count + outcome.Added.Count > 0;
        ebook.DiagramState = any || (result?.FontFound ?? false) ? EbookDiagramState.Done
            : result == null ? EbookDiagramState.Failed : EbookDiagramState.Unsupported;
        ebook.DiagramCount = existing.Concat(outcome.Added).Count(EbookDiagramVisibility.IsReadable);
        var addedReadable = outcome.Added.Count(EbookDiagramVisibility.IsReadable);
        if (addedReadable > 0)
        {
            ebook.SolutionCheckState = EbookDiagramState.Pending;   // neue Diagramme → Stockfish prüft (nur ungeprüfte rechnen neu)
            ebook.SolutionCheckQueuedAt = DateTime.UtcNow;
        }
        await db.SaveChangesAsync(ct);
        _logger.LogInformation("E-Book {EbookId}: ergänzt — {Added} neue Diagramme ({Readable} lesbar, {Unread} ungelesen), {Kept} vorhandene, {Filled} mit nachgetragener Reihenfolge",
            ebook.Id, outcome.Added.Count, addedReadable, outcome.Added.Count - addedReadable, existing.Count, outcome.YFilled);
        // Ids vorhandener Diagramme ändern sich nicht; nur offene Kurs-Verweise (null) können jetzt ein Ziel finden.
        if (addedReadable > 0) await CourseEbookLinker.RelinkEbookAsync(db, ebook.Id, ct);
    }

    /// <summary>Fließtext-EPUB nach der Erkennung (0.802.0): neu bauen, wenn es schon eins gibt (die neuen Diagramme brauchen
    /// ihre Bildverweise), sonst nur mit <see cref="EbookOptions.ReflowAfterDiagrams"/> und nur bei Schach-Font-Diagrammen.
    /// Ein Fehler hier lässt die Erkennung gelten.</summary>
    private async Task ReflowAsync(Ebook ebook, CancellationToken ct)
    {
        if (!EbookReflowService.Eligible(ebook)) return;
        var hasDerived = ebook.Files.Any(f => f.Format == "epub" && f.Derived);
        if (!hasDerived)
        {
            var options = _services.GetRequiredService<Microsoft.Extensions.Options.IOptions<EbookOptions>>().Value;
            if (!options.ReflowAfterDiagrams) return;
            var fontDiagrams = await Db.EbookDiagrams
                .AnyAsync(d => d.EbookId == ebook.Id && d.FontFamily != null && ChessDiagramFonts.FamilyNames.Contains(d.FontFamily), ct);
            if (!fontDiagrams) return;
        }
        try { await _services.GetRequiredService<EbookReflowService>().ConvertAsync(ebook.Id, ct); }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch (Exception ex) { _logger.LogWarning(ex, "E-Book {EbookId}: Fließtext-EPUB nicht gebaut", ebook.Id); }
    }
}
