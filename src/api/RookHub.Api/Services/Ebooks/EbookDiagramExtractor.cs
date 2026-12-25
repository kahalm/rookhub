using RookHub.Api.Models;
using UglyToad.PdfPig;
using UglyToad.PdfPig.Content;

namespace RookHub.Api.Services.Ebooks;

/// <summary>
/// Liest die Diagramme eines PDF (Stufe 1: digital gesetzte Bücher mit Schach-Font). PdfPig liefert je Buchstabe
/// Schriftname, Unicode-Wert und Glyph-Rechteck; Zeichen eines bekannten Diagramm-Fonts werden zu Feldern
/// (<see cref="ChessDiagramFonts"/>), der <see cref="DiagramGridBuilder"/> macht daraus Bretter. Normaler Text liefert
/// Nummer, Überschrift und Zugrecht. Koordinaten: PdfPig rechnet vom linken UNTEREN Rand; hier wird auf links OBEN
/// gespiegelt und am Ende als Anteil der Seite abgelegt. Ohne Schach-Font übernimmt der
/// <see cref="EbookScanDiagramExtractor"/> (Scans, 0.776.0); eine OCR-Textebene dient dann der Lösungssuche.
/// </summary>
public class EbookDiagramExtractor
{
    private readonly ILogger<EbookDiagramExtractor> _logger;
    private readonly EbookScanDiagramExtractor? _scanner;

    public EbookDiagramExtractor(ILogger<EbookDiagramExtractor> logger, EbookScanDiagramExtractor? scanner = null)
    {
        _logger = logger;
        _scanner = scanner;
    }

    /// <param name="Incomplete">Grund, warum eine Quelle diesmal nicht (ganz) gelesen wurde, obwohl ein späterer Lauf sie lesen kann:
    /// reicht für ein Buch ohne Diagramme, ersetzt aber keine vorhandenen.</param>
    /// <param name="UnreadPages">Seiten, die sich nicht lesen ließen; über ihre Diagramme sagt der Lauf nichts. <c>null</c> = nicht bekannt.</param>
    /// <param name="UnreadImages">Dasselbe für Bilder im EPUB (<see cref="EbookDiagram.ImageRef"/>).</param>
    public sealed record Result(List<EbookDiagram> Diagrams, bool FontFound, int Pages, int Solutions = 0, string? Incomplete = null,
        IReadOnlyList<int>? UnreadPages = null, IReadOnlyCollection<string>? UnreadImages = null);


