using System.Diagnostics;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using RookHub.Api.Data;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Ebooks;

/// <summary>
/// Wandelt Bücher, die NUR als DJVU vorliegen, in ein PDF um (<c>ddjvu -format=pdf</c>, djvulibre im API-Image), damit der
/// Browser-Leser sie zeigt (0.770.0). Seit 0.775.4 auch übergroße Scan-PDFs (<see cref="EbookFormats.IsHeavyPdf"/>): aus
/// der beiliegenden DJVU oder neu gerendert in 150 dpi — der Leser nimmt dann diese Lesefassung (<see cref="EbookFormats.Primary"/>). Ziel: <c>&lt;Root&gt;/converted/&lt;id&gt;.pdf</c>, eingetragen als zusätzliche
/// <see cref="EbookFile"/> mit <see cref="EbookFile.Derived"/>. Seit 0.837.5 mit <see cref="ReadingDpi"/> und JPEG-Qualität
/// <see cref="DjvuQuality"/>: ohne diese Angaben schrieb <c>ddjvu</c> die Scan-Auflösung fast unkomprimiert (Euwe's Best
/// Games: 28-MB-DJVU → 622-MB-PDF, der Leser lud minutenlang), jetzt etwa ein Siebtel. Ein Buch, das schon eine
/// Lesefassung aus der DJVU hat und wieder <see cref="EbookConversionState.Pending"/> ist, bekommt sie neu (gleicher Pfad,
/// gleiche Seiten — Diagramme und Lesestände bleiben).
/// Eine Lesefassung hat alle Seiten des Originals oder wird nicht abgelegt.
/// Ein Buch je Durchlauf, Zeitdeckel 30 min je Werkzeug-Aufruf; danach Titelbild/Diagramme neu vormerken. Vorher werden
/// Seitenzahl und Seitengrößen geprüft (<see cref="EbookDjvuPages"/>, <see cref="EbookPdfRender"/>); ein Buch über der Grenze
/// oder eines, das den Dienst mehrmals ohne geordnetes Ende abbrach (<see cref="EbookDiagramAttempts"/>), wird
/// <see cref="EbookConversionState.Failed"/>.
/// </summary>
public class EbookDjvuConverter : PeriodicWorker
{
    public static readonly TimeSpan MaxRuntime = TimeSpan.FromMinutes(30);

    /// <summary>Alle Portionen eines neu gerenderten PDFs zusammen (gemessen rund 0,6 s je Seite, 3 000 Seiten ≈ 30 min).</summary>
    public static readonly TimeSpan MaxRasterRuntime = TimeSpan.FromHours(2);
    private readonly EbookStorage _storage;

    public EbookDjvuConverter(IServiceScopeFactory scopeFactory, EbookStorage storage, ILogger<EbookDjvuConverter> logger)
        : base(scopeFactory, logger) => _storage = storage;

    protected override WorkerSchedule Schedule => WorkerSchedule.Every(TimeSpan.FromSeconds(30));
    protected override WorkerStart Start => WorkerStart.After(TimeSpan.FromSeconds(90));
    protected override bool Enabled => _storage.Root != null;
    protected override void LogDisabled() => Logger.LogInformation("E-Book-Umwandlung DJVU→PDF: kein Ebooks:Root konfiguriert — Dienst aus");
    protected override void LogFailure(Exception ex) => Logger.LogError(ex, "E-Book-Umwandlung DJVU→PDF: Durchlauf fehlgeschlagen");

