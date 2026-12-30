using System.Text.RegularExpressions;
using Chess;

namespace RookHub.Api.Services.Ebooks;

/// <summary>
/// Belege aus dem Text für die Seite am Zug, unabhängig von den Zeichen neben dem Brett — die Gegenprobe für
/// <see cref="EbookSideMarks"/>: die Bildunterschrift, sonst der erste gedruckte Zug nach dem Brett, wenn er ab der Stellung
/// spielbar ist („17 Nf3“ = Weiß, „17…Nf6“ = Schwarz). Strenger als die Lösungssuche (<see cref="EbookSolutionFinder"/>), die
/// Nichtspielbares überspringt und weitersucht: dort widersprach in deutschen und spanischen Büchern rund die Hälfte der Funde
/// der richtigen Marke, weil „Cf3“ als Bauernzug „f3“ durchging.
/// </summary>
public static class EbookSideVotes
{
    /// <summary>Die erste Zugnummer mit Punkt; ohne Punkt („17 Nf3“) nur mit einem Zug dahinter.</summary>
    private static readonly Regex NumberedMove = new(
        @"(?<![\p{L}\p{N}])\d{1,3}\s*(?:(?<dots>\.\s*[.,](?:\s*\.)*|…)|(?<dot>\.)|(?=" + San + @"))\s*(?<san>" + San + ")?",
        RegexOptions.Compiled);

    /// <summary>So nah am Brett muss der Zug stehen — weiter unten geht es eher um eine andere Stellung.</summary>
    private const int MaxChars = 200;

    private const string San = @"(?:[O0]-[O0](?:-[O0])?|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=?[QRBN])?)(?![\p{L}\p{N}])";

    private static readonly Regex Russian = new(@"(?<!\p{L})(?<p>Кр|[ФЛСК])(?=[a-h]?[1-8]?[x:]?[a-h][1-8])", RegexOptions.Compiled);

    /// <param name="captions">Seite je Brett laut Bildunterschrift.</param>
    /// <param name="asked">Bretter mit Zeichen, Felder wie bei <see cref="EbookSolutionFinder.Match"/>; <c>Index</c> zählt in <paramref name="captions"/>.</param>
    /// <param name="language">Buchsprache für die Figurenbuchstaben.</param>
    public static char?[] Collect(IReadOnlyList<char?> captions,
        IReadOnlyList<(int Index, int Page, int Column, double Bottom, string Fen, bool SideKnown, string? Label)> asked,
        IReadOnlyList<PageLine> lines, string? language)
    {
        var votes = captions.ToArray();
        var entries = EbookSolutionFinder.NumberedEntries(lines);
        var byPage = lines.GroupBy(l => l.Page).ToDictionary(g => g.Key, g => g.ToList());
        foreach (var d in asked)
        {
            if (votes[d.Index] != null) continue;
            foreach (var (_, text) in EbookSolutionFinder.SolutionTexts(d.Page, d.Column, d.Bottom, d.Label, entries, byPage))
                if (FirstMove(d.Fen, text, language) is char side) { votes[d.Index] = side; break; }
        }
        return votes;
    }

    /// <summary>Seite des ersten nummerierten Zugs im Text, wenn er ab der Stellung regelgerecht ist; sonst <c>null</c>.</summary>
    internal static char? FirstMove(string fen, string text, string? language)
    {
        text = EbookSolutionFinder.Normalize(text);
        text = language == "ru"
            ? Russian.Replace(text, m => m.Value switch { "Кр" => "K", "Ф" => "Q", "Л" => "R", "С" => "B", _ => "N" }).Replace(':', 'x')
            : PieceLetters.Convert(text, language, "en");
        if (text.Length > MaxChars) text = text[..MaxChars];
        var move = NumberedMove.Match(text);
        // Eine von der OCR zerlegte Figurine („17 … lbf6“) ist kein Beleg — und der nächste lesbare Zug auch nicht: der gehört
        // meist schon dem Gegner („… es droht 18 e5“).
        if (!move.Success || !move.Groups["san"].Success) return null;
        var side = move.Groups["dots"].Success ? 'b' : 'w';
        var parts = fen.Split(' ');
        try
        {
            var board = ChessBoard.LoadFromFen($"{parts[0]} {side} {(parts.Length > 2 ? parts[2] : "-")} - 0 1");
            return board.Move(move.Groups["san"].Value.Replace('0', 'O')) ? side : null;
        }
        catch (Exception) { return null; }   // Gera.Chess wirft bei unspielbaren Zügen und Stellungen je nach Fall Verschiedenes
    }

    /// <summary>Buchsprache aus dem gelesenen Text, falls sie noch nicht bestimmt ist (neues Buch); <c>null</c> = unklar.
    /// Bei es/fr/it genügt ein kleinerer Vorsprung als für die Übersetzung: „de“ und „en“ zählen auch als Niederländisch
    /// (10 spanische Bücher blieben so „unclear“), und dieses druckt W/Z — verwechseln lässt sich die Marke B/N damit nicht.</summary>
    public static string? LanguageOf(IReadOnlyList<PageLine> lines, string? hint = null)
    {
        var pages = lines.GroupBy(l => l.Page).Select(p => string.Join(' ', p.Select(l => l.Text))).ToList();
        if (EbookLanguageDetector.Detect(pages, hint).Language is { } sure) return sure;
        var ranked = EbookLanguageDetector.Rank(EbookLanguageDetector.Sample(pages));
        if (ranked.Count == 0 || ranked[0].Hits < EbookLanguageDetector.MinHits || ranked[0].Lang is not ("es" or "fr" or "it")) return null;
        return ranked.Skip(1).All(r => r.Hits <= ranked[0].Hits * 0.75 || r.Lang is "es" or "fr" or "it" or "pt") ? ranked[0].Lang : null;
    }
}
