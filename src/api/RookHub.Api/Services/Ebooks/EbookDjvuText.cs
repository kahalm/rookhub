using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;

namespace RookHub.Api.Services.Ebooks;

/// <summary>Ein Wort der DjVu-Textebene, Pixel mit Ursprung OBEN links (DjVu selbst zählt von unten).</summary>
public sealed record DjvuWord(double X0, double Y0, double X1, double Y1, string Text);

/// <summary>Eine DjVu-Seite (1-basiert wie die Lesefassung als PDF). Ohne Textebene: <see cref="Words"/> leer, Größe 0.</summary>
public sealed record DjvuPage(int Number, double Width, double Height, List<DjvuWord> Words);

/// <summary>
/// OCR-Textebene einer DjVu-Datei für die Partie-Erkennung (1.141.0). Die Lesefassung als PDF (<see cref="EbookDjvuConverter"/>,
/// <c>ddjvu</c> → Bild-PDF) hat KEINE Textebene — DjVu-Bücher endeten deshalb mit „no-text“, obwohl die DjVu-Datei den
/// OCR-Text trägt (Smyslov's 125 Selected Games: 464 KB). Gelesen mit <c>djvutxt --detail=word</c> (djvulibre-bin im
/// API-Image) in Stapeln von <see cref="BatchPages"/> Seiten (Speicher, <see cref="ExternalProcess.MaxOutputChars"/>).
/// <list type="bullet">
/// <item>Zeilen werden aus den Wortkoordinaten NEU gebildet: die OCR liest zweispaltige Partienotation spaltenweise
/// („34Ne4+ / 35 c6! / … / e5 / Ke6“), über die Höhe zusammengesetzt wird daraus „34 Ne4+ e5“.</item>
/// <item>Echte Textspalten (Bundsteg zwischen 38 und 62 % der Breite, beide Spalten breit) bleiben getrennt.</item>
/// <item><see cref="NormalizeOcr"/> repariert typische OCR-Fehler in Zügen — nur für diese Quelle; ob ein Zug gilt,
/// entscheidet weiter das Nachspielen.</item>
/// </list>
/// </summary>
public static class EbookDjvuText
{
    public const int BatchPages = 20;
    public static readonly TimeSpan BatchTimeout = TimeSpan.FromMinutes(2);
    public const string DjvutxtExe = "djvutxt";
    public const string DjvusedExe = "djvused";
    public const string DjvudumpExe = "djvudump";

    /// <summary>Alle Seiten der Datei in Reihenfolge (auch die ohne Text). Keine Textebene: leere Seiten; ebenso eine einzelne
    /// Seite, die das Werkzeug nicht lesen kann. Fehlt das Werkzeug, läuft es in die Zeitgrenze, wird es beendet oder ist die ganze
    /// Datei nicht lesbar: <see cref="IOException"/> — das ist kein Buch ohne Text. Bleibt ein ganzer Stapel oder ein größerer Teil der Seiten
    /// unlesbar, steht das in <paramref name="gaps"/> (ohne Sammler ebenfalls <see cref="IOException"/>).</summary>
    public static IEnumerable<DjvuPage> ReadPages(string path, CancellationToken ct, EbookTextGaps? gaps = null)
    {
        var n = PageCount(path, ct);
        // Seitengröße aus den INFO-Blöcken: der äußere Ausdruck von djvutxt ist oft nur das Textrechteck („page 250 210 1829
        // 2619“), die Diagramme liegen aber als Anteil der GANZEN Seite vor.
        var sizes = PageSizes(path, n, ct);
        return ReadPages(n, (first, last) => Batch(path, first, last, sizes, ct), gaps);
    }

    /// <summary>So viele Seiten (bzw. dieser Anteil des Buchs) dürfen unlesbar sein, ohne dass der Text als lückenhaft gilt.</summary>
    private const int MaxUnreadable = 3;
    private const double MaxUnreadableShare = 0.1;

