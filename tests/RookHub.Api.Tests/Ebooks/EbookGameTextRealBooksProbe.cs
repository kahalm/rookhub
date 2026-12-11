using System.Collections.Concurrent;
using System.Globalization;
using System.Text;
using System.Text.Json;
using RookHub.Api.Models;
using RookHub.Api.Services.Ebooks;

namespace RookHub.Api.Tests.Ebooks;

/// <summary>
/// Messwerkzeug für die Partie-Erkennung an ECHTEN Büchern (läuft nur mit <c>RH_GAMESCAN_DIR</c>): je Buch
/// <c>d&lt;id&gt;.tsv</c> (Diagramme: Id, Seite, X, Y, W, H, FEN, Bild, Font) und <c>f&lt;id&gt;.tsv</c> (Format, abgeleitet,
/// Pfad — relativ zu <c>RH_GAMESCAN_LIBRARY</c> oder absolut) im Ordner. Schreibt <c>report-&lt;id&gt;.txt</c> daneben und
/// <c>summary.tsv</c> (Id, Status, Diagramme, Textstücke, erkannte Partien, verknüpfte Partien, verknüpfte Diagramme,
/// davon Fragmente ab Zug N: Partien, Diagramme).
/// Der gelesene Text kommt nach <c>cache/</c> (der PDF-Text ist der teure Teil) — Parser-Änderungen messen sich dann in
/// Sekunden. <c>RH_GAMESCAN_BOOKS</c>: nur diese Ids; <c>RH_GAMESCAN_DEBUG=1</c>: alle erkannten Partien in den Bericht.
/// </summary>
public class EbookGameTextRealBooksProbe
{
    [Fact]
    public void Probe_RealBooks_WritesReport()
    {
        var dir = Environment.GetEnvironmentVariable("RH_GAMESCAN_DIR");
        var lib = Environment.GetEnvironmentVariable("RH_GAMESCAN_LIBRARY");
        if (string.IsNullOrEmpty(dir) || string.IsNullOrEmpty(lib)) return;
        var only = Environment.GetEnvironmentVariable("RH_GAMESCAN_BOOKS");
        var debug = Environment.GetEnvironmentVariable("RH_GAMESCAN_DEBUG") == "1";
        var cache = Path.Combine(dir, "cache");
        Directory.CreateDirectory(cache);
        var lines = new ConcurrentDictionary<int, string>();
        var books = Directory.GetFiles(dir, "d*.tsv").Select(f => Path.GetFileNameWithoutExtension(f)[1..])
            .Where(id => string.IsNullOrEmpty(only) || only.Split(',').Contains(id)).ToList();
        Parallel.ForEach(books, new ParallelOptions { MaxDegreeOfParallelism = 6 }, id =>
        {
            var diagrams = File.ReadAllLines(Path.Combine(dir, $"d{id}.tsv")).Where(l => l.Length > 0).Select(l => l.Split('\t')).Select(p => new EbookDiagram
            {
                Id = int.Parse(p[0]), Page = int.Parse(p[1]), X = D(p[2]), Y = D(p[3]), W = D(p[4]), H = D(p[5]), Fen = p[6],
                ImageRef = p.Length > 7 && p[7].Length > 0 ? p[7] : null, FontFamily = p.Length > 8 && p[8].Length > 0 ? p[8] : null,
            }).Where(EbookDiagramVisibility.IsReadable).ToList();
            var files = File.ReadAllLines(Path.Combine(dir, $"f{id}.tsv")).Select(l => l.Split('\t')).ToList();
            // Wie der Dienst: EPUB nur das Original, PDF das Original vor dem abgeleiteten.
            string? Find(string format) => files.Where(f => f[0] == format && (format != "epub" || f[1] == "0")).OrderBy(f => f[1])
                .Select(f => Path.Combine(lib, f[2])).FirstOrDefault(File.Exists);
            var epub = Find("epub"); var pdf = Find("pdf");
            // Wie der Dienst (1.141.0): ist das PDF nur die Lesefassung (abgeleitet, ohne Text), liest die Erkennung die DjVu.
            var djvu = files.Any(f => f[0] == "pdf" && f[1] == "0") ? null : Find("djvu");
            List<GameTextItem> Cached(string fmt, string path, IReadOnlyList<EbookDiagram> ds)
            {
                var file = Path.Combine(cache, $"{id}-{fmt}.json");
                if (File.Exists(file)) return JsonSerializer.Deserialize<List<GameTextItem>>(File.ReadAllText(file))!;
                var items = fmt == "epub" ? EbookGameStreams.FromEpub(path, ds, CancellationToken.None)
                    : fmt == "djvu" ? EbookGameStreams.FromDjvu(path, ds, CancellationToken.None)
                    : EbookGameStreams.FromPdf(path, ds, CancellationToken.None);
                File.WriteAllText(file, JsonSerializer.Serialize(items));
                return items;
            }
            var sw = System.Diagnostics.Stopwatch.StartNew();
            EbookGameScanService.Detection det;
            var all = new List<(string Fmt, List<DetectedGame> Games)>();
            try
            {
                det = EbookGameScanService.Detect(diagrams,
                    epub == null ? null : ds => { var it = Cached("epub", epub, ds); all.Add(("epub", EbookGameText.Games(it, ds.ToDictionary(d => d.Id, d => d.Fen)))); return it; },
                    djvu != null ? ds => { var it = Cached("djvu", djvu, ds); all.Add(("djvu", EbookGameText.Games(it, ds.ToDictionary(d => d.Id, d => d.Fen)))); return it; }
                    : pdf == null ? null : ds => { var it = Cached("pdf", pdf, ds); all.Add(("pdf", EbookGameText.Games(it, ds.ToDictionary(d => d.Id, d => d.Fen)))); return it; },
                    CancellationToken.None, djvu != null ? EbookGameScanService.DjvuSource : EbookGameScanService.PdfSource);
            }
            catch (Exception ex)
            {
                lines[int.Parse(id)] = $"{id}\terror\t{diagrams.Count}\t0\t0\t0\t0\t{ex.GetType().Name}";
                return;
            }
            var status = det.TextItems == 0 ? "no-text" : det.Links.Count > 0 ? "linked" : "none";
            var report = new StringBuilder();
            report.AppendLine($"Buch {id}: {diagrams.Count} Diagramme, {det.TextItems} Textstücke, {det.Games.Count} Partien verknüpft, {det.Links.Count} Diagramme, {sw.Elapsed.TotalSeconds:0.0} s");
            foreach (var g in det.Games.Select((g, i) => (g, i)))
            {
                report.AppendLine($"  [{g.i}] {g.g.Source} {g.g.Game.White} – {g.g.Game.Black} | {g.g.Game.Event} | {g.g.Game.Date} | {g.g.Game.Result} | {g.g.Game.Sans.Count} Halbzüge, S. {g.g.Game.StartPage}-{g.g.Game.EndPage}{(g.g.Game.StartFen != null ? $" | ab {g.g.Game.StartFen}" : "")}");
                report.AppendLine($"      {string.Join(' ', g.g.Game.Sans.Take(24))}{(g.g.Game.Sans.Count > 24 ? " …" : "")}");
                foreach (var l in det.Links.Where(l => l.Game == g.i))
                {
                    var d = diagrams.First(x => x.Id == l.DiagramId);
                    report.AppendLine($"      Diagramm {l.DiagramId} S.{d.Page} → Halbzug {l.Ply} (Abw. {l.Squares}) {d.Fen}");
                }
            }
            if (debug)
                foreach (var (fmt, games) in all)
                {
                    report.AppendLine($"== alle Partien {fmt}");
                    foreach (var g in games)
                        report.AppendLine($"  {g.White} – {g.Black} | {g.Event} | {g.Result} | {g.Sans.Count} | S.{g.StartPage}-{g.EndPage} | Marker {string.Join(',', g.Markers.Select(m => $"{m.Key}@{m.Value}"))} | {string.Join(' ', g.Sans)}");
                }
            File.WriteAllText(Path.Combine(dir, $"report-{id}.txt"), report.ToString());
            lines[int.Parse(id)] = $"{id}\t{status}\t{diagrams.Count}\t{det.TextItems}\t{all.Sum(a => a.Games.Count)}\t{det.Games.Count}\t{det.Links.Count}\t{det.Games.Count(g => g.Game.StartFen != null)}\t{det.Links.Count(l => det.Games[l.Game].Game.StartFen != null)}";
        });
        File.WriteAllLines(Path.Combine(dir, "summary.tsv"), lines.OrderBy(k => k.Key).Select(k => k.Value));
    }

    private static double D(string s) => double.Parse(s, CultureInfo.InvariantCulture);
}
