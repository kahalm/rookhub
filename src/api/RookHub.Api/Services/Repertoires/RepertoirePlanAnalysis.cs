using Chess;
using RookHub.Api.DTOs.Repertoires;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// Rechenkern der Seite „Pläne“: aus den Hauptlinien EINES Kapitels die Züge je Figur, die Merkmale je Stellung und die
/// vorgeschlagenen Merkregeln. Nur Zählen — keine Engine, kein Sprachmodell; dieselben Linien ergeben dieselben Regeln.
/// Gerechnet wird bei Bedarf, gespeichert nichts.
///
/// <para><b>Ereignis</b> = ein Zug der trainierten Seite, je Stellung davor EINMAL gezählt (zehn Linien durch dieselbe
/// Stellung sind ein Ereignis). Jede Figur trägt ihr Ausgangsfeld als Kennung durch die Linie („der Springer von g8“).</para>
///
/// <para><b>Vier Regelarten.</b> <c>where</c>: wohin eine Figur zum ersten Mal zieht, abhängig von EINEM Merkmal der Stellung
/// davor (gezählt: Stellungen). <c>order</c>: ein Zug kommt erst nach einem anderen (gezählt: Linien). <c>reply</c>: auf einen
/// Zug des Gegners folgt fast immer derselbe (Stellungen). <c>pair</c>: der eigene Zug kommt sofort oder einen Zug nach dem
/// des Gegners (Linien) — nur so wird sichtbar, was bei verschiedenen Stellungen untergeht.</para>
///
/// <para><b>Schwellen.</b> Die Vorgabe (Stufe 0) ist die des Entwurfs zu Issue #72: 75 % Trefferquote, mindestens die Hälfte
/// der Fälle, mindestens 2 Belege. Der Regler „mehr / weniger Vorschläge“ wählt eine von fünf Stufen; jede Regel nennt die
/// strengste Stufe, die sie noch erfüllt (<see cref="PlanRuleDto.Level"/>), gefiltert wird im Client.</para>
///
/// <para><b>Nie das Merkmal, das der Zug selbst erzeugt:</b> „…d6, wenn du noch keinen Bauern auf d6 hast“ stimmt immer und
/// sagt nichts. Merkmale der ziehenden Figur auf einem ihrer Zielfelder (beim König auch die Rochade) scheiden deshalb als
/// Bedingung aus.</para>
/// </summary>
public sealed partial class RepertoirePlanAnalysis
{
    /// <summary>So weit wird eine Linie gelesen: Pläne der Eröffnung, nicht das Endspiel.</summary>
    public const int MaxPlies = 60;
    public const int MaxLines = 400;
    public const int MaxRulesPerKind = 40;
    public const int MaxSpots = 24;
    public const int MaxAlternatives = 4;
    /// <summary>So viele Bedingungen mit genau derselben Aufteilung nennt eine Regel zusätzlich zur Auswahl.</summary>
    public const int MaxSame = 4;
    public const int NoLevel = 99;
    public const string StartPlacement = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR";
    private const double Eps = 1e-9;

    // Index 0…4 = Stufe −2…2; Index 2 ist die Vorgabe.
    private static readonly (double Accuracy, double Precision, double Coverage, int Support)[] WhereLevels =
        [(.95, .9, .75, 4), (.85, .8, .6, 3), (.75, .7, .5, 2), (.66, .6, .4, 2), (.6, .55, .3, 2)];
    private static readonly (int Lines, double Share)[] OrderLevels = [(6, 1), (4, 1), (3, 1), (3, .9), (2, .8)];
    private static readonly (int Positions, double Share)[] ReplyLevels = [(5, .95), (4, .85), (3, .75), (3, .66), (2, .6)];
    private static readonly (int Lines, double Near, double Opponent)[] PairLevels =
        [(8, .9, .9), (6, .85, .8), (5, .8, .75), (4, .7, .65), (3, .6, .5)];

    public sealed record SourceLine(int GameIndex, string Name, IReadOnlyList<PgnMove> Moves, bool Variation = false);

