using System.Text.RegularExpressions;
using Chess;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// Die Kommentare EINER Linie zu einer Stellung (<see cref="Read"/>) und die Zeichen an allen ihren Zügen (<see cref="Marks"/>).
///
/// <para>Zerlegt wird mit den Token von <see cref="PgnTreeMerger"/>, zugeordnet nach dessen Regeln: ein Kommentar nach einem Zug
/// gehört zur Stellung nach dem Zug, einer vor dem ersten Zug zur Startstellung, einer am Anfang einer Variante zur Stellung,
/// aus der sie abzweigt: er leitet sie ein („{Ruhiger ist} 4. g3“) und steht im Repertoire vor ihrem ersten Zug. Was kein Zug ist (`...`, `=`, `+-`), wird übergangen wie im Stellungsindex, ebenso ein Nullzug vor dem
/// ersten Zug (Kapiteleinleitungen aus Chessable: <c>{[%info]} 1. -- {Text}</c>). Ein unlesbarer Zug und ein späterer Nullzug beenden nur
/// ihre Zugfolge. Läuft ohne Rekursion, die Tiefe der Klammern
/// ist also gleichgültig.</para>
///
/// <para>Kurse schreiben Sätze um die Züge herum: <c>4. g3 {, und das zählt, wenn Schwarz} 4... d5 {. Dann …}</c>. Beginnt ein Text
/// mitten im Satz, nennt <see cref="Comment.MoveBefore"/> den Zug davor; endet er mitten im Satz, nennt <see cref="Comment.MoveAfter"/>
/// den folgenden.</para>
///
/// <para>Zeichen stehen am Zug („Qc2!“), frei dahinter („Qc2 ?!“, „Qc2 ±“) oder als NAG (<c>$1</c>, <c>$16</c>). Gelesen werden die
/// sechs Zugzeichen und die Bewertungen von „=“ bis „+−“.</para>
/// </summary>
internal static partial class PositionCommentReader
{
    /// <param name="IsVariation">Aus einer Klammer-Variante statt aus der Hauptlinie.</param>
    /// <param name="Ply">Halbzüge der Hauptlinie bis zum Kommentar; bei einer Variante bis zu dem Zug, unter dem sie steht.</param>
    /// <param name="MoveBefore">Zug, an den der Satz anschließt, mit Nummer und Zeichen („4.g3! ±“).</param>
    /// <param name="MoveAfter">Zug, in den der Satz hineinläuft („4...d5“).</param>
    public readonly record struct Comment(string Text, bool IsVariation, int Ply, string? MoveBefore = null, string? MoveAfter = null);

    /// <summary>Ein Zug mit seinen Zeichen; mindestens eines ist gesetzt.</summary>
    /// <param name="From">Hash der Stellung vor dem Zug (<see cref="RepertoirePositionIndexer.HashKey"/>).</param>
    /// <param name="Sign">„!“, „?“, „!!“, „??“, „!?“ oder „?!“.</param>
    /// <param name="Evaluation">„=“, „∞“, „⩲“, „⩱“, „±“, „∓“, „+−“ oder „−+“.</param>
    public readonly record struct Mark(long From, string Uci, string? Sign, string? Evaluation);

    private static readonly Dictionary<int, string> Signs = new() { [1] = "!", [2] = "?", [3] = "!!", [4] = "??", [5] = "!?", [6] = "?!" };

    private static readonly Dictionary<int, string> Evaluations = new()
    {
        [10] = "=", [11] = "=", [12] = "=", [13] = "∞", [14] = "⩲", [15] = "⩱", [16] = "±", [17] = "∓",
        [18] = "+−", [19] = "−+", [20] = "+−", [21] = "−+",
    };

    /// <summary>Ausgeschriebene Bewertungen.</summary>
    private static readonly Dictionary<string, string> WrittenEvaluations = new(StringComparer.Ordinal)
    {
        ["="] = "=", ["∞"] = "∞", ["⩲"] = "⩲", ["+="] = "⩲", ["+/="] = "⩲", ["⩱"] = "⩱", ["=+"] = "⩱", ["=/+"] = "⩱",
        ["±"] = "±", ["+/-"] = "±", ["∓"] = "∓", ["-/+"] = "∓", ["+-"] = "+−", ["+−"] = "+−", ["-+"] = "−+", ["−+"] = "−+",
    };

