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
/// </summary>
internal static class PositionCommentReader
{
    /// <param name="IsVariation">Aus einer Klammer-Variante statt aus der Hauptlinie.</param>
    /// <param name="Ply">Halbzüge der Hauptlinie bis zum Kommentar; bei einer Variante bis zu dem Zug, unter dem sie steht.</param>
    public readonly record struct Comment(string Text, bool IsVariation, int Ply);

    private sealed class Sequence
    {
        /// <summary>Züge dieser Folge, die auf dem Brett stehen.</summary>
        public int Played;
        public string? Last;
        public bool Dead;
    }

    /// <param name="section">Ein PGN-Abschnitt mit seinen Köpfen.</param>
    /// <param name="key">Gesuchte Stellung (<see cref="RepertoireReach.Key"/>).</param>
    public static List<Comment> Read(string section, string key)
    {
        var found = new List<Comment>();
        var moveText = PgnMoveTree.ExtractMovetext(section);
        if (moveText.IndexOf('{') < 0) return found;
        var board = RepertoireLineSource.BoardFor(PgnMoveTree.StartFenOf(section));
        if (board == null) return found;

        var stack = new Stack<Sequence>();
        var main = new Sequence();
        var now = main;
        bool? here = null;   // steht die gesuchte Stellung auf dem Brett? null = seit dem letzten Zug nicht gefragt

        void Take(string comment)
        {
            var text = PgnTreeMerger.PlainText(comment);
            if (text.Length == 0) return;
            // Chessable setzt vor aufgezählte Varianten nur ein Zeichen („•“).
            if (now.Last == null && stack.Count > 0 && !text.Any(char.IsLetterOrDigit)) return;
            here ??= RepertoireReach.Key(board.ToFen()) == key;
            if (here.Value) found.Add(new Comment(text, stack.Count > 0, main.Played));
        }

        foreach (var (kind, value) in PgnTreeMerger.Tokens(moveText))
        {
            switch (kind)
            {
                case 'c' when !now.Dead:
                    Take(value);
                    break;
                case '(':
                    stack.Push(now);
                    // Eine Variante ersetzt den letzten Zug: er wird für ihre Dauer zurückgenommen.
                    if (now.Dead || now.Last == null) now = new Sequence { Dead = true };
                    else
                    {
                        board.Cancel();
                        here = null;
                        now = new Sequence();
                    }
                    break;
                case ')' when stack.Count > 0:
                    for (var i = 0; i < now.Played; i++) board.Cancel();
                    now = stack.Pop();
                    if (!now.Dead && now.Last != null) board.Move(now.Last);
                    here = null;
                    break;
                case 'm' when !now.Dead:
                    var san = value.TrimEnd('!', '?', '+', '#');
                    var isNull = san is "--" or "Z0" or "null";
                    if (isNull ? now.Last == null && stack.Count == 0 : !PgnMoveTree.IsMoveToken(san)) break;
                    if (isNull || !TryMove(board, san)) { now.Dead = true; break; }
                    now.Played++;
                    now.Last = san;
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
