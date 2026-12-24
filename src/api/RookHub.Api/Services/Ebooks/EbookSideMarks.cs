namespace RookHub.Api.Services.Ebooks;

/// <summary>
/// Deutet die Zeichen neben den Brettern (<see cref="SideMark"/>) für ein GANZES Buch. Ein Zeichen gilt nur, wenn es an vielen
/// Brettern an derselben Stelle steht und in zwei Formen vorkommt; je Brett geraten wurde bis 1.200.1 („B“ immer Schwarz) —
/// 16 spanische und deutsche Bücher trugen dadurch rund 3 600 falsche Zugrechte (Befund 23.12.2026).
/// <list type="number">
/// <item>Symbole: hohl = Weiß, voll = Schwarz. Nur eine Farbe, aber oben und unten → die Lage zählt (oben = Schwarz).</item>
/// <item>Buchstabenpaar nach Buchsprache (en W/B, es/fr/it B/N, de W/S …), gelesen an Innenräumen und Umriss.</item>
/// <item>Gegenprobe mit Belegen aus dem Text (<see cref="EbookSideVotes"/>): widerspricht die Mehrheit, gilt das
/// Buch andersherum; ist das Bild uneinheitlich oder die Bedeutung ohne Beleg offen, bleibt die Seite unbekannt.</item>
/// </list>
/// </summary>
public static class EbookSideMarks
{
    /// <summary>So viele Bretter müssen das Zeichen mindestens tragen (und <see cref="MinShare"/> aller Bretter).</summary>
    public const int MinBoards = 6;
    public const double MinShare = 0.10;

    /// <summary>Ab so vielen Belegen aus dem Text entscheiden sie allein (<see cref="ProofShare"/>).</summary>
    public const int MinProof = 10;

    /// <summary>Anteil zustimmender Belege, unter dem eine bekannte Bedeutung nicht mehr gilt — erst ab <see cref="MinDoubt"/>
    /// Belegen. Niedrig, weil schlechte OCR schwarze Züge verschluckt (4059: 6 dafür, 7 dagegen bei 356 richtigen Marken).</summary>
    public const double AgreeShare = 0.4;
    public const int MinDoubt = 20;

    /// <summary>Anteil, ab dem Belege allein genügen — für eine unbelegte Bedeutung und zum Umdrehen des ganzen Buchs.</summary>
    public const double ProofShare = 0.75;

    /// <summary>Nur ein „W“ ist so viel breiter als hoch; fettes und kursives „N“ reicht bis 1,33.</summary>
    internal const double WideAspect = 1.35;

    /// <summary>Ab hier ist es in Sprachen ohne „N“, „C“ oder „Ч“ für Schwarz das „W“.</summary>
    internal const double MaybeWide = 1.1;

    /// <summary>Fußbreite / Kopfbreite: „W“ läuft nach unten zu (gemessen an 75 Schriften 0,44–0,75, einmal 0,88), „N“ und „C“ nicht
    /// (ab 0,81). Dazwischen ist die Form offen. Die Breite allein trennt sie nicht: Schreibmaschinen-„W“ (3744) misst 1,03.</summary>
    internal const double TaperedW = 0.72, TaperedWideW = 0.78, Straight = 0.79;

    /// <summary>Zugrecht je Brett (<c>null</c> = unbekannt) und die Begründung fürs Log.</summary>
    public sealed record Result(char?[] Sides, string Reason);

    /// <param name="boards">Zeichen je Brett (<see cref="EbookSideMarkReader.Read"/>).</param>
    /// <param name="language">Buchsprache (<c>es</c>, <c>de</c> …) oder <c>null</c>.</param>
    /// <param name="votes">Seite am Zug je Brett laut Text, unabhängig vom Zeichen; <c>null</c> = kein Beleg.</param>
    public static Result Decide(IReadOnlyList<IReadOnlyList<SideMark>> boards, string? language, IReadOnlyList<char?> votes)
    {
        var none = new Result(new char?[boards.Count], "keine Marke");
        var min = Math.Max(MinBoards, (int)Math.Ceiling(boards.Count * MinShare));
        if (boards.Count < min) return none;
        var reason = none.Reason;
        foreach (var reading in Readings(boards, min, language))
        {
            var (sides, why) = CrossCheck(reading, votes);
            if (sides != null) return new Result(sides, why);
            reason = why;
            if (reading.Proven) break;   // eindeutige Symbole, aber vom Text widerlegt: nicht noch als Buchstaben deuten
        }
        return none with { Reason = reason };
    }

