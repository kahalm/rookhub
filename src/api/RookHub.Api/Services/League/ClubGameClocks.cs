namespace RookHub.Api.Services.League;

/// <summary>
/// Uhren (<c>[%clk]</c>) einer Zugfolge auf eine ANDERE Zugfolge derselben Partie übertragen (1.054.0) — beim Umschreiben nach
/// einer Zugkorrektur und beim Nachtrag aus der Lichess-Übertragung (<see cref="ClubBroadcastClocks"/>). Rein, ohne Datenbank.
/// <para><b>Regel</b>: Halbzug <c>i</c> der Ziel-Zugfolge bekommt die Uhr von Halbzug <c>i</c> der Quelle nur, wenn dort derselbe
/// Zug (ohne <c>+</c>/<c>#</c>/<c>!?</c>) steht UND die Stellung danach dieselbe ist. Von vorn gleiche Züge bekommen also alle ihre
/// Uhr; nach einer Umstellung (Prod-Partie 292: „29…h5 30.Kf1 30…Qf6“ statt „29…Qf6 30.Kf1 30…h5“) fehlen nur die Uhren der
/// vertauschten Halbzüge und der dazwischen — sobald die Stellung wieder gleich ist, gelten die Uhren wieder.</para>
/// </summary>
internal static class ClubGameClocks
{
    private static string K(string s) => s.TrimEnd('+', '#', '!', '?');

    /// <summary>Je Halbzug von <paramref name="target"/> die passende Uhr der Quelle oder <c>null</c> (Länge = <paramref name="target"/>).</summary>
    internal static List<int?> Align(IReadOnlyList<string> source, IReadOnlyList<int?> clocks, IReadOnlyList<string> target)
    {
        var result = new List<int?>(target.Count);
        var same = 0;
        while (same < Math.Min(source.Count, target.Count) && K(source[same]) == K(target[same])) same++;
        for (var i = 0; i < target.Count; i++) result.Add(i < same && i < clocks.Count ? clocks[i] : null);
        if (same == target.Count || same == source.Count || !clocks.Skip(same).Any(c => c != null)) return result;
        // Hinter der ersten Abweichung: nur, wo Zug UND Stellung wieder übereinstimmen.
        var src = Positions(source);
        var dst = Positions(target);
        for (var i = same; i < Math.Min(Math.Min(src.Count, dst.Count), clocks.Count); i++)
            if (K(source[i]) == K(target[i]) && src[i] == dst[i]) result[i] = clocks[i];
        return result;
    }

    /// <summary>Die Stellung (FEN ohne Zugzähler) nach jedem Halbzug ab der Grundstellung — bis zum ersten unspielbaren Zug.</summary>
    internal static List<string> Positions(IReadOnlyList<string> sans)
    {
        var list = new List<string>(sans.Count);
        try
        {
            var board = new Chess.ChessBoard();
            foreach (var san in sans)
            {
                var key = Scoresheet.ScoresheetNotation.Key(san);
                var move = board.Moves(generateSan: true).FirstOrDefault(m => Scoresheet.ScoresheetNotation.Key(m.San ?? string.Empty) == key);
                if (move == null || !board.Move(move)) break;
                list.Add(string.Join(' ', board.ToFen().Split(' ').Take(4)));
            }
        }
        catch (Exception) { /* bis hierher */ }
        return list;
    }
}
