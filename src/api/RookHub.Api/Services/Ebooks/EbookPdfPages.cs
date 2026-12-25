using UglyToad.PdfPig;
using UglyToad.PdfPig.Content;

namespace RookHub.Api.Services.Ebooks;

/// <summary>
/// Seiten eines PDF für die Textebene, Seite für Seite (1.140.0, #6548). <c>PdfDocument.GetPages()</c> bricht beim ersten
/// Fehler das ganze Buch ab — eine kaputte eingebettete Schrift (ClearScan „Ringsmall“ in einem Acrobat-Scan) wirft beim
/// Lesen EINER Seite, und PdfPig kann dabei Hunderte MB bis zum <see cref="OutOfMemoryException"/> verbrauchen. Hier fehlt dann
/// nur die Textebene dieser Seite (<see cref="TextPage.Page"/> = <c>null</c>); ab <see cref="MaxFailures"/> kaputten Seiten
/// — bei Speichermangel oder verschwundener Datei sofort — wird die restliche Textebene übersprungen, die Seiten zählen aber weiter (Scan-Erkennung
/// rendert sie mit pdftoppm).
/// </summary>
public static class EbookPdfPages
{
    /// <summary>So viele Seiten mit unlesbarer Textebene, dann wird der Rest übersprungen.</summary>
    public const int MaxFailures = 3;

    /// <summary>Eine Seite: Nummer, Seite samt Wörtern (ohne Diagramm-Fonts) — oder <c>null</c>, wenn ihre Textebene nicht lesbar ist.</summary>
    /// <param name="Unavailable">Grund, warum die Seite GERADE nicht lesbar war (Speicher, Datei oder Laufwerk weg) — ein späterer Lauf
    /// kann sie lesen.</param>
    /// <param name="Skipped">Nicht mehr versucht, weil davor zu viele Seiten scheiterten.</param>
    public sealed record TextPage(int Number, Page? Page, List<PageWord> Words, string? Unavailable = null, bool Skipped = false);

    /// <summary>Nach so vielen Seiten wird das Dokument neu geöffnet: PdfPig hält Schriften und Objekte je Dokument fest — bei
    /// einem ClearScan-Scan mit eigenen Schriften je Seite (#6548: 457 Seiten, je Seite ~70 MB) wuchs der Speicher in einem
    /// Stück auf viele GB (externer Worker: Exit -9, Server: OutOfMemory in der Schrift „Ringsmall“ — die Schrift selbst ist
    /// heil, es fehlte nur Speicher). Gemessen an #6548: neu geöffnet alle 4 Seiten Spitze 1,0 GB (225 s), alle 10 Seiten
    /// 1,7 GB (192 s), alle 457 Seiten lesbar; ohne Neuöffnen nach 45 Seiten 2 GB und Stillstand.</summary>
    public const int ChunkPages = 5;

    private static ParsingOptions Options => new() { UseLenientParsing = true, SkipMissingFonts = true };

    /// <summary>Alle Seiten der Datei, das Dokument alle <see cref="ChunkPages"/> Seiten frisch geöffnet. Eine Seite gilt nur
    /// bis zur nächsten — danach kann ihr Dokument schon geschlossen sein.</summary>
    public static IEnumerable<TextPage> Read(string pdfPath, ILogger? logger, string what, CancellationToken ct)
    {
        int total;
        using (var probe = PdfDocument.Open(pdfPath, Options)) total = probe.NumberOfPages;
        PdfDocument? doc = null;
        try
        {
            foreach (var tp in Read(total, n =>
            {
                if (doc == null || (n - 1) % ChunkPages == 0)
                {
                    doc?.Dispose();
                    doc = null;
                    try { doc = PdfDocument.Open(pdfPath, Options); }
                    // Eben ließ sie sich noch öffnen: das liegt an der Datei oder am Laufwerk, nicht an dieser Seite.
                    catch (Exception ex) when (ex is not (OutOfMemoryException or OperationCanceledException)) { throw new IOException("The file can no longer be opened.", ex); }
                }
                var p = doc.GetPage(n);
                return (p, EbookDiagramExtractor.PageWords(p));
            }, logger, what, ct))
                yield return tp;
        }
        finally { doc?.Dispose(); }
    }

    /// <summary>Kern mit austauschbarem Seitenleser (Tests).</summary>
    internal static IEnumerable<TextPage> Read(int total, Func<int, (Page? Page, List<PageWord> Words)> load, ILogger? logger, string what,
        CancellationToken ct)
    {
        var failures = 0;
        for (var n = 1; n <= total; n++)
        {
            ct.ThrowIfCancellationRequested();
            if (failures >= MaxFailures) { yield return new TextPage(n, null, [], Skipped: true); continue; }
            TextPage result;
            try
            {
                var (page, words) = load(n);
                result = new TextPage(n, page, words);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                failures++;
                var passing = IsPassing(ex);
                if (passing) failures = MaxFailures;
                var message = ex.Message.Length > 160 ? ex.Message[..160] + "…" : ex.Message;
                logger?.LogWarning("{What}: Textebene von Seite {Page} unlesbar ({Error}: {Message}){Rest}", what, n, ex.GetType().Name,
                    message.ReplaceLineEndings(" "), failures >= MaxFailures ? " — restliche Textebene übersprungen" : "");
                if (ex is OutOfMemoryException || ex.InnerException is OutOfMemoryException) GC.Collect();
                result = new TextPage(n, null, [], passing ? $"{ex.GetType().Name}: {message}" : null);
            }
            yield return result;
        }
    }

    /// <summary>Liegt der Fehler am Rechner (Speicher, Datei, Laufwerk, Zugriff) und nicht am Inhalt? Ein vorzeitiges Dateiende gehört
    /// zum Inhalt.</summary>
    internal static bool IsPassing(Exception ex)
    {
        for (var e = ex; e != null; e = e.InnerException)
            if (e is OutOfMemoryException or UnauthorizedAccessException || (e is IOException && e is not EndOfStreamException)) return true;
        return false;
    }
}
