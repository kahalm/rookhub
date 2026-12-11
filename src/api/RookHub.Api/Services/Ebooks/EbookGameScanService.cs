using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Ebooks;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Ebooks;

/// <summary>
/// Partien aus dem Buchtext an die Diagramme hängen (1.110.0, Wunsch 04.12.: ein Diagramm mitten in einer Partie öffnet die
/// ganze Partie im Brett-Modus „Partie“). Läuft einmal je Buch und Diagrammstand — angestoßen beim Öffnen des Buchs
/// (<see cref="RequestIfStale"/> → <see cref="EbookGameScanQueue"/> → <see cref="EbookGameScanWorker"/>), also auch für
/// Bücher, die lange vor dieser Fassung eingelesen wurden. Ergebnis als <see cref="EbookGame"/> mit
/// <see cref="EbookGame.Source"/> <c>text:epub</c>/<c>text:pdf</c>; Bücher mit Partien von außen (<c>prep:</c>, <c>pgn</c>)
/// bleiben unberührt. Textquelle: das EPUB des Buchs für Diagramme mit Bild darin (sauberer Text), sonst die PDF-Textebene —
/// bzw. seit 1.141.0 die OCR-Textebene der Original-DjVu (<c>text:djvu</c>), wenn das PDF nur deren Lesefassung ist.
/// </summary>
public class EbookGameScanService
{
    public const string SourcePrefix = "text";

    /// <summary>Platzhalter-Partie des UI-Sweeps (<c>tools/ui-sweep/seed.mjs</c>, 1.111.0): zählt nicht als Partie von außen,
    /// bleibt aber stehen; eine Partie aus dem Text ersetzt sie am Diagramm.</summary>
    public const string SweepSource = "ui-sweep";

    private static bool IsText(EbookGame g) => g.Source != null && g.Source.StartsWith(SourcePrefix, StringComparison.Ordinal);

    private readonly AppDbContext _db;
    private readonly EbookStorage _storage;
    private readonly EbookGameScanQueue? _queue;
    private readonly ILogger<EbookGameScanService> _logger;

    public EbookGameScanService(AppDbContext db, EbookStorage storage, ILogger<EbookGameScanService> logger, EbookGameScanQueue? queue = null)
    {
        _db = db;
        _storage = storage;
        _logger = logger;
        _queue = queue;
    }