    private sealed record Mv(string San, string From, string To, string Fen, string Origin, char Piece, string Name = "");
    private sealed record Line(int GameIndex, string Name, List<Mv> Moves, bool Variation);
    private readonly record struct FirstMove(int Ply, string Origin);

    private sealed class Ev
    {
        public required string Origin, San, FenBefore, FenAfter, To;
        public required int Ply;
        public required bool First;
        public string? Opponent, OpponentTo;
        public readonly List<int> Lines = new();
        public HashSet<string>? Features;
    }

    private readonly char _color;
    private readonly List<Line> _lines = new();
    private readonly List<Ev> _events = new();
    private readonly List<Dictionary<string, FirstMove>> _firstMine = new(), _firstOpponent = new();
    private int _common;

    public int SkippedLines { get; private set; }
    public bool Truncated { get; private set; }

    private RepertoirePlanAnalysis(char color) => _color = color;

    /// <summary>Linien, die der Aufrufer schon vorab ausgelassen hat (eigene Startstellung).</summary>
    internal void AddSkipped(int count) => SkippedLines += count;

    /// <param name="color">Trainierte Seite, <c>w</c> oder <c>b</c>.</param>
    public static RepertoirePlanAnalysis Build(IEnumerable<SourceLine> source, char color, ReplayBudget? budget = null)
    {
        var a = new RepertoirePlanAnalysis(color == 'w' ? 'w' : 'b');
        foreach (var src in source)
        {
            if (a._lines.Count >= MaxLines) { a.Truncated = true; break; }
            var moves = Replay(src.Moves, budget);
            if (moves.Count == 0) { a.SkippedLines++; continue; }
            a._lines.Add(new Line(src.GameIndex, src.Name, moves, src.Variation));
        }
        a.NameMoves();
        a.Index();
        return a;
    }

    // ─── Linien nachspielen ───────────────────────────────────────────────

    private static List<Mv> Replay(IReadOnlyList<PgnMove> source, ReplayBudget? budget)
    {
        var board = new ChessBoard();
        var ids = new string?[64];
        for (int f = 0; f < 8; f++)
            foreach (var r in (int[])[0, 1, 6, 7]) ids[r * 8 + f] = Square(r * 8 + f);
        var moves = new List<Mv>();
        foreach (var pm in source)
        {
            if (moves.Count >= MaxPlies) break;
            if (budget is not null && !budget.Take(moves.Count)) break;
            Move? mv;
            try { mv = board.TryParseFromSan(pm.San, out var m) ? m : null; }
            catch { mv = null; }
            if (mv?.Piece is null) break;
            int fx = mv.OriginalPosition.X, fy = mv.OriginalPosition.Y, tx = mv.NewPosition.X, ty = mv.NewPosition.Y;
            var piece = char.ToUpperInvariant(mv.Piece.Type.AsChar);
            bool ok;
            try { ok = board.Move(pm.San); }
            catch { ok = false; }
            if (!ok) break;

            int from = fy * 8 + fx, to = ty * 8 + tx;
            var origin = ids[from] ?? "?";
            if (piece == 'P' && fx != tx && ids[to] is null) ids[fy * 8 + tx] = null;   // en passant
            ids[from] = null;
            ids[to] = origin;
            if (piece == 'K' && Math.Abs(tx - fx) == 2)                                  // Rochade: der Turm zieht mit
            {
                int rookFrom = fy * 8 + (tx > fx ? 7 : 0), rookTo = fy * 8 + (tx > fx ? 5 : 3);
                ids[rookTo] = ids[rookFrom];
                ids[rookFrom] = null;
            }
            var fen = board.ToFen();
            var space = fen.IndexOf(' ');
            moves.Add(new Mv(pm.San, Square(from), Square(to), space < 0 ? fen : fen[..space], origin, piece));
        }
        return moves;
    }

    private static string Square(int index) => $"{(char)('a' + index % 8)}{index / 8 + 1}";

    private bool IsMine(int ply) => ply % 2 == (_color == 'w' ? 0 : 1);

