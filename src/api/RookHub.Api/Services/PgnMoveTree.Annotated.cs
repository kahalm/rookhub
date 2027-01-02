using System.Text.RegularExpressions;

namespace RookHub.Api.Services;

/// <summary>Ein Zug mit allem, was am ihm steht. <see cref="Parent"/> = Index des Zugs davor in derselben Liste, -1 = Ausgangsstellung.</summary>
public sealed record AnnotatedPgnMove(int Parent, string San)
{
    public string? Comment { get; internal set; }
    public List<int> Nags { get; } = [];
}

public static partial class PgnMoveTree
{
    [GeneratedRegex(@"\[%(?!c[as]l\s)[^\]]*\]")]
    private static partial Regex ForeignTagRegex();
    [GeneratedRegex(@"^\d+\.+|^\.+")]
    private static partial Regex LeadingNumberRegex();
    [GeneratedRegex(@"^(?:[KQRBN]?[a-h]?[1-8]?x?-?[a-h][1-8](?:=[QRBN])?|O-O(?:-O)?)$")]
    private static partial Regex SanShapeRegex();

    private static readonly Dictionary<string, int> SuffixNags = new() { ["!"] = 1, ["?"] = 2, ["!!"] = 3, ["??"] = 4, ["!?"] = 5, ["?!"] = 6 };

    /// <summary>
    /// Movetext einer Partie als Zugbaum MIT Kommentaren und NAGs (<c>!</c>, <c>?!</c> … eingeschlossen), flach in Textfolge.
    /// Spiegel von <c>parsePgnTree</c> (<c>analysis-tree.ts</c>): ein Kommentar gehört zum Zug davor, am Anfang einer Variante zu
    /// deren erstem Zug; Pfeile und Kreise (<c>[%cal]</c>, <c>[%csl]</c>) bleiben darin, andere <c>[%…]</c>-Angaben fallen weg.
    /// Ob die Züge gehen, prüft der Aufrufer. Ohne Rekursion.
    /// </summary>
    /// <returns><c>Intro</c> = Kommentar vor dem ersten Zug.</returns>
    public static (string? Intro, List<AnnotatedPgnMove> Moves) ParseAnnotated(string moveText)
    {
        var moves = new List<AnnotatedPgnMove>();
        string? intro = null, pending = null;
        // last = zuletzt gelesener Zug dieser Folge (-1: noch keiner), at = Zug, hinter dem der nächste steht.
        int last = -1, at = -1;
        var open = new Stack<(int Last, int At)>();

        void Comment(int index, string text)
        {
            if (index < 0) intro = intro is null ? text : $"{intro} {text}";
            else moves[index].Comment = moves[index].Comment is { } c ? $"{c} {text}" : text;
        }

        var i = 0;
        while (i < moveText.Length)
        {
            var ch = moveText[i];
            if (ch == '{')
            {
                var end = moveText.IndexOf('}', i);
                if (end < 0) end = moveText.Length;
                var text = WhitespaceRegex.Replace(ForeignTagRegex().Replace(moveText[(i + 1)..end], " "), " ").Trim();
                i = end + 1;
                if (text.Length == 0) continue;
                if (last >= 0 || open.Count == 0) Comment(last, text);
                else pending = pending is null ? text : $"{pending} {text}";
                continue;
            }
            if (ch == '(')
            {
                open.Push((last, at));
                at = last >= 0 ? moves[last].Parent : at;   // die Variante ersetzt den zuletzt gelesenen Zug
                last = -1;
                pending = null;
                i++;
                continue;
            }
            if (ch == ')')
            {
                if (open.TryPop(out var before)) (last, at) = before;
                if (pending is not null) Comment(last >= 0 ? last : at, pending);
                pending = null;
                i++;
                continue;
            }
            if (char.IsWhiteSpace(ch)) { i++; continue; }

            var stop = i + 1;
            while (stop < moveText.Length && !char.IsWhiteSpace(moveText[stop]) && "(){}$".IndexOf(moveText[stop]) < 0) stop++;
            var word = moveText[i..stop];
            i = stop;
            if (word[0] == '$')
            {
                if (last >= 0 && int.TryParse(word.AsSpan(1), out var nag)) moves[last].Nags.Add(nag);
                continue;
            }
            word = LeadingNumberRegex().Replace(word, "");
            var bare = word.TrimEnd('!', '?');
            if (bare.Length > 0)
            {
                var san = PgnParser.CleanSan(bare);
                if (!SanShapeRegex().IsMatch(san)) continue;   // Zugnummer, Ergebnis, „e.p."
                moves.Add(new AnnotatedPgnMove(at, san) { Comment = pending });
                pending = null;
                last = at = moves.Count - 1;
            }
            if (last >= 0 && SuffixNags.TryGetValue(word[bare.Length..], out var mark)) moves[last].Nags.Add(mark);
        }
        return (intro, moves);
    }
}
