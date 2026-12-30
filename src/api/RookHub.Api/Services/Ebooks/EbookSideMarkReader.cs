namespace RookHub.Api.Services.Ebooks;

/// <summary>Grobe Form eines Zeichens neben dem Brett: volles Symbol (● ■ ▲ ⬇), hohles Symbol (○ □ △ ⇧) oder etwas anderes
/// (Buchstabe, Ziffer).</summary>
public enum SideMarkShape { Other, Solid, Hollow }

/// <summary>
/// Ein alleinstehendes Zeichen neben einem Brett — NUR was da steht, nicht was es bedeutet: „B“ heißt im englischen Buch
/// Schwarz, im spanischen Weiß. Das entscheidet <see cref="EbookSideMarks"/> für das ganze Buch.
/// </summary>
/// <param name="Right">Rechts von der Brettmitte (sonst links).</param>
/// <param name="Dx">Zeichenmitte bis zur näheren Seitenkante in Brettbreiten (negativ = über dem Brett, innerhalb der Kante).</param>
/// <param name="Cy">Zeichenmitte unter der Oberkante in Brettbreiten (negativ = darüber, 1 = Unterkante).</param>
/// <param name="Height">Höhe in Brettbreiten.</param>
/// <param name="Aspect">Breite / Höhe.</param>
/// <param name="Holes">Geschlossene Innenräume („B“ 2, „P“ 1, „N“ 0).</param>
/// <param name="Form">Schwärzung in <see cref="EbookSideMarkReader.FormSize"/>² Feldern (0–255) — zum Vergleich gleicher Zeichen.</param>
public sealed record SideMark(bool Right, double Dx, double Cy, double Height, double Aspect, int Holes, SideMarkShape Shape, byte[] Form);

/// <summary>
/// Sucht die Zeichen neben einem Brett, die das Zugrecht angeben können: links, rechts und über dem Brett. Koordinaten und
/// alles, was mit Nachbarzeichen in einer Zeile steht (Fließtext, mehrstellige Nummern), fällt weg.
/// </summary>
public static class EbookSideMarkReader
{
    public const int FormSize = 16;

    /// <summary>Tinte: heller als die Mitte, damit graue Punkte (4656) und hauchdünne Kästchen (6304) zählen.</summary>
    private const float Ink = 0.7f;

    /// <summary>Suchstreifen links/rechts, darüber und unter der Unterkante, in Brettbreiten.</summary>
    private const double Beside = 0.3, Above = 0.14, Below = 0.083;

    /// <summary>Zeichen um das Brett <paramref name="box"/> (Pixel in <paramref name="g"/>, volle Auflösung).</summary>
    public static List<SideMark> Read(float[,] g, (int X0, int Y0, int X1, int Y1) box)
    {
        int H = g.GetLength(0), W = g.GetLength(1), bw = box.X1 - box.X0;
        if (bw < 64) return [];
        int rx0 = Math.Max(0, box.X0 - (int)(bw * Beside)), rx1 = Math.Min(W, box.X1 + (int)(bw * Beside));
        int ry0 = Math.Max(0, box.Y0 - (int)(bw * Above)), ry1 = Math.Min(H, box.Y1 + (int)(bw * Below));
        if (rx1 - rx0 < 8 || ry1 - ry0 < 8) return [];
        // Brett, Rahmenreste und die Koordinaten a–h darunter zählen nicht.
        var margin = Math.Max(2, bw / 100);
        var ink = new bool[ry1 - ry0, rx1 - rx0];
        for (var y = ry0; y < ry1; y++)
            for (var x = rx0; x < rx1; x++)
                ink[y - ry0, x - rx0] = g[y, x] < Ink && !(x >= box.X0 - margin && x < box.X1 + margin && y >= box.Y0 - margin);

        // Striche bis 4 px (bei 600 px Brettbreite) gehören zusammen — dünne kursive Lettern zerfallen sonst.
        var parts = Components(ink, Math.Clamp((int)Math.Round(bw / 150.0), 1, 6));
        var digits = parts.Where(c => IsCoordinate(c, parts, bw, box.Y0 - ry0, box.Y1 - ry0)).ToHashSet();
        var marks = new List<SideMark>();
        foreach (var c in parts)
        {
            if (digits.Contains(c)) continue;
            if (c.H < bw * 0.02 || c.H > bw * 0.12 || c.W < bw * 0.015 || c.W > bw * 0.15) continue;
            // Am Rand des Suchstreifens abgeschnitten (der Bildrand selbst schneidet nichts ab).
            if ((c.X0 == 0 && rx0 > 0) || (c.X0 + c.W == rx1 - rx0 && rx1 < W) || (c.Y0 == 0 && ry0 > 0) || (c.Y0 + c.H == ry1 - ry0 && ry1 < H)) continue;
            if (parts.Any(o => o != c && !digits.Contains(o) && SameLine(c, o))) continue;
            var cx = rx0 + c.X0 + c.W / 2.0;
            var right = cx > (box.X0 + box.X1) / 2.0;
            var (holes, shape) = Classify(c);
            marks.Add(new SideMark(right, (right ? cx - box.X1 : box.X0 - cx) / bw, (ry0 + c.Y0 + c.H / 2.0 - box.Y0) / bw,
                (double)c.H / bw, (double)c.W / c.H, holes, shape, FormOf(c)));
        }
        return marks;
    }

