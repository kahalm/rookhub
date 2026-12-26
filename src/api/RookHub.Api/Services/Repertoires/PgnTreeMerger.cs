using System.Diagnostics.CodeAnalysis;
using System.Text;
using System.Text.RegularExpressions;
using RookHub.Api.Exceptions;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// „PGN herunterladen – als Baum" (1.171.0, RepCheck): führt die Linien eines Kurses (eine Partie je Linie, wie RookHub sie
/// speichert) zu EINEM Zugbaum zusammen — gleiche Züge an gleicher Stelle verschmelzen, Varianten in der Reihenfolge ihres
/// ersten Auftretens, die erste Linie wird Hauptvariante.
///
/// <para><b>Entscheidungen:</b></para>
/// <list type="bullet">
/// <item><b>Ein Baum je Startstellung für den ganzen Kurs, nicht je Kapitel</b>: Kapitel eines Eröffnungskurses teilen sich den
/// Stamm (1.e4 c6 2.d4 d5 …); je Kapitel ein Baum wiederholte ihn in jeder Partie, und der Nutzer will gerade den einen
/// großen Überblick. Linien mit eigener <c>[FEN]</c> (Endspiel-/Mittelspielkurse, Chessable-Linien ab Stellung) bekommen je
/// Startstellung einen eigenen Baum mit <c>[SetUp]</c>/<c>[FEN]</c>.</item>
/// <item><b>Musterpartien werden nicht eingemischt</b>, sondern unverändert hinten angehängt: es sind echte Partien mit
/// Ergebnis und Spielern; im Baum würden sie zu Seitenvarianten, die niemand als Repertoire spielen will, und ihre
/// Kopfzeilen gingen verloren. Erkannt an „Model Game(s)“/„Musterpartie“ in White/Black oder einer <c>ModelWhite</c>-Kopfzeile
/// (chessiverse, old.chessly).</item>
/// <item><b>Kommentare/NAGs bleiben</b>: NAGs (auch !, ?, !? …) als Vereinigung; Textkommentare nur, wenn noch nicht
/// (gleich oder enthalten) vorhanden; <c>[%cal]</c>/<c>[%csl]</c> als Vereinigung ihrer Einträge in EINEM Befehl, andere
/// <c>[%…]</c>-Befehle einmal je Wortlaut.</item>
/// <item><b>Zugumstellungen bleiben getrennte Äste</b>: zusammengeführt wird nach Zugfolge, nicht nach Stellung — ein
/// PGN-Baum kann eine Stellung nicht an zwei Stellen „teilen“, und ein Mischen nach Stellung verlöre die Zugfolge der Linie.</item>
/// </list>
/// </summary>
public static partial class PgnTreeMerger
{
    /// <summary>Ab so vielen Einträgen wird nachgeschlagen statt durchgesehen (die meisten Knoten haben ein bis zwei).</summary>
    private const int LookupFrom = 8;

    /// <summary>So viele Züge dürfen die Bäume einer Datei zusammen haben (gleiche Züge an gleicher Stelle zählen einmal).
    /// 10 MB reiner Zugtext in üblicher Schreibweise sind etwa 1,8 Mio. Züge, eine echte Datei mit Köpfen und Kommentaren hat weit
    /// weniger. Speicher bei 10 MB dicht unter der Grenze: 0,3 GB für eine lange Zugfolge, gemessen bis 0,93 GB bei sehr vielen
    /// kurzen Varianten mit Kommentaren — deshalb laufen nur wenige Umwandlungen zugleich (<see cref="PgnConversionGate"/>).</summary>
    internal const int MaxTreeMoves = 2_000_000;

    /// <summary>Zählt die Züge aller Bäume eines Laufs und hält gleiche SAN-Texte nur einmal.</summary>
    private sealed class TreeBudget(int maxMoves)
    {
        private readonly Dictionary<string, string> _sans = new(StringComparer.Ordinal);
        private int _moves;

        /// <exception cref="DomainValidationException">Mehr Züge als erlaubt (→ 400).</exception>
        public string Take(string san)
        {
            if (++_moves > maxMoves)
                throw new DomainValidationException($"The PGN has too many moves for this conversion (at most {maxMoves:N0}).");
            if (_sans.TryGetValue(san, out var known)) return known;
            _sans[san] = san;
            return san;
        }
    }

    /// <summary>Werte in der Reihenfolge ihres ersten Auftretens, jeder einmal.</summary>
    private sealed class UniqueList<T>
    {
        private readonly List<T> _items = new();
        private HashSet<T>? _lookup;

