using System.Collections.Concurrent;
using System.Reflection;
using RookHub.Api.Services.Og;
using SkiaSharp;
using Svg.Skia;

namespace RookHub.Api.Services.Courses;

/// <summary>
/// Brettbild für den EPUB-Export eines Kurses (<see cref="CourseEpubBuilder"/>): ein PNG in Graustufen
/// (16 Stufen, E-Ink), 1000 px breit — oben eine Kopfzeile (Name der Aufgabe links, „Weiß am Zug“ samt Kreis rechts),
/// darunter das Brett mit Koordinaten. Vorbild ist das Python-Werkzeug <c>~/claude/kindle-export</c>
/// (<c>render_board</c>), dessen Bilder am Kindle Paperwhite erprobt sind: PNG statt SVG (SVG im EPUB zeigt der
/// Kindle je nach Umwandlung gar nicht oder ohne Figuren), helle Felder weiß, dunkle mittelgrau.
/// </summary>
public static class CourseEpubBoardImage
{
    public const int Width = 1000;
    private const int Head = 90;
    private const int Margin = 40;
    private const float Square = (Width - 2 * Margin) / 8f;

    private static readonly SKColor DarkSquare = new(0x9a, 0x9a, 0x9a);
    private static readonly ConcurrentDictionary<char, SKPicture?> Pieces = new();
    private static readonly Lazy<SKTypeface> Bold = new(() => LoadFont("DejaVuSans-Bold.ttf"));
    private static readonly Lazy<SKTypeface> Regular = new(() => LoadFont("DejaVuSans.ttf"));

    /// <summary>Zeichnet die Stellung <paramref name="fen"/> (nur das Figurenfeld und die Zugseite werden gelesen).
    /// <paramref name="flip"/> = Schwarz unten. <paramref name="sideText"/> steht rechts oben, der Kreis daneben ist
    /// weiß bzw. schwarz je nach Zugseite.</summary>
    public static byte[] Render(string fen, string label, string sideText, bool flip)
    {
        var fields = fen.Split(' ', StringSplitOptions.RemoveEmptyEntries);
        var whiteToMove = FenFields.WhiteToMove(fen);
        var info = new SKImageInfo(Width, Width + Head, SKColorType.Rgba8888, SKAlphaType.Premul);
        using var surface = SKSurface.Create(info);
        var canvas = surface.Canvas;
        canvas.Clear(SKColors.White);

        using (var text = new SKPaint { Color = SKColors.Black, IsAntialias = true, Typeface = Bold.Value, TextSize = 52 })
        {
            while (text.MeasureText(label) > 560 && text.TextSize > 24) text.TextSize -= 2;
            canvas.DrawText(label, 20, 62, text);
        }
        using (var text = new SKPaint { Color = SKColors.Black, IsAntialias = true, Typeface = Regular.Value, TextSize = 40 })
        {
            while (text.MeasureText(sideText) > 330 && text.TextSize > 20) text.TextSize -= 2;
            text.TextAlign = SKTextAlign.Right;
            canvas.DrawText(sideText, Width - 80, 60, text);
        }
        using (var fill = new SKPaint { Color = whiteToMove ? SKColors.White : SKColors.Black, IsAntialias = true })
            canvas.DrawCircle(Width - 40, 45, 24, fill);
        using (var ring = new SKPaint { Color = SKColors.Black, IsAntialias = true, Style = SKPaintStyle.Stroke, StrokeWidth = 5 })
            canvas.DrawCircle(Width - 40, 45, 24, ring);

        float ox = Margin, oy = Head + Margin;
        using (var dark = new SKPaint { Color = DarkSquare })
            for (var r = 0; r < 8; r++)
                for (var f = 0; f < 8; f++)
                    if ((r + f) % 2 == 1) canvas.DrawRect(ox + f * Square, oy + r * Square, Square, Square, dark);
        using (var border = new SKPaint { Color = SKColors.Black, Style = SKPaintStyle.Stroke, StrokeWidth = 3 })
            canvas.DrawRect(ox, oy, 8 * Square, 8 * Square, border);

        using (var coord = new SKPaint { Color = SKColors.Black, IsAntialias = true, Typeface = Bold.Value, TextSize = 28, TextAlign = SKTextAlign.Center })
        {
            for (var i = 0; i < 8; i++)
            {
                var file = ((char)('a' + (flip ? 7 - i : i))).ToString();
                var rank = (flip ? i + 1 : 8 - i).ToString();
                var cx = ox + (i + 0.5f) * Square;
                var cy = oy + (i + 0.5f) * Square + 10;
                canvas.DrawText(file, cx, oy - 10, coord);
                canvas.DrawText(file, cx, oy + 8 * Square + 30, coord);
                canvas.DrawText(rank, Margin / 2f, cy, coord);
                canvas.DrawText(rank, Width - Margin / 2f, cy, coord);
            }
        }

        var rows = (fields.Length > 0 ? fields[0] : "").Split('/');
        for (var r = 0; r < rows.Length && r < 8; r++)
        {
            var col = 0;
            foreach (var c in rows[r])
            {
                if (char.IsDigit(c)) { col += c - '0'; continue; }
                if (col >= 8) break;
                DrawPiece(canvas, c, ox + (flip ? 7 - col : col) * Square, oy + (flip ? 7 - r : r) * Square);
                col++;
            }
        }

        using var snapshot = surface.Snapshot();
        using var rgba = SKBitmap.FromImage(snapshot);
        return EncodeGray16(rgba);
    }