    protected override async Task StepAsync(IServiceProvider services, CancellationToken ct)
    {
        var db = services.GetRequiredService<AppDbContext>();
        var options = services.GetRequiredService<IOptions<EbookOptions>>().Value;
        var ebook = await db.Ebooks.Include(b => b.Files)
            .Where(b => b.ConversionState == EbookConversionState.Pending).OrderBy(b => b.Id).FirstOrDefaultAsync(ct);
        if (ebook == null) return;
        var djvu = ebook.Files.FirstOrDefault(f => f.Format == "djvu");
        var heavy = ebook.Files.FirstOrDefault(f => EbookFormats.IsHeavyPdf(f, ebook.PageCount));
        // Neu erzeugen (0.837.5): vorhandene Lesefassung aus der DJVU, das Buch steht wieder auf „ausstehend“
        var redo = djvu != null ? ebook.Files.FirstOrDefault(f => f.Format == "pdf" && f.Derived) : null;
        if (redo == null && !EbookFormats.NeedsReadingPdf(ebook.Files, ebook.PageCount))
        {
            ebook.ConversionState = EbookConversionState.NotNeeded;
            await db.SaveChangesAsync(ct);
            return;
        }
        var relative = EbookStorage.ConvertedPdfPath(ebook.Id);
        var target = _storage.ResolvePath(EbookSource.Upload, relative);
        Directory.CreateDirectory(Path.GetDirectoryName(target)!);
        var tmp = target + ".part";
        // Ein Buch, das den Dienst schon mehrmals mitten in der Umwandlung beendet hat, nicht wieder anfassen.
        var attempts = new EbookDiagramAttempts(_storage.Root, EbookDiagramAttempts.Conversion);
        // DJVU (klein, verlustarm) vor dem Neu-Rendern des übergroßen PDFs.
        bool ok;
        try
        {
            if (!attempts.TryBegin(ebook.Id))
            {
                Logger.LogWarning("E-Book {EbookId}: Umwandlung {Max}× ohne Ende abgebrochen — als Fehler abgeschlossen", ebook.Id, EbookDiagramAttempts.MaxAttempts);
                ok = false;
            }
            else ok = djvu != null
                ? await ConvertDjvuAsync(options, ebook.Id, _storage.ResolveFile(ebook, djvu), tmp, ct)
                : heavy != null && await RasterizeAsync(options, ebook.Id, _storage.ResolveFile(ebook, heavy), tmp, ct);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            // 0.872.0: Ein Fehler beim Umwandeln (z. B. „kein lesbares JPEG“ aus einem Riesenseiten-Scan, #2496) gilt als
            // fehlgeschlagen. Vorher flog er aus dem Durchlauf, das Buch blieb „ausstehend“, wurde alle 30 s neu versucht,
            // hielt die ganze Warteschlange auf und trieb die API am 29.10. in einen OutOfMemory-Absturz.
            Logger.LogWarning(ex, "E-Book {EbookId}: Umwandlung abgebrochen", ebook.Id);
            ok = false;
        }
        finally
        {
            attempts.End(ebook.Id);
            EbookTempFiles.DeleteBeside(tmp);
        }
        if (!ok || !File.Exists(tmp) || new FileInfo(tmp).Length == 0)
        {
            if (File.Exists(tmp)) File.Delete(tmp);
            ebook.ConversionState = EbookConversionState.Failed;
            Logger.LogWarning("E-Book {EbookId}: Lesefassung als PDF fehlgeschlagen", ebook.Id);
            await db.SaveChangesAsync(ct);
            await EbookProcessing.NotifyIfReadyAsync(services, ebook, ct);
            return;
        }
        var source = djvu ?? heavy!;
        File.Move(tmp, target, overwrite: true);
        if (redo != null)
        {
            // Nur die Datei ist neu: Seiten, Titelbild und Diagramme bleiben gültig
            redo.SizeBytes = new FileInfo(target).Length;
            ebook.ConversionState = EbookConversionState.Done;
            ebook.UpdatedAt = DateTime.UtcNow;
            await db.SaveChangesAsync(ct);
            Logger.LogInformation("E-Book {EbookId}: Lesefassung aus DJVU neu erzeugt ({Bytes} Bytes)", ebook.Id, redo.SizeBytes);
            return;
        }
        ebook.Files.Add(new EbookFile
        {
            Format = "pdf", RelativePath = relative, Derived = true,
            FileName = Path.GetFileNameWithoutExtension(source.FileName) + (djvu == null ? " (lesefassung).pdf" : ".pdf"), SizeBytes = new FileInfo(target).Length,
        });
        ebook.ConversionState = EbookConversionState.Done;
        // Seitenzahl kommt mit dem Titelbild (pdfinfo); Diagramme: Scans → wird „unsupported", aber geprüft.
        if (ebook.CoverState != EbookCoverState.Done) ebook.CoverState = EbookCoverState.Pending;
        ebook.DiagramState = EbookDiagramState.Pending;
        ebook.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync(ct);
        Logger.LogInformation("E-Book {EbookId}: Lesefassung als PDF aus {Format} ({Bytes} Bytes)", ebook.Id, source.Format, new FileInfo(target).Length);
    }

    /// <summary>Lesefassung einer DJVU mit <c>ddjvu</c>, nachdem Seitenzahl und Seitengrößen geprüft sind.</summary>
    private async Task<bool> ConvertDjvuAsync(EbookOptions options, int ebookId, string djvu, string output, CancellationToken ct)
    {
        if (EbookDjvuPages.Reject(djvu, ReadingDpi) is { } reason)
        {
            Logger.LogWarning("E-Book {EbookId}: DJVU nicht umgewandelt: {Reason}", ebookId, reason);
            return false;
        }
        return await RunAsync(options.DdjvuPath, ["-format=pdf", $"-scale={ReadingDpi}", $"-quality={DjvuQuality}", djvu, output], MaxRuntime,
            EbookToolLimits.MaxReadingPdfBytes, ct);
    }