        public IReadOnlyList<T> Items => _items;

        public bool Add(T value)
        {
            if (_lookup is null && _items.Count >= LookupFrom) _lookup = new HashSet<T>(_items);
            if (_lookup is null ? _items.Contains(value) : !_lookup.Add(value)) return false;
            _items.Add(value);
            return true;
        }
    }

    /// <summary>Ein Zug im Baum. Eine große Datei hat Millionen davon, die meisten ohne Zeichen und Kommentare: Listen und
    /// Anmerkungen entstehen deshalb erst, wenn etwas hineinkommt.</summary>
    private sealed class Node(string san, Node? parent)
    {
        private static readonly List<Node> NoChildren = new();   // wird nie beschrieben

        public readonly string San = san;
        public readonly Node? Parent = parent;
        public UniqueList<int>? Nags;
        public Annotations? Pre;
        public Annotations? Post;
        private List<Node>? _children;
        private Dictionary<string, Node>? _bySan;

        public List<Node> Children => _children ?? NoChildren;

        public void AddNag(int nag) => (Nags ??= new()).Add(nag);
        public void AddBefore(string comment) => (Pre ??= new()).Add(comment);
        public void AddAfter(string comment) => (Post ??= new()).Add(comment);

        public Node Child(string san, TreeBudget budget)
        {
            if (_bySan is null && Children.Count >= LookupFrom) _bySan = Children.ToDictionary(c => c.San, StringComparer.Ordinal);
            if (_bySan is null)
            {
                foreach (var c in Children)
                    if (c.San == san) return c;
            }
            else if (_bySan.TryGetValue(san, out var known)) return known;
            san = budget.Take(san);
            var n = new Node(san, this);
            (_children ??= new(1)).Add(n);
            _bySan?.Add(san, n);
            return n;
        }
    }

    /// <summary>So viele verschiedene Texte je Knoten werden daraufhin verglichen, ob einer im anderen steckt; danach fallen
    /// nur noch wörtlich gleiche weg.</summary>
    internal const int MaxComparedTexts = 64;

    /// <summary>Kommentare eines Knotens: Texte ohne Doppel, Pfeile/Felder vereinigt, übrige Befehle einmal je Wortlaut.</summary>
    private sealed class Annotations
    {
        public readonly List<string> Texts = new();
        private readonly HashSet<string> _seenTexts = new(StringComparer.Ordinal);   // auch die, die in einem anderen stecken
        public readonly UniqueList<string> Commands = new();
        public readonly Dictionary<string, UniqueList<string>> Shapes = new(StringComparer.Ordinal);   // cal/csl → Einträge

        /// <summary>Fehlt oder leer (ein Kommentar aus lauter Leerzeichen hinterlässt eine leere Anmerkung).</summary>
        public static bool None([NotNullWhen(false)] Annotations? a) =>
            a is null || (a.Texts.Count == 0 && a.Commands.Items.Count == 0 && a.Shapes.Count == 0);

        public void Add(string comment)
        {
            var rest = CommandPattern().Replace(comment, m =>
            {
                var name = m.Groups[1].Value;
                var arg = m.Groups[2].Value.Trim();
                if (name is "cal" or "csl")
                {
                    if (!Shapes.TryGetValue(name, out var list)) Shapes[name] = list = new UniqueList<string>();
                    foreach (var item in arg.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
                        list.Add(item);
                }
                else
                {
                    Commands.Add($"[%{name} {arg}]");
                }
                return " ";
            });
            var text = Whitespace().Replace(rest, " ").Trim();
            if (text.Length == 0 || !_seenTexts.Add(text)) return;
            if (_seenTexts.Count <= MaxComparedTexts)
            {
                if (Texts.Any(t => ContainsText(t, text))) return;
                Texts.RemoveAll(t => ContainsText(text, t));   // neuer Text enthält einen alten → nur der neue
            }
            Texts.Add(text);
        }

        public string Render()
        {
            var parts = new List<string>();
            foreach (var (name, items) in Shapes) parts.Add($"[%{name} {string.Join(",", items.Items)}]");
            parts.AddRange(Commands.Items);
            parts.AddRange(Texts);
            return string.Join(" ", parts).Replace("}", ")");
        }
    }