    private void Index()
    {
        if (_lines.Count > 0)
        {
            var first = _lines[0].Moves;
            while (_common < first.Count && _lines.All(l => l.Moves.Count > _common && l.Moves[_common].San == first[_common].San))
                _common++;
        }
        var byKey = new Dictionary<(string Origin, string San, string Fen), Ev>();
        for (int li = 0; li < _lines.Count; li++)
        {
            var moves = _lines[li].Moves;
            var moved = new HashSet<string>(StringComparer.Ordinal);
            var mine = new Dictionary<string, FirstMove>(StringComparer.Ordinal);
            var opponent = new Dictionary<string, FirstMove>(StringComparer.Ordinal);
            for (int k = 0; k < moves.Count; k++)
            {
                var m = moves[k];
                if (k >= _common) (IsMine(k) ? mine : opponent).TryAdd(m.Name, new FirstMove(k, m.Origin));
                if (!IsMine(k)) continue;
                var first = moved.Add(m.Origin);
                var before = k > 0 ? moves[k - 1].Fen : StartPlacement;
                if (!byKey.TryGetValue((m.Origin, m.Name, before), out var e))
                {
                    e = new Ev
                    {
                        Origin = m.Origin, San = m.Name, FenBefore = before, FenAfter = m.Fen, To = m.To, Ply = k, First = first,
                        Opponent = k > 0 ? moves[k - 1].Name : null, OpponentTo = k > 0 ? moves[k - 1].To : null,
                    };
                    byKey.Add((m.Origin, m.Name, before), e);
                    _events.Add(e);
                }
                if (e.Lines.Count == 0 || e.Lines[^1] != li) e.Lines.Add(li);   // Zugwiederholung: dieselbe Linie nur einmal
            }
            _firstMine.Add(mine);
            _firstOpponent.Add(opponent);
        }
    }

    // ─── Merkmale einer Stellung ──────────────────────────────────────────

    private HashSet<string> Features(Ev e) => e.Features ??= FeaturesOf(e.FenBefore, e.Opponent, _color);

    /// <summary>
    /// Was die Stellung von der Grundstellung unterscheidet: jede Figur, die nicht mehr auf einem Ausgangsfeld ihrer Art steht
    /// (<c>o:Pf4</c>), die Rochade (<c>m:O-O</c>), der König noch auf e1/e8 (<c>o:K</c>) und der letzte Zug des Gegners (<c>z:Nf3</c>).
    /// Seite <c>m</c> = die trainierte, <c>o</c> = der Gegner. Ein Turm auf d1/f1/d8/f8 zählt nicht (Folge der Rochade).
    /// </summary>
    public static HashSet<string> FeaturesOf(string placement, string? opponentMove, char color)
    {
        var set = new HashSet<string>(StringComparer.Ordinal);
        int rank = 7, file = 0;
        foreach (var ch in placement)
        {
            if (ch == '/') { rank--; file = 0; continue; }
            if (ch is >= '1' and <= '8') { file += ch - '0'; continue; }
            bool white = char.IsUpper(ch);
            char type = char.ToUpperInvariant(ch), side = white == (color == 'w') ? 'm' : 'o';
            int homeRank = white ? 0 : 7;
            if (type == 'K')
            {
                if (rank == homeRank && file is 6 or 2 or 4)
                    set.Add(file == 6 ? $"{side}:O-O" : file == 2 ? $"{side}:O-O-O" : $"{side}:K");
            }
            else
            {
                bool home = type == 'P'
                    ? rank == (white ? 1 : 6)
                    : rank == homeRank && type switch { 'N' => file is 1 or 6, 'B' => file is 2 or 5, 'R' => file is 0 or 7, _ => file == 3 };
                bool castledRook = type == 'R' && file is 3 or 5 && rank is 0 or 7;
                if (!home && !castledRook) set.Add($"{side}:{type}{(char)('a' + file)}{rank + 1}");
            }
            file++;
        }
        if (opponentMove is not null) set.Add("z:" + opponentMove);
        return set;
    }

    private bool Holds(Ev e, string feature, bool negated) => Features(e).Contains(feature) != negated;

    // ─── Ergebnis ─────────────────────────────────────────────────────────