    /// <summary>Fingerabdruck der lesbaren Diagramme eines Buchs — ändert sich mit jeder Korrektur, Neuerkennung, EPUB-Verknüpfung.</summary>
    public static string Hash(IEnumerable<(int Id, int Page, string Fen, string? ImageRef)> diagrams)
    {
        var sb = new StringBuilder();
        foreach (var d in diagrams.OrderBy(d => d.Id)) sb.Append(d.Id).Append(':').Append(d.Page).Append(':').Append(EbookGameText.Placement(d.Fen)).Append(':').Append(d.ImageRef).Append(';');
        return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(sb.ToString())))[..32];
    }

    /// <summary>
    /// Beim Öffnen des Buchs (Diagrammliste): ist die Erkennung für diesen Diagrammstand noch nicht gelaufen, kommt das Buch in
    /// die Warteschlange. <c>true</c> = Erkennung steht aus (der Leser fragt dann nach, <see cref="LinksAsync"/>).
    /// </summary>
    public async Task<bool> RequestIfStale(int ebookId, IReadOnlyList<EbookDiagramDto> items, CancellationToken ct = default)
    {
        if (items.Count == 0) return false;
        var scan = await _db.EbookGameScans.AsNoTracking().FirstOrDefaultAsync(s => s.EbookId == ebookId, ct);
        var hash = Hash(items.Select(d => (d.Id, d.Page, d.Fen, d.ImageRef)));
        if (scan != null && scan.Version >= EbookGameText.Version && scan.DiagramHash == hash) return false;
        if (_queue == null) return false;
        _queue.Enqueue(ebookId);
        return true;
    }

    /// <summary>Stand für den Leser: läuft die Erkennung noch, und welche Diagramme haben eine Partie.</summary>
    public async Task<EbookGameLinksDto> LinksAsync(EbookCaller caller, bool manageAll, int ebookId, CancellationToken ct = default)
    {
        if (caller.IsAnonymous) manageAll = false;
        if (!await EbookAccess.Visible(_db, caller, manageAll).AnyAsync(b => b.Id == ebookId, ct)) throw new NotFoundException("E-book not found.");
        var pending = _queue?.IsQueued(ebookId) ?? false;
        var ids = await _db.EbookDiagrams.Readable().Where(d => d.EbookId == ebookId && d.GameId != null).Select(d => d.Id).ToListAsync(ct);
        return new EbookGameLinksDto { Pending = pending, DiagramIds = ids };
    }

    /// <summary>Erkennung für ein Buch. <paramref name="force"/>: auch bei unverändertem Stand; <paramref name="dryRun"/>: nichts
    /// speichern (Admin-Messung).</summary>
    public async Task<EbookGameScanResultDto> ScanAsync(int ebookId, bool force = false, bool dryRun = false, CancellationToken ct = default)
    {
        var sw = Stopwatch.StartNew();
        var res = new EbookGameScanResultDto { EbookId = ebookId };
        var ebook = await _db.Ebooks.Include(b => b.Files).FirstOrDefaultAsync(b => b.Id == ebookId, ct);
        if (ebook == null) { res.Status = "not-found"; return res; }
        var diagrams = await _db.EbookDiagrams.Where(d => d.EbookId == ebookId).Readable().ToListAsync(ct);
        res.Diagrams = diagrams.Count;
        var hash = Hash(diagrams.Select(d => (d.Id, d.Page, d.Fen, d.ImageRef)));
        var scan = await _db.EbookGameScans.FirstOrDefaultAsync(s => s.EbookId == ebookId, ct);
        if (!force && scan != null && scan.Version >= EbookGameText.Version && scan.DiagramHash == hash) { res.Status = "unchanged"; return res; }

        var all = await _db.EbookGames.Where(g => g.EbookId == ebookId).ToListAsync(ct);
        var games = all.Where(IsText).ToList();
        if (all.Any(g => !IsText(g) && g.Source != SweepSource))
            res.Status = "manual";
        else if (diagrams.Count == 0)
            res.Status = "none";
        else
        {
            var epubFile = ebook.Files.FirstOrDefault(f => f.Format == "epub" && !f.Derived);
            var pdfFile = ebook.Files.Where(f => f.Format == "pdf").OrderBy(f => f.Derived).FirstOrDefault();
            // DjVu-Bücher (1.141.0): die Lesefassung aus ddjvu ist ein Bild-PDF ohne Text — die OCR steckt in der DjVu.
            var djvuFile = pdfFile is null or { Derived: true } ? ebook.Files.FirstOrDefault(f => f.Format == "djvu" && !f.Derived) : null;
            string? Path(EbookFile? f) { if (f == null) return null; var p = _storage.ResolveFile(ebook, f); return File.Exists(p) ? p : null; }
            Detection found;
            try { found = await Task.Run(() => Detect(diagrams, Path(epubFile), Path(pdfFile), ct, Path(djvuFile)), ct); }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                _logger.LogWarning(ex, "E-Book {EbookId}: Partie-Erkennung im Text fehlgeschlagen", ebookId);
                found = new Detection([], [], 0);
                res.Status = "error";
            }
            res.TextItems = found.TextItems;
            res.Games = found.Links.Select(l => l.Game).Distinct().Count();
            res.Linked = found.Links.Count;
            res.Links = found.Links.Select(l =>
            {
                var g = found.Games[l.Game].Game;
                return new EbookGameScanLinkDto
                {
                    DiagramId = l.DiagramId, Page = diagrams.First(d => d.Id == l.DiagramId).Page, Ply = l.Ply, Squares = l.Squares,
                    White = g.White, Black = g.Black, Event = g.Event, Plies = g.Sans.Count, Source = found.Games[l.Game].Source,
                };
            }).ToList();
            res.Status ??= found.TextItems == 0 ? "no-text" : found.Links.Count > 0 ? "linked" : "none";
            if (!dryRun) Apply(ebookId, diagrams, games, found);
        }
        res.Seconds = Math.Round(sw.Elapsed.TotalSeconds, 2);
        if (dryRun) return res;

        if (scan == null) _db.EbookGameScans.Add(scan = new EbookGameScan { EbookId = ebookId });
        scan.Version = EbookGameText.Version;
        scan.DiagramHash = hash;
        scan.Status = res.Status!;
        scan.Games = res.Games;
        scan.Linked = res.Linked;
        scan.ScannedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync(ct);
        if (res.Linked > 0)
            _logger.LogInformation("E-Book {EbookId}: {Linked} von {Diagrams} Diagrammen einer Partie aus dem Buchtext zugeordnet ({Games} Partien, {Seconds} s)",
                ebookId, res.Linked, res.Diagrams, res.Games, res.Seconds);
        return res;
    }

    /// <summary>Vorige Text-Partien weg, neue anlegen, Diagramme verknüpfen (noch ohne Speichern).</summary>
    private void Apply(int ebookId, List<EbookDiagram> diagrams, List<EbookGame> oldGames, Detection found)
    {
        var oldIds = oldGames.Select(g => g.Id).ToHashSet();
        foreach (var d in diagrams.Where(d => d.GameId is int gid && oldIds.Contains(gid))) { d.GameId = null; d.Game = null; d.GamePly = null; }
        _db.EbookGames.RemoveRange(oldGames);
        var created = new Dictionary<int, EbookGame>();
        var byId = diagrams.ToDictionary(d => d.Id);
        foreach (var l in found.Links)
        {
            if (!byId.TryGetValue(l.DiagramId, out var d)) continue;
            if (!created.TryGetValue(l.Game, out var game))
            {
                var (g, source) = found.Games[l.Game];
                game = new EbookGame
                {
                    EbookId = ebookId, White = Clip(g.White, 120), Black = Clip(g.Black, 120), Event = Clip(g.Event, 200), Date = Clip(g.Date, 20),
                    Result = Clip(g.Result, 10), Moves = string.Join(' ', g.Sans), Source = source, StartFen = g.StartFen,
                };
                _db.EbookGames.Add(game);
                created[l.Game] = game;
            }
            d.Game = game;
            d.GamePly = l.Ply;
        }
    }

    public sealed record Detection(List<(DetectedGame Game, string Source)> Games, List<GameTextLink> Links, int TextItems);

    /// <summary>
    /// Kern ohne Datenbank: erst das EPUB (Diagramme mit Bild darin), dann die PDF-Textebene für die übrigen PDF-Diagramme —
    /// mit <paramref name="djvuPath"/> statt der PDF-Textebene die DjVu-Textebene (Quelle <c>text:djvu</c>).
    /// <see cref="GameTextLink.Game"/> zeigt in die gemeinsame Partieliste.
    /// </summary>
    public static Detection Detect(IReadOnlyList<EbookDiagram> diagrams, string? epubPath, string? pdfPath, CancellationToken ct, string? djvuPath = null) =>
        Detect(diagrams,
            epubPath == null ? null : ds => EbookGameStreams.FromEpub(epubPath, ds, ct),
            djvuPath != null ? ds => EbookGameStreams.FromDjvu(djvuPath, ds, ct)
            : pdfPath == null ? null : ds => EbookGameStreams.FromPdf(pdfPath, ds, ct), ct,
            djvuPath != null ? DjvuSource : PdfSource);

    public const string PdfSource = "text:pdf";
    public const string DjvuSource = "text:djvu";

    /// <summary>Wie oben, der Text kommt aus <paramref name="epubItems"/>/<paramref name="pdfItems"/> (Messwerkzeug: zwischengespeichert).
    /// <paramref name="pageSource"/>: Quelle der Seiten-Partien (<see cref="PdfSource"/> oder <see cref="DjvuSource"/>).</summary>
    public static Detection Detect(IReadOnlyList<EbookDiagram> diagrams, Func<IReadOnlyList<EbookDiagram>, List<GameTextItem>>? epubItems,
        Func<IReadOnlyList<EbookDiagram>, List<GameTextItem>>? pdfItems, CancellationToken ct, string pageSource = PdfSource)
    {
        var games = new List<(DetectedGame, string)>();
        var links = new List<GameTextLink>();
        var textItems = 0;
        var linked = new HashSet<int>();
        var withImage = diagrams.Where(d => d.ImageRef != null).ToList();
        if (epubItems != null && withImage.Count > 0)
        {
            var items = epubItems(withImage);
            textItems += items.Count(i => i.Text != null);
            // Seite im EPUB = Kapitel, in dem das Bild steht (PDF-Diagramme tragen sonst ihre PDF-Seite).
            var spine = items.Where(i => i.Text == null).GroupBy(i => i.DiagramId).ToDictionary(g => g.Key, g => g.First().Page);
            var found = EbookGameText.Games(items, withImage.ToDictionary(d => d.Id, d => d.Fen));
            var l = EbookGameText.Link(found, withImage.Select(d => (d.Id, spine.GetValueOrDefault(d.Id, -100), d.Fen)).ToList(), nearbyPages: false);
            Merge(found, l, "text:epub");
        }
        var rest = diagrams.Where(d => d.W > 0 && !linked.Contains(d.Id)).ToList();
        if (pdfItems != null && rest.Count > 0)
        {
            ct.ThrowIfCancellationRequested();
            var pdfDiagrams = diagrams.Where(d => d.W > 0).ToList();
            var items = pdfItems(pdfDiagrams);
            textItems += items.Count(i => i.Text != null);
            var found = EbookGameText.Games(items, pdfDiagrams.ToDictionary(d => d.Id, d => d.Fen));
            var l = EbookGameText.Link(found, rest.Select(d => (d.Id, d.Page, d.Fen)).ToList());
            Merge(found, l, pageSource);
        }
        return new Detection(games, links, textItems);

        void Merge(List<DetectedGame> found, List<GameTextLink> l, string source)
        {
            var map = new Dictionary<int, int>();
            foreach (var x in l)
            {
                if (!linked.Add(x.DiagramId)) continue;
                if (!map.TryGetValue(x.Game, out var gi)) { gi = games.Count; games.Add((found[x.Game], source)); map[x.Game] = gi; }
                links.Add(x with { Game = gi });
            }
        }
    }

    private static string? Clip(string? s, int max) =>
        string.IsNullOrWhiteSpace(s) ? null : s.Trim().Length <= max ? s.Trim() : s.Trim()[..max];
}