    /// <summary>Wie <c>text.Contains(part, Ordinal)</c>, aber auch bei langen, sich wiederholenden Texten linear
    /// (Knuth-Morris-Pratt: nach einer Abweichung wird nie ein Zeichen von <paramref name="text"/> erneut gelesen).</summary>
    internal static bool ContainsText(string text, string part)
    {
        if (part.Length > text.Length) return false;
        if (part.Length == 0) return true;
        var border = new int[part.Length];   // längster echter Anfang von part, der bis hierhin auch Ende ist
        for (int i = 1, k = 0; i < part.Length; i++)
        {
            while (k > 0 && part[i] != part[k]) k = border[k - 1];
            if (part[i] == part[k]) k++;
            border[i] = k;
        }
        for (int i = 0, k = 0; i < text.Length; i++)
        {
            while (k > 0 && text[i] != part[k]) k = border[k - 1];
            if (text[i] == part[k] && ++k == part.Length) return true;
        }
        return false;
    }

    /// <summary>Kommentar ohne <c>[%…]</c>-Befehle, Leerraum zusammengezogen.</summary>
    internal static string PlainText(string comment) => Whitespace().Replace(CommandPattern().Replace(comment, " "), " ").Trim();

    // NonBacktracking: „\w+\s*[^\]]*" überlappt, ohne „]" wäre die Suche quadratisch (dieselbe Klasse wie in PgnParser).
    [GeneratedRegex(@"\[%(\w+)\s*([^\]]*)\]", RegexOptions.NonBacktracking)]
    private static partial Regex CommandPattern();

    [GeneratedRegex(@"\s+")]
    private static partial Regex Whitespace();

    [GeneratedRegex(@"^\[(\w+)\s+""((?:[^""\\]|\\.)*)""\s*\]\s*$")]
    private static partial Regex TagLine();

    [GeneratedRegex(@"^\d+\.+$")]
    private static partial Regex MoveNumber();

    [GeneratedRegex(@"^(\d+)\.+(.*)$")]
    private static partial Regex MoveNumberPrefix();

    private static readonly Dictionary<string, int> SuffixNags = new(StringComparer.Ordinal)
    {
        ["!"] = 1, ["?"] = 2, ["!!"] = 3, ["??"] = 4, ["!?"] = 5, ["?!"] = 6,
    };

    /// <summary>Eine Partie: Kopfzeilen (Reihenfolge wie im Original) + Zugtext.</summary>
    internal sealed record Game(List<KeyValuePair<string, string>> Headers, string MoveText)
    {
        public string? Header(string name) => Headers.FirstOrDefault(h => h.Key.Equals(name, StringComparison.OrdinalIgnoreCase)).Value;
    }

    /// <summary>PGN-Text in Partien zerlegen: eine Kopfzeile nach Zugtext beginnt die nächste Partie.</summary>
    internal static List<Game> SplitGames(string pgn)
    {
        var games = new List<Game>();
        var headers = new List<KeyValuePair<string, string>>();
        var moves = new StringBuilder();
        var hasMoves = false;   // steht in moves schon etwas? Leerzeilen davor werden gar nicht erst angehängt.
        void Flush()
        {
            if (headers.Count > 0 || hasMoves)
                games.Add(new Game(headers, moves.ToString()));
            headers = new List<KeyValuePair<string, string>>();
            moves.Clear();
            hasMoves = false;
        }
        foreach (var raw in (pgn ?? string.Empty).Replace("\r\n", "\n").Split('\n'))
        {
            var line = raw.TrimEnd();
            var tag = TagLine().Match(line.Trim());
            if (tag.Success)
            {
                if (hasMoves) Flush();
                headers.Add(new(tag.Groups[1].Value, tag.Groups[2].Value.Replace("\\\"", "\"").Replace("\\\\", "\\")));
                continue;
            }
            if (line.StartsWith('%') || (!hasMoves && line.Length == 0)) continue;
            hasMoves = true;
            moves.Append(line).Append('\n');
        }
        Flush();
        return games;
    }

    /// <summary>Ist die Partie eine Musterpartie (wird nicht in den Baum gemischt)?</summary>
    internal static bool IsModelGame(Game g)
    {
        static bool Marks(string? v) => v is not null
            && (v.Contains("model game", StringComparison.OrdinalIgnoreCase) || v.Contains("musterpartie", StringComparison.OrdinalIgnoreCase));
        return Marks(g.Header("White")) || Marks(g.Header("Black")) || !string.IsNullOrEmpty(g.Header("ModelWhite"));
    }

