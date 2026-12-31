using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.RegularExpressions;
using Chess;
using RookHub.Api.DTOs.Engines;
using RookHub.Api.Services.Games;

namespace RookHub.Api.Services.Engines.AnalysisRooms;

/// <summary>Ein Knoten des gemeinsamen Zugbaums. <see cref="Children"/>[0] ist die Fortsetzung, die übrigen sind Varianten.
/// Die Zusatzfelder (Stern, Bewertung, Symbol, Stellungsbewertung, Kommentar) reisen unverändert mit — Phase 1 zeigt sie
/// nicht, spätere Ausbaustufen brauchen dafür aber kein neues Format.</summary>
public sealed class RoomNode
{
    public string Uci { get; init; } = string.Empty;
    public RoomNode? Parent { get; set; }
    public List<RoomNode> Children { get; } = [];
    public bool? S { get; set; }
    public string? E { get; set; }
    public string? G { get; set; }
    public string? V { get; set; }
    public string? C { get; set; }
    /// <summary>Im Raum hinzugefügt: Kennung des Teilnehmers; ohne = stand schon beim Eröffnen im Baum.</summary>
    public string? B { get; set; }

    public RoomNode? Child(string uci) => Children.Find(c => c.Uci == uci);
}

/// <summary>
/// Der Zugbaum eines Analyseraums (rein, ohne Datenbank): lesen/schreiben in der flachen Form des Analyse-Verlaufs, Knoten
/// über ihren Weg aus UCI-Zügen finden — derselbe Zug unter demselben Elternknoten ist derselbe Knoten —, Züge anhängen,
/// löschen, hochstufen. Die Legalität prüft <see cref="RoomChess"/>.
/// </summary>
public sealed class RoomTree
{
    /// <summary>Höchstens so viele Züge im Baum (Varianten eingeschlossen) — schützt Speicher und Strom.</summary>
    public const int MaxNodes = 3000;
    /// <summary>Höchstens so tief (Halbzüge) — eine lange Partie hat ~300.</summary>
    public const int MaxPly = 600;
    /// <summary>Obergrenze der mitgereisten Texte (Kommentar 2000, sonst 16 Zeichen).</summary>
    public const int MaxComment = 2000;

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,   // nur Ablage: Umlaute bleiben zwei Bytes statt sechs
    };

    public RoomNode Root { get; } = new();
    public int Count { get; private set; }

    /// <summary>Gespeicherten (schon geprüften) Baum lesen. Kaputtes JSON = leerer Baum.</summary>
    public static RoomTree Parse(string? json)
    {
        AnalysisTreeDto? dto = null;
        try { if (!string.IsNullOrWhiteSpace(json)) dto = JsonSerializer.Deserialize<AnalysisTreeDto>(json, Json); }
        catch (JsonException) { /* leerer Baum */ }
        return FromDto(dto, null);
    }

    /// <summary>
    /// Baum aus der flachen Form. Mit <paramref name="startFen"/> wird jeder Zug geprüft (Eingang von außen): ein Zug, der
    /// in seiner Stellung nicht geht, fällt samt Teilbaum weg, ebenso doppelte Züge unter demselben Elternknoten und alles
    /// über <see cref="MaxNodes"/>/<see cref="MaxPly"/>. Angesehen werden höchstens die ersten <see cref="MaxNodes"/> Einträge
    /// (jede Prüfung baut eine Stellung auf); was dahinter steht, fiele ohnehin über den Deckel. Ohne FEN (gespeicherter Stand)
    /// wird nur die Form geprüft.
    /// </summary>
    public static RoomTree FromDto(AnalysisTreeDto? dto, string? startFen, CancellationToken ct = default)
    {
        var tree = new RoomTree();
        tree.Root.S = dto?.S == true ? true : null;
        tree.Root.C = dto?.C;   // Kommentar der Ausgangsstellung (1.085.0) — beim Anlegen wird er Raumkommentar
        var nodes = new List<(RoomNode Node, string? Fen, int Ply)?>();
        foreach (var d in (dto?.N ?? []).Take(MaxNodes))
        {
            ct.ThrowIfCancellationRequested();
            (RoomNode Node, string? Fen, int Ply)? entry = null;
            var parent = d.P == -1 ? (tree.Root, startFen, 0) : d.P >= 0 && d.P < nodes.Count ? nodes[d.P] : null;
            if (parent is { } p && tree.Count < MaxNodes && p.Item3 < MaxPly && RoomChess.IsUciShape(d.U))
            {
                string? uci = d.U.ToLowerInvariant();
                string? fen = null;
                if (startFen is not null)
                {
                    var played = p.Item2 is null ? null : RoomChess.Play(p.Item2, uci);
                    uci = played?.Uci;
                    fen = played?.Fen;
                }
                if (uci is not null && p.Item1.Child(uci) is null)
                {
                    var node = new RoomNode
                    {
                        Uci = uci, Parent = p.Item1, S = d.S == true ? true : null, E = Cap(d.E, 16), G = Cap(d.G, 4),
                        V = Cap(d.V, 4), C = Cap(d.C, MaxComment),
                        B = startFen is null ? d.B : null,   // von außen zählt die Angabe nicht
                    };
                    p.Item1.Children.Add(node);
                    tree.Count++;
                    entry = (node, fen, p.Item3 + 1);
                }
            }
            nodes.Add(entry);
        }
        return tree;
    }

    private static string? Cap(string? s, int max) => string.IsNullOrEmpty(s) ? null : s.Length > max ? s[..max] : s;

    /// <summary>Flache Form: Tiefe zuerst, Fortsetzung vor den Varianten (wie <c>toDto</c> im Frontend).</summary>
    public AnalysisTreeDto ToDto()
    {
        var list = new List<AnalysisTreeNodeDto>(Count);
        var stack = new Stack<(RoomNode Node, int Parent)>();
        for (var i = Root.Children.Count - 1; i >= 0; i--) stack.Push((Root.Children[i], -1));
        while (stack.Count > 0)
        {
            var (n, p) = stack.Pop();
            var index = list.Count;
            list.Add(new AnalysisTreeNodeDto { P = p, U = n.Uci, S = n.S, E = n.E, G = n.G, V = n.V, C = n.C, B = n.B });
            for (var i = n.Children.Count - 1; i >= 0; i--) stack.Push((n.Children[i], index));
        }
        return new AnalysisTreeDto { S = Root.S, N = list };
    }

    public string Serialize() => JsonSerializer.Serialize(ToDto(), Json);

    /// <summary>Alle Knoten außer der Wurzel (Tiefe zuerst, ohne Rekursion).</summary>
    public IEnumerable<RoomNode> All()
    {
        var stack = new Stack<RoomNode>();
        for (var i = Root.Children.Count - 1; i >= 0; i--) stack.Push(Root.Children[i]);
        while (stack.Count > 0)
        {
            var n = stack.Pop();
            yield return n;
            for (var i = n.Children.Count - 1; i >= 0; i--) stack.Push(n.Children[i]);
        }
    }

    /// <summary>Knoten zu einem Weg; <c>null</c>, wenn es ihn (nicht mehr) gibt.</summary>
    public RoomNode? Find(IReadOnlyList<string> path)
    {
        var n = Root;
        foreach (var uci in path)
        {
            n = n.Child(uci);
            if (n is null) return null;
        }
        return n;
    }

    /// <summary>Weg der Hauptlinie.</summary>
    public List<string> Mainline()
    {
        var path = new List<string>();
        for (var n = Root; n.Children.Count > 0;) path.Add((n = n.Children[0]).Uci);
        return path;
    }

    public static List<string> PathOf(RoomNode node)
    {
        var path = new List<string>();
        for (var n = node; n.Parent is not null; n = n.Parent) path.Add(n.Uci);
        path.Reverse();
        return path;
    }

    /// <summary>Weg als Text (UCI durch Leerzeichen, „“ = Ausgangsstellung) — so steht die Raumstellung in der Datenbank.</summary>
    public static string Key(IEnumerable<string> path) => string.Join(' ', path);

    public static List<string> ParseKey(string? key) =>
        string.IsNullOrWhiteSpace(key) ? [] : [.. key.Split(' ', StringSplitOptions.RemoveEmptyEntries)];

    /// <summary>Zug unter <paramref name="parent"/> einhängen (gibt es ihn schon, der vorhandene).</summary>
    public RoomNode Add(RoomNode parent, string uci, string? by = null)
    {
        if (parent.Child(uci) is { } existing) return existing;
        var node = new RoomNode { Uci = uci, Parent = parent, B = by };
        parent.Children.Add(node);
        Count++;
        return node;
    }

    /// <summary>Knoten samt Teilbaum löschen.</summary>
    public void Remove(RoomNode node)
    {
        if (node.Parent is null) return;
        node.Parent.Children.Remove(node);
        Count -= Size(node);
        node.Parent = null;
    }

    private static int Size(RoomNode n)
    {
        var count = 0;
        var stack = new Stack<RoomNode>();
        stack.Push(n);
        while (stack.Count > 0)
        {
            var x = stack.Pop();
            count++;
            foreach (var c in x.Children) stack.Push(c);
        }
        return count;
    }

    /// <summary>Um EINE Stufe hochstufen (wie das Analysebrett): an der tiefsten Verzweigung, an der der Weg nicht die
    /// Fortsetzung ist, rückt der Zweig nach vorn.</summary>
    public static void Promote(RoomNode node)
    {
        for (var n = node; n.Parent is not null; n = n.Parent)
        {
            if (n.Parent.Children[0] != n) { MoveToFront(n); return; }
        }
    }

    /// <summary>Zur Hauptvariante machen: an jeder Verzweigung auf dem Weg rückt der Zweig nach vorn.</summary>
    public static void MakeMainline(RoomNode node)
    {
        for (var n = node; n.Parent is not null; n = n.Parent) MoveToFront(n);
    }

    private static void MoveToFront(RoomNode n)
    {
        var siblings = n.Parent!.Children;
        var i = siblings.IndexOf(n);
        if (i <= 0) return;
        siblings.RemoveAt(i);
        siblings.Insert(0, n);
    }
}

