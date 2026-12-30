using RookHub.Api.DTOs.Repertoires;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// Aufbau-Karten: die Linien nach den Zügen des Gegners hinter dem gemeinsamen Anfang gebündelt, je Bündel die typischste
/// Stellung und die eigenen Züge, die (fast) immer dazugehören. Markiert ist, was dieses Bündel von den anderen unterscheidet.
/// </summary>
public sealed partial class RepertoirePlanAnalysis
{
    /// <summary>Verglichen wird höchstens so viele Halbzüge nach dem gemeinsamen Anfang.</summary>
    private const int SetupPlies = 15;
    /// <summary>Ein Bündel mit mehr Linien teilt sich nach dem nächsten Zug des Gegners weiter auf, höchstens zweimal.</summary>
    private const int SetupSplitAbove = 6;
    private const int SetupDepth = 2;
    public const int MaxSetups = 30;

    private sealed record Bundle(List<PlanSetupStepDto> Steps, List<int> Lines);

    /// <summary>Halbzug, an dem eine Linie verglichen wird: ein eigener Zug, spätestens am Ende der Linie (−1 = keiner).</summary>
    private int SetupPly(int line)
    {
        int ply = Math.Min(_common + SetupPlies, _lines[line].Moves.Count - 1);
        return ply >= 0 && !IsMine(ply) ? ply - 1 : ply;
    }

    private List<PlanSetupDto> Setups()
    {
        if (_lines.Count == 0) return [];
        int start = _common;
        while (IsMine(start)) start++;
        var all = Enumerable.Range(0, _lines.Count).ToList();
        return Split(all, start, 0, []).Take(MaxSetups).Select(b => Setup(b, all)).ToList();
    }

    private List<Bundle> Split(List<int> lines, int ply, int depth, List<PlanSetupStepDto> steps)
    {
        var parts = lines.GroupBy(li => _lines[li].Moves.Count > ply ? _lines[li].Moves[ply].Name : "")
            .OrderByDescending(g => g.Count()).ThenBy(g => g.Key, StringComparer.Ordinal).ToList();
        // Hier spielt der Gegner überall dasselbe: das trennt nichts, einen Zug weiter schauen.
        if (parts.Count == 1)
            return ply < _common + SetupPlies ? Split(lines, ply + 2, depth, steps) : [new Bundle(steps, lines)];
        var result = new List<Bundle>();
        foreach (var part in parts)
        {
            List<PlanSetupStepDto> to = part.Key == "" ? steps : [.. steps, new PlanSetupStepDto(ply, part.Key)];
            var members = part.ToList();
            if (members.Count > SetupSplitAbove && depth < SetupDepth && part.Key != "") result.AddRange(Split(members, ply + 2, depth + 1, to));
            else result.Add(new Bundle(to, members));
        }
        return result;
    }

    /// <summary>Eigene Figuren einer Linie an der Vergleichsstelle: Feld → Figur.</summary>
    private Dictionary<string, char> OwnPieces(int line)
    {
        int ply = SetupPly(line);
        return PiecesOf(ply < 0 ? StartPlacement : _lines[line].Moves[ply].Fen);
    }

    private Dictionary<string, char> PiecesOf(string placement)
    {
        var pieces = new Dictionary<string, char>(StringComparer.Ordinal);
        int rank = 7, file = 0;
        foreach (var ch in placement)
        {
            if (ch == '/') { rank--; file = 0; }
            else if (ch is >= '1' and <= '8') file += ch - '0';
            else
            {
                if (char.IsUpper(ch) == (_color == 'w')) pieces[Square(rank * 8 + file)] = ch;
                file++;
            }
        }
        return pieces;
    }

    private Dictionary<string, int> OwnMoves(int line)
    {
        var moves = new Dictionary<string, int>(StringComparer.Ordinal);
        for (int k = _common, last = SetupPly(line); k <= last; k++)
            if (IsMine(k)) moves.TryAdd(_lines[line].Moves[k].Name, k);
        return moves;
    }

    private PlanSetupDto Setup(Bundle bundle, List<int> all)
    {
        var inside = bundle.Lines.Select(li => (Line: li, Pieces: OwnPieces(li))).ToList();
        var outside = all.Except(bundle.Lines).ToList();
        static Dictionary<(string, char), int> Count(IEnumerable<Dictionary<string, char>> boards) =>
            boards.SelectMany(b => b.Select(p => (p.Key, p.Value))).GroupBy(x => x).ToDictionary(g => g.Key, g => g.Count());
        var here = Count(inside.Select(x => x.Pieces));
        var there = Count(outside.Select(OwnPieces));

        // Die typischste Linie ist die, deren Figuren am häufigsten auch in den anderen des Bündels so stehen.
        var typical = inside.OrderByDescending(x => x.Pieces.Sum(p => here[(p.Key, p.Value)])).ThenBy(x => x.Line).First();
        // Figuren, die noch zu Hause stehen, sind kein Aufbau und bleiben unmarkiert.
        var home = PiecesOf(StartPlacement);
        var marks = outside.Count == 0 ? [] : typical.Pieces
            .Where(p => home.GetValueOrDefault(p.Key) != p.Value && here[(p.Key, p.Value)] >= .6 * inside.Count - Eps && there.GetValueOrDefault((p.Key, p.Value)) < .3 * outside.Count)
            .Select(p => p.Key).Order(StringComparer.Ordinal).ToList();

        var elsewhere = outside.SelectMany(li => OwnMoves(li).Keys).GroupBy(s => s).ToDictionary(g => g.Key, g => g.Count());
        var moves = bundle.Lines.SelectMany(OwnMoves).GroupBy(m => m.Key)
            .Select(g => (San: g.Key, Share: g.Count() / (double)bundle.Lines.Count, Ply: g.Average(x => x.Value),
                Distinct: outside.Count > 0 && elsewhere.GetValueOrDefault(g.Key) < .3 * outside.Count))
            .OrderBy(m => m.Ply).ThenBy(m => m.San, StringComparer.Ordinal).ToList();
        return new PlanSetupDto
        {
            Steps = bundle.Steps,
            Lines = bundle.Lines.Count,
            Spot = new PlanSpotDto(typical.Line, SetupPly(typical.Line), bundle.Lines.Count),
            Marks = marks,
            Always = moves.Where(m => m.Share >= .8 - Eps).Select(m => new PlanSetupMoveDto(m.San, m.Distinct)).ToList(),
            Sometimes = moves.Where(m => m.Share >= .35 - Eps && m.Share < .8 - Eps).Select(m => new PlanSetupMoveDto(m.San, m.Distinct)).ToList(),
        };
    }
}