    /// <param name="scanPdfPath">PDF für die Scan-Erkennung (die leichte Lesefassung, falls es eine gibt); <c>null</c> = <paramref name="pdfPath"/>.</param>
    /// <remarks>Scan-Bretter mit unplausibler Lesung kommen immer als <see cref="EbookDiagramVisibility.Unread"/> (0.947.0, vorher nur
    /// im Ergänzen-Modus) — siehe <see cref="EbookScanDiagramExtractor.Scan"/>.</remarks>
    /// <param name="language">Buchsprache für die Zugrecht-Buchstaben („B“ = Black/Blancas); <c>null</c> = aus dem Text bestimmen.</param>
    public Result Extract(string pdfPath, int ebookId, CancellationToken ct, string? scanPdfPath = null, string? language = null)
    {
        var diagrams = new List<EbookDiagram>();
        var fontFound = false;
        var lines = new List<PageLine>();
        // Für die Lösungssuche: je Diagramm Seite, Spalte, Unterkante (Punkte), FEN, Nummer.
        var meta = new List<(int Index, int Page, int Column, double Bottom, string Fen, bool SideKnown, string? Label)>();
        var pages = 0;
        var unread = new List<int>();
        string? incomplete = null;
        var sizes = new Dictionary<int, (double W, double H)>();
        // Bildunterschriften „White/Black to move“ je Seite (0.823.0): Zugrecht für Scan-Bretter ohne Dreieck.
        var captions = new Dictionary<int, List<(char Side, double Xc, double Yc)>>();
        // Seite für Seite (1.140.0, #6548): eine Seite mit kaputter Schrift kostet nur ihre Textebene, nicht das Buch.
        foreach (var tp in EbookPdfPages.Read(pdfPath, _logger, $"E-Book {ebookId}", ct))
        {
            pages++;
            if (tp.Unavailable != null) incomplete ??= $"text of page {tp.Number}: {tp.Unavailable}";
            if (tp.Page is not { } page) { unread.Add(tp.Number); continue; }
            var words = tp.Words;
            var width = page.Width;
            var height = page.Height;
            sizes[page.Number] = (width, height);
            if (width <= 0 || height <= 0) continue;
            var glyphs = new List<DiagramGlyph>();
            foreach (var letter in page.Letters)
            {
                var family = ChessDiagramFonts.Detect(letter.FontName);
                if (family == null) continue;
                fontFound = true;
                if (string.IsNullOrEmpty(letter.Value)) continue;
                // Leerzeichen gar nicht erst nehmen: sie stehen auch AUSSERHALB der Bretter (Zeilenende) und ketten sonst
                // Nachbarbretter zusammen; ein fehlendes Feld gilt ohnehin als leer (DiagramGridBuilder).
                var folded = ChessDiagramFonts.Fold(letter.Value[0]);
                if (folded == ' ' || folded == '\u00A0') continue;
                var sq = family.Map(letter.Value[0]);
                if (sq == null) continue;
                // Lage über die DICKTE (Grundlinie, Vorschub) statt über das Tintenrechteck: das ist je Figur verschieden
                // groß (Bauer schmal, leeres Feld flach), die Dickte dagegen ist bei Diagramm-Fonts genau ein Feld.
                var start = letter.StartBaseLine;
                var adv = letter.EndBaseLine.X - start.X;
                if (adv <= 0.5) adv = letter.PointSize;
                var cx = start.X + adv / 2;
                // Felder stehen etwa 0,2 Feld unter bis 0,8 Feld über der Grundlinie.
                var cy = height - (start.Y + adv * 0.3);
                glyphs.Add(new DiagramGlyph(cx, cy, adv, adv, sq.Value, family.Name));
            }

            lines.AddRange(ToLines(page.Number, width, words));
            captions[page.Number] = ScanCaptionSide.Captions(words);
            if (glyphs.Count < 32) continue;

            foreach (var d in DiagramGridBuilder.Build(glyphs, words))
            {
                var fen = $"{d.Board} {d.Side} {DiagramGridBuilder.GuessCastling(d.Board)} - 0 1";
                meta.Add((diagrams.Count, page.Number, d.X0 >= width * 0.48 ? 1 : 0, d.Y1, fen, d.SideKnown, d.Label));
                diagrams.Add(new EbookDiagram
                {
                    EbookId = ebookId,
                    Page = page.Number,
                    X = Clamp(d.X0 / width), Y = Clamp(d.Y0 / height),
                    W = Clamp((d.X1 - d.X0) / width), H = Clamp((d.Y1 - d.Y0) / height),
                    Fen = fen,
                    Label = d.Label,
                    Caption = d.Caption,
                    SideKnown = d.SideKnown,
                    FontFamily = d.Family,
                });
            }
        }

        // Kein Schach-Font: vielleicht ein Scan (0.776.0) — Bretter aus den gerenderten Seiten, OCR-Text (falls da) für Lösungen.
        var scanned = false;
        if (!fontFound && _scanner != null && pages > 0)
        {
            scanned = true;
            unread.Clear();   // ohne Textebene lesbar: jetzt zählt das Seitenbild
            var boards = _scanner.Scan(scanPdfPath ?? pdfPath, pages, ct, unread);
            var sides = ScanSides(boards, captions, sizes, lines, language, ebookId);
            for (var i = 0; i < boards.Count; i++)
            {
                var b = boards[i];
                var known = sides[i];
                if (b.Unread)
                {
                    // Ohne Lösungssuche: die Stellung ist unplausibel gelesen.
                    diagrams.Add(new EbookDiagram
                    {
                        EbookId = ebookId, Page = b.Page,
                        X = Clamp(b.X), Y = Clamp(b.Y), W = Clamp(b.W), H = Clamp(b.H),
                        Fen = $"{b.Board} {known ?? 'w'} - - 0 1", SideKnown = known != null,
                        FontFamily = EbookDiagramVisibility.Unread, Confidence = 0,
                    });
                    continue;
                }
                var (pw, ph) = sizes.GetValueOrDefault(b.Page, (1.0, 1.0));
                var side = known ?? 'w';
                var fen = $"{b.Board} {side} {DiagramGridBuilder.GuessCastling(b.Board)} - 0 1";
                meta.Add((diagrams.Count, b.Page, b.X >= 0.48 ? 1 : 0, (b.Y + b.H) * ph, fen, known != null, null));
                diagrams.Add(new EbookDiagram
                {
                    EbookId = ebookId, Page = b.Page,
                    X = Clamp(b.X), Y = Clamp(b.Y), W = Clamp(b.W), H = Clamp(b.H),
                    Fen = fen, SideKnown = known != null, FontFamily = b.Confidence != null ? "cnn" : "scan", Confidence = b.Confidence,
                });
            }
        }

        var solutions = diagrams.Count == 0 ? new Dictionary<int, FoundSolution>() : EbookSolutionFinder.Match(meta, lines);
        foreach (var (index, sol) in solutions)
        {
            var d = diagrams[index];
            var parts = d.Fen.Split(' ');
            // Zugrecht + Zugnummer aus der Lösung („34...“ = Schwarz am Zug, Zug 34) — die Buchnotation passt dann.
            d.Fen = $"{parts[0]} {sol.Side} {parts[2]} - 0 {sol.FirstMoveNumber}";
            d.SideKnown = true;
            d.SolutionUci = Clip(string.Join(' ', sol.Uci), 1200);
            d.SolutionSan = Clip(string.Join(' ', sol.San), 1500);
            d.SolutionText = sol.Text;
            d.SolutionPage = sol.Page;
            d.SolutionSource = "book";
        }
        _logger.LogInformation("E-Book {EbookId}: {Count} Diagramme auf {Pages} Seiten, {Solutions} mit Lösung (Schach-Font {Found})",
            ebookId, diagrams.Count, pages, solutions.Count, fontFound);
        return new Result(diagrams, fontFound || scanned, pages, solutions.Count, incomplete, unread);
    }

