using SkiaSharp;

namespace RookHub.Api.Services;

/// <summary>Bilder dekodieren und verkleinern, wie es die Erkennung (Diagramme, Partieformulare) seit jeher bekommt.</summary>
internal static class SkiaRaster
{
    /// <summary>
    /// Ersatz für das frühere <c>SKFilterQuality.High</c>/<c>Medium</c> beim VERKLEINERN: linear über die nächste Mipmap-Stufe.
    /// Gemessen am 26.12.2026 gegen SkiaSharp 2.88 (gerenderte Buchseiten): höchstens 3 von 255 Stufen Abstand zum alten
    /// <c>High</c>. Nicht auf <c>SKCubicResampler.Mitchell</c> wechseln, auch wenn die Portierungstabelle das nahelegt: der
    /// überspringt beim starken Verkleinern Bildpunkte (Abstand bis 221), und die Erkennung liest dann andere Bilder.
    /// </summary>
    public static readonly SKSamplingOptions Downscale = new(SKFilterMode.Linear, SKMipmapMode.Nearest);

    /// <summary>
    /// Volle Größe, premultipliziert, OHNE Farbprofil-Umrechnung. SkiaSharp 4 rechnet bei <see cref="SKBitmap.Decode(SKCodec)"/>
    /// ein eingebettetes Profil um (2.88 tat das nicht): mit „Dot Gain 20 %“ wurden die Grautöne heller, und das Modell
    /// übersah in einem Buch weiße Bauern. Trainiert wurde mit den unveränderten Werten.
    /// </summary>
    public static SKBitmap? DecodeUnmanaged(SKCodec codec) => DecodeUnmanaged(codec, codec.Info);

    /// <summary>Wie <see cref="DecodeUnmanaged(SKCodec)"/>, in der Größe von <paramref name="target"/>.</summary>
    public static SKBitmap? DecodeUnmanaged(SKCodec codec, SKImageInfo target)
    {
        if (target.AlphaType == SKAlphaType.Unpremul) target.AlphaType = SKAlphaType.Premul;
        target.ColorSpace = null;
        return SKBitmap.Decode(codec, target);
    }
}