/// <summary>Schach-Regeln des Raums (Gera.Chess): FEN prüfen, UCI-Zug spielen, Stellung zu einem Weg.</summary>
public static partial class RoomChess
{
    public const string StartFen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

    [GeneratedRegex(@"\A[a-h][1-8][a-h][1-8][qrbnQRBN]?\z", RegexOptions.CultureInvariant)]
    private static partial Regex UciRegex();

    public static bool IsUciShape(string? uci) => uci is not null && UciRegex().IsMatch(uci);

    /// <summary>Lesbare, legale Ausgangsstellung? (Gera.Chess lädt sie.)</summary>
    public static bool IsValidFen(string? fen)
    {
        if (string.IsNullOrWhiteSpace(fen) || fen.Length > 100) return false;
        try { ChessBoard.LoadFromFen(fen.Trim()); return true; }
        catch { return false; }
    }

    /// <summary>Den Zug spielen: Stellung danach und die Normalform des Zugs (Rochade als Königszug e1g1, auch wenn als
    /// König-schlägt-Turm e1h1 geschickt). <c>null</c>, wenn er dort nicht geht.</summary>
    public static (string Fen, string Uci)? Play(string fen, string uci)
    {
        if (!IsUciShape(uci)) return null;
        try
        {
            var board = ChessBoard.LoadFromFen(fen);
            var move = MoveComparisonBoard.FindMove(board.Moves(), uci);
            if (move is null) return null;
            var normal = GamePlies.ToUci(move);
            board.Move(move);
            return (board.ToFen(), normal);
        }
        catch { return null; }
    }

