using System.Text;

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

    private sealed class Candidate
    {
        public required int GameNo;
        public required Game Source;
        public required string StartKey;
        public required List<string> Sans;
        public Node? Root;                  // null = Partie unverändert übernehmen
        public List<Node>? Path;
        public bool Dedupe;                  // nimmt an Doppel-/Präfix-Prüfung teil
        public string Key => StartKey + "|" + string.Join(' ', Sans);
    }

    /// <summary>Baum-PGN → Linien-PGN (siehe Beschreibung oben).</summary>
    public static LinesResult ToLines(string pgn)
    {
        var games = SplitGames(pgn);
        var cands = new List<Candidate>();
        var split = 0;
        var gameNo = 0;
        foreach (var g in games)
        {
            gameNo++;
            var key = StartKey(g);
            if (IsModelGame(g))
            {
                cands.Add(new Candidate { GameNo = gameNo, Source = g, StartKey = key, Sans = new() });
                continue;
            }
            var root = new Node();
            MergeInto(root, g.MoveText);
            var paths = Leaves(root);
            if (paths.Count <= 1)
            {
                // ohne Varianten: wörtlich übernehmen, aber an der Doppelprüfung teilnehmen
                var sans = paths.Count == 1 ? paths[0].Select(n => SanKey(n.San)).ToList() : new List<string>();
                cands.Add(new Candidate { GameNo = gameNo, Source = g, StartKey = key, Sans = sans, Dedupe = sans.Count > 0 });
                continue;
            }
            split++;
            foreach (var p in paths)
                cands.Add(new Candidate
                {
                    GameNo = gameNo, Source = g, StartKey = key, Root = root, Path = p, Dedupe = true,
                    Sans = p.Select(n => SanKey(n.San)).ToList(),
                });
        }

        // Doppelte Linien und Linien, die reines Präfix einer anderen (gleiche Startstellung) sind, weglassen.
        var prefixes = new HashSet<string>(StringComparer.Ordinal);
        foreach (var c in cands.Where(c => c.Dedupe))
            for (var len = 1; len < c.Sans.Count; len++)
                prefixes.Add(c.StartKey + "|" + string.Join(' ', c.Sans.Take(len)));
        var seen = new HashSet<string>(StringComparer.Ordinal);
        var kept = new List<Candidate>();
        var dropped = 0;
        foreach (var c in cands)
        {
            if (c.Dedupe)
            {
                var k = c.Key;
                if (prefixes.Contains(k) || !seen.Add(k)) { dropped++; continue; }
            }
            kept.Add(c);
        }

        var sb = new StringBuilder();
        var lineNo = new Dictionary<int, int>();
        var introDone = new HashSet<int>();
        foreach (var c in kept)
        {
            if (c.Root is null || c.Path is null)
            {
                foreach (var (k, v) in c.Source.Headers) sb.Append(PgnWriter.Tag(k, v));
                sb.Append('\n').Append(c.Source.MoveText.Trim()).Append("\n\n");
                continue;
            }
            var n = lineNo[c.GameNo] = lineNo.GetValueOrDefault(c.GameNo) + 1;
            var first = introDone.Add(c.GameNo);
            var fen = StartKey(c.Source).Length == 0 ? null : c.Source.Header("FEN")!.Trim();
            var (chapter, mainName) = Names(c.Source, c.GameNo);
            var headers = new List<KeyValuePair<string, string>>(c.Source.Headers);
            Set(headers, "Round", $"{c.GameNo}.{n}");
            Set(headers, "White", LineName(c.Root, c.Path, fen, mainName));
            Set(headers, "Black", chapter);
            Set(headers, "Result", "*");
            foreach (var (k, v) in headers) sb.Append(PgnWriter.Tag(k, v));
            sb.Append('\n');
            var text = new StringBuilder();
            if (first && !c.Root.Pre.IsEmpty) text.Append('{').Append(c.Root.Pre.Render()).Append('}');
            RenderPath(text, c.Path, fen);
            if (first && !c.Root.Post.IsEmpty) text.Append(" {").Append(c.Root.Post.Render()).Append('}');
            sb.Append(Wrap(text.ToString().Trim())).Append(" *\n\n");
        }
        return new LinesResult(sb.ToString().TrimEnd() + "\n", split, kept.Count, dropped);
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

    /// <summary>Alle Wege Wurzel → Blatt, Hauptlinie zuerst (Reihenfolge der Kinder). Ohne Rekursion.</summary>
    private static List<List<Node>> Leaves(Node root)
    {
        var result = new List<List<Node>>();
        var stack = new Stack<(Node Node, List<Node> Path)>();
        stack.Push((root, new List<Node>()));
        while (stack.Count > 0)
        {
            var (node, path) = stack.Pop();
            if (node.Children.Count == 0)
            {
                if (path.Count > 0) result.Add(path);
                continue;
            }
            for (var i = node.Children.Count - 1; i >= 0; i--)
                stack.Push((node.Children[i], new List<Node>(path) { node.Children[i] }));
        }
        return result;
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
            force = !n.Post.IsEmpty;
            ply++;
        }
    }
}