    /// <summary>Beginn mitten im Satz: Kleinbuchstabe, Satzzeichen oder Klammer, aber kein Zug („e5 ist stark“, „...Nc6“).</summary>
    [GeneratedRegex(@"^(?!\.\.|[a-h](x[a-h])?[1-8])[\p{Ll},;:.()–—-]")]
    private static partial Regex StartsMidSentence();

    /// <summary>Ende mitten im Satz: Buchstabe, Komma, Doppelpunkt oder Strich, auch vor einem schließenden Zeichen. Ein Text, der auf
    /// eine Zugfolge oder ein Bewertungszeichen endet, ist fertig.</summary>
    [GeneratedRegex(@"(?<![O0]-)[\p{L},:;–—][""'”’)\]]*$")]
    private static partial Regex EndsMidSentence();

    private sealed class Sequence
    {
        /// <summary>Züge dieser Folge, die auf dem Brett stehen.</summary>
        public int Played;
        public string? Last;
        /// <summary><see cref="Last"/> zum Anzeigen: mit Nummer und Zeichen.</summary>
        public string? LastShown;
        public bool Dead;
    }

    /// <param name="section">Ein PGN-Abschnitt mit seinen Köpfen.</param>
    /// <param name="key">Gesuchte Stellung (<see cref="RepertoireReach.Key"/>).</param>
    /// <param name="replay">Arbeitsdeckel über alle Linien der Anfrage; ist er erreicht, bleibt es bei den bisherigen Funden.</param>
    /// <param name="time">Zeitbudget der Anfrage, mit derselben Folge; geprüft vor jedem Zug.</param>
    public static List<Comment> Read(string section, string key, ReplayBudget? replay = null, RepertoireLineSource.ScanBudget? time = null)
    {
        var found = new List<Comment>();
        var moveText = PgnMoveTree.ExtractMovetext(section);
        if (moveText.Contains('{')) Walk(section, PgnTreeMerger.Tokens(moveText).ToList(), key, found, null, replay, time);
        return found;
    }

    /// <summary>Alle Züge der Linie samt Varianten, die ein Zeichen tragen. Gespielt wird nur bis zum letzten davon, eine Linie ohne Zeichen
    /// gar nicht.</summary>
    /// <inheritdoc cref="Read" path="/param"/>
    public static List<Mark> Marks(string section, ReplayBudget? replay = null)
    {
        var marks = new List<Mark>();
        var moveText = PgnMoveTree.ExtractMovetext(section);
        if (moveText.AsSpan().IndexOfAny("$!?=∞⩲⩱±∓+") < 0) return marks;
        var tokens = PgnTreeMerger.Tokens(moveText).ToList();
        var end = tokens.FindLastIndex(t => t.Kind == 'n' || (t.Kind == 'm' && (t.Value[^1] is '!' or '?' || WrittenEvaluations.ContainsKey(t.Value))));
        if (end >= 0) Walk(section, tokens, null, null, marks, replay, last: end);
        return marks;
    }