    /// <summary>
    /// Stellung am Ende eines Wegs, den es im Baum schon gibt: jeder Zug darin wurde beim Aufnehmen geprüft
    /// (<see cref="RoomTree.FromDto"/>, <c>addMove</c>), hier werden nur noch die Figuren versetzt. Alle legalen Züge je
    /// Stellung zu erzeugen (<see cref="Play"/>) kostet bei einer langen Linie das Mehrhundertfache. <c>null</c>, wenn ein Zug
    /// auf einem leeren Feld beginnt. Das Ergebnis ist Zeichen für Zeichen die FEN von <see cref="Play"/>.
    /// </summary>
    public static string? FenAt(string startFen, IReadOnlyList<string> path)
    {
        if (path.Count == 0) return startFen;
        var fields = startFen.Split(' ', StringSplitOptions.RemoveEmptyEntries);
        if (fields.Length < 6 || !int.TryParse(fields[4], out var quiet) || !int.TryParse(fields[5], out var moveNo)) return null;
        var castling = fields[2];
        var board = TacticsBoard.TryParse(startFen);
        foreach (var uci in path)
        {
            if (board is null || !IsUciShape(uci) || board.At(TacticsBoard.SquareIndex(uci[..2])!.Value) is not { } piece) return null;
            var captures = board.At(TacticsBoard.SquareIndex(uci[2..4])!.Value) is not null;
            quiet = captures || piece is 'P' or 'p' ? 0 : quiet + 1;
            if (!board.WhiteToMove) moveNo++;
            // Königs- oder Turmfeld verlassen oder darauf geschlagen: das Rochaderecht ist weg.
            castling = Without(Without(castling, uci[..2]), uci[2..4]);
            board = board.Apply(uci);
        }
        if (board is null) return null;
        var end = board.ToFen().Split(' ');
        return $"{end[0]} {end[1]} {(castling.Length == 0 ? "-" : castling)} {end[3]} {quiet} {moveNo}";
    }

    private static string Without(string castling, string square)
    {
        var lost = square switch { "e1" => "KQ", "h1" => "K", "a1" => "Q", "e8" => "kq", "h8" => "k", "a8" => "q", _ => "" };
        return lost.Length == 0 ? castling : string.Concat(castling.Where(c => !lost.Contains(c)));
    }
}
