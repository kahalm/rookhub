using RookHub.Api.DTOs.Engines;

namespace RookHub.Api.Services.Engines;

/// <summary>
/// Zwei Analysen derselben Partie zu einer. Nichts Gespeichertes fällt weg: Reihenfolge, Symbole und Kommentare bleiben, neue Züge
/// kommen dahinter. Ein Symbol von außen füllt nur eine Lücke; ein anderer Kommentar wird angehängt.
/// </summary>
internal sealed class LineStudyMerge
{
    private sealed class Node(AnalysisTreeNodeDto data)
    {
        public AnalysisTreeNodeDto Data { get; } = data;
        public List<Node> Children { get; } = [];
    }

    private int _stars;

    /// <param name="current">Gemerkter Knoten in <paramref name="stored"/>.</param>
    /// <returns>Der Baum in der Reihenfolge der Oberfläche (Tiefe zuerst) und der Index des gemerkten Knotens darin.</returns>
    public static (AnalysisTreeDto Tree, int Current) Merge(AnalysisTreeDto stored, AnalysisTreeDto added, int current)
    {
        // Gespeichertes zählt zuerst: überzählig sind nur Sterne von außen.
        var merge = new LineStudyMerge { _stars = (stored.S == true ? 1 : 0) + (stored.N ?? []).Count(n => n.S == true) };
        var root = new Node(new AnalysisTreeNodeDto { S = stored.S, C = stored.C });
        var nodes = merge.Attach(root, stored, isStored: true);
        merge.Fill(root.Data, added.S, added.C);
        merge.Attach(root, added, isStored: false);

        var marked = current >= 0 && current < nodes.Count ? nodes[current] : null;
        var list = new List<AnalysisTreeNodeDto>();
        var at = -1;
        // Ohne Rekursion: eine lange Partie ist eine tiefe Kette.
        var open = new Stack<(Node Node, int Parent)>();
        void Push(Node node, int index) { for (var i = node.Children.Count - 1; i >= 0; i--) open.Push((node.Children[i], index)); }
        Push(root, -1);
        while (open.TryPop(out var next))
        {
            next.Node.Data.P = next.Parent;
            if (next.Node == marked) at = list.Count;
            list.Add(next.Node.Data);
            Push(next.Node, list.Count - 1);
        }
        return (new AnalysisTreeDto { S = root.Data.S, C = root.Data.C, N = list }, at);
    }

    private List<Node> Attach(Node root, AnalysisTreeDto tree, bool isStored)
    {
        var nodes = new List<Node>();
        foreach (var n in tree.N ?? [])
        {
            var parent = n.P < 0 ? root : nodes[n.P];
            var node = parent.Children.Find(c => c.Data.U == n.U);
            if (node is null)
            {
                node = new Node(new AnalysisTreeNodeDto { U = n.U, S = isStored ? n.S : null, C = n.C });
                parent.Children.Add(node);
            }
            if (!isStored) Fill(node.Data, n.S, n.C);
            node.Data.E ??= n.E;
            node.Data.G ??= n.G;
            node.Data.V ??= n.V;
            nodes.Add(node);
        }
        return nodes;
    }

    private void Fill(AnalysisTreeNodeDto node, bool? star, string? comment)
    {
        if (star == true && node.S != true && _stars < AnalysisHistoryService.MaxStars)
        {
            node.S = true;
            _stars++;
        }
        node.C = Join(node.C, comment);
    }

    /// <summary>Beide Kommentare; steckt einer im anderen, nur der längere. Zusammen zu lang: der gespeicherte bleibt.</summary>
    internal static string? Join(string? stored, string? added)
    {
        if (string.IsNullOrWhiteSpace(added)) return stored;
        if (string.IsNullOrWhiteSpace(stored)) return added;
        var (a, b) = (Plain(stored), Plain(added));
        if (a.Contains(b, StringComparison.Ordinal)) return stored;
        if (b.Contains(a, StringComparison.Ordinal)) return added;
        var both = $"{stored} {added}";
        return both.Length <= AnalysisHistoryService.MaxCommentLength ? both : stored;
    }

    /// <summary>So steht der Kommentar in einem PGN: ohne geschweifte Klammern und Umbrüche. Sonst käme er über den Umweg doppelt an.</summary>
    private static string Plain(string text) =>
        string.Join(' ', text.Replace("{", "").Replace("}", "").Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
}
