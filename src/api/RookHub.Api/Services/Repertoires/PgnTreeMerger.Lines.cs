using System.Text;
using RookHub.Api.Exceptions;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// „Linien aus Baum" (1.174.0): die Gegenrichtung zu <see cref="ToTree"/> für den manuellen PGN-Upload ins Repertoire.
/// Jede Partie MIT Varianten wird in ihre Wege Wurzel → Blatt zerlegt, eine Partie je Linie — dieselbe Form, die die
/// Kurs-Importe aus RepCheck liefern (chessiverse `chaptersToLines`, old.chessly `mergeCoursePgn`).
///
/// <para><b>Entscheidungen:</b></para>
/// <list type="bullet">
/// <item><b>Derselbe Baum wie beim Zusammenführen</b>: die Partie wird mit <c>MergeInto</c> eingelesen (gleiche Züge an
/// gleicher Stelle sind ein Knoten), Kommentare, NAGs und <c>[%cal]</c>/<c>[%csl]</c> hängen an ihren Zügen und werden je
/// Linie mit ausgegeben. Der Einleitungstext (Kommentar vor dem ersten Zug) steht vor der ersten Linie der Partie.</item>
/// <item><b>Kopfzeilen</b> der Quellpartie bleiben (auch <c>[SetUp]</c>/<c>[FEN]</c> — die Zählung beginnt an der
/// Startstellung); neu gesetzt werden <c>[White]</c> = Linienname (Abzweigungen von der Hauptlinie, z. B. „3. Qf3 4. d3",
/// die Hauptlinie heißt wie die Quellpartie bzw. „Main line"), <c>[Black]</c> = Kapitel (Quell-<c>[Black]</c>, sonst
/// <c>[White]</c>, <c>[Event]</c>, „Game n"), <c>[Round]</c> = „Partie.Linie", <c>[Result]</c> = <c>*</c> —
/// RookHub liest Kapitel aus <c>[Black]</c> und Linie aus <c>[White]</c> (<see cref="RepertoireLineSource"/>).</item>
/// <item><b>Partien ohne Varianten und Musterpartien</b> bleiben wörtlich, wie sie kamen (<see cref="IsModelGame"/>).</item>
/// <item><b>Doppelte Linien und reine Präfixe</b> einer anderen Linie derselben Startstellung fallen weg — über die ganze
/// Datei, wie beim Kurs-Import (Chessly). Musterpartien zählen dabei nicht mit.</item>
/// </list>
/// </summary>
public static partial class PgnTreeMerger
{
    /// <summary>Ergebnis von <see cref="ToLines"/>: das neue PGN und Zahlen für die Rückmeldung.</summary>
    /// <param name="SplitGames">Partien, die Varianten hatten und zerlegt wurden.</param>
    /// <param name="Lines">Partien im Ergebnis (Linien + unverändert übernommene Partien).</param>
    /// <param name="Dropped">weggelassene Linien (doppelt oder Präfix einer anderen).</param>
    public sealed record LinesResult(string Pgn, int SplitGames, int Lines, int Dropped);

    /// <summary>Eine Partie im Ergebnis: ein Weg des Baums (bis <see cref="Leaf"/>) oder die Quellpartie wörtlich.</summary>
    /// <param name="Root">Baum der Quellpartie; <c>null</c> = Partie unverändert übernehmen.</param>
    /// <param name="Leaf">Letzter Zug des Wegs, die übrigen stehen über <see cref="Node.Parent"/>.</param>
    /// <param name="End">Ende des Wegs im <see cref="LineTrie"/>; -1 = nimmt nicht an der Doppel-/Präfix-Prüfung teil.</param>
    private readonly record struct Candidate(int GameNo, Game Source, Node? Root, Node? Leaf, int End);

    /// <summary>Alle Linien der Datei als EIN Baum je Startstellung, Züge ohne Schach-/Mattzeichen. Eine Linie ist genau dann
    /// Anfang einer anderen, wenn es an ihrem Ende weitergeht — so braucht die Prüfung einen Eintrag je Zug.</summary>
    private sealed class LineTrie
    {
        private readonly Dictionary<string, int> _ids = new(StringComparer.Ordinal);      // Startstellung bzw. Zug → Nummer
        private readonly Dictionary<(int Parent, int Move), int> _children = new();
        private readonly List<State> _states = new();

        [Flags]
        private enum State : byte { None = 0, Continues = 1, Taken = 2 }

        private int Id(string text)
        {
            if (!_ids.TryGetValue(text, out var id)) _ids[text] = id = _ids.Count;
            return id;
        }