    /// <summary>RGBA → 8-Bit-Grau mit nur 16 Stufen (E-Ink zeigt ohnehin nicht mehr; die PNG wird deutlich kleiner).</summary>
    private static byte[] EncodeGray16(SKBitmap rgba)
    {
        using var gray = new SKBitmap(new SKImageInfo(rgba.Width, rgba.Height, SKColorType.Gray8, SKAlphaType.Opaque));
        var src = rgba.GetPixelSpan();
        var dst = new byte[gray.RowBytes * gray.Height];
        var srcRow = rgba.RowBytes;
        var dstRow = gray.RowBytes;
        var bgra = rgba.ColorType == SKColorType.Bgra8888;
        for (var y = 0; y < rgba.Height; y++)
        {
            for (var x = 0; x < rgba.Width; x++)
            {
                var i = y * srcRow + x * 4;
                int r = src[bgra ? i + 2 : i], g = src[i + 1], b = src[bgra ? i : i + 2];
                var v = (r * 299 + g * 587 + b * 114) / 1000;
                dst[y * dstRow + x] = (byte)((v + 8) / 17 * 17);   // 0, 17, … 255 = 16 Stufen
            }
        }
        System.Runtime.InteropServices.Marshal.Copy(dst, 0, gray.GetPixels(), dst.Length);
        using var image = SKImage.FromBitmap(gray);
        using var data = image.Encode(SKEncodedImageFormat.Png, 100);
        return data.ToArray();
    }

    private static void DrawPiece(SKCanvas canvas, char fenChar, float x, float y)
    {
        var picture = Pieces.GetOrAdd(fenChar, LoadPiece);
        if (picture is null) return;
        var bounds = picture.CullRect;
        if (bounds.Width <= 0 || bounds.Height <= 0) return;
        var scale = Square / Math.Max(bounds.Width, bounds.Height);
        var offX = x + (Square - bounds.Width * scale) / 2f - bounds.Left * scale;
        var offY = y + (Square - bounds.Height * scale) / 2f - bounds.Top * scale;
        var matrix = SKMatrix.CreateScaleTranslation(scale, scale, offX, offY);
        canvas.DrawPicture(picture, ref matrix);
    }

    /// <summary>Dieselben cburnett-Figuren wie die Link-Vorschau (<see cref="OgImageService"/>).</summary>
    private static SKPicture? LoadPiece(char fenChar)
    {
        var name = OgImageService.FenCharToFile(fenChar);
        if (name is null) return null;
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream($"RookHub.Api.Assets.pieces.cburnett.{name}.svg");
        if (stream is null) return null;
        var svg = new SKSvg();
        svg.Load(stream);
        return svg.Picture;
    }

    private static SKTypeface LoadFont(string file)
    {
        var asm = Assembly.GetExecutingAssembly();
        var name = asm.GetManifestResourceNames().FirstOrDefault(n => n.EndsWith("fonts." + file, StringComparison.Ordinal));
        using var stream = name == null ? null : asm.GetManifestResourceStream(name);
        return (stream == null ? null : SKTypeface.FromStream(stream)) ?? SKTypeface.Default;
    }
}