    /// <summary>Schlüssel der Startstellung: leer = Grundstellung, sonst die ersten vier FEN-Felder.</summary>
    internal static string StartKey(Game g)
    {
        var fen = g.Header("FEN");
        if (string.IsNullOrWhiteSpace(fen)) return "";
        var key = string.Join(' ', fen.Trim().Split(' ', StringSplitOptions.RemoveEmptyEntries).Take(4));
        return key == "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -" ? "" : key;
    }

    public const string InvalidScopeMessage = "Invalid scope. Allowed: course, chapter.";

    /// <summary>Query-Parameter <c>scope</c> der Baum-Downloads: leer/<c>course</c> = ein Baum für alles, <c>chapter</c> = je
    /// Kapitel einer. Anderes → false (400).</summary>
    public static bool TryParseScope(string? scope, out bool perChapter)
    {
        var s = string.IsNullOrWhiteSpace(scope) ? "course" : scope.Trim().ToLowerInvariant();
        perChapter = s == "chapter";
        return s is "course" or "chapter";
    }

    /// <summary>Kapitel einer Linie: <c>[Black]</c> (so legen RookHub-Kurse, Chessable- und Kurs-Importe es ab), leer = ohne.</summary>
    internal static string ChapterOf(Game g)
    {
        var b = g.Header("Black")?.Trim();
        return string.IsNullOrEmpty(b) || b == "?" ? "" : b;
    }

    /// <summary>Linien-PGN → Baum-PGN (siehe Klassenbeschreibung). <paramref name="courseName"/> wird [Event] der Bäume.
    /// <paramref name="perChapter"/> (1.175.0, <c>scope=chapter</c>): statt EINES Baums für den ganzen Kurs je Kapitel
    /// (<see cref="ChapterOf"/>) ein eigener Baum, in der Reihenfolge des ersten Auftretens; <c>[White]</c> = Kapitelname.</summary>
    /// <exception cref="DomainValidationException">Mehr als <paramref name="maxMoves"/> Züge in den Bäumen.</exception>
    public static string ToTree(string pgn, string? courseName, bool perChapter = false, int maxMoves = MaxTreeMoves)
    {
        var games = SplitGames(pgn);
        var trees = new List<(string Chapter, string? Fen, Node Root, int Lines)>();
        var byKey = new Dictionary<string, int>(StringComparer.Ordinal);
        var models = new List<Game>();
        var budget = new TreeBudget(maxMoves);
        foreach (var g in games)
        {
            if (IsModelGame(g)) { models.Add(g); continue; }
            var start = StartKey(g);
            var chapter = perChapter ? ChapterOf(g) : "";
            var key = chapter + "\n" + start;
            if (!byKey.TryGetValue(key, out var idx))
            {
                byKey[key] = idx = trees.Count;
                trees.Add((chapter, start.Length == 0 ? null : g.Header("FEN")!.Trim(), new Node("", null), 0));
            }
            MergeInto(trees[idx].Root, g.MoveText, budget);
            trees[idx] = trees[idx] with { Lines = trees[idx].Lines + 1 };
        }

        var sb = new StringBuilder();
        var name = !string.IsNullOrWhiteSpace(courseName) ? courseName!.Trim()
            : games.Select(g => g.Header("Event")).FirstOrDefault(e => !string.IsNullOrWhiteSpace(e) && e != "?")?.Trim() ?? "Course";
        name = PgnParser.Truncate(name, 300);   // steht im Kopf jedes Baums
        string TitleOf(string chapter) => chapter.Length > 0 ? chapter : name;
        var sameTitle = trees.GroupBy(t => TitleOf(t.Chapter), StringComparer.Ordinal).ToDictionary(g => g.Key, g => g.Count(), StringComparer.Ordinal);
        var perTitle = new Dictionary<string, int>(StringComparer.Ordinal);
        foreach (var (chapter, fen, root, lines) in trees)
        {
            var title = TitleOf(chapter);
            var k = perTitle[title] = perTitle.GetValueOrDefault(title) + 1;
            sb.Append(PgnWriter.Tag("Event", name));
            sb.Append(PgnWriter.Tag("Site", "?"));
            sb.Append(PgnWriter.Tag("White", sameTitle[title] > 1 ? $"{title} ({k})" : title));
            sb.Append(PgnWriter.Tag("Black", $"{lines} lines"));
            sb.Append(PgnWriter.Tag("Result", "*"));
            if (fen is not null) { sb.Append(PgnWriter.Tag("SetUp", "1")); sb.Append(PgnWriter.Tag("FEN", fen)); }
            sb.Append('\n');
            sb.Append(Wrap(RenderTree(root, fen))).Append(" *\n\n");
        }
        foreach (var m in models)
        {
            foreach (var (k, v) in m.Headers) sb.Append(PgnWriter.Tag(k, v));
            sb.Append('\n').Append(m.MoveText.Trim()).Append("\n\n");
        }
        return sb.ToString().TrimEnd() + "\n";
    }