    public PlanChapterDto ToDto(string chapter)
    {
        var rules = new List<PlanRuleDto>();
        rules.AddRange(WhereRules());
        rules.AddRange(OrderRules());
        rules.AddRange(ReplyRules());
        rules.AddRange(PairRules());
        return new PlanChapterDto
        {
            Chapter = chapter,
            Color = _color.ToString(),
            CommonPlies = _common,
            SkippedLines = SkippedLines,
            Truncated = Truncated,
            Lines = _lines.Select(l => new PlanLineDto(l.GameIndex, l.Name,
                l.Moves.Select(m => new PlanMoveDto(m.San, m.From, m.To, m.Fen)).ToList(), l.Variation)).ToList(),
            Events = _events.Select(e => new PlanEventDto(e.Origin, PieceOf(e.Origin), e.San, e.Ply, e.First, e.Lines)).ToList(),
            Rules = rules,
            Setups = Setups(),
        };
    }

    /// <summary>Figur zu einem Ausgangsfeld der Grundstellung (<c>g8</c> → <c>N</c>, <c>b7</c> → <c>P</c>).</summary>
    public static string PieceOf(string origin) =>
        origin.Length != 2 ? "?" : origin[1] is '2' or '7' ? "P" : origin[0] switch
        {
            'a' or 'h' => "R", 'b' or 'g' => "N", 'c' or 'f' => "B", 'd' => "Q", 'e' => "K", _ => "?",
        };

    /// <summary>
    /// Die Regel zu einer gespeicherten Kennung mit den Zahlen von HEUTE — auch wenn sie unter allen Schwellen liegt
    /// (<see cref="NoLevel"/>) oder im Kapitel gar nicht mehr vorkommt (alle Zahlen 0). <c>null</c> nur bei unlesbarer Kennung.
    /// </summary>
    public PlanRuleDto? Evaluate(string key)
    {
        var p = CurrentKey(key ?? "").Split('|');
        return p[0] switch
        {
            "w" when ReadConditions(p) is { } conditions => Where(p[1], p[2], conditions),
            "o" when p.Length == 3 => Order(p[1], p[2]),
            "r" when p.Length == 3 => Reply(p[1], p[2]),
            "p" when p.Length == 3 => Pair(p[1], p[2]),
            _ => null,
        };
    }

    private PlanSpotDto Spot(Ev e) => new(e.Lines[0], e.Ply, e.Lines.Count);

    private List<PlanSpotDto> Spots(IEnumerable<Ev> events) =>
        events.OrderByDescending(e => e.Lines.Count).ThenBy(e => e.Ply).ThenBy(e => e.Lines[0]).Take(MaxSpots).Select(Spot).ToList();

    /// <summary>Stellen (Linie, Halbzug) als Belege, je Stellung nur einmal.</summary>
    private List<PlanSpotDto> Spots(IEnumerable<(int Line, int Ply)> places)
    {
        var byFen = new Dictionary<string, (int Line, int Ply, int Count)>(StringComparer.Ordinal);
        foreach (var (line, ply) in places)
        {
            var fen = _lines[line].Moves[ply].Fen;
            byFen[fen] = byFen.TryGetValue(fen, out var x) ? (x.Line, x.Ply, x.Count + 1) : (line, ply, 1);
        }
        return byFen.Values.OrderByDescending(x => x.Count).ThenBy(x => x.Ply).ThenBy(x => x.Line).Take(MaxSpots)
            .Select(x => new PlanSpotDto(x.Line, x.Ply, x.Count)).ToList();
    }

    private static int LevelOf<T>(T[] levels, Func<T, bool> passes)
    {
        for (int i = 0; i < levels.Length; i++)
            if (passes(levels[i])) return i - 2;
        return NoLevel;
    }

    // ─── 1. Wohin mit der Figur? ──────────────────────────────────────────

    private List<Ev> FirstMoves(string origin) => _events.Where(e => e.First && e.Ply >= _common && e.Origin == origin).ToList();