/// <summary>
/// Bücher, deren Partie-Erkennung aussteht (1.110.0), im Prozess. Doppelt eingereiht zählt einmal; geht beim Neustart
/// verloren — das nächste Öffnen des Buchs reiht es wieder ein.
/// </summary>
public class EbookGameScanQueue
{
    private readonly object _gate = new();
    private readonly Queue<int> _queue = new();
    private readonly HashSet<int> _set = new();
    private int? _running;

    public void Enqueue(int ebookId)
    {
        lock (_gate) if (_running != ebookId && _set.Add(ebookId)) _queue.Enqueue(ebookId);
    }

    public bool IsQueued(int ebookId) { lock (_gate) return _set.Contains(ebookId) || _running == ebookId; }

    public int Pending { get { lock (_gate) return _queue.Count; } }

    public bool TryTake(out int ebookId)
    {
        lock (_gate)
        {
            if (_queue.Count == 0) { ebookId = 0; return false; }
            ebookId = _queue.Dequeue();
            _set.Remove(ebookId);
            _running = ebookId;
            return true;
        }
    }

    public void Done(int ebookId) { lock (_gate) if (_running == ebookId) _running = null; }
}

/// <summary>Arbeitet die <see cref="EbookGameScanQueue"/> ab: je Takt EIN Buch in einem frischen Scope (1.110.0).</summary>
public class EbookGameScanWorker : PeriodicWorker
{
    private readonly EbookGameScanQueue _queue;

    public EbookGameScanWorker(IServiceScopeFactory scopeFactory, EbookGameScanQueue queue, ILogger<EbookGameScanWorker> logger)
        : base(scopeFactory, logger) => _queue = queue;

    protected override WorkerSchedule Schedule => WorkerSchedule.Every(TimeSpan.FromSeconds(1));
    protected override WorkerStart Start => WorkerStart.After(TimeSpan.FromSeconds(20));
    protected override void LogFailure(Exception ex) => Logger.LogError(ex, "E-Book-Partie-Erkennung: Durchlauf fehlgeschlagen");

    protected override async Task StepAsync(IServiceProvider services, CancellationToken ct)
    {
        if (!_queue.TryTake(out var ebookId)) return;
        try { await services.GetRequiredService<EbookGameScanService>().ScanAsync(ebookId, ct: ct); }
        finally { _queue.Done(ebookId); }
    }
}