    /// <summary>Vermutete Bedeutung. <paramref name="Proven"/>: gilt auch ohne Beleg aus dem Text.</summary>
    private sealed record Reading(char?[] Sides, bool Proven, string Name);

    private static IEnumerable<Reading> Readings(IReadOnlyList<IReadOnlyList<SideMark>> boards, int min, string? language)
    {
        var symbols = Places(Flatten(boards).Where(m => m.Mark.Shape != SideMarkShape.Other), boards.Count);
        // Eine Stelle mit beiden Farben ist die Marke; einfarbige daneben sind Schmuck (757: „➤Ex. 11-10“ links über dem Brett).
        var both = symbols.Where(p => p.Count >= min && Math.Min(p.Count(m => m.Mark.Shape == SideMarkShape.Hollow), p.Count(m => m.Mark.Shape == SideMarkShape.Solid)) >= Rare(p.Count)).ToList();
        if (both.Count > 0) symbols = both;
        if (Choices(symbols).Select((c, i) => Symbols(c, boards.Count, min, i == 0 ? 0.03 : MaxConflicts)).FirstOrDefault(r => r != null) is { } s) yield return s;
        var letters = Places(Flatten(boards).Where(m => m.Mark.Height >= 0.028), boards.Count);
        if (Choices(letters).Select(c => Letters(c, boards.Count, min, language)).FirstOrDefault(r => r != null) is { } l) yield return l;
    }

    /// <summary>Welche Stellen zusammen die Marke sein können: alle; die Seite des Bretts mit den meisten Zeichen, dann die andere
    /// (4769: links die Diagrammnummer, rechts oben „N“, rechts unten „B“; 6677: links ragt die Marke des Nachbarbretts
    /// herein); die häufigste Stelle allein (4091: weiter außen Reste der Nachbarspalte).</summary>
    private static IEnumerable<List<(int Board, SideMark Mark)>> Choices(List<List<(int Board, SideMark Mark)>> places)
    {
        var all = places.SelectMany(p => p).ToList();
        yield return all;
        foreach (var side in all.GroupBy(m => m.Mark.Right).OrderByDescending(g => g.Count())) yield return side.ToList();
        if (places.Count > 0) yield return places[0];
    }

    private static (char?[]? Sides, string Reason) CrossCheck(Reading r, IReadOnlyList<char?> votes)
    {
        int Count(char marked, char printed) => Enumerable.Range(0, r.Sides.Length).Count(i => r.Sides[i] == marked && votes[i] == printed);
        int ww = Count('w', 'w'), bb = Count('b', 'b'), wb = Count('w', 'b'), bw = Count('b', 'w');
        int agree = ww + bb, against = wb + bw, n = agree + against;
        var why = $"{r.Name}, Text {agree} dafür / {against} dagegen";
        // Allein tragen die Belege nur, wenn sie für BEIDE Zeichen vorliegen: der Text belegt Weiß viel öfter als Schwarz.
        bool Proof(int white, int black) => n >= MinProof && white + black >= n * ProofShare
            && (white >= 2 || !r.Sides.Contains('w')) && (black >= 2 || !r.Sides.Contains('b'));
        if (Proof(ww, bb)) return (r.Sides, why);
        if (r.Sides.Contains('w') && r.Sides.Contains('b') && Proof(wb, bw))
            return (r.Sides.Select(s => s == null ? (char?)null : s == 'w' ? 'b' : 'w').ToArray(), why + " — umgedreht");
        if (r.Proven && (n < MinDoubt || agree >= n * AgreeShare)) return (r.Sides, why);
        return (null, why + (r.Proven ? " — widersprochen" : " — unbelegt"));
    }