    private sealed record Component(List<(int Y, int X)> Points, int X0, int Y0, int W, int H);

    /// <summary>Koordinate 1–8 bzw. a–h: mindestens drei weitere Zeichen neben dem Brett in derselben Spalte bzw. über
    /// oder unter dem Brett in derselben Zeile im Abstand ganzer Felder.</summary>
    private static bool IsCoordinate(Component c, List<Component> all, int bw, int top, int bottom)
    {
        if (c.H < bw * 0.015 || c.H > bw * 0.11 || c.W > bw * 0.1) return false;
        double cx = c.X0 + c.W / 2.0, cy = c.Y0 + c.H / 2.0, cell = bw / 8.0;
        static bool Whole(double d) => d > 0.5 && Math.Abs(d - Math.Round(d)) < 0.15;
        int column = 0, row = 0;
        var stacked = new List<double>();
        foreach (var o in all)
        {
            // Buchstaben a–h sind verschieden hoch („b“ und „c“).
            if (o == c || o.H < c.H * 0.55 || o.H > c.H * 1.8) continue;
            double dx = Math.Abs(o.X0 + o.W / 2.0 - cx), dy = Math.Abs(o.Y0 + o.H / 2.0 - cy);
            if (dx <= bw * 0.03) { stacked.Add(o.Y0 + o.H / 2.0); if (Whole(dy / cell)) column++; }
            if (dy <= bw * 0.03 && Whole(dx / cell)) row++;
        }
        // Schließt das Brettrechteck den Rand mit ein (4753), stimmt die Feldgröße nicht: dann zählt der Abstand der Ziffern selbst.
        var beside = cy >= top && cy <= bottom;   // ■ unter der „1“ (306) ist keine Ziffer
        if (beside && column < 3 && stacked.Count >= 5)
        {
            stacked.Sort();
            var pitch = stacked.Zip(stacked.Skip(1), (a, b) => b - a).Order().ElementAt((stacked.Count - 1) / 2);
            if (pitch > bw * 0.06 && stacked.Count(y => Whole(Math.Abs(y - cy) / pitch)) >= 5) column = 3;
        }
        return beside ? column >= 3 : row >= 3;
    }

    /// <summary><paramref name="o"/> steht als Nachbarzeichen in derselben Zeile wie <paramref name="c"/>.</summary>
    private static bool SameLine(Component c, Component o)
    {
        if (o.H < c.H * 0.35 || o.H > c.H * 2.5) return false;   // Punkte bzw. Rahmenlinien sind keine Nachbarzeichen
        var overlap = Math.Min(c.Y0 + c.H, o.Y0 + o.H) - Math.Max(c.Y0, o.Y0);
        var gap = Math.Max(c.X0, o.X0) - Math.Min(c.X0 + c.W, o.X0 + o.W);
        return overlap >= c.H * 0.4 && gap < c.H;
    }