    private List<PlanRuleDto> WhereRules()
    {
        var rules = new List<PlanRuleDto>();
        var byOrigin = _events.Where(e => e.First && e.Ply >= _common).GroupBy(e => e.Origin)
            .OrderByDescending(g => g.Count()).ThenBy(g => g.Key, StringComparer.Ordinal);
        foreach (var group in byOrigin)
        {
            var all = group.ToList();
            var sans = all.GroupBy(e => e.San).OrderByDescending(g => g.Count()).ThenBy(g => g.Key, StringComparer.Ordinal).ToList();
            if (sans.Count < 2) continue;
            var excluded = OwnFeatures(group.Key, all);
            foreach (var san in sans)
            {
                // Schlagzüge ergeben sich aus der Stellung, und der Normalfall braucht keine Bedingung.
                if (san.Key.Contains('x') || san.Count() >= .8 * all.Count) continue;
                foreach (var c in Conditions(all, san.Key, excluded))
                {
                    var rule = Where(group.Key, san.Key, [(c.Feature, c.Negated)]);
                    if (rule.Level == NoLevel) continue;
                    rule.Same = c.Same.Select(s => new PlanReasonDto(WhereKey(group.Key, san.Key, [s]), s.Feature, s.Negated)).ToList();
                    rules.Add(rule);
                }
            }
        }
        return rules.Take(MaxRulesPerKind * 2).ToList();
    }

    /// <summary>Merkmale, die der Zug der Figur selbst herstellt: sie auf einem ihrer Zielfelder, beim König die Rochade.</summary>
    private static HashSet<string> OwnFeatures(string origin, List<Ev> firstMoves)
    {
        var piece = PieceOf(origin);
        var set = new HashSet<string>(StringComparer.Ordinal);
        foreach (var e in firstMoves) set.Add($"m:{piece}{e.To}");
        if (piece == "K") { set.Add("m:O-O"); set.Add("m:O-O-O"); set.Add("m:K"); }
        return set;
    }

    /// <summary>Bis zu vier Bedingungen, die die Stellungen mit <paramref name="san"/> von den übrigen trennen — jede teilt
    /// die Stellungen anders auf. Bei gleicher Aufteilung zählt die beste, die übrigen stehen unter <c>Same</c>: Welche der Grund ist,
    /// sagen die Zahlen nicht.</summary>
    private List<Condition> Conditions(List<Ev> all, string san, HashSet<string> excluded)
    {
        int nA = all.Count(e => e.San == san), nB = all.Count - nA;
        if (nA < 2 || nB < 1) return [];
        var count = new Dictionary<string, (int A, int B)>(StringComparer.Ordinal);
        foreach (var e in all)
            foreach (var f in Features(e))
            {
                var c = count.GetValueOrDefault(f);
                count[f] = e.San == san ? (c.A + 1, c.B) : (c.A, c.B + 1);
            }
        var loose = WhereLevels[^1];
        var mine = all.Where(e => e.San == san).ToList();
        var candidates = new List<(string Feature, bool Negated, double Score, double Priority)>();
        foreach (var (f, (a, b)) in count)
        {
            if (excluded.Contains(f)) continue;
            if (Passes(loose, a, b, nA, nB)) candidates.Add((f, false, (a + nB - b) / (double)all.Count + InSight(mine, f, false), Priority(f, false)));
            int a2 = nA - a, b2 = nB - b;
            // „Der Gegner hat NICHT gerade … gespielt“ gilt fast überall und sagt nichts.
            if (!f.StartsWith("z:", StringComparison.Ordinal) && Passes(loose, a2, b2, nA, nB))
                candidates.Add((f, true, (a2 + b) / (double)all.Count + InSight(mine, f, true), Priority(f, true)));
        }
        var bySplit = new Dictionary<string, Condition>(StringComparer.Ordinal);
        var result = new List<Condition>();
        foreach (var c in candidates.OrderByDescending(c => c.Score).ThenBy(c => c.Priority).ThenBy(c => c.Feature, StringComparer.Ordinal))
        {
            var signature = string.Concat(all.Select(e => Holds(e, c.Feature, c.Negated) ? '1' : '0'));
            if (bySplit.TryGetValue(signature, out var best))
            {
                if (best.Same.Count < MaxSame) best.Same.Add((c.Feature, c.Negated));
                continue;
            }
            if (result.Count == MaxAlternatives) continue;
            result.Add(bySplit[signature] = new Condition(c.Feature, c.Negated, []));
        }
        return result;
    }