    private static Reading? Symbols(List<(int Board, SideMark Mark)> all, int count, int min, double maxConflicts)
    {
        var byColour = PerBoard(count, all, m => m.Shape == SideMarkShape.Hollow ? 'w' : 'b', maxConflicts);
        if (byColour == null || byColour.Count(s => s != null) is var marked && marked < min) return null;
        int white = byColour.Count(s => s == 'w'), black = byColour.Count(s => s == 'b');
        if (Math.Min(white, black) >= Rare(marked)) return new Reading(byColour, true, $"Symbol hohl {white} / voll {black}");
        // Immer dieselbe Farbe: steht das Zeichen mal oben, mal unten, zählt die Lage (4655/4656: Punkt oben = Schwarz).
        var byPlace = PerBoard(count, all, m => m.Cy < 0.3 ? 'b' : m.Cy > 0.7 ? 'w' : null, maxConflicts);
        if (byPlace != null && Math.Min(byPlace.Count(s => s == 'w'), byPlace.Count(s => s == 'b')) >= Math.Max(3, marked * 0.1))
            return new Reading(byPlace, true, $"Symbol unten {byPlace.Count(s => s == 'w')} / oben {byPlace.Count(s => s == 'b')}");
        // Nur EINE Form (5000: ● = Schwarz, sonst nichts): gilt nur mit Beleg, die Bretter ohne Zeichen bleiben offen.
        var only = white > black ? 'w' : 'b';
        return new Reading(byColour.Select(s => s == only ? s : null).ToArray(), false, $"Symbol nur {(white > black ? "hohl" : "voll")} {marked}");
    }

    private static Reading? Letters(List<(int Board, SideMark Mark)> all, int count, int min, string? language)
    {
        if (all.Count < min) return null;
        var forms = Forms(all);
        if (forms.Count < 2) return null;
        var (a, b) = (forms[0], forms[1]);
        // Diagrammnummern haben viele Formen, eine Zugrecht-Marke genau zwei.
        if (a.Members.Count + b.Members.Count < all.Count * 0.7 || b.Members.Count < Rare(a.Members.Count + b.Members.Count)) return null;

        // Seite der Form a (b ist die andere); null = nur mit Belegen zu entscheiden.
        bool aHoles = a.HasHoles, bHoles = b.HasHoles;
        bool aIsWhite, proven;
        if (aHoles != bHoles)
        {
            var open = aHoles ? b : a;
            var bIsWhite = language is "es" or "fr" or "it" or "pl" or "cs" or "ru";   // B/N, B/C, B/Č, Б/Ч
            var (taper, shift) = open.Foot;
            var wide = open.Aspect >= WideAspect;
            // Kursives „Ч“ hat wie ein schmales „W“ den Fuß in der Mitte: russisch nur ein breites oder kursives „W“ (Fuß links, 5046).
            var isW = shift < 0.05 && taper >= 0.4 && taper <= (wide ? TaperedWideW : TaperedW) && open.Aspect >= 0.8 && (wide || language != "ru" || shift <= -0.05);
            var isBlack = !wide && (taper >= Straight || (language == "ru" && shift >= 0.1));   // N, C, Č — und Ч mit dem Fuß rechts
            if (isW) { aIsWhite = !aHoles; proven = true; }   // W/B — auch wenn die Buchsprache anderes sagt (3744, 5046)
            else if (isBlack && bIsWhite) { aIsWhite = aHoles; proven = true; }
            else if (open.Aspect >= MaybeWide) { aIsWhite = aHoles == bIsWhite; proven = language is "en" or "de" or "nl"; }
            else { aIsWhite = aHoles; proven = false; }
        }
        else if (!aHoles)
        {
            aIsWhite = a.Aspect >= b.Aspect;   // W/S, W/Z
            var (wide, narrow) = aIsWhite ? (a.Aspect, b.Aspect) : (b.Aspect, a.Aspect);
            proven = language is "de" or "nl" && wide >= narrow * 1.2;
        }
        else { aIsWhite = a.Holes > b.Holes; proven = false; }   // B/P (pt) — nirgends belegt
        var white = (aIsWhite ? a : b).Members.ToHashSet();
        var black = (aIsWhite ? b : a).Members.ToHashSet();
        var sides = PerBoard(count, all, m => white.Contains(m) ? 'w' : black.Contains(m) ? 'b' : null);
        if (sides == null || sides.Count(s => s != null) < min) return null;
        return new Reading(sides, proven, $"Buchstaben ({language ?? "?"}) Weiß {sides.Count(s => s == 'w')} / Schwarz {sides.Count(s => s == 'b')}");
    }