    /// <summary>Zugrecht je Scan-Brett: Marke neben dem Brett, für das ganze Buch gedeutet und am Text gegengeprüft
    /// (<see cref="EbookSideMarks"/>), sonst Bildunterschrift; <c>null</c> = unbekannt.</summary>
    private char?[] ScanSides(List<EbookScanDiagramExtractor.ScanBoard> boards, Dictionary<int, List<(char Side, double Xc, double Yc)>> captions,
        Dictionary<int, (double W, double H)> sizes, List<PageLine> lines, string? language, int ebookId)
    {
        var fromCaption = boards.Select(b =>
        {
            if (!captions.TryGetValue(b.Page, out var caps) || caps.Count == 0) return (char?)null;
            var (w, h) = sizes.GetValueOrDefault(b.Page, (1.0, 1.0));
            return ScanCaptionSide.Find(caps, b.X * w, b.Y * h, (b.X + b.W) * w, (b.Y + b.H) * h, w, h);
        }).ToArray();
        if (boards.All(b => b.Marks.Count == 0)) return fromCaption;
        var asked = new List<(int Index, int Page, int Column, double Bottom, string Fen, bool SideKnown, string? Label)>();
        for (var i = 0; i < boards.Count; i++)
        {
            var b = boards[i];
            if (b.Unread || b.Marks.Count == 0) continue;
            var (_, h) = sizes.GetValueOrDefault(b.Page, (1.0, 1.0));
            asked.Add((i, b.Page, b.X >= 0.48 ? 1 : 0, (b.Y + b.H) * h, $"{b.Board} w {DiagramGridBuilder.GuessCastling(b.Board)} - 0 1", false, null));
        }
        language ??= EbookSideVotes.LanguageOf(lines);
        var decided = EbookSideMarks.Decide(boards.Select(b => b.Marks).ToList(), language, EbookSideVotes.Collect(fromCaption, asked, lines, language));
        _logger.LogInformation("E-Book {EbookId}: Zugrecht neben dem Brett: {Reason}", ebookId, decided.Reason);
        return decided.Sides.Select((s, i) => s ?? fromCaption[i]).ToArray();
    }