    /// <summary>Zugtext einer Partie (mit Varianten) in den Baum einfädeln: vorhandene Züge werden wiederverwendet.</summary>
    private static void MergeInto(Node root, string moveText, TreeBudget budget)
    {
        var parent = root;          // Knoten VOR dem nächsten Zug
        Node? last = null;          // zuletzt gelesener Zug
        var stack = new Stack<(Node Parent, Node? Last, Node? LastParent)>();
        Node? lastParent = null;    // Eltern von last (für den Variantenbeginn)
        var pending = new List<string>();   // Kommentar vor dem nächsten Zug

        foreach (var (kind, value) in Tokens(moveText))
        {
            switch (kind)
            {
                case 'c':
                    if (last is null) pending.Add(value);
                    else last.AddAfter(value);
                    break;
                case 'n':
                    if (last is not null && int.TryParse(value, out var nag)) last.AddNag(nag);
                    break;
                case '(':
                    stack.Push((parent, last, lastParent));
                    if (lastParent is not null) { parent = lastParent; }
                    last = null;
                    break;
                case ')':
                    if (stack.Count > 0) (parent, last, lastParent) = stack.Pop();
                    pending.Clear();
                    break;
                case 'm':
                {
                    var (san, suffixNag) = SplitSuffix(value);
                    if (san.Length == 0)
                    {
                        // frei stehendes Zugzeichen („2. d3 ?!"): gehört zum vorigen Zug
                        if (suffixNag is int lone && last is not null) last.AddNag(lone);
                        break;
                    }
                    var node = parent.Child(san, budget);
                    if (suffixNag is int sn) node.AddNag(sn);
                    if (pending.Count > 0)
                    {
                        // Kommentar vor dem ERSTEN Zug der Partie gehört an die Wurzel (Partie-Einleitung).
                        var target = parent == root && stack.Count == 0 ? root : node;
                        foreach (var c in pending) target.AddBefore(c);
                        pending.Clear();
                    }
                    lastParent = parent;
                    last = node;
                    parent = node;
                    break;
                }
            }
        }
        if (pending.Count > 0) foreach (var c in pending) root.AddAfter(c);
    }

    private static (string San, int? Nag) SplitSuffix(string token)
    {
        var i = token.Length;
        while (i > 0 && token[i - 1] is '!' or '?') i--;
        var suffix = token[i..];
        return (token[..i], suffix.Length > 0 && SuffixNags.TryGetValue(suffix, out var nag) ? nag : null);
    }

    /// <summary>Token des Zugtexts: c = Kommentar, n = NAG, m = Zug, ( ) = Variante. Zugnummern und Ergebnis fallen weg.</summary>
    internal static IEnumerable<(char Kind, string Value)> Tokens(string text)
    {
        var i = 0;
        while (i < text.Length)
        {
            var ch = text[i];
            if (char.IsWhiteSpace(ch)) { i++; continue; }
            if (ch == '{')
            {
                var end = text.IndexOf('}', i + 1);
                if (end < 0) end = text.Length;
                yield return ('c', text[(i + 1)..end]);
                i = end + 1;
                continue;
            }
            if (ch == ';')
            {
                var end = text.IndexOf('\n', i);
                if (end < 0) end = text.Length;
                yield return ('c', text[(i + 1)..end]);
                i = end;
                continue;
            }
            if (ch is '(' or ')') { yield return (ch, ch.ToString()); i++; continue; }
            if (ch == '$')
            {
                var j = i + 1;
                while (j < text.Length && char.IsDigit(text[j])) j++;
                yield return ('n', text[(i + 1)..j]);
                i = j;
                continue;
            }
            var k = i;
            while (k < text.Length && !char.IsWhiteSpace(text[k]) && text[k] is not ('{' or '(' or ')' or ';' or '$')) k++;
            var word = text[i..k];
            i = k;
            if (word is "*" or "1-0" or "0-1" or "1/2-1/2") continue;
            if (MoveNumber().IsMatch(word)) continue;
            var pref = MoveNumberPrefix().Match(word);
            if (pref.Success) word = pref.Groups[2].Value;   // „12.Nf3“ ohne Leerzeichen
            if (word.Length > 0) yield return ('m', word);
        }
    }