    private const double MaxConflicts = 0.15;

    private static int Rare(int marked) => Math.Max(2, (int)Math.Ceiling(marked * 0.03));

    private static IEnumerable<(int Board, SideMark Mark)> Flatten(IReadOnlyList<IReadOnlyList<SideMark>> boards) =>
        boards.SelectMany((marks, i) => marks.Select(m => (i, m)));

    /// <summary>Nur Zeichen an Stellen, die sich über das Buch wiederholen, häufigste Stelle zuerst — Fließtext der
    /// Nachbarspalte steht überall.</summary>
    private static List<List<(int Board, SideMark Mark)>> Places(IEnumerable<(int Board, SideMark Mark)> marks, int boards)
    {
        const double tolerance = 0.035;
        var places = new List<(SideMark At, List<(int Board, SideMark Mark)> Marks)>();
        foreach (var m in marks)
        {
            var place = places.FirstOrDefault(p => p.At.Right == m.Mark.Right && Math.Abs(p.At.Dx - m.Mark.Dx) < tolerance && Math.Abs(p.At.Cy - m.Mark.Cy) < tolerance);
            if (place.Marks == null) places.Add(place = (m.Mark, []));
            place.Marks.Add(m);
        }
        var min = Math.Max(3, boards * 0.03);
        // Neben EINER festen Stelle mit vielen Zeichen ist der Rest Zufall (Text und Figuren der Nachbarspalte).
        if (places.Count > 0) min = Math.Max(min, places.Max(p => p.Marks.Count) * 0.15);
        return places.Where(p => p.Marks.Count >= min).Select(p => p.Marks).OrderByDescending(p => p.Count).ToList();
    }

    /// <summary>Seite je Brett; zwei widersprechende Zeichen an einem Brett → offen. Kommt das öfter als
    /// <paramref name="maxConflicts"/> vor, sind es keine Zugrecht-Marken → <c>null</c>.</summary>
    private static char?[]? PerBoard(int count, List<(int Board, SideMark Mark)> marks, Func<SideMark, char?> side,
        double maxConflicts = MaxConflicts)
    {
        var sides = new char?[count];
        int boards = 0, conflicts = 0;
        foreach (var g in marks.GroupBy(m => m.Board))
        {
            var found = g.Select(m => side(m.Mark)).Where(s => s != null).Distinct().ToList();
            if (found.Count == 0) continue;
            boards++;
            if (found.Count == 1) sides[g.Key] = found[0]; else conflicts++;
        }
        return conflicts > boards * maxConflicts ? null : sides;
    }

    /// <summary>Gruppe gleich aussehender Zeichen.</summary>
    private sealed class Form
    {
        public Form(SideMark first) => Add(first);
        public Form(IEnumerable<SideMark> marks) { foreach (var m in marks) Add(m); }
        public List<SideMark> Members { get; } = [];
        public double[] Sum { get; } = new double[EbookSideMarkReader.FormSize * EbookSideMarkReader.FormSize];
        public double Aspect => Median(Members.Select(m => m.Aspect));
        public double Holes => Members.Average(m => m.Holes);
        public bool HasHoles => Members.Count(m => m.Holes > 0) * 2 > Members.Count;