    /// <summary>Kern mit austauschbarem Stapelleser (Tests).</summary>
    internal static IEnumerable<DjvuPage> ReadPages(int n, Func<int, int, List<DjvuPage>?> batch, EbookTextGaps? gaps)
    {
        var unreadable = 0;
        for (var first = 1; first <= n; first += BatchPages)
        {
            var last = Math.Min(n, first + BatchPages - 1);
            var pages = batch(first, last);
            // Stapel zu groß (Ausgabe gedeckelt) oder Seitenzahl passt nicht: Seite für Seite.
            if (pages == null)
            {
                pages = [];
                var missed = 0;
                for (var p = first; p <= last; p++)
                {
                    var page = batch(p, p)?.FirstOrDefault();
                    if (page == null) missed++;
                    pages.Add(page ?? new DjvuPage(p, 0, 0, []));
                }
                unreadable += missed;
                if (unreadable == n) throw new IOException("The text layer of the DjVu file could not be read on any page.");
                if (missed > 1 && missed == pages.Count) EbookTextGaps.Report(gaps, $"The text layer of pages {first}–{last} could not be read.", passing: true);
            }
            foreach (var page in pages) yield return page;
        }
        if (unreadable > Math.Max(MaxUnreadable, n * MaxUnreadableShare))
            EbookTextGaps.Report(gaps, $"The text layer of {unreadable} of {n} pages could not be read.", passing: true);
    }

    private static int PageCount(string path, CancellationToken ct)
    {
        var r = Run(DjvusedExe, ["-e", "n", path], TimeSpan.FromMinutes(1), ct);
        return r.Succeeded && int.TryParse(r.StdOut.Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var n) ? n
            : throw new IOException($"{DjvusedExe} could not read the page count (exit {r.ExitCode}).");
    }

    /// <summary>Werkzeug starten; ein Lauf, der nicht von selbst endete, sagt nichts über die Datei → <see cref="IOException"/>.</summary>
    private static ExternalProcessResult Run(string exe, IEnumerable<string> args, TimeSpan timeout, CancellationToken ct)
    {
        var r = ExternalProcess.Run(exe, args, timeout, ct);
        if (r.NotFound || r.Killed) throw new IOException($"{exe} did not finish: {(r.NotFound ? "not available" : r.TimedOut ? "timeout" : $"exit {r.ExitCode}")}.");
        return r;
    }

    private static List<DjvuPage>? Batch(string path, int first, int last, IReadOnlyDictionary<int, (double W, double H)> sizes, CancellationToken ct)
    {
        var r = Run(DjvutxtExe, [$"--page={first}-{last}", "--detail=word", path], BatchTimeout, ct);
        if (!r.Succeeded || r.StdOut.Length >= ExternalProcess.MaxOutputChars) return null;
        var parsed = Parse(r.StdOut, first, sizes);
        if (parsed.Count != last - first + 1) return null;
        return parsed.Select((p, i) => p ?? new DjvuPage(first + i, 0, 0, [])).ToList();
    }

    private static readonly Regex DumpPage = new(@"\[P(?<p>\d+)\]", RegexOptions.Compiled);
    private static readonly Regex DumpInfo = new(@"INFO\s.*?DjVu (?<w>\d+)x(?<h>\d+)", RegexOptions.Compiled);

    /// <summary>Breite/Höhe je Seite aus <c>djvudump</c> (Zeile „FORM:DJVU … [P12]“, darunter „INFO … DjVu 2080x2678“).
    /// Fehlt eine Seite (indirekte DjVu, Ausgabe gedeckelt): <c>djvused -e "select N; size"</c> für alle Seiten.</summary>
    private static Dictionary<int, (double W, double H)> PageSizes(string path, int n, CancellationToken ct)
    {
        var sizes = ParseDump(Run(DjvudumpExe, [path], TimeSpan.FromMinutes(1), ct).StdOut);
        if (n <= 0 || Enumerable.Range(1, n).All(sizes.ContainsKey)) return sizes;
        var script = string.Concat(Enumerable.Range(1, n).Select(p => $"select {p}; size; "));
        var r = Run(DjvusedExe, ["-e", script, path], TimeSpan.FromMinutes(5), ct);
        var lines = r.StdOut.Split('\n', StringSplitOptions.RemoveEmptyEntries);
        for (var i = 0; i < lines.Length && i < n; i++)
        {
            var m = Regex.Match(lines[i], @"width=(\d+)\s+height=(\d+)");
            if (m.Success) sizes[i + 1] = (double.Parse(m.Groups[1].Value, CultureInfo.InvariantCulture), double.Parse(m.Groups[2].Value, CultureInfo.InvariantCulture));
        }
        return sizes;
    }