    /// <summary>Baum als Zugtext: Hauptzug, dann seine Geschwister als Varianten, dann weiter auf der Hauptlinie.</summary>
    private static string RenderTree(Node root, string? fen)
    {
        var (ply0, _) = StartPly(fen);
        var sb = new StringBuilder();
        if (!Annotations.None(root.Pre)) sb.Append('{').Append(root.Pre.Render()).Append("} ");
        RenderLine(sb, root, ply0, forceNumber: true);
        if (!Annotations.None(root.Post)) sb.Append(" {").Append(root.Post.Render()).Append('}');
        return sb.ToString().Trim();
    }

    /// <summary>Halbzug-Zähler der Startstellung: 0 = Weiß im 1. Zug; ungerade = Schwarz am Zug.</summary>
    internal static (int Ply, bool BlackToMove) StartPly(string? fen)
    {
        if (string.IsNullOrWhiteSpace(fen)) return (0, false);
        var parts = fen.Trim().Split(' ', StringSplitOptions.RemoveEmptyEntries);
        var black = !FenFields.WhiteToMove(fen);
        var full = parts.Length > 5 && int.TryParse(parts[5], out var f) && f > 0 ? f : 1;
        return ((full - 1) * 2 + (black ? 1 : 0), black);
    }

    /// <summary>Eine Zugfolge ab <paramref name="node"/> samt allen Varianten. Mit eigenem Stapel statt Selbstaufruf, damit
    /// auch sehr viele Ebenen gehen (wie <c>Leaves</c>).</summary>
    private static void RenderLine(StringBuilder sb, Node node, int ply, bool forceNumber)
    {
        var open = new Stack<(Node Node, int Ply, int Next)>();   // offene Varianten: wo es nach der „)" weitergeht
        var next = 0;                                             // nächstes Kind von node: 0 = Hauptzug, danach Varianten
        while (true)
        {
            if (next < node.Children.Count)
            {
                var child = node.Children[next];
                if (next == 0)
                {
                    AppendMove(sb, child, ply, forceNumber);
                    forceNumber = !Annotations.None(child.Post);   // nach einem Kommentar braucht ein schwarzer Zug wieder seine Nummer
                    next = 1;
                }
                else
                {
                    sb.Append(" (");
                    AppendMove(sb, child, ply, true);
                    open.Push((node, ply, next + 1));
                    (node, ply, next, forceNumber) = (child, ply + 1, 0, false);
                }
            }
            else if (node.Children.Count > 0)
            {
                (node, ply, next) = (node.Children[0], ply + 1, 0);   // weiter auf der Hauptlinie
            }
            else
            {
                if (open.Count == 0) return;
                sb.Append(')');
                (node, ply, next) = open.Pop();
                forceNumber = true;
            }
        }
    }

    private static void AppendMove(StringBuilder sb, Node n, int ply, bool forceNumber)
    {
        if (sb.Length > 0 && sb[^1] != '(') sb.Append(' ');
        if (!Annotations.None(n.Pre))
        {
            sb.Append('{').Append(n.Pre.Render()).Append("} ");
            forceNumber = true;
        }
        var moveNo = ply / 2 + 1;
        if (ply % 2 == 0) sb.Append(moveNo).Append(". ");
        else if (forceNumber) sb.Append(moveNo).Append("... ");
        sb.Append(n.San);
        if (n.Nags is { } nags) foreach (var nag in nags.Items) sb.Append(" $").Append(nag);
        if (!Annotations.None(n.Post)) sb.Append(" {").Append(n.Post.Render()).Append('}');
    }

    /// <summary>Zeilen auf etwa 80 Zeichen umbrechen (nur an Leerzeichen außerhalb von Kommentaren).</summary>
    private static string Wrap(string text)
    {
        var sb = new StringBuilder();
        var col = 0;
        var depth = 0;
        foreach (var ch in text)
        {
            if (ch == '{') depth++;
            else if (ch == '}') depth = Math.Max(0, depth - 1);
            if (ch == ' ' && depth == 0 && col >= 80) { sb.Append('\n'); col = 0; continue; }
            sb.Append(ch);
            col++;
        }
        return sb.ToString();
    }
}
