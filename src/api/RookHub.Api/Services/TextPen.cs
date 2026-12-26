using SkiaSharp;

namespace RookHub.Api.Services;

/// <summary>
/// Schrift und Farbe in einem Stift: SkiaSharp 4 trennt beides (<see cref="SKFont"/> misst und wählt die Schrift,
/// <see cref="SKPaint"/> färbt), unsere Karten und Brettbilder brauchen immer beides zusammen.
/// </summary>
internal sealed class TextPen : IDisposable
{
    private readonly SKPaint _paint = new();
    private readonly SKFont _font = new();

    public SKColor Color { get => _paint.Color; set => _paint.Color = value; }

    public bool IsAntialias
    {
        get => _paint.IsAntialias;
        set
        {
            _paint.IsAntialias = value;
            _font.Edging = value ? SKFontEdging.Antialias : SKFontEdging.Alias;
        }
    }

    public SKTypeface? Typeface { get => _font.Typeface; set => _font.Typeface = value; }
    public float TextSize { get => _font.Size; set => _font.Size = value; }
    public SKTextAlign TextAlign { get; set; } = SKTextAlign.Left;

    public float MeasureText(string text) => _font.MeasureText(text);

    /// <summary>Zeichnet <paramref name="text"/> mit der Grundlinie auf <paramref name="y"/>.</summary>
    public void Draw(SKCanvas canvas, string text, float x, float y) => canvas.DrawText(text, x, y, TextAlign, _font, _paint);

    public void Dispose()
    {
        _font.Dispose();
        _paint.Dispose();
    }
}
