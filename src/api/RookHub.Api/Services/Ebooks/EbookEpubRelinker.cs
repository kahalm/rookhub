using System.Diagnostics;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Ebooks;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Ebooks;

/// <summary>
/// Verknüpft die schon erkannten PDF-Diagramme eines Buchs mit den Bildern seines (später hinzugekommenen) EPUB (1.073.0).
/// Die Erkennung (<see cref="EbookDiagramRecognizer"/>) verknüpft nur, wenn PDF und EPUB beim Erkennen schon da sind; kam das
/// EPUB später (Bibliothek neu eingelesen, z. B. Danish Dynamite #1071), blieb jedes Diagramm ohne <see cref="EbookDiagram.ImageRef"/>
/// und im EPUB-Leser war keines anklickbar.
/// <para>Ablauf: EPUB-Bilder lesen (<see cref="EbookEpubDiagramExtractor"/>, Sekunden bis Minuten), ALLE lesbaren PDF-Diagramme
/// (auch die schon verknüpften, als Anker der Reihenfolge) mit <see cref="EbookFormatLinker.Link"/> auf Kopien zuordnen und
/// das Ergebnis nur dort übernehmen, wo es nichts überschreibt:</para>
/// <list type="bullet">
/// <item>schon verknüpfte Diagramme bleiben, wie sie sind;</item>
/// <item>von Hand korrigierte Diagramme (<see cref="EbookDiagramCorrection"/>) werden nicht angefasst;</item>
/// <item>ein Bild, auf das schon ein anderes Diagramm des Buchs zeigt, wird nicht ein zweites Mal vergeben;</item>
/// <item>gelöscht oder sonst verändert wird nichts — nur <see cref="EbookDiagram.ImageRef"/> + <see cref="EbookDiagram.EpubChapter"/> gesetzt.</item>
/// </list>
/// Ein zweiter Lauf findet dieselben Paare und ändert daher nichts mehr (idempotent).
/// </summary>
public class EbookEpubRelinker
{
    private readonly AppDbContext _db;
    private readonly EbookStorage _storage;
    private readonly EbookEpubDiagramExtractor _extractor;
    private readonly ILogger<EbookEpubRelinker> _logger;

    public EbookEpubRelinker(AppDbContext db, EbookStorage storage, EbookEpubDiagramExtractor extractor, ILogger<EbookEpubRelinker> logger)
    {
        _db = db;
        _storage = storage;
        _extractor = extractor;
        _logger = logger;
    }

    /// <summary>
    /// Die betroffenen Bücher für „alle“: ein PDF, ein ECHTES EPUB, lesbare Diagramme aus dem PDF, aber weniger als die Hälfte
    /// davon mit EPUB-Bild — genau die Bücher, die der Leser deshalb als PDF öffnet (<c>epubCoversPdfDiagrams</c>). Meist lief
    /// die Verknüpfung nie (0 verknüpft); einige Bücher wurden verknüpft, bevor ihre Diagramme neu gelesen/korrigiert wurden
    /// (Prod #904: 30 von 330, neu gerechnet 302). Bücher, deren Erkennung gerade aussteht, verknüpft die Erkennung selbst.
    /// </summary>
    public static IQueryable<int> AffectedIds(AppDbContext db)
    {
        // Zählung je Buch EINMAL gruppiert (korrelierte COUNT-Unterabfragen je Buch brauchten auf Prod 24 s, so 0,5 s).
        var stats = db.EbookDiagrams
            .Where(d => d.W > 0 && (d.FontFamily == null || d.FontFamily != EbookDiagramVisibility.Unread))
            .GroupBy(d => d.EbookId)
            .Select(g => new { EbookId = g.Key, Total = g.Count(), Linked = g.Count(d => d.ImageRef != null) })
            .Where(x => x.Linked * 2 < x.Total);
        return db.Ebooks
            .Where(b => b.DiagramState != EbookDiagramState.Pending
                && b.Files.Any(f => f.Format == "pdf")
                && b.Files.Any(f => f.Format == "epub" && !f.Derived))
            .Join(stats, b => b.Id, x => x.EbookId, (b, x) => b.Id)
            .OrderBy(id => id);
    }

    /// <summary>Braucht dieses Buch nach dem Anhängen eines EPUB die Verknüpfung? (Erkennung fertig, PDF-Diagramme da.)</summary>
    public static Task<bool> NeedsLinkAsync(AppDbContext db, int ebookId, CancellationToken ct) =>
        AffectedIds(db).AnyAsync(id => id == ebookId, ct);

    /// <summary>EPUB-Bilder lesen (für Tests überschreibbar).</summary>
    protected virtual EbookDiagramExtractor.Result ExtractEpub(string path, int ebookId, CancellationToken ct) =>
        _extractor.Extract(path, ebookId, ct);