    private sealed record Condition(string Feature, bool Negated, List<(string Feature, bool Negated)> Same);

    /// <summary>So viele Bedingungen gelten in einer Regel höchstens zusammen.</summary>
    public const int MaxConditions = 4;

    private static string WhereKey(string origin, string san, IEnumerable<(string Feature, bool Negated)> conditions) =>
        $"w|{origin}|{san}|" + string.Join('|', conditions.Select(c => $"{c.Feature}|{(c.Negated ? "-" : "+")}"));

    /// <summary>Die Bedingungen einer <c>where</c>-Kennung (<c>w|c1|Bb2|m:Pd4|-|m:Pb3|+</c>), <c>null</c> = unlesbar.</summary>
    private static List<(string Feature, bool Negated)>? ReadConditions(string[] p)
    {
        if (p.Length < 5 || p.Length % 2 == 0 || (p.Length - 3) / 2 > MaxConditions) return null;
        var result = new List<(string, bool)>();
        for (int i = 3; i < p.Length; i += 2)
        {
            if (p[i + 1] is not ("+" or "-")) return null;
            result.Add((p[i], p[i + 1] == "-"));
        }
        return result;
    }

    private static bool Passes((double Accuracy, double Precision, double Coverage, int Support) t, int a, int b, int nA, int nB) =>
        a >= t.Support && a + b > 0 && a / (double)(a + b) >= t.Precision - Eps && a >= t.Coverage * nA - Eps
        && (a + nB - b) / (double)(nA + nB) >= t.Accuracy - Eps;

    /// <summary>Bei gleicher Trefferquote zuerst, was man am Brett am schnellsten sieht: Rochade und Bauern des Gegners,
    /// dann sein König, seine Figuren, sein letzter Zug, zuletzt die eigene Stellung; die Verneinung jeweils danach.</summary>
    private static double Priority(string feature, bool negated)
    {
        double p = feature[0] switch
        {
            'o' => feature.Contains("O-O", StringComparison.Ordinal) || feature[2] == 'P' ? 0 : feature == "o:K" ? .3 : 1,
            'z' => 2,
            _ => 3,
        };
        return p + (negated ? .5 : 0);
    }

    /// <summary>Mehrere Bedingungen gelten zusammen: gezählt werden die Stellungen, in denen alle zutreffen.</summary>
    private PlanRuleDto Where(string origin, string san, IReadOnlyList<(string Feature, bool Negated)> conditions)
    {
        bool Fits(Ev e) => conditions.All(c => Holds(e, c.Feature, c.Negated));
        var all = FirstMoves(origin);
        var mine = all.Where(e => e.San == san).ToList();
        var other = all.Where(e => e.San != san).ToList();
        var hit = mine.Where(Fits).ToList();
        var wrong = other.Where(Fits).ToList();
        var counter = other.Where(e => !Fits(e)).ToList();
        int a = hit.Count, b = wrong.Count, nA = mine.Count, nB = other.Count;
        var level = nA >= 2 && nB >= 1 ? LevelOf(WhereLevels, t => Passes(t, a, b, nA, nB)) : NoLevel;
        return new PlanRuleDto
        {
            Key = WhereKey(origin, san, conditions),
            Group = $"w|{origin}|{san}",
            Kind = "where",
            Origin = origin,
            Piece = PieceOf(origin),
            San = san,
            Feature = conditions[0].Feature,
            Negated = conditions[0].Negated,
            And = conditions.Skip(1).Select(c => new PlanConditionDto(c.Feature, c.Negated)).ToList(),
            Hits = a,
            Total = a + b,
            Missed = nA - a,
            Level = level,
            Weak = all.Count > 0 && (a + nB - b) / (double)all.Count < .85,
            Obvious = IsObvious(mine, other),
            Evidence = Spots(hit),
            Exceptions = Spots(mine.Where(e => !Fits(e)).Concat(wrong)),
            Counter = Spots(counter),
            Otherwise = counter.GroupBy(e => e.San).OrderByDescending(g => g.Count()).ThenBy(g => g.Key, StringComparer.Ordinal)
                .Select(g => g.Key).Take(3).ToList(),
        };
    }