    /// <summary>Lesefassung eines übergroßen Scan-PDFs: Seiten mit <c>pdftoppm</c> in 150 dpi als JPEG (Qualität 80), in
    /// Portionen zu 20 Seiten, und unverändert in ein neues PDF (<see cref="ImagePdfWriter"/>). Übergroße Seiten kommen in weniger
    /// dpi und kleineren Portionen (<see cref="EbookPdfRender"/>). Alle Seiten oder keine: fehlt eine, hätten die folgenden eine
    /// falsche Nummer, und Diagramme wie Lesestände hängen an der Seitennummer — dann <c>false</c>, der Leser nimmt das
    /// Original.</summary>
    private async Task<bool> RasterizeAsync(EbookOptions options, int ebookId, string pdf, string output, CancellationToken ct)
    {
        const int dpi = ReadingDpi, batch = 20;
        var dir = output + ".pages";
        if (Directory.Exists(dir)) Directory.Delete(dir, true);   // Reste eines abgebrochenen Laufs wären fremde Seiten
        Directory.CreateDirectory(dir);
        var clock = Stopwatch.StartNew();
        try
        {
            using var writer = new ImagePdfWriter(File.Create(output));
            var pages = 0;
            for (var first = 1; first == 1 || first <= pages; first += batch)
            {
                var (count, sizes) = await EbookPdfRender.PageSizesAsync(options.PdfinfoPath, pdf, first, first + batch - 1, ct);
                if (first == 1)
                {
                    if (count is not > 0)
                    {
                        Logger.LogWarning("E-Book {EbookId}: Seitenzahl des PDFs nicht lesbar", ebookId);
                        return false;
                    }
                    pages = count.Value;
                }
                var last = Math.Min(pages, first + batch - 1);
                foreach (var run in EbookPdfRender.Runs(first, last, p => EbookPdfRender.Plan(sizes.TryGetValue(p, out var size) ? size : null, dpi)))
                {
                    var left = MaxRasterRuntime - clock.Elapsed;
                    if (left <= TimeSpan.Zero) throw new TimeoutException("Rendering the reading copy takes too long.");
                    var tool = await ExternalProcess.RunAsync(options.PdftoppmPath,
                        [.. run.Render.Args, "-jpeg", "-jpegopt", "quality=80", "-f", run.First.ToString(), "-l", run.Last.ToString(), pdf, Path.Combine(dir, "p")],
                        left < MaxRuntime ? left : MaxRuntime, ct, EbookToolLimits.For(MaxJpegPageBytes));
                    var files = Directory.GetFiles(dir, "*.jpg").ToLookup(EbookScanDiagramExtractor.PageOf);
                    for (var page = run.First; page <= run.Last; page++)
                    {
                        var jpeg = files[page].FirstOrDefault() is { } file ? await File.ReadAllBytesAsync(file, ct) : null;
                        // pdftoppm meldet bei kaputten Bilddaten oft einen Fehler, liefert die Seiten aber trotzdem — das genügt.
                        // Wurde es beendet, kann auch eine vorhandene Seite abgeschnitten sein.
                        if (tool.Killed || jpeg is not [.., 0xFF, 0xD9])
                        {
                            Logger.LogWarning("E-Book {EbookId}: Seite {Page} von {Pages} nicht gerendert (Exit {Code}): {Err}",
                                ebookId, page, pages, tool.ExitCode, tool.StdErr.Length > 300 ? tool.StdErr[..300] : tool.StdErr);
                            return false;
                        }
                        writer.AddJpegPage(jpeg, dpi);
                    }
                    foreach (var file in files.SelectMany(f => f)) File.Delete(file);
                    if (writer.Length > EbookToolLimits.MaxReadingPdfBytes) throw new InvalidDataException("The reading copy is too large.");
                }
            }
            writer.Finish();
            return true;
        }
        finally
        {
            try { Directory.Delete(dir, true); } catch (IOException) { /* egal */ }
        }
    }

    /// <summary>Auflösung der Lesefassung übergroßer Scans und (seit 0.837.5) der DJVU-Umwandlung.</summary>
    public const int ReadingDpi = 150;

    /// <summary>JPEG-Qualität der Hintergrundebene bei der DJVU-Umwandlung (Diagramme bleiben bei 150 dpi gut lesbar).</summary>
    public const int DjvuQuality = 60;

    /// <summary>Größte Bilddatei einer Seite: 4 Byte je Pixel — so groß wird ein JPEG nie.</summary>
    private const long MaxJpegPageBytes = 4 * EbookPdfRender.MaxGrayPageBytes;

    private async Task<bool> RunAsync(string exe, string[] args, TimeSpan timeout, long maxFileBytes, CancellationToken ct)
    {
        // Gemeinsamer Starter (R3-006): Kill auch beim Abbruch von außen, Ausgabe gedeckelt.
        var run = await ExternalProcess.RunAsync(exe, args, timeout, ct, EbookToolLimits.For(maxFileBytes));
        if (run.NotFound) Logger.LogWarning("ddjvu nicht verfügbar: {Message}", run.StdErr);
        return run.Succeeded;
    }
}
