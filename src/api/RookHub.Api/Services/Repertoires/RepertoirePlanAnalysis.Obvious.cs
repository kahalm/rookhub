using RookHub.Api.Services.Games;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// Selbstverständliche Entscheidungen: „…Sc6, wenn kein weißer Bauer auf d5 steht“ stimmt, aber nur, weil der Springer dort
/// sonst einfach geschlagen würde. Merken muss man sich, was auch anders ginge.
/// </summary>
public sealed partial class RepertoirePlanAnalysis
{
    /// <summary>So viele der Stellungen mit einem anderen Zug müssen den Zug ausschließen.</summary>
    private const double ObviousShare = .8;
    /// <summary>Ab diesem Verlust (Bauerneinheiten) ist „eingestellt“ gemeint: Figur gegen Bauer, nicht ein Bauer —
    /// ob ein Bauer schon gedeckt ist („…b5 erst jetzt“), gehört zum Plan.</summary>
    private const int ObviousLoss = 2;

    /// <summary>Ging der Zug, wo die Figur woanders hinzog, (fast) nie? Gilt für die Entscheidung, also für jede Formulierung.</summary>
    private bool IsObvious(List<Ev> mine, List<Ev> other) =>
        mine.Count > 0 && other.Count > 0
        && other.Count(e => !Playable(e.FenBefore, _color, mine[0].Origin, mine[0].To)) >= ObviousShare * other.Count - Eps;

    /// <summary>Kann die Figur in dieser Stellung (erstes FEN-Feld) von <paramref name="from"/> nach <paramref name="to"/> ziehen,
    /// ohne auf dem Zielfeld eingestellt zu sein? Gezählt wird nur die Schlagfolge auf dem Zielfeld.</summary>
    public static bool Playable(string placement, char color, string from, string to)
    {
        if (TacticsBoard.SquareIndex(from) is not int f || TacticsBoard.SquareIndex(to) is not int t
            || TacticsBoard.TryParse($"{placement} {color} - - 0 1") is not { } board || board.At(f) is not char piece) return true;
        if (char.ToUpperInvariant(piece) == 'K' && Math.Abs(t - f) == 2) return CanCastle(board, f, t);
        if (!board.IsLegal(f, t, null)) return false;
        var won = board.At(t) is char taken ? ValueOf(taken) : 0;
        return BestCapture(board.Apply(new TacticsBoard.Move(f, t, piece, board.At(t), null)), t) - won < ObviousLoss;
    }

    /// <summary>Rochade nach dem Brett allein: Turm auf seinem Feld, Weg frei, König nicht im und nicht durchs Schach.</summary>
    private static bool CanCastle(TacticsBoard board, int king, int target)
    {
        bool white = board.WhiteToMove, kingside = target > king;
        int rook = kingside ? king + 3 : king - 4, step = kingside ? 1 : -1;
        if (board.At(rook) != (white ? 'R' : 'r')) return false;
        for (int s = king + step; s != rook; s += step) if (board.At(s) is not null) return false;
        for (int s = king; s != target + step; s += step) if (board.IsAttacked(s, !white)) return false;
        return true;
    }

    /// <summary>Was die Seite am Zug auf diesem Feld gewinnt, wenn beide mit der jeweils billigsten Figur schlagen und aufhören dürfen.</summary>
    private static int BestCapture(TacticsBoard board, int square)
    {
        if (board.At(square) is not char target) return 0;
        foreach (var from in board.Attackers(square, board.WhiteToMove).OrderBy(s => ValueOf(board.At(s)!.Value)))
        {
            var piece = board.At(from)!.Value;
            char? promotion = char.ToUpperInvariant(piece) == 'P' && (square / 8 is 0 or 7) ? 'q' : null;
            if (!board.IsLegal(from, square, promotion)) continue;
            return Math.Max(0, ValueOf(target) - BestCapture(board.Apply(new TacticsBoard.Move(from, square, piece, target, promotion)), square));
        }
        return 0;
    }

    private static int ValueOf(char piece) => char.ToUpperInvariant(piece) switch { 'P' => 1, 'N' or 'B' => 3, 'R' => 5, 'Q' => 9, _ => 100 };
}