    // ─── 2. Reihenfolge ───────────────────────────────────────────────────

    private List<PlanRuleDto> OrderRules()
    {
        var lineCount = new Dictionary<string, int>(StringComparer.Ordinal);
        foreach (var first in _firstMine)
            foreach (var san in first.Keys) lineCount[san] = lineCount.GetValueOrDefault(san) + 1;
        var rules = new List<PlanRuleDto>();
        foreach (var (later, nLater) in lineCount)
        {
            if (nLater < OrderLevels[^1].Lines || later.Contains('x')) continue;
            (string San, int Level, int Sum)? best = null;
            foreach (var (earlier, nEarlier) in lineCount)
            {
                // Was ohnehin in fast jeder Linie steht, ist keine Voraussetzung, sondern der Aufbau.
                if (earlier == later || nEarlier >= .9 * _lines.Count) continue;
                int hits = 0, sum = 0;
                bool samePiece = false;
                foreach (var first in _firstMine)
                {
                    if (!first.TryGetValue(later, out var z)) continue;
                    if (!first.TryGetValue(earlier, out var y) || y.Ply > z.Ply) continue;
                    hits++;
                    sum += y.Ply;
                    samePiece |= y.Origin == z.Origin;   // erst der eine, dann der andere Zug derselben Figur: selbstverständlich
                }
                if (samePiece) continue;
                var level = LevelOf(OrderLevels, t => nLater >= t.Lines && hits >= t.Share * nLater - Eps);
                if (level == NoLevel) continue;
                // Die späteste Voraussetzung sagt am meisten („…b5 erst nach …Tb8“, nicht „erst nach …g6“).
                if (best is null || level < best.Value.Level || (level == best.Value.Level && (sum > best.Value.Sum
                    || (sum == best.Value.Sum && string.CompareOrdinal(earlier, best.Value.San) < 0))))
                    best = (earlier, level, sum);
            }
            if (best is not null) rules.Add(Order(best.Value.San, later));
        }
        return rules.OrderByDescending(r => r.Total).ThenBy(r => r.Key, StringComparer.Ordinal).Take(MaxRulesPerKind).ToList();
    }

    private PlanRuleDto Order(string earlier, string later)
    {
        var hits = new List<(int, int)>();
        var misses = new List<(int, int)>();
        int nEarlier = 0;
        for (int li = 0; li < _firstMine.Count; li++)
        {
            var first = _firstMine[li];
            var hasEarlier = first.TryGetValue(earlier, out var y);
            if (hasEarlier) nEarlier++;
            if (!first.TryGetValue(later, out var z)) continue;
            (hasEarlier && y.Ply < z.Ply ? hits : misses).Add((li, z.Ply));
        }
        int total = hits.Count + misses.Count;
        return new PlanRuleDto
        {
            Key = $"o|{earlier}|{later}",
            Group = $"o|{earlier}|{later}",
            Kind = "order",
            San = later,
            Other = earlier,
            Hits = hits.Count,
            Total = total,
            Base = nEarlier,
            Level = LevelOf(OrderLevels, t => total >= t.Lines && hits.Count >= t.Share * total - Eps),
            Weak = hits.Count < total,
            Evidence = Spots(hits),
            Exceptions = Spots(misses),
        };
    }

    // ─── 3. Antworten ─────────────────────────────────────────────────────

