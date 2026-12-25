using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace RookHub.Api.Services.Ebooks;

/// <summary>
/// Zwei Stände derselben Kalkulation zusammenführen (Format: <c>calc-tree.util.ts</c> im Frontend). Verglichen wird nach ZÜGEN ab der
/// Ausgangsstellung, nicht nach Knoten-Ids — die vergibt jedes Gerät für sich. Ergebnis: alle Linien beider Stände; bei Zug- und
/// Stellungsbewertung gilt die des Geräts, verschiedene Kommentare stehen untereinander.
/// </summary>
public static class EbookCalcTreeMerge
{
    private sealed class Node
    {
        public int Id { get; set; }
        public int? ParentId { get; set; }
        public string? San { get; set; }
        public string? Uci { get; set; }
        public string? Fen { get; set; }
        public string? Glyph { get; set; }
        public string? Evaluation { get; set; }
        public string? Comment { get; set; }
        public List<int>? ChildIds { get; set; }
    }

    private sealed class Tree
    {
        public int Version { get; set; }
        public string? StartFen { get; set; }
        public int RootId { get; set; }
        public int NextId { get; set; }
        public List<Node>? Nodes { get; set; }
    }

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = JsonIgnoreCondition.Never,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,   // ⩲, ± … nicht als \uXXXX: der Deckel zählt Zeichen
        TypeInfoResolver = new System.Text.Json.Serialization.Metadata.DefaultJsonTypeInfoResolver
        {
            Modifiers = { info =>
            {
                // Fehlende Bewertungen/Kommentare weglassen wie das Frontend; parentId der Wurzel bleibt ausdrücklich null.
                foreach (var p in info.Properties)
                    if (p.Name is "glyph" or "evaluation" or "comment") p.ShouldSerialize = (_, v) => v != null;
            } },
        },
    };

    /// <summary>Ausgangsstellung eines Baums (Figuren, Zugrecht, Rochade, en passant); <c>null</c> = unlesbar.</summary>
    public static string? Position(string? json) => Read(json) is { } t ? PositionOf(t.StartFen) : null;

    /// <summary>Steht im Baum mehr als die Ausgangsstellung (ein Zug, ein Kommentar)?</summary>
    public static bool HasMoves(string? json) => Read(json) is { } t && (t.Nodes!.Count > 1 || !string.IsNullOrWhiteSpace(t.Nodes[0].Comment));

    /// <summary>Beide Stände in einem Baum, oder <c>null</c>, wenn einer unlesbar ist oder sie zu verschiedenen Stellungen gehören.</summary>
    public static string? Merge(string? stored, string? device)
    {
        if (Read(stored) is not { } a || Read(device) is not { } b || PositionOf(a.StartFen) != PositionOf(b.StartFen)) return null;
        var root = new Node { Id = 0, San = "", Uci = "", Fen = b.StartFen, ChildIds = [] };
        var nodes = new List<Node> { root };
        Add(a);
        Add(b);
        return JsonSerializer.Serialize(new Tree { Version = 1, StartFen = b.StartFen, RootId = 0, NextId = nodes.Count, Nodes = nodes }, Json);

        void Add(Tree tree)
        {
            var byId = new Dictionary<int, Node>();
            foreach (var n in tree.Nodes!) byId.TryAdd(n.Id, n);
            var seen = new HashSet<int> { tree.RootId };
            Annotate(root, byId[tree.RootId]);
            var open = new Stack<(Node Source, Node Target)>();
            open.Push((byId[tree.RootId], root));
            while (open.TryPop(out var step))
                foreach (var id in step.Source.ChildIds ?? [])
                {
                    if (!byId.TryGetValue(id, out var child) || string.IsNullOrEmpty(child.Uci) || !seen.Add(id)) continue;
                    var target = step.Target.ChildIds!.Select(i => nodes[i]).FirstOrDefault(n => n.Uci == child.Uci);
                    if (target == null)
                    {
                        target = new Node { Id = nodes.Count, ParentId = step.Target.Id, San = child.San ?? "", Uci = child.Uci, Fen = child.Fen ?? "", ChildIds = [] };
                        nodes.Add(target);
                        step.Target.ChildIds!.Add(target.Id);
                    }
                    Annotate(target, child);
                    open.Push((child, target));
                }
        }
    }

    private static void Annotate(Node target, Node source)
    {
        target.Glyph = source.Glyph ?? target.Glyph;
        target.Evaluation = source.Evaluation ?? target.Evaluation;
        if (string.IsNullOrWhiteSpace(source.Comment)) return;
        if (string.IsNullOrWhiteSpace(target.Comment) || source.Comment.Contains(target.Comment, StringComparison.Ordinal)) target.Comment = source.Comment;
        else if (!target.Comment.Contains(source.Comment, StringComparison.Ordinal)) target.Comment += "\n" + source.Comment;
    }

    private static Tree? Read(string? json)
    {
        if (string.IsNullOrEmpty(json)) return null;
        try
        {
            var tree = JsonSerializer.Deserialize<Tree>(json, Json);
            return tree is { Version: 1, StartFen: not null, Nodes: { Count: > 0 } nodes } && nodes.TrueForAll(n => n != null)
                && nodes.Exists(n => n.Id == tree.RootId) ? tree : null;
        }
        catch (JsonException) { return null; }
    }

    public static string PositionOf(string? fen) => string.Join(' ', (fen ?? "").Split(' ', StringSplitOptions.RemoveEmptyEntries).Take(4));
}