    internal static Dictionary<int, (double W, double H)> ParseDump(string dump)
    {
        var sizes = new Dictionary<int, (double W, double H)>();
        var page = 0;
        foreach (var line in dump.Split('\n'))
        {
            var pm = DumpPage.Match(line);
            if (line.Contains("FORM:DJVU")) page = pm.Success ? int.Parse(pm.Groups["p"].Value, CultureInfo.InvariantCulture) : 0;
            var im = DumpInfo.Match(line);
            if (im.Success && page > 0 && !sizes.ContainsKey(page))
                sizes[page] = (double.Parse(im.Groups["w"].Value, CultureInfo.InvariantCulture), double.Parse(im.Groups["h"].Value, CultureInfo.InvariantCulture));
        }
        // Einzelseiten-DjVu: „FORM:DJVU“ ohne [P1].
        if (sizes.Count == 0 && DumpInfo.Match(dump) is { Success: true } one)
            sizes[1] = (double.Parse(one.Groups["w"].Value, CultureInfo.InvariantCulture), double.Parse(one.Groups["h"].Value, CultureInfo.InvariantCulture));
        return sizes;
    }

    // ------------------------------------------------------------------ S-Ausdruck

    private sealed class Node
    {
        public string Name = "";
        public readonly List<double> Nums = [];
        public string? Text;
        public readonly List<Node> Kids = [];
    }

    /// <summary>Ausgabe von <c>djvutxt --detail=…</c>: je Seite ein Ausdruck <c>(page x0 y0 x1 y1 …)</c>, ohne Text <c>()</c>
    /// (→ <c>null</c>). Wörter = Blätter mit Text (meist <c>word</c>, bei grober Textebene auch <c>line</c>). Seitennummern ab
    /// <paramref name="first"/>; Seitengröße aus <paramref name="sizes"/>, sonst die Ecke oben rechts des Seitenrechtecks.</summary>
    internal static List<DjvuPage?> Parse(string sexpr, int first = 1, IReadOnlyDictionary<int, (double W, double H)>? sizes = null)
    {
        var result = new List<DjvuPage?>();
        var stack = new Stack<Node>();
        var i = 0;
        while (i < sexpr.Length)
        {
            var c = sexpr[i];
            if (char.IsWhiteSpace(c)) { i++; continue; }
            if (c == '(') { stack.Push(new Node()); i++; continue; }
            if (c == ')')
            {
                i++;
                if (stack.Count == 0) continue;
                var done = stack.Pop();
                if (stack.Count > 0) stack.Peek().Kids.Add(done);
                else
                {
                    var no = first + result.Count;
                    result.Add(ToPage(done, no, sizes != null && sizes.TryGetValue(no, out var sz) ? sz : null));
                }
                continue;
            }
            if (c == '"')
            {
                var (text, next) = ReadString(sexpr, i + 1);
                i = next;
                if (stack.Count > 0) stack.Peek().Text = text;
                continue;
            }
            var start = i;
            while (i < sexpr.Length && !char.IsWhiteSpace(sexpr[i]) && sexpr[i] is not '(' and not ')' and not '"') i++;
            var atom = sexpr[start..i];
            if (stack.Count == 0) continue;
            var node = stack.Peek();
            if (node.Name.Length == 0 && node.Nums.Count == 0 && !char.IsDigit(atom[0]) && atom[0] != '-') node.Name = atom;
            else if (double.TryParse(atom, NumberStyles.Float, CultureInfo.InvariantCulture, out var v)) node.Nums.Add(v);
        }
        return result;
    }

    /// <summary>Zeichenkette mit djvutxt-Escapes: <c>\"</c>, <c>\\</c>, <c>\n</c>, <c>\t</c> und Oktal-Bytes (<c>\303\274</c> = ü, UTF-8).</summary>
    private static (string Text, int Next) ReadString(string s, int i)
    {
        var bytes = new List<byte>();
        Span<byte> buf = stackalloc byte[4];
        while (i < s.Length && s[i] != '"')
        {
            var c = s[i];
            if (c == '\\' && i + 1 < s.Length)
            {
                var e = s[i + 1];
                if (e is >= '0' and <= '7')
                {
                    var j = i + 1; var v = 0;
                    while (j < s.Length && j < i + 4 && s[j] is >= '0' and <= '7') v = v * 8 + (s[j++] - '0');
                    bytes.Add((byte)v);
                    i = j;
                    continue;
                }
                bytes.Add((byte)(e switch { 'n' => '\n', 't' => '\t', 'r' => '\r', _ => e }));
                i += 2;
                continue;
            }
            if (c < 128) bytes.Add((byte)c);
            else
            {
                var len = Encoding.UTF8.GetBytes(s.AsSpan(i, char.IsHighSurrogate(c) && i + 1 < s.Length ? 2 : 1), buf);
                for (var k = 0; k < len; k++) bytes.Add(buf[k]);
                if (char.IsHighSurrogate(c)) i++;
            }
            i++;
        }
        return (Encoding.UTF8.GetString(bytes.ToArray()), Math.Min(s.Length, i + 1));
    }

