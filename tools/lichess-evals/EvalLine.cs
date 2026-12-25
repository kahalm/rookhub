using System.Text.Json;

namespace RookHub.Tools.LichessEvals;

/// <summary>Bewertung aus Sicht von Weiß, wie in <c>PositionEvaluations</c>; genau eines von <c>Cp</c> und <c>Mate</c> ist gesetzt.</summary>
public readonly record struct Evaluation(int? Cp, int? Mate, int Depth)
{
    /// <summary>Die Grenzen, die auch <c>PositionEvaluationService.SaveAsync</c> zieht.</summary>
    public const int MaxCp = 20_000, MaxMate = 500;

    public bool IsPossible => Depth >= 1 && (Cp is null) != (Mate is null) && Cp is null or >= -MaxCp and <= MaxCp
        && Mate is null or (>= -MaxMate and <= MaxMate and not 0);
}

/// <summary>Eine Zeile der Lichess-Datei: <c>{"fen":"…","evals":[{"pvs":[{"cp":69,"line":"…"}],"knodes":1,"depth":46}]}</c>.</summary>
public static class EvalLine
{
    /// <summary>Die FEN, ohne die Zeile zu zerlegen; leer, wenn die Zeile nicht damit beginnt.</summary>
    public static ReadOnlySpan<byte> Fen(ReadOnlySpan<byte> line)
    {
        var start = "{\"fen\":\""u8;
        if (!line.StartsWith(start)) return default;
        var rest = line[start.Length..];
        var end = rest.IndexOf((byte)'"');
        return end < 0 ? default : rest[..end];
    }

    /// <summary>Die tiefste Bewertung, bei gleicher Tiefe die mit mehr Knoten; es zählt die erste Variante (so rät es Lichess).
    /// Die Werte der Datei sind schon aus Sicht von Weiß, auch wenn Schwarz am Zug ist.</summary>
    public static Evaluation? Best(ReadOnlyMemory<byte> line)
    {
        using var doc = JsonDocument.Parse(line);
        if (!doc.RootElement.TryGetProperty("evals", out var evals)) return null;
        Evaluation? best = null;
        long bestNodes = 0;
        foreach (var e in evals.EnumerateArray())
        {
            if (!e.TryGetProperty("pvs", out var pvs) || pvs.GetArrayLength() == 0) continue;
            var depth = e.GetProperty("depth").GetInt32();
            var nodes = e.TryGetProperty("knodes", out var k) ? k.GetInt64() : 0;
            if (depth < 1 || (best is { } b && (depth, nodes).CompareTo((b.Depth, bestNodes)) <= 0)) continue;
            var first = pvs[0];
            int? mate = first.TryGetProperty("mate", out var m) ? m.GetInt32() : null;
            int? cp = mate is null && first.TryGetProperty("cp", out var c) ? c.GetInt32() : null;
            if (mate is 0 or < -Evaluation.MaxMate or > Evaluation.MaxMate || (mate is null && cp is null)) continue;
            best = new Evaluation(cp is { } v ? Math.Clamp(v, -Evaluation.MaxCp, Evaluation.MaxCp) : null, mate, depth);
            bestNodes = nodes;
        }
        return best;
    }
}
