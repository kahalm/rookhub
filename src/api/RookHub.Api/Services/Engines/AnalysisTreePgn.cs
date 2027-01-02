using Chess;
using RookHub.Api.DTOs.Engines;
using RookHub.Api.Services.Games;

namespace RookHub.Api.Services.Engines;

/// <summary>PGN einer Partie → Zugbaum des Analysebretts (<see cref="PgnMoveTree.ParseAnnotated"/> + Nachspielen).</summary>
internal static class AnalysisTreePgn
{
    /// <summary>Spiegel von <c>NAG_GLYPH</c>/<c>NAG_EVAL</c> in <c>pgn-nags.ts</c>.</summary>
    internal static readonly IReadOnlyDictionary<int, string> GlyphOfNag = new Dictionary<int, string>
        { [1] = "!", [2] = "?", [3] = "!!", [4] = "??", [5] = "!?", [6] = "?!" };
    internal static readonly IReadOnlyDictionary<int, string> EvaluationOfNag = new Dictionary<int, string>
    {
        [10] = "=", [11] = "=", [12] = "=", [13] = "∞", [14] = "⩲", [15] = "⩱", [16] = "±", [17] = "∓", [18] = "+−", [19] = "−+",
        [20] = "+−", [21] = "−+", [22] = "⨀", [23] = "⨀", [36] = "↑", [37] = "↑", [40] = "→", [41] = "→",
        [44] = "⯹", [45] = "⯹", [46] = "⯹", [47] = "⯹", [132] = "⇆", [133] = "⇆",
    };

    /// <summary>Der Baum, oder <c>null</c>, wenn außer der Hauptlinie nichts darin steht. Ein Zug, der nicht geht, fällt samt allem
    /// dahinter weg.</summary>
    public static AnalysisTreeDto? Read(string startFen, string moveText)
    {
        var (intro, moves) = PgnMoveTree.ParseAnnotated(moveText);
        var branches = moves.Where((m, i) => m.Parent != i - 1).Any();
        if (!branches && intro is null && moves.TrueForAll(m => m.Comment is null && Glyph(m) is null && Evaluation(m) is null)) return null;

        var nodes = new List<AnalysisTreeNodeDto>(moves.Count);
        // Je Zug sein Knoten (int.MinValue = weggefallen). Derselbe Zug zweimal an einer Stelle ist EIN Knoten.
        var nodeOf = new int[moves.Count];
        var known = new Dictionary<(int Parent, string Uci), int>();
        var fens = new List<string>();
        ChessBoard? board = null;
        var boardAt = int.MinValue;
        for (var i = 0; i < moves.Count; i++)
        {
            var move = moves[i];
            var parent = move.Parent < 0 ? -1 : nodeOf[move.Parent];
            nodeOf[i] = int.MinValue;
            if (parent == int.MinValue) continue;
            if (board is null || boardAt != parent) board = ChessBoard.LoadFromFen(parent < 0 ? startFen : fens[parent]);
            boardAt = parent;
            try { if (!board.Move(move.San)) continue; }
            catch (ChessException) { continue; }
            var uci = GamePlies.ToUci(board.ExecutedMoves[^1]);
            if (known.TryGetValue((parent, uci), out var node))
            {
                nodes[node].C = LineStudyMerge.Join(nodes[node].C, move.Comment);
                nodes[node].G ??= Glyph(move);
                nodes[node].V ??= Evaluation(move);
            }
            else
            {
                node = nodes.Count;
                known[(parent, uci)] = node;
                nodes.Add(new AnalysisTreeNodeDto { P = parent, U = uci, C = move.Comment, G = Glyph(move), V = Evaluation(move) });
                fens.Add(board.ToFen());
            }
            nodeOf[i] = boardAt = node;
        }
        // Im PGN steht eine Variante VOR der Fortsetzung der Hauptlinie. Die Oberfläche zählt die Knoten in der Reihenfolge der Tiefe,
        // und die Bewertungen hängen an dieser Zählung.
        return LineStudyMerge.Merge(new AnalysisTreeDto(), new AnalysisTreeDto { C = intro, N = nodes }, -1).Tree;
    }

    private static string? Glyph(AnnotatedPgnMove move) => First(move, GlyphOfNag);
    private static string? Evaluation(AnnotatedPgnMove move) => First(move, EvaluationOfNag);
    private static string? First(AnnotatedPgnMove move, IReadOnlyDictionary<int, string> map) =>
        move.Nags.Select(n => map.GetValueOrDefault(n)).FirstOrDefault(s => s is not null);
}
