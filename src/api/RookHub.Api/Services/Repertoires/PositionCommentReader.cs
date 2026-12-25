using System.Text.RegularExpressions;
using Chess;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// Die Kommentare EINER Linie zu einer Stellung.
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
/// </summary>
internal static partial class PositionCommentReader
{
    /// <param name="IsVariation">Aus einer Klammer-Variante statt aus der Hauptlinie.</param>
    /// <param name="Ply">Halbzüge der Hauptlinie bis zum Kommentar; bei einer Variante bis zu dem Zug, unter dem sie steht.</param>
    /// <param name="MoveBefore">Zug, an den der Satz anschließt, mit Nummer („4.g3“).</param>
    /// <param name="MoveAfter">Zug, in den der Satz hineinläuft („4...d5“).</param>
    public readonly record struct Comment(string Text, bool IsVariation, int Ply, string? MoveBefore = null, string? MoveAfter = null);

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
    public static List<Comment> Read(string section, string key, ReplayBudget? replay = null)
    {
        var found = new List<Comment>();
        var moveText = PgnMoveTree.ExtractMovetext(section);
        if (moveText.IndexOf('{') < 0) return found;
        var startFen = PgnMoveTree.StartFenOf(section);
        var board = RepertoireLineSource.BoardFor(startFen);
        if (board == null) return found;

        var stack = new Stack<Sequence>();
        var main = new Sequence();
        var now = main;
        var (ply, _) = PgnTreeMerger.StartPly(startFen);   // Halbzug des nächsten Zugs
        var open = -1;       // Fund, der in den nächsten Zug hineinläuft
        bool? here = null;   // steht die gesuchte Stellung auf dem Brett? null = seit dem letzten Zug nicht gefragt

        void Take(string comment)
        {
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

        foreach (var (kind, value) in PgnTreeMerger.Tokens(moveText))
        {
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
                        if (replay?.Take(ply) == false) return found;
                        board.Move(now.Last);
                        ply++;
                    }
                    here = null;
                    break;
                case 'm' when !now.Dead:
                    var san = value.TrimEnd('!', '?', '+', '#');
                    var isNull = san is "--" or "Z0" or "null";
                    if (isNull ? now.Last == null && stack.Count == 0 : !PgnMoveTree.IsMoveToken(san)) break;
                    if (!isNull && replay?.Take(ply) == false) return found;
                    if (isNull || !TryMove(board, san)) { now.Dead = true; open = -1; break; }
                    now.Played++;
                    now.Last = san;
                    now.LastShown = $"{ply / 2 + 1}{(ply % 2 == 0 ? "." : "...")}{value}";
                    ply++;
                    if (open >= 0) found[open] = found[open] with { MoveAfter = now.LastShown };
                    open = -1;
                    here = null;
                    break;
            }
        }
        return found;
    }

    private static bool TryMove(ChessBoard board, string san)
    {
        try { return board.Move(san); }
        catch { return false; }
    }
}