        private int Step(int parent, string text)
        {
            var key = (parent, Id(text));
            if (_children.TryGetValue(key, out var node)) return node;
            _children[key] = node = _states.Count;
            _states.Add(State.None);
            return node;
        }

        public int Start(string startKey) => Step(-1, startKey);

        public int Move(int parent, string san)
        {
            _states[parent] |= State.Continues;
            return Step(parent, SanKey(san));
        }

        /// <summary>Linie, die hier endet, behalten? Nicht, wenn sie Anfang einer anderen ist oder schon eine hier endete.</summary>
        public bool Keep(int end)
        {
            if (_states[end] != State.None) return false;
            _states[end] = State.Taken;
            return true;
        }
    }

    /// <summary>Halbzüge je erzeugter Linie — so tief spielt RookHub eine Linie nach (<see cref="PgnMoveTree.MaxLinePlies"/>).</summary>
    public const int MaxSplitPlies = PgnMoveTree.MaxLinePlies;

    /// <summary>Baum-PGN → Linien-PGN (siehe Beschreibung oben).</summary>
    /// <param name="maxChars">Größte Ausgabe in Zeichen; geprüft wird schon während des Schreibens. Viele Linien mit langem
    /// gemeinsamem Anfang werden sonst ein Vielfaches der Datei groß.</param>
    /// <param name="maxPlies">Halbzüge je Linie einer Partie mit Varianten; Partien ohne Varianten bleiben wörtlich, wie lang
    /// sie auch sind.</param>
    /// <exception cref="DomainValidationException">Ausgabe über <paramref name="maxChars"/>, mehr als <paramref name="maxMoves"/>
    /// Züge oder eine Linie über <paramref name="maxPlies"/>.</exception>
    public static LinesResult ToLines(string pgn, int maxChars = int.MaxValue, int maxMoves = MaxTreeMoves, int maxPlies = MaxSplitPlies)
    {
        var budget = new TreeBudget(maxMoves);
        var trie = new LineTrie();
        var cands = new List<Candidate>();
        var split = 0;
        var gameNo = 0;
        foreach (var g in SplitGames(pgn))
        {
            gameNo++;
            if (IsModelGame(g))
            {
                cands.Add(new Candidate(gameNo, g, null, null, -1));
                continue;
            }
            var root = new Node("", null);
            MergeInto(root, g.MoveText, budget);
            var first = cands.Count;
            var plies = AddLeaves(cands, trie, gameNo, g, root);
            // ohne Varianten: wörtlich übernehmen, aber an der Doppelprüfung teilnehmen
            if (cands.Count == first) cands.Add(new Candidate(gameNo, g, null, null, -1));
            else if (cands.Count == first + 1) cands[first] = cands[first] with { Root = null, Leaf = null };
            else if (plies > maxPlies)
                throw new DomainValidationException($"Game {gameNo} has a line of more than {maxPlies} moves (counting White and Black) and cannot be split.");
            else split++;
        }

        // Doppelte Linien und Linien, die reines Präfix einer anderen (gleiche Startstellung) sind, weglassen.
        var kept = cands.Where(c => c.End < 0 || trie.Keep(c.End)).ToList();

        var sb = new StringBuilder();
        var path = new List<Node>();
        var (lastGame, lineNo) = (0, 0);
        foreach (var c in kept)
        {
            if (c.Root is null || c.Leaf is null)
            {
                foreach (var (k, v) in c.Source.Headers) sb.Append(PgnWriter.Tag(k, v));
                sb.Append('\n').Append(c.Source.MoveText.Trim()).Append("\n\n");
            }
            else
            {
                if (c.GameNo != lastGame) (lastGame, lineNo) = (c.GameNo, 0);
                path.Clear();
                for (var n = c.Leaf; n.Parent is not null; n = n.Parent) path.Add(n);
                path.Reverse();
                AppendLine(sb, c, path, ++lineNo);
            }
            // Zwei Zeichen Luft: der Leerraum am Ende fällt unten weg.
            if (sb.Length - 2 > maxChars) throw TooLarge(maxChars);
        }
        var text = sb.ToString().TrimEnd() + "\n";
        if (text.Length > maxChars) throw TooLarge(maxChars);
        return new LinesResult(text, split, kept.Count, cands.Count - kept.Count);
    }

    private static DomainValidationException TooLarge(int maxChars) =>
        new($"Split into lines, the file exceeds the maximum of {maxChars / 1024 / 1024} MB.");