    /// <summary>Innenräume und Form. Ein Symbol ist in jeder Zeile und Spalte EIN Stück (Buchstaben und Ziffern nicht):
    /// voll = ohne Innenraum, hohl = genau ein großer Innenraum, der es dazu auffüllt.</summary>
    private static (int Holes, SideMarkShape Shape) Classify(Component c)
    {
        double area = c.W * c.H;
        var sizes = Holes(c).Where(s => s >= Math.Max(3, area * 0.01)).ToList();
        var filled = c.Points.Count + sizes.Sum();
        int rows = c.Points.GroupBy(p => p.Y).Sum(r => r.Max(p => p.X) - r.Min(p => p.X) + 1);
        int cols = c.Points.GroupBy(p => p.X).Sum(r => r.Max(p => p.Y) - r.Min(p => p.Y) + 1);
        var aspect = (double)c.W / c.H;
        var solidShape = aspect is >= 0.6 and <= 1.6 && filled >= 0.4 * area && filled >= 0.92 * Math.Max(rows, cols);
        var shape = !solidShape ? SideMarkShape.Other
            : sizes.Count == 0 ? SideMarkShape.Solid
            : sizes.Count == 1 && sizes[0] >= 0.12 * area ? SideMarkShape.Hollow
            : SideMarkShape.Other;
        return (sizes.Count, shape);
    }

    private static byte[] FormOf(Component c)
    {
        var m = new float[c.H, c.W];
        foreach (var (y, x) in c.Points) m[y - c.Y0, x - c.X0] = 1f;
        var r = BoardImageMath.AreaResize(m, FormSize, FormSize);
        var form = new byte[FormSize * FormSize];
        for (var y = 0; y < FormSize; y++) for (var x = 0; x < FormSize; x++) form[y * FormSize + x] = (byte)Math.Clamp(r[y, x] * 255f + 0.5f, 0, 255);
        return form;
    }

    /// <summary>Dunkle Zusammenhangskomponenten; Striche bis <paramref name="reach"/> px Abstand gehören zusammen.</summary>
    private static List<Component> Components(bool[,] ink, int reach)
    {
        int sh = ink.GetLength(0), sw = ink.GetLength(1);
        var seen = new bool[sh, sw];
        var stack = new Stack<(int, int)>();
        var list = new List<Component>();
        for (var y = 0; y < sh; y++)
            for (var x = 0; x < sw; x++)
            {
                if (!ink[y, x] || seen[y, x]) continue;
                var comp = new List<(int Y, int X)>();
                seen[y, x] = true; stack.Push((y, x));
                while (stack.Count > 0)
                {
                    var (cy, cx) = stack.Pop(); comp.Add((cy, cx));
                    for (var ny = Math.Max(0, cy - reach); ny <= Math.Min(sh - 1, cy + reach); ny++)
                        for (var nx = Math.Max(0, cx - reach); nx <= Math.Min(sw - 1, cx + reach); nx++)
                            if (ink[ny, nx] && !seen[ny, nx]) { seen[ny, nx] = true; stack.Push((ny, nx)); }
                }
                int y0 = comp.Min(p => p.Y), x0 = comp.Min(p => p.X);
                list.Add(new Component(comp, x0, y0, comp.Max(p => p.X) - x0 + 1, comp.Max(p => p.Y) - y0 + 1));
            }
        return list;
    }

    /// <summary>Größen der Innenräume: weiße Bereiche im (um 1 Pixel gepolsterten) Rechteck, die den Rand nicht erreichen
    /// (4er-Nachbarschaft).</summary>
    private static List<int> Holes(Component c)
    {
        int bh = c.H, bwid = c.W;
        var m = new bool[bh + 2, bwid + 2];
        foreach (var (py, px) in c.Points) m[py - c.Y0 + 1, px - c.X0 + 1] = true;
        var stack = new Stack<(int, int)>();
        var holes = new List<int>();
        for (var y = 0; y < bh + 2; y++)
            for (var x = 0; x < bwid + 2; x++)
            {
                if (m[y, x]) continue;
                var size = 0; var border = false;
                m[y, x] = true; stack.Push((y, x));
                while (stack.Count > 0)
                {
                    var (cy, cx) = stack.Pop(); size++;
                    if (cy == 0 || cx == 0 || cy == bh + 1 || cx == bwid + 1) border = true;
                    foreach (var (ny, nx) in new[] { (cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1) })
                        if (ny >= 0 && nx >= 0 && ny < bh + 2 && nx < bwid + 2 && !m[ny, nx]) { m[ny, nx] = true; stack.Push((ny, nx)); }
                }
                if (!border) holes.Add(size);
            }
        return holes;
    }
}
