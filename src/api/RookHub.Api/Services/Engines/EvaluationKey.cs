using RookHub.Api.Services.Repertoires;

namespace RookHub.Api.Services.Engines;

/// <summary>
/// Schlüssel einer Stellung für Bewertungen: wie <see cref="RepertoireReach.Key"/>, dazu das En-passant-Feld, wenn dort wirklich ein Bauer
/// schlagen kann. Mit und ohne diesen Zug sind es zwei Stellungen mit oft ganz anderem Wert (1.Sf3 d5 2.c4 dxc4 3.d4: −0,66 statt +0,20).
/// Ohne schlagenden Bauern zählt das Feld nicht, die Bibliotheken setzen es verschieden. Gegenstück im Werkzeug: <c>EvalKey</c>.
/// </summary>
public static class EvaluationKey
{
    public static string Of(string fen) => RepertoireReach.Key(fen) + EnPassant(fen);

    public static long Hash(string fen) => RepertoirePositionIndexer.HashKey(Of(fen));

    private static string EnPassant(string fen)
    {
        var parts = fen.Split(' ', StringSplitOptions.RemoveEmptyEntries);
        if (parts.Length < 4 || parts[3] is not [>= 'a' and <= 'h', '3' or '6'] field) return "";
        var white = FenFields.WhiteToMove(fen);
        var ranks = parts[0].Split('/');
        if (field[1] != (white ? '6' : '3') || ranks.Length != 8) return "";
        var rank = string.Concat(ranks[white ? 3 : 4].Select(c => c is >= '1' and <= '8' ? new string('.', c - '0') : c.ToString()));
        var file = field[0] - 'a';
        if (rank.Length != 8 || rank[file] != (white ? 'p' : 'P')) return "";
        var own = white ? 'P' : 'p';
        return (file > 0 && rank[file - 1] == own) || (file < 7 && rank[file + 1] == own) ? " " + field : "";
    }
}