    private static DjvuPage? ToPage(Node n, int number, (double W, double H)? size)
    {
        if (n.Name != "page" || n.Nums.Count < 4) return null;
        var (width, height) = size ?? (n.Nums[2], n.Nums[3]);
        var words = new List<DjvuWord>();
        // Blätter in Lesereihenfolge, mit eigenem Stapel (die Tiefe bestimmt die Datei).
        var open = new Stack<Node>();
        open.Push(n);
        while (open.TryPop(out var x))
        {
            for (var i = x.Kids.Count - 1; i >= 0; i--) open.Push(x.Kids[i]);
            if (x.Kids.Count == 0) Take(x);
        }
        return new DjvuPage(number, width, height, words);

        void Take(Node x)
        {
            if (x.Text == null || x.Nums.Count < 4) return;
            // Steuerzeichen (\037 = Figurine, die die OCR nicht lesen konnte) weg.
            var text = new string(x.Text.Where(c => !char.IsControl(c)).ToArray()).Trim();
            if (text.Length == 0) return;
            // DjVu: x0 y0 x1 y1 mit y nach OBEN → oben-links-Ursprung.
            words.Add(new DjvuWord(x.Nums[0], height - x.Nums[3], x.Nums[2], height - x.Nums[1], text));
        }
    }

    // ------------------------------------------------------------------ Zeilen

    /// <summary>Wörter einer Seite → Zeilen in Lesereihenfolge (Spalte, dann von oben nach unten), Text per
    /// <see cref="NormalizeOcr"/>. <paramref name="split"/>: Bundsteg als Anteil der Breite (Diagramme rechts davon = Spalte 1),
    /// ohne zweite Spalte <see cref="double.MaxValue"/>.</summary>
    internal static List<PageLine> Lines(DjvuPage page, out double split)
    {
        split = double.MaxValue;
        var result = new List<PageLine>();
        if (page.Words.Count == 0 || page.Width <= 0) return result;
        var gutter = Gutter(page.Words, page.Width);
        if (gutter is { } g) split = g / page.Width;
        var heights = page.Words.Select(w => w.Y1 - w.Y0).Where(h => h > 0).OrderBy(h => h).ToList();
        var tol = 0.5 * (heights.Count > 0 ? heights[heights.Count / 2] : 10);
        foreach (var col in page.Words.GroupBy(w => gutter is { } gx && (w.X0 + w.X1) / 2 >= gx ? 1 : 0))
        {
            // Zeilen über die Mitte der Wörter: ein Wort gehört zur Zeile, wenn seine Mitte nahe der mittleren Zeilenmitte liegt
            // — so landen die Züge beider Notationsspalten („34Ne4+“ … „Ke6“) in EINER Zeile.
            var rows = new List<(double Mid, double Sum, List<DjvuWord> Words)>();
            foreach (var w in col.OrderBy(w => (w.Y0 + w.Y1) / 2))
            {
                var mid = (w.Y0 + w.Y1) / 2;
                if (rows.Count > 0 && Math.Abs(rows[^1].Mid - mid) <= tol)
                {
                    var row = rows[^1];
                    row.Words.Add(w);
                    var sum = row.Sum + mid;
                    rows[^1] = (sum / row.Words.Count, sum, row.Words);
                }
                else rows.Add((mid, mid, [w]));
            }
            foreach (var (_, _, ws) in rows)
            {
                var sorted = ws.OrderBy(w => w.X0).ToList();
                var text = NormalizeOcr(string.Join(' ', sorted.Select(w => w.Text)));
                result.Add(new PageLine(page.Number, col.Key, sorted.Min(w => w.Y0), sorted.Max(w => w.Y1), sorted[0].X0, sorted.Max(w => w.X1), text));
            }
        }
        return result.OrderBy(l => l.Column).ThenBy(l => l.Y0).ToList();
    }