    private List<PlanRuleDto> ReplyRules()
    {
        var rules = new List<PlanRuleDto>();
        foreach (var group in _events.Where(e => e.Ply >= _common && e.Opponent is not null).GroupBy(e => e.Opponent!))
        {
            var top = group.GroupBy(e => e.San).OrderByDescending(g => g.Count()).ThenBy(g => g.Key, StringComparer.Ordinal).First();
            // Zurückschlagen auf demselben Feld ist keine Regel, sondern erzwungen.
            if (top.Key.Contains('x') && top.All(e => e.To == e.OpponentTo)) continue;
            var rule = Reply(group.Key, top.Key);
            if (rule.Level != NoLevel) rules.Add(rule);
        }
        return rules.OrderByDescending(r => r.Hits).ThenBy(r => r.Key, StringComparer.Ordinal).Take(MaxRulesPerKind).ToList();
    }

    private PlanRuleDto Reply(string opponent, string san)
    {
        var all = _events.Where(e => e.Ply >= _common && e.Opponent == opponent).ToList();
        var hit = all.Where(e => e.San == san).ToList();
        var other = all.Where(e => e.San != san).ToList();
        return new PlanRuleDto
        {
            Key = $"r|{opponent}|{san}",
            Group = $"r|{opponent}|{san}",
            Kind = "reply",
            San = san,
            Other = opponent,
            Hits = hit.Count,
            Total = all.Count,
            Level = LevelOf(ReplyLevels, t => all.Count >= t.Positions && hit.Count >= t.Share * all.Count - Eps),
            Weak = hit.Count < all.Count,
            Evidence = Spots(hit),
            Exceptions = Spots(other),
            Otherwise = other.GroupBy(e => e.San).OrderByDescending(g => g.Count()).ThenBy(g => g.Key, StringComparer.Ordinal)
                .Select(g => g.Key).Take(3).ToList(),
        };
    }

    // ─── 4. Zugpaare ──────────────────────────────────────────────────────

    /// <summary>„Sofort oder einen Zug später“: die direkte Antwort (1 Halbzug) oder der eigene Zug danach (3).</summary>
    private const int NearPlies = 3;

    private List<PlanRuleDto> PairRules()
    {
        var near = new Dictionary<(string Opponent, string San), int>();
        for (int li = 0; li < _lines.Count; li++)
            foreach (var (opponent, w) in _firstOpponent[li])
                foreach (var (san, y) in _firstMine[li])
                {
                    if (san.Contains('x') || y.Ply < w.Ply || y.Ply - w.Ply > NearPlies) continue;
                    near[(opponent, san)] = near.GetValueOrDefault((opponent, san)) + 1;
                }
        var rules = new List<PlanRuleDto>();
        foreach (var ((opponent, san), n) in near)
        {
            if (n < PairLevels[^1].Lines) continue;
            var rule = Pair(opponent, san);
            if (rule.Level != NoLevel) rules.Add(rule);
        }
        return rules.OrderByDescending(r => r.Hits).ThenBy(r => r.Key, StringComparer.Ordinal).Take(MaxRulesPerKind).ToList();
    }

    private PlanRuleDto Pair(string opponent, string san)
    {
        var hits = new List<(int, int)>();
        var misses = new List<(int, int)>();
        int both = 0, withSan = 0;
        for (int li = 0; li < _lines.Count; li++)
        {
            var hasSan = _firstMine[li].TryGetValue(san, out var y);
            if (hasSan) withSan++;
            if (!_firstOpponent[li].TryGetValue(opponent, out var w)) continue;
            if (hasSan) both++;
            if (hasSan && y.Ply > w.Ply && y.Ply - w.Ply <= NearPlies) hits.Add((li, y.Ply));
            else misses.Add((li, w.Ply));
        }
        int n = hits.Count, withOpponent = hits.Count + misses.Count;
        return new PlanRuleDto
        {
            Key = $"p|{opponent}|{san}",
            Group = $"p|{opponent}|{san}",
            Kind = "pair",
            San = san,
            Other = opponent,
            Hits = n,
            Total = withOpponent,
            Base = withSan,
            Level = LevelOf(PairLevels, t => n >= t.Lines && n >= t.Near * both - Eps && n >= t.Opponent * withOpponent - Eps),
            // Der Zug steht ohnehin in fast jeder Linie: das Paar sagt dann nur, WANN er kommt.
            Weak = withSan >= .8 * _lines.Count,
            Evidence = Spots(hits),
            Exceptions = Spots(misses),
        };
    }
}