    /// <summary>Textwörter einer Seite (ohne Diagramm-Fonts), Koordinaten von links OBEN in Punkten.</summary>
    internal static List<PageWord> PageWords(Page page)
    {
        var height = page.Height;
        var words = new List<PageWord>();
        foreach (var word in page.GetWords())
        {
            if (ChessDiagramFonts.Detect(word.FontName) != null) continue;
            var b = word.BoundingBox;
            var baseline = word.Letters.Count > 0 ? height - word.Letters[0].StartBaseLine.Y : height - b.Bottom;
            words.Add(new PageWord(b.Left, height - b.Top, b.Right, height - b.Bottom, word.Text, word.FontName ?? string.Empty, baseline));
        }
        return words;
    }

    /// <summary>Nachtrag (0.823.0): Zugrecht vorhandener Diagramme ohne Zugrecht aus der Bildunterschrift der PDF-Textebene.
    /// Liefert je Diagramm-Id die gefundene Seite; Diagramme ohne passende Unterschrift fehlen.</summary>
    public static Dictionary<int, char> SidesFromCaptions(string pdfPath, IReadOnlyList<EbookDiagram> diagrams, CancellationToken ct)
    {
        var result = new Dictionary<int, char>();
        var byPage = diagrams.Where(d => d.W > 0).GroupBy(d => d.Page).ToDictionary(g => g.Key, g => g.ToList());
        if (byPage.Count == 0) return result;
        using var doc = PdfDocument.Open(pdfPath, new ParsingOptions { UseLenientParsing = true, SkipMissingFonts = true });
        foreach (var (pageNo, ds) in byPage)
        {
            ct.ThrowIfCancellationRequested();
            if (pageNo < 1 || pageNo > doc.NumberOfPages) continue;
            var page = doc.GetPage(pageNo);
            var caps = ScanCaptionSide.Captions(PageWords(page));
            if (caps.Count == 0) continue;
            foreach (var d in ds)
            {
                var side = ScanCaptionSide.Find(caps, d.X * page.Width, d.Y * page.Height, (d.X + d.W) * page.Width, (d.Y + d.H) * page.Height, page.Width, page.Height);
                if (side != null) result[d.Id] = side.Value;
            }
        }
        return result;
    }

    /// <summary>Wörter einer Seite → Zeilenabschnitte: gleiche Höhe (± halbe Schrifthöhe), getrennt an großen Lücken;
    /// Spalte = linke/rechte Seitenhälfte. Lesereihenfolge: Spalte, dann von oben nach unten.</summary>
    internal static List<PageLine> ToLines(int page, double width, List<PageWord> words)
    {
        var result = new List<PageLine>();
        if (words.Count == 0) return result;
        // Zeilen über die GRUNDLINIE, nicht über das Wortrechteck: Figurinen und fette Züge sind höher als der Fließtext
        // und rutschten sonst in die Nachbarzeile („… due to: 22...bxa6 … 22.Lxa6!“ in falscher Reihenfolge).
        static double Base(PageWord w) => double.IsNaN(w.Baseline) ? w.Y1 : w.Baseline;
        var sorted = words.OrderBy(Base).ThenBy(w => w.X0).ToList();
        var rows = new List<List<PageWord>>();
        foreach (var w in sorted)
        {
            var row = rows.LastOrDefault();
            var tol = Math.Max(1.5, (w.Y1 - w.Y0) * 0.35);
            if (row != null && Math.Abs(Base(row[0]) - Base(w)) < tol) row.Add(w);
            else rows.Add([w]);
        }
        foreach (var row in rows)
        {
            var seg = new List<PageWord>();
            foreach (var w in row.OrderBy(w => w.X0))
            {
                if (seg.Count > 0 && w.X0 - seg[^1].X1 > 24) { result.Add(Seg(page, width, seg)); seg = []; }
                seg.Add(w);
            }
            if (seg.Count > 0) result.Add(Seg(page, width, seg));
        }
        return result.OrderBy(l => l.Column).ThenBy(l => l.Y0).ToList();
    }

    private static PageLine Seg(int page, double width, List<PageWord> seg) =>
        new(page, seg[0].X0 >= width * 0.48 ? 1 : 0, seg.Min(w => w.Y0), seg.Max(w => w.Y1), seg[0].X0, seg[^1].X1,
            string.Join(' ', seg.Select(w => w.Text)));

    private static string Clip(string s, int max) => s.Length <= max ? s : s[..max];

    private static double Clamp(double v) => Math.Max(0, Math.Min(1, Math.Round(v, 5)));
}