    /// <summary>Ein Buch nachverknüpfen; <paramref name="dryRun"/> rechnet nur und speichert nichts. Wirft nur beim Abbruch.</summary>
    public async Task<EbookEpubRelinkBookDto> RelinkAsync(int ebookId, bool dryRun, CancellationToken ct)
    {
        var sw = Stopwatch.StartNew();
        var res = new EbookEpubRelinkBookDto { EbookId = ebookId };
        try
        {
            await RelinkCoreAsync(ebookId, dryRun, res, ct);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "E-Book {EbookId}: EPUB-Nachverknüpfung fehlgeschlagen", ebookId);
            res.Status = "error";
            res.Error = ex.Message.Length > 300 ? ex.Message[..300] : ex.Message;
        }
        res.Unmatched = res.Diagrams - res.LinkedAfter;
        res.Seconds = Math.Round(sw.Elapsed.TotalSeconds, 1);
        return res;
    }

    private async Task RelinkCoreAsync(int ebookId, bool dryRun, EbookEpubRelinkBookDto res, CancellationToken ct)
    {
        var ebook = await _db.Ebooks.Include(b => b.Files).FirstOrDefaultAsync(b => b.Id == ebookId, ct);
        if (ebook == null) { res.Status = "not-found"; return; }
        res.Title = ebook.Title;
        var diagrams = await _db.EbookDiagrams.Where(d => d.EbookId == ebookId).ToListAsync(ct);
        var pdf = diagrams.Where(d => d.W > 0 && EbookDiagramVisibility.IsReadable(d))
            .OrderBy(d => d.Page).ThenBy(d => d.Y).ThenBy(d => d.X).ThenBy(d => d.Id).ToList();
        res.Diagrams = pdf.Count;
        res.LinkedBefore = res.LinkedAfter = pdf.Count(d => d.ImageRef != null);
        var epubFile = ebook.Files.FirstOrDefault(f => f.Format == "epub" && !f.Derived);
        if (epubFile == null) { res.Status = "no-epub"; return; }
        if (pdf.Count == 0) { res.Status = "no-diagrams"; return; }
        if (ebook.DiagramState == EbookDiagramState.Pending) { res.Status = "recognition-pending"; return; }
        var path = _storage.ResolveFile(ebook, epubFile);
        if (!File.Exists(path)) { res.Status = "file-missing"; return; }

        var er = await Task.Run(() => ExtractEpub(path, ebookId, ct), ct);
        var epub = er.Diagrams.Where(d => EbookDiagramVisibility.IsReadable(d) && d.ImageRef != null).ToList();
        res.EpubImages = epub.Count;
        var corrected = (await _db.EbookDiagramCorrections.Where(c => c.EbookId == ebookId).Select(c => c.DiagramId).Distinct().ToListAsync(ct))
            .ToHashSet();
        var plan = Plan(pdf, epub, corrected, diagrams.Where(d => d.ImageRef != null).Select(d => d.ImageRef!));
        res.SkippedCorrected = plan.SkippedCorrected;
        res.LinkedAfter = res.LinkedBefore + plan.Links.Count;
        if (plan.Links.Count == 0) { res.Status = "unchanged"; return; }
        if (dryRun) { res.Status = "dry-run"; return; }
        foreach (var (d, imageRef, chapter) in plan.Links)
        {
            d.ImageRef = imageRef;
            d.EpubChapter = chapter;
        }
        ebook.UpdatedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync(ct);
        res.Status = "linked";
        _logger.LogInformation("E-Book {EbookId}: {New} PDF-Diagramme nachträglich mit dem EPUB verknüpft ({After} von {Total}, {Images} EPUB-Bilder)",
            ebookId, plan.Links.Count, res.LinkedAfter, res.Diagrams, res.EpubImages);
    }

    public sealed record LinkPlan(List<(EbookDiagram Diagram, string ImageRef, int Chapter)> Links, int SkippedCorrected);

    /// <summary>
    /// Kern ohne Datenbank: <paramref name="pdf"/> in Lesereihenfolge, <paramref name="epub"/> in Buchreihenfolge. Zugeordnet wird
    /// auf KOPIEN (der Linker schreibt sonst in die Diagramme), übernommen nur für Diagramme ohne Bild, nicht korrigiert, mit
    /// einem noch freien Bild.
    /// </summary>
    public static LinkPlan Plan(IReadOnlyList<EbookDiagram> pdf, IReadOnlyList<EbookDiagram> epub, IReadOnlySet<int> correctedIds,
        IEnumerable<string> usedImageRefs)
    {
        var copies = pdf.Select(d => new EbookDiagram { Id = d.Id, Page = d.Page, Fen = d.Fen }).ToList();
        EbookFormatLinker.Link(copies, epub, fillGaps: true);
        var used = new HashSet<string>(usedImageRefs, StringComparer.Ordinal);
        var links = new List<(EbookDiagram, string, int)>();
        var skipped = 0;
        for (var i = 0; i < pdf.Count; i++)
        {
            var c = copies[i];
            if (c.ImageRef == null || c.EpubChapter == null || pdf[i].ImageRef != null) continue;
            if (correctedIds.Contains(pdf[i].Id)) { skipped++; continue; }
            if (!used.Add(c.ImageRef)) continue;
            links.Add((pdf[i], c.ImageRef, c.EpubChapter.Value));
        }
        return new LinkPlan(links, skipped);
    }
}