    /// <summary>Bundsteg zwischen zwei Textspalten (x in Pixeln) oder <c>null</c>: ein senkrechter Streifen zwischen 38 und 62 %
    /// der Breite, mindestens 0,75 % breit, den (fast) kein Wort kreuzt; links und rechts je ≥ 15 % der Wörter, und beide Spalten
    /// reichen bis an den Rand (≤ 25 % bzw. ≥ 75 %). Zweispaltige Partienotation in EINER Textspalte erfüllt das nicht — die
    /// Fließtextzeilen kreuzen ihre Lücke, und reine Notationsseiten reichen nicht bis an den rechten Rand.</summary>
    internal static double? Gutter(IReadOnlyList<DjvuWord> words, double width)
    {
        if (words.Count < 20) return null;
        var allowed = Math.Max(1, (int)(words.Count * 0.01));
        var step = width / 200;
        double? runStart = null, best = null, bestWidth = 0;
        for (var x = width * 0.38; x <= width * 0.62 + step / 2; x += step)
        {
            var crossing = 0;
            foreach (var w in words) if (w.X0 < x && w.X1 > x) crossing++;
            if (crossing <= allowed)
            {
                runStart ??= x;
                var run = x - runStart.Value;
                if (run > bestWidth) { bestWidth = run; best = (runStart.Value + x) / 2; }
            }
            else runStart = null;
        }
        if (best is not { } g || bestWidth < width * 0.0075) return null;
        var left = words.Where(w => (w.X0 + w.X1) / 2 < g).ToList();
        var right = words.Where(w => (w.X0 + w.X1) / 2 >= g).ToList();
        if (left.Count < words.Count * 0.15 || right.Count < words.Count * 0.15) return null;
        if (left.Min(w => w.X0) > width * 0.25 || right.Max(w => w.X1) < width * 0.75) return null;
        return g;
    }

    // ------------------------------------------------------------------ OCR-Züge

    // Ein Zug mit optional angeklebter Zugnummer: „34Ne4+“, „ld4“ (1.d4), „40-0“ (4.0-0), „RXa2“, „cXbS“, „Ral“, „Rle1“.
    private static readonly Regex OcrToken = new(
        @"^(?<pre>[(\[]?)(?<num>[\dlIO]{1,3})?(?<dots>\.\.\.|…|\.)?" +
        @"(?<mv>(?<nbd>NM)(?<nr>[1-8lI])" +
        @"|(?<pc>[KQRBNSLTD])(?<dis>[a-hlI1-8]{0,2})(?<cap>[xX:]?)(?<f>[a-h])(?<r>[1-8lIS])" +
        @"|(?<pf>[a-h])(?:(?<pcap>[xX:])(?<pt>[a-h]))?(?<pr>[1-8lISs])" +
        @"|(?<castle>[O0]-[O0](?:-[O0])?)|(?<castle4>0-4(?=\))))" +
        @"(?<promo>=?[QRBN])?(?<ann>[+#]?[!?]*[,;.)\]]*)$",
        RegexOptions.Compiled);

    private static readonly Regex NumberOnly = new(@"^(?<num>[\dlIO]{1,3})(?<dots>\.|\.\.\.|…)$", RegexOptions.Compiled);

    private static readonly Regex Space = new(@"\S+", RegexOptions.Compiled);

