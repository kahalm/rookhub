using RookHub.Api.Services.Games;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// Welche Bedingung hat etwas mit dem Zug zu tun? „Lb2, wenn kein Bauer auf d4 steht“ sagt, warum: d4 liegt auf der Diagonale. Dass
/// in denselben Linien auch kein Bauer auf g6 steht, ist Zufall. Bei (fast) gleicher Trefferquote geht deshalb vor, was die Figur sieht.
/// </summary>
public sealed partial class RepertoirePlanAnalysis
{
    /// <summary>So viel Trefferquote darf eine Bedingung im Blick der Figur schlechter sein und kommt trotzdem zuerst.</summary>
    private const double SightBonus = .1;

    /// <summary>Der Bonus, wenn die Figur in den meisten ihrer Stellungen, in denen die Bedingung gilt, vom Zielfeld aus auf deren Feld wirkt.</summary>
    private double InSight(List<Ev> mine, string feature, bool negated)
    {
        // Rochade, König und letzter Zug haben kein Feld, auf das die Figur wirken könnte.
        if (feature.Length != 5 || feature[0] == 'z' || TacticsBoard.SquareIndex(feature[3..]) is not int square) return 0;
        var holds = mine.Where(e => Holds(e, feature, negated)).ToList();
        return holds.Count > 0 && holds.Count(e => Sees(e.FenAfter, e.To, square)) * 2 > holds.Count ? SightBonus : 0;
    }

    /// <summary>Wirkt die Figur auf <paramref name="from"/> auf das Feld, ohne dass etwas dazwischensteht?</summary>
    private static bool Sees(string placement, string from, int square) =>
        TacticsBoard.SquareIndex(from) is int f && TacticsBoard.TryParse($"{placement} w - - 0 1") is { } board
        && board.At(f) is char piece && board.Attackers(square, TacticsBoard.IsWhite(piece)).Contains(f);
}