        /// <summary>Fußbreite / Kopfbreite und Versatz des Fußes nach rechts (in Zeichenbreiten), je aus drei der 16 Zeilen.</summary>
        public (double Taper, double Shift) Foot
        {
            get
            {
                const int n = EbookSideMarkReader.FormSize;
                (int X0, int X1) Span(int from)
                {
                    var inked = Enumerable.Range(0, n).Where(x => Enumerable.Range(from, 3).Any(y => Sum[y * n + x] >= 0.4 * 255 * Members.Count)).ToList();
                    return inked.Count == 0 ? (0, n) : (inked[0], inked[^1] + 1);
                }
                var (top, foot) = (Span(0), Span(n - 3));
                return ((double)(foot.X1 - foot.X0) / (top.X1 - top.X0), (foot.X0 + foot.X1 - top.X0 - top.X1) / 2.0 / n);
            }
        }

        public void Add(SideMark m) { Members.Add(m); for (var i = 0; i < Sum.Length; i++) Sum[i] += m.Form[i]; }
    }

    /// <summary>Zeichen nach Aussehen gruppieren, größte Gruppe zuerst. Erst streng (<see cref="SeedForm"/> — fettes „B“ und „N“
    /// teilen sich den linken Stamm), dann bekommt jedes Zeichen die ähnlichste der häufigen Formen, wenn sie ihm klar näher
    /// ist als die zweite: eine Stelle mit zugelaufenem Innenraum bleibt so ein „B“, ein Fleck bleibt draußen.</summary>
    private static List<Form> Forms(List<(int Board, SideMark Mark)> marks)
    {
        var seeds = new List<Form>();
        foreach (var (_, m) in marks)
        {
            var own = m.Form.Select(v => (double)v).ToArray();
            Form? best = null; var top = SeedForm;
            foreach (var f in seeds)
                if (m.Aspect / f.Members[0].Aspect is > 0.75 and < 1.33 && Correlation(own, f.Sum) is var c && c >= top) { best = f; top = c; }
            if (best == null) seeds.Add(new Form(m)); else best.Add(m);
        }
        var common = seeds.OrderByDescending(f => f.Members.Count).Take(12).Where(f => f.Members.Count >= Rare(marks.Count)).ToList();
        if (common.Count == 0) return seeds;
        var groups = common.Select(_ => new List<SideMark>()).ToList();
        foreach (var (_, m) in marks)
        {
            var own = m.Form.Select(v => (double)v).ToArray();
            var near = common.Select((f, i) => (i, C: m.Aspect / f.Aspect is > 0.7 and < 1.43 ? Correlation(own, f.Sum) : -1)).OrderByDescending(x => x.C).ToList();
            if (near[0].C >= SameForm && (near.Count == 1 || near[0].C - near[1].C >= 0.05)) groups[near[0].i].Add(m);
        }
        // Dasselbe Zeichen in zwei Schriften oder Größen (4077: zwei „N“) ist EINE Form.
        var forms = new List<Form>();
        foreach (var f in groups.Where(g => g.Count > 0).Select(g => new Form(g)).OrderByDescending(f => f.Members.Count))
        {
            var twin = forms.FirstOrDefault(o => o.HasHoles == f.HasHoles && f.Aspect / o.Aspect is > 0.8 and < 1.25 && Correlation(f.Sum, o.Sum) >= SameForm);
            if (twin == null) forms.Add(f); else foreach (var m in f.Members) twin.Add(m);
        }
        return forms.OrderByDescending(f => f.Members.Count).ToList();
    }

    internal const double SeedForm = 0.75, SameForm = 0.55;

    private static double Correlation(double[] a, double[] b)
    {
        double ma = a.Average(), mb = b.Average(), ab = 0, aa = 0, bb = 0;
        for (var i = 0; i < a.Length; i++) { double x = a[i] - ma, y = b[i] - mb; ab += x * y; aa += x * x; bb += y * y; }
        return aa <= 0 || bb <= 0 ? 0 : ab / Math.Sqrt(aa * bb);
    }

    private static double Median(IEnumerable<double> values)
    {
        var v = values.OrderBy(x => x).ToList();
        return v[v.Count / 2];
    }
}
