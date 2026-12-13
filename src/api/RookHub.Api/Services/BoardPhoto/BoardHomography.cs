namespace RookHub.Api.Services.BoardPhoto;

public readonly record struct PhotoPoint(double X, double Y);

/// <summary>
/// Die ebene Abbildung zwischen Spielfläche und Foto, aus den vier angetippten Ecken. Brettkoordinaten: u = 0…8 von der
/// a- zur h-Linie, v = 0…8 von der 1. zur 8. Reihe — Feld e4 ist also u 4…5, v 3…4. Gegenstück im Browser:
/// <c>shared/chess/board-homography.ts</c>.
/// </summary>
public sealed class BoardHomography
{
    private readonly double[] _h;   // Brett → Foto, zeilenweise 3×3
    private readonly double[] _inv; // Foto → Brett

    private BoardHomography(double[] h, double[] inv) { _h = h; _inv = inv; }

    /// <summary>Die Ecken der 64 Felder in der Reihenfolge a1, a8, h8, h1; <c>null</c>, wenn sie kein echtes Viereck bilden
    /// (zusammenfallend, überschlagen, eingedrückt).</summary>
    public static BoardHomography? FromCorners(IReadOnlyList<PhotoPoint> c)
    {
        if (c.Count != 4 || c.Any(p => !double.IsFinite(p.X) || !double.IsFinite(p.Y)) || !IsConvex(c)) return null;
        var board = new[] { (0d, 0d), (0d, 8d), (8d, 8d), (8d, 0d) };
        var a = new double[8, 9];
        for (var i = 0; i < 4; i++)
        {
            var (u, v) = board[i];
            var (x, y) = (c[i].X, c[i].Y);
            double[] r1 = [u, v, 1, 0, 0, 0, -u * x, -v * x, x], r2 = [0, 0, 0, u, v, 1, -u * y, -v * y, y];
            for (var k = 0; k < 9; k++) { a[2 * i, k] = r1[k]; a[2 * i + 1, k] = r2[k]; }
        }
        if (Solve(a) is not { } s) return null;
        var h = new[] { s[0], s[1], s[2], s[3], s[4], s[5], s[6], s[7], 1 };
        return Invert(h) is { } inv ? new BoardHomography(h, inv) : null;
    }

    public PhotoPoint ToPhoto(double u, double v) => Apply(_h, u, v);

    public (double U, double V) ToBoard(double x, double y)
    {
        var p = Apply(_inv, x, y);
        return (p.X, p.Y);
    }

    private static bool IsConvex(IReadOnlyList<PhotoPoint> c)
    {
        var sign = 0;
        for (var i = 0; i < 4; i++)
        {
            var (p, q, r) = (c[i], c[(i + 1) % 4], c[(i + 2) % 4]);
            var cross = (q.X - p.X) * (r.Y - q.Y) - (q.Y - p.Y) * (r.X - q.X);
            if (Math.Abs(cross) < 1) return false;
            if (sign == 0) sign = Math.Sign(cross);
            else if (Math.Sign(cross) != sign) return false;
        }
        return true;
    }

    private static PhotoPoint Apply(double[] m, double x, double y)
    {
        var w = m[6] * x + m[7] * y + m[8];
        return new((m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w);
    }

    private static double[]? Solve(double[,] a)
    {
        const int n = 8;
        for (var i = 0; i < n; i++)
        {
            var p = i;
            for (var r = i + 1; r < n; r++) if (Math.Abs(a[r, i]) > Math.Abs(a[p, i])) p = r;
            if (Math.Abs(a[p, i]) < 1e-9) return null;
            for (var k = 0; k <= n; k++) (a[i, k], a[p, k]) = (a[p, k], a[i, k]);
            for (var r = 0; r < n; r++)
            {
                if (r == i) continue;
                var f = a[r, i] / a[i, i];
                for (var k = i; k <= n; k++) a[r, k] -= f * a[i, k];
            }
        }
        return Enumerable.Range(0, n).Select(i => a[i, n] / a[i, i]).ToArray();
    }

    private static double[]? Invert(double[] m)
    {
        var c = new[]
        {
            m[4] * m[8] - m[5] * m[7], m[2] * m[7] - m[1] * m[8], m[1] * m[5] - m[2] * m[4],
            m[5] * m[6] - m[3] * m[8], m[0] * m[8] - m[2] * m[6], m[2] * m[3] - m[0] * m[5],
            m[3] * m[7] - m[4] * m[6], m[1] * m[6] - m[0] * m[7], m[0] * m[4] - m[1] * m[3],
        };
        var det = m[0] * c[0] + m[1] * c[3] + m[2] * c[6];
        return Math.Abs(det) < 1e-12 ? null : c.Select(x => x / det).ToArray();
    }
}