    /// <summary>Eine Linie schreiben; die Linien einer Partie stehen im Ergebnis hintereinander.</summary>
    private static void AppendLine(StringBuilder sb, Candidate c, List<Node> path, int lineNo)
    {
        var first = lineNo == 1;
        var root = c.Root!;
        var fen = StartKey(c.Source).Length == 0 ? null : c.Source.Header("FEN")!.Trim();
        var (chapter, mainName) = Names(c.Source, c.GameNo);
        var headers = new List<KeyValuePair<string, string>>(c.Source.Headers);
        Set(headers, "Round", $"{c.GameNo}.{lineNo}");
        Set(headers, "White", LineName(root, path, fen, mainName));
        Set(headers, "Black", chapter);
        Set(headers, "Result", "*");
        foreach (var (k, v) in headers) sb.Append(PgnWriter.Tag(k, v));
        sb.Append('\n');
        var text = new StringBuilder();
        if (first && !Annotations.None(root.Pre)) text.Append('{').Append(root.Pre.Render()).Append('}');
        RenderPath(text, path, fen);
        if (first && !Annotations.None(root.Post)) text.Append(" {").Append(root.Post.Render()).Append('}');
        sb.Append(Wrap(text.ToString().Trim())).Append(" *\n\n");
    }

    private static string SanKey(string san) => san.TrimEnd('+', '#');

    private static bool Meaningful(string? v) => !string.IsNullOrWhiteSpace(v) && v.Trim() is not ("?" or "-");

    /// <summary>Kapitel und Name der Hauptlinie aus den Kopfzeilen der Quellpartie.</summary>
    private static (string Chapter, string MainName) Names(Game g, int gameNo)
    {
        var white = g.Header("White");
        var black = g.Header("Black");
        var ev = g.Header("Event");
        if (Meaningful(black)) return (black!.Trim(), Meaningful(white) ? white!.Trim() : "Main line");
        if (Meaningful(white)) return (white!.Trim(), "Main line");
        if (Meaningful(ev)) return (ev!.Trim(), "Main line");
        return ($"Game {gameNo}", "Main line");
    }

    private static void Set(List<KeyValuePair<string, string>> headers, string name, string value)
    {
        var i = headers.FindIndex(h => h.Key.Equals(name, StringComparison.OrdinalIgnoreCase));
        if (i >= 0) headers[i] = new(headers[i].Key, value);
        else headers.Add(new(name, value));
    }

    /// <summary>Alle Wege Wurzel → Blatt, Hauptlinie zuerst (Reihenfolge der Kinder), und dieselben Züge in den
    /// <paramref name="trie"/>. Ohne Rekursion; je Zug ein Eintrag, der Weg selbst steht in den Elternzeigern.
    /// → Halbzüge der längsten Linie.</summary>
    private static int AddLeaves(List<Candidate> cands, LineTrie trie, int gameNo, Game source, Node root)
    {
        var longest = 0;
        if (root.Children.Count == 0) return longest;
        var stack = new Stack<(Node Node, int End, int Plies)>();
        stack.Push((root, trie.Start(StartKey(source)), 0));
        while (stack.Count > 0)
        {
            var (node, end, plies) = stack.Pop();
            longest = Math.Max(longest, plies);
            if (node.Children.Count == 0) cands.Add(new Candidate(gameNo, source, root, node, end));
            for (var i = node.Children.Count - 1; i >= 0; i--)
                stack.Push((node.Children[i], trie.Move(end, node.Children[i].San), plies + 1));
        }
        return longest;
    }

    /// <summary>Linienname: die Abzweigungen von der jeweils ersten Fortsetzung, z. B. „3. Qf3 4... d6"; die Hauptlinie
    /// heißt <paramref name="mainName"/>. Mehr als sechs Abzweigungen: die ersten zwei, „…", die letzten drei. Mit einem
    /// echten Namen der Quellpartie steht er davor („Caro-Kann: 3. e5").</summary>
    private static string LineName(Node root, List<Node> path, string? fen, string mainName)
    {
        var (ply, _) = StartPly(fen);
        var dev = new List<string>();
        var parentNode = root;
        foreach (var n in path)
        {
            if (parentNode.Children[0] != n)
                dev.Add(ply % 2 == 0 ? $"{ply / 2 + 1}. {n.San}" : $"{ply / 2 + 1}... {n.San}");
            parentNode = n;
            ply++;
        }
        if (dev.Count == 0) return mainName;
        var text = dev.Count > 6 ? string.Join(' ', dev.Take(2).Append("…").Concat(dev.TakeLast(3))) : string.Join(' ', dev);
        return mainName == "Main line" ? text : $"{mainName}: {text}";
    }

    private static void RenderPath(StringBuilder sb, List<Node> path, string? fen)
    {
        var (ply, _) = StartPly(fen);
        var force = true;
        foreach (var n in path)
        {
            AppendMove(sb, n, ply, force);
            force = !Annotations.None(n.Post);
            ply++;
        }
    }
}
