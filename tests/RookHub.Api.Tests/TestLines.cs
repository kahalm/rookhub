using System.Text;

namespace RookHub.Api.Tests;

/// <summary>Lange Zugfolgen und große Bäume für die Deckel-Tests — erzeugt, nicht abgelegt.</summary>
internal static class TestLines
{
    private static readonly string[] Cycle = ["Nf3", "Nf6", "Ng1", "Ng8"];

    /// <summary>Legale Zugfolge beliebiger Länge ab der Grundstellung (Springer hin und her).</summary>
    public static string Shuffle(int plies)
    {
        var sb = new StringBuilder(plies * 4);
        for (var i = 0; i < plies; i++) sb.Append(Cycle[i % 4]).Append(' ');
        return sb.Append('*').ToString();
    }

    /// <summary>Ein Baum aus Bauernzügen mit höchstens fünf Halbzügen Tiefe, in dem jeder Knoten eine andere Stellung ist.
    /// Bis zu rund 50 000 Stellungen; danach hört er bei <paramref name="nodes"/> auf.</summary>
    public static string WideTree(int nodes)
    {
        var sb = new StringBuilder(nodes * 8);
        var left = nodes;
        Write(sb, 0, -1, -1, ref left);
        return sb.Append('*').ToString();
    }

    private static readonly int[] RanksWhite = [3, 4], RanksBlack = [6, 5];

    private static void Write(StringBuilder sb, int ply, int lastWhite, int lastBlack, ref int left)
    {
        if (ply == 5) return;
        var white = ply % 2 == 0;
        var from = (white ? lastWhite : lastBlack) + 1;
        string? main = null;
        int mainFile = 0;
        for (var file = from; file < 8 && left > 0; file++)
            foreach (var rank in white ? RanksWhite : RanksBlack)
            {
                if (left <= 0) break;
                left--;
                var san = $"{(char)('a' + file)}{rank}";
                if (main is null) { main = san; mainFile = file; sb.Append(san).Append(' '); continue; }
                sb.Append('(').Append(san).Append(' ');
                Write(sb, ply + 1, white ? file : lastWhite, white ? lastBlack : file, ref left);
                sb.Append(") ");
            }
        if (main is not null) Write(sb, ply + 1, white ? mainFile : lastWhite, white ? lastBlack : mainFile, ref left);
    }
}