    /// <summary>
    /// Typische OCR-Fehler der DjVu-Textebene in Zügen (1.141.0, nur für diese Quelle): angeklebte Zugnummer („34Ne4+“ →
    /// „34. Ne4+“, „ld4“ → „1. d4“, „40-0“ → „4. 0-0“), „X“ für „x“ („RXa2“), „l“/„I“ für 1 und „S“ für 5 im Feld („Ral“ →
    /// „Ra1“, „cXbS“ → „cxb5“), „l“/„O“ in Zugnummern („l0.“ → „10.“). Ein Bauernzug ohne Nummer und ohne Schlagen mit
    /// kleinem „s“/„l“ als Reihe bleibt Wort („as“, „el“). Zerrissene Züge werden zusammengefügt („0-0 -0“, „f Xe5“, „9 .Bb2“),
    /// „NM7“ = Nbd7, „0-4)“ = 0-0. Ob ein Zug gilt, entscheidet erst das Nachspielen.
    /// </summary>
    public static string NormalizeOcr(string line)
    {
        // Zerrissene Züge zuerst zusammenfügen: „0-0 -0“/„0 -0“ (Rochade), „f Xe5“/„N7 Xe6“ (Schlagzug), „9 .Bb2“.
        var s = SplitCastle.Replace(line, "$1-$2");
        s = SplitCastle.Replace(s, "$1-$2");
        s = SplitCapture.Replace(s, "$1x");
        s = SplitDot.Replace(s, "$1.");
        return Space.Replace(s, m => Token(m.Value));
    }

    private static readonly Regex SplitCastle = new(@"(?<![\w-])([O0](?:-[O0])?) -([O0])(?![\w-])", RegexOptions.Compiled);
    private static readonly Regex SplitCapture = new(@"(?<![\p{L}\d])([KQRBN][a-h1-8]?|[a-h]) X(?=[a-h][1-8lIS](?![\p{L}\d]))", RegexOptions.Compiled);
    private static readonly Regex SplitDot = new(@"(?<![\p{L}\d.])(\d{1,3}) \.(?=[KQRBNa-hO0])", RegexOptions.Compiled);

    private static string Token(string t)
    {
        var nm = NumberOnly.Match(t);
        if (nm.Success)
        {
            var raw = nm.Groups["num"].Value;
            if (raw.All(char.IsDigit) || !raw.Any(char.IsDigit) && raw != "l") return t;
            return MoveNumber(raw) is { } n ? n + nm.Groups["dots"].Value : t;
        }
        var m = OcrToken.Match(t);
        if (!m.Success) return t;
        string? num = null;
        if (m.Groups["num"].Success)
        {
            num = MoveNumber(m.Groups["num"].Value);
            if (num == null) return t;
        }
        string mv;
        if (m.Groups["castle"].Success) mv = m.Groups["castle"].Value;
        // „0-4)“: Smyslov's 125 Selected Games liest „0-0“ so (zweimal).
        else if (m.Groups["castle4"].Success) mv = "0-0";
        // „NM7“ = Nbd7 (dieselbe OCR, siebenmal): „bd“ verschmilzt zu „M“.
        else if (m.Groups["nbd"].Success) mv = "Nbd" + Rank(m.Groups["nr"].Value[0]);
        else if (m.Groups["pc"].Success)
            mv = m.Groups["pc"].Value + m.Groups["dis"].Value.Replace('l', '1').Replace('I', '1')
                + (m.Groups["cap"].Value.Length > 0 ? "x" : "") + m.Groups["f"].Value + Rank(m.Groups["r"].Value[0]);
        else
        {
            var rank = m.Groups["pr"].Value[0];
            // „as“, „el“, „bs“: ohne Nummer und ohne Schlagen kein Zug.
            if (num == null && !m.Groups["pcap"].Success && rank is 's' or 'l') return t;
            mv = m.Groups["pf"].Value + (m.Groups["pcap"].Success ? "x" + m.Groups["pt"].Value : "") + Rank(rank);
        }
        var dots = m.Groups["dots"].Value;
        var prefix = num != null ? num + (dots.Length > 0 ? dots : ".") + " " : dots;
        var result = m.Groups["pre"].Value + prefix + mv + m.Groups["promo"].Value + m.Groups["ann"].Value;
        return result.Replace(" ", "") == t.Replace(":", "x") || result.Replace(" ", "") == t ? t : result;
    }

    private static char Rank(char c) => c switch { 'l' or 'I' => '1', 'S' or 's' => '5', _ => c };

    /// <summary>Zugnummer mit OCR-Buchstaben („l“, „I“ = 1, „O“ = 0) → Ziffern, nur 1–399; sonst <c>null</c>.</summary>
    private static string? MoveNumber(string raw)
    {
        var s = raw.Replace('l', '1').Replace('I', '1').Replace('O', '0');
        return int.TryParse(s, NumberStyles.None, CultureInfo.InvariantCulture, out var n) && n is >= 1 and < 400 && s[0] != '0' ? n.ToString(CultureInfo.InvariantCulture) : null;
    }
}