    /// <param name="last">Hinter diesem Token gibt es nichts mehr zu finden.</param>
    private static void Walk(string section, List<(char Kind, string Value)> tokens, string? key, List<Comment>? found, List<Mark>? marks,
        ReplayBudget? replay, RepertoireLineSource.ScanBudget? time = null, int last = int.MaxValue)
    {
        var startFen = PgnMoveTree.StartFenOf(section);
        var board = RepertoireLineSource.BoardFor(startFen);
        if (board == null) return;

        var stack = new Stack<Sequence>();
        var main = new Sequence();
        var now = main;
        var (ply, _) = PgnTreeMerger.StartPly(startFen);   // Halbzug des nächsten Zugs
        var open = -1;       // Fund, der in den nächsten Zug hineinläuft
        bool? here = null;   // steht die gesuchte Stellung auf dem Brett? null = seit dem letzten Zug nicht gefragt

        bool Spent() => replay?.Take(ply) == false || time?.Spent() == true;

        void Take(string comment)
        {
            if (found == null) return;
            var text = PgnTreeMerger.PlainText(comment);
            if (text.Length == 0) return;
            // Reste um die Züge herum („,“, „.“, „(“) und Aufzählungspunkte vor Varianten („•“) sagen nichts, „!?“ oder „±“ schon.
            if (text.All(c => char.IsWhiteSpace(c) || (char.IsPunctuation(c) && c is not ('!' or '?')))) return;
            // Nach einem offenen Satz schließt der Text an diesen an, nicht an den Zug.
            var continues = open >= 0;
            open = -1;
            here ??= RepertoireReach.Key(board.ToFen()) == key;
            if (!here.Value) return;
            found.Add(new Comment(text, stack.Count > 0, main.Played, !continues && StartsMidSentence().IsMatch(text) ? now.LastShown : null));
            if (EndsMidSentence().IsMatch(text)) open = found.Count - 1;
        }

        for (var t = 0; t < tokens.Count && t <= last; t++)
        {
            var (kind, value) = tokens[t];
            switch (kind)
            {
                case 'c' when !now.Dead:
                    Take(value);
                    break;
                case '(':
                    open = -1;
                    stack.Push(now);
                    // Eine Variante ersetzt den letzten Zug: er wird für ihre Dauer zurückgenommen.
                    if (now.Dead || now.Last == null) now = new Sequence { Dead = true };
                    else
                    {
                        board.Cancel();
                        ply--;
                        here = null;
                        now = new Sequence();
                    }
                    break;
                case ')' when stack.Count > 0:
                    open = -1;
                    for (var i = 0; i < now.Played; i++) board.Cancel();
                    ply -= now.Played;
                    now = stack.Pop();
                    if (!now.Dead && now.Last != null)
                    {
                        if (Spent()) return;
                        board.Move(now.Last);
                        ply++;
                    }
                    here = null;
                    break;
                case 'm' when !now.Dead:
                    var san = value.TrimEnd('!', '?', '+', '#');
                    var isNull = san is "--" or "Z0" or "null";
                    if (isNull ? now.Last == null && stack.Count == 0 : !PgnMoveTree.IsMoveToken(san)) break;
                    if (!isNull && Spent()) return;
                    var signs = isNull ? default : SignsOf(value, tokens, t);
                    // Die Stellung vor dem Zug nur bestimmen, wenn er ein Zeichen trägt.
                    var from = marks != null && (signs.Sign ?? signs.Evaluation) != null ? RepertoirePositionIndexer.HashFen(board.ToFen()) : (long?)null;
                    if (isNull || !TryMove(board, san)) { now.Dead = true; open = -1; break; }
                    if (from is { } hash) marks!.Add(new Mark(hash, PgnParser.ToUci(board.ExecutedMoves[^1]), signs.Sign, signs.Evaluation));
                    now.Played++;
                    now.Last = san;
                    now.LastShown = $"{ply / 2 + 1}{(ply % 2 == 0 ? "." : "...")}{value}{Added(value, signs)}";
                    ply++;
                    if (open >= 0) found![open] = found[open] with { MoveAfter = now.LastShown };
                    open = -1;
                    here = null;
                    break;
            }
        }
    }

    /// <summary>Die Zeichen am Zug <paramref name="at"/> und direkt dahinter; von jeder Sorte zählt das erste.</summary>
    private static (string? Sign, string? Evaluation) SignsOf(string written, List<(char Kind, string Value)> tokens, int at)
    {
        var suffix = written[written.TrimEnd('!', '?').Length..];
        var sign = Signs.ContainsValue(suffix) ? suffix : null;
        string? evaluation = null;
        for (var i = at + 1; i < tokens.Count; i++)
        {
            var (kind, value) = tokens[i];
            if (kind == 'n')
            {
                if (!int.TryParse(value, out var nag)) continue;
                sign ??= Signs.GetValueOrDefault(nag);
                evaluation ??= Evaluations.GetValueOrDefault(nag);
            }
            else if (kind == 'm' && Signs.ContainsValue(value)) sign ??= value;
            else if (kind == 'm' && WrittenEvaluations.TryGetValue(value, out var e)) evaluation ??= e;
            else break;
        }
        return (sign, evaluation);
    }

    /// <summary>Zeichen, die nicht schon am Zug stehen: „!“ und „ ±“ aus NAGs, wie in der Zugliste.</summary>
    private static string Added(string written, (string? Sign, string? Evaluation) mark) =>
        (mark.Sign != null && !written.EndsWith(mark.Sign, StringComparison.Ordinal) ? mark.Sign : "") + (mark.Evaluation != null ? " " + mark.Evaluation : "");

    private static bool TryMove(ChessBoard board, string san)
    {
        try { return board.Move(san); }
        catch { return false; }
    }
}
