using System.Collections.Concurrent;
using System.Globalization;
using System.Text.Json;
using SkiaSharp;

namespace RookHub.Api.Services.Og;

/// <summary>Eine Zahl der Rückblick-Karte mit ihrer Beschriftung („304", „training days").</summary>
public sealed record OgYearStat(string Value, string Label);

/// <summary>
/// Inhalt der Vorschaukarte des Jahresrückblicks. Nur was da ist, steht hier: die Karte verteilt den Platz auf die vorhandenen
/// Teile. <see cref="Time"/> ist der Blickfang (rote Uhr), <see cref="Win"/> = Gegner samt Titel und seine Wertung.
/// </summary>
public sealed record OgYearCard
{
    public string Name { get; init; } = string.Empty;
    public int Year { get; init; }
    public OgYearStat? Time { get; init; }
    public IReadOnlyList<OgYearStat> Stats { get; init; } = [];
    public (string Name, int? Rating)? Win { get; init; }

    /// <summary>Kennung des Inhalts für die Bild-Adresse: andere Werte = andere Adresse, sonst zeigen Messenger das alte Bild.</summary>
    public string Fingerprint() => Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(
        System.Text.Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new { Name, Year, Time, Stats, WinName = Win?.Name, Win?.Rating }))))[..10];
}

/// <summary>Vorschaukarte des Jahresrückblicks im Stil seiner Folien (<c>features/year-review/slides/</c>): schwarz, dieselben
/// Farben und Schriften, Warnband, rote Uhr, Kacheln mit dünnem Rahmen. Messenger zeigen sie oft nur 300–500 px breit, deshalb
/// wenige, große Angaben (kleinste Schrift 40 px) und 60 px Rand links und rechts.</summary>
public partial class OgImageService
{
    // Dieselben Werte wie `C` in slide-draw.ts (Wache: OgYearCardTests).
    internal static readonly IReadOnlyDictionary<string, string> YearColors = new Dictionary<string, string>
    {
        ["orange"] = "#f58a1f", ["red"] = "#f0201a", ["green"] = "#5ee59b", ["blue"] = "#6fb1ff", ["cream"] = "#f6ece0",
        ["line"] = "#6b3d14", ["trackRed"] = "#240806",
    };
    private static SKColor YearColor(string name) => SKColor.Parse(YearColors[name]);

    private static readonly Lazy<SKTypeface?> YearBold = new(() => LoadFont("BarlowCondensed-Bold.ttf"));
    private static readonly Lazy<SKTypeface?> YearSemi = new(() => LoadFont("BarlowCondensed-SemiBold.ttf"));
    private static readonly Lazy<SKTypeface?> YearKanji = new(() => LoadFont("NotoSerifJP-Slides.ttf"));

    private const string YearKanjiTitle = "年間総括";
    private const float YearPad = 60, YearTape = 26, YearGap = 18;

    /// <summary>Rendert die Rückblick-Karte als PNG 1200×630 (gecacht je Inhalt).</summary>
    public byte[] RenderYear(OgYearCard card)
    {
        var key = $"year|{card.Fingerprint()}";
        if (RenderCache.TryGetValue(key, out var cached)) return cached;
        var png = DrawYear(card);
        if (RenderCache.Count > 2000) RenderCache.Clear();
        RenderCache[key] = png;
        return png;
    }

    private static byte[] DrawYear(OgYearCard card)
    {
        using var surface = SKSurface.Create(new SKImageInfo(Width, Height, SKColorType.Rgba8888, SKAlphaType.Premul));
        var c = surface.Canvas;
        c.Clear(SKColors.Black);
        Tape(c, 0);
        Tape(c, Height - YearTape);
        var header = Header(c, card);

        var area = new SKRect(YearPad, 175, Width - YearPad, Height - YearTape - 26);
        if (card.Win is null && card.Time is null && card.Stats.Count == 0)
            Knight(c, SKRect.Create(area.Left, area.Top - 4, area.Width, area.Height + 8), ring: true);
        else if (header.Width >= 190) Knight(c, header, ring: false);
        if (card.Win is { } win)
        {
            var alone = card.Time is null && card.Stats.Count == 0;
            var strip = alone ? area : new SKRect(area.Left, area.Bottom - 112, area.Right, area.Bottom);
            WinStrip(c, strip, win.Name, win.Rating);
            if (!alone) area.Bottom = strip.Top - YearGap;
        }
        if (card.Time is { } time)
        {
            var clock = card.Stats.Count == 0 ? area : new SKRect(area.Left, area.Top, area.Left + 500, area.Bottom);
            Clock(c, clock, time);
            area.Left = clock.Right + YearGap;
        }
        if (card.Stats.Count > 0) StatTiles(c, area, card.Stats, sideBySide: card.Time is null);

        using var image = surface.Snapshot();
        using var data = image.Encode(SKEncodedImageFormat.Png, 90);
        return data.ToArray();
    }

    /// <summary>Warnband wie oben und unten auf den hochkanten Folien.</summary>
    private static void Tape(SKCanvas c, float top)
    {
        c.Save();
        c.ClipRect(SKRect.Create(0, top, Width, YearTape));
        c.Clear(SKColor.Parse("#1a0c00"));
        using var stripe = Fill(YearColor("orange"));
        for (var x = -YearTape; x < Width + YearTape; x += 54)
        {
            using var p = Polygon(new(x + 18, top), new(x + 45, top), new(x + 27, top + YearTape), new(x, top + YearTape));
            c.DrawPath(p, stripe);
        }
        c.Restore();
    }

    /// <summary>Name, Jahr, Wortmarke. Liefert den freien Platz zwischen Jahr und Wortmarke.</summary>
    private static SKRect Header(SKCanvas c, OgYearCard card)
    {
        const float baseline = 124, size = 98;
        float right = Width - YearPad, kanji = YearText(c, YearKanjiTitle, right, 86, 50, 300, 40, YearKanji.Value, YearColor("orange"), SKTextAlign.Right);
        YearText(c, "RookHub", right, 130, 40, 300, 40, YearBold.Value, YearColor("cream"), SKTextAlign.Right);
        var year = card.Year.ToString(CultureInfo.InvariantCulture);
        var room = Width - 2 * YearPad - kanji - 40;
        var name = card.Name.Trim();
        float end;
        if (name.Length == 0) end = YearPad + YearText(c, $"Chess year {year}", YearPad, baseline, size, room, 60, YearBold.Value, YearColor("orange"));
        else
        {
            using var yearPaint = Paint(size, YearBold.Value, YearColor("cream"), year);
            var yearWidth = yearPaint.MeasureText(year);
            var width = YearText(c, name, YearPad, baseline, size, room - yearWidth - 24, 56, YearBold.Value, YearColor("orange"));
            yearPaint.Draw(c, year, YearPad + width + 24, baseline);
            end = YearPad + width + 24 + yearWidth;
        }
        using var rule = Fill(YearColor("orange"));
        c.DrawRect(YearPad, 152, Width - 2 * YearPad, 5, rule);
        return new SKRect(end, 33, right - kanji, 146);
    }

    // Der Neon-Springer, nachgezeichnet nach der Vorlage des Betreibers; auf der Titelfolie steht seit 1.165.0 das Einhorn.
    internal static readonly IReadOnlyDictionary<string, string> KnightPaths = new Dictionary<string, string>
    {
        ["outline"] = "M289 422L410 537L457 435L489 537Q545 538 590 556Q645 580 690 629Q722 655 742 680Q705 650 655 641Q705 690 725 730Q750 785 757 830Q766 885 767 947L687 838Q691 870 691 900L687 1007L689 1025L663 1065L665 1082Q680 1110 710 1142L722 1146L767 1192L245 1192L290 1146L305 1142L331 1084L314 1088L362 1002L390 960L432 900L449 864L452 845L451 832L432 787L367 802Q330 825 301 851L279 903L243 912L231 893L222 893L215 883L204 890L183 879L162 809L258 698L276 641L324 592Z",
        ["shade"] = "M490 561L501 586L598 673L624 778L466 954L590 763L571 694L475 602ZM684 1007L527 1113L665 1060L688 1025Z",
        ["light"] = "M532 589Q620 600 690 629L742 680Q705 650 652 640Q705 690 725 730Q750 785 757 830Q766 885 768 950Q752 885 740 830Q722 780 690 727Q670 692 640 660Q590 615 532 589ZM314 1089L340 1067L529 968L347 1100L312 1142L300 1146L331 1084ZM296 1140L472 1146L296 1150ZM714 1140L512 1146L714 1150ZM436 778L471 694L446 783L434 792ZM204 890L229 853L256 839L265 828L258 843L233 858L216 886ZM406 534L414 540L391 593ZM598 673L624 778L611 728Z",
        ["glow"] = "M280 718L307 687L397 623L343 691Z",
        ["eye"] = "M280 718L307 684L397 623L343 691Z",
        ["spark"] = "M294 706L316 684L385 635L340 686Z",
    };

    /// <summary>Neon-Springer mittig in der Fläche, so hoch wie sie; mit <paramref name="ring"/> samt Ring und Dunst (nur groß erkennbar).</summary>
    private static void Knight(SKCanvas c, SKRect r, bool ring)
    {
        float top = 414, bottom = 1200, scale = r.Height / (bottom - top), width = 8;
        c.Save();
        c.Translate(r.MidX, r.MidY);
        c.Scale(scale);
        c.Translate(-467, -(top + bottom) / 2);
        // Klein gezeichnet bliebe von der Leuchtkante weniger als ein Pixel übrig.
        if (!ring) width = 3 / scale;
        using var glow = Stroke(SKColor.Parse("#e000c8").WithAlpha(178), ring ? 34 : 26);
        glow.StrokeJoin = SKStrokeJoin.Round;
        glow.MaskFilter = SKMaskFilter.CreateBlur(SKBlurStyle.Normal, 16);
        if (ring)
        {
            using var haze = new SKPaint { IsAntialias = true, Shader = SKShader.CreateRadialGradient(new(467, 782), 400,
                [SKColor.Parse("#c0009a").WithAlpha(140), SKColor.Parse("#7a0090").WithAlpha(71), SKColor.Parse("#7a0090").WithAlpha(0)], [0, 0.75f, 1], SKShaderTileMode.Clamp) };
            c.DrawCircle(467, 782, 400, haze);
            c.DrawCircle(467, 782, 326, glow);
            using var line = Stroke(SKColor.Parse("#d000ff"), 4);
            c.DrawCircle(467, 782, 326, line);
            c.DrawLine(35, 782, 210, 782, line);
            c.DrawLine(725, 782, 925, 782, line);
        }
        using var outline = SKPath.ParseSvgPathData(KnightPaths["outline"]);
        using var black = Fill(SKColors.Black);
        using var edge = Stroke(SKColor.Parse("#cf00ff"), width);
        c.DrawPath(outline, glow);
        c.DrawPath(outline, black);
        c.DrawPath(outline, edge);
        foreach (var (part, color) in new[] { ("shade", "#6a159c"), ("light", "#cf00ff"), ("glow", "#ff1fd0"), ("eye", "#e81cff"), ("spark", "#ffc4ff") })
        {
            using var path = SKPath.ParseSvgPathData(KnightPaths[part]);
            using var paint = Fill(SKColor.Parse(color));
            if (part == "glow") paint.MaskFilter = SKMaskFilter.CreateBlur(SKBlurStyle.Normal, 9);
            c.DrawPath(path, paint);
        }
        c.Restore();
    }

    /// <summary>Rote Uhr der Folie „Trainingszeit": Rahmen mit breitem Balken oben, Ziffern aus sieben Segmenten.</summary>
    private static void Clock(SKCanvas c, SKRect r, OgYearStat time)
    {
        var red = YearColor("red");
        using var frame = Stroke(red, 8);
        c.DrawRect(SKRect.Inflate(r, -4, -4), frame);
        using var bar = Fill(red);
        c.DrawRect(r.Left, r.Top, r.Width, 22, bar);

        const float labelSize = 54;
        var label = r.Bottom - 30;
        YearText(c, time.Label, r.MidX, label, labelSize, r.Width - 60, 40, YearBold.Value, YearColor("cream"), SKTextAlign.Center);
        float top = r.Top + 44, height = label - labelSize * 0.72f - 22 - top;
        var digits = time.Value.Length;
        var width = Math.Min(height * 0.62f, (r.Width - 90) / (digits * 1.18f));
        var x = r.MidX - (digits * 1.18f - 0.18f) * width / 2 - height * 0.035f;
        foreach (var ch in time.Value) { Digit(c, x, top, width, height, ch); x += width * 1.18f; }
    }

    private static readonly Dictionary<char, string> YearSegments = new()
    {
        ['0'] = "abcdef", ['1'] = "bc", ['2'] = "abged", ['3'] = "abgcd", ['4'] = "fgbc", ['5'] = "afgcd", ['6'] = "afgecd", ['7'] = "abc", ['8'] = "abcdefg", ['9'] = "abcdfg",
    };

    /// <summary>Ziffer wie `digit` in slides.ts: leicht geneigt, dunkle Segmente bleiben sichtbar.</summary>
    private static void Digit(SKCanvas c, float x, float y, float w, float h, char ch)
    {
        float t = w * 0.2f, g = 3, m = h / 2;
        SKPoint[] Flat(float yy) => [new(t * 0.55f + g, yy), new(t + g, yy - t / 2), new(w - t - g, yy - t / 2), new(w - t * 0.55f - g, yy), new(w - t - g, yy + t / 2), new(t + g, yy + t / 2)];
        SKPoint[] Tall(float xx, float a, float b) => [new(xx, a + g), new(xx + t / 2, a + t / 2 + g), new(xx + t / 2, b - t / 2 - g), new(xx, b - g), new(xx - t / 2, b - t / 2 - g), new(xx - t / 2, a + t / 2 + g)];
        var on = YearSegments.GetValueOrDefault(ch, string.Empty);
        foreach (var (key, points) in new (char, SKPoint[])[]
                 {
                     ('a', Flat(t / 2)), ('g', Flat(m)), ('d', Flat(h - t / 2)), ('f', Tall(t / 2, t / 2, m)), ('b', Tall(w - t / 2, t / 2, m)),
                     ('e', Tall(t / 2, m, h - t / 2)), ('c', Tall(w - t / 2, m, h - t / 2)),
                 })
        {
            using var path = Polygon(points.Select(p => new SKPoint(x + p.X + (h - p.Y) * 0.07f, y + p.Y)).ToArray());
            using var paint = Fill(YearColor(on.Contains(key) ? "red" : "trackRed"));
            c.DrawPath(path, paint);
        }
    }

    /// <summary>Kacheln neben der Uhr untereinander (Zahl und Wort in einer Zeile, bei viel Höhe zweizeilig), ohne Uhr nebeneinander.</summary>
    private static void StatTiles(SKCanvas c, SKRect area, IReadOnlyList<OgYearStat> stats, bool sideBySide)
    {
        string[] colors = ["green", "orange", "blue"];
        var n = stats.Count;
        float w = sideBySide ? (area.Width - YearGap * (n - 1)) / n : area.Width, h = sideBySide ? area.Height : (area.Height - YearGap * (n - 1)) / n;
        for (var i = 0; i < n; i++)
        {
            var r = SKRect.Create(area.Left + (sideBySide ? i * (w + YearGap) : 0), area.Top + (sideBySide ? 0 : i * (h + YearGap)), w, h);
            using (var frame = Stroke(YearColor("line"), 3)) c.DrawRect(SKRect.Inflate(r, -1.5f, -1.5f), frame);
            var color = YearColor(colors[i % colors.Length]);
            float left = r.Left + 26, room = r.Width - 52;
            if (h >= 170)
            {
                var size = Math.Min(h * 0.52f, 190);
                var y = r.MidY + size * 0.36f - 28;
                YearText(c, stats[i].Value, r.MidX, y, size, room, 70, YearBold.Value, color, SKTextAlign.Center);
                YearText(c, stats[i].Label, r.MidX, y + 60, 54, room, 40, YearSemi.Value, YearColor("cream"), SKTextAlign.Center);
            }
            else
            {
                var size = Math.Min(h * 0.86f, 100);
                var y = r.MidY + size * 0.35f;
                var used = YearText(c, stats[i].Value, left, y, size, room * 0.5f, 56, YearBold.Value, color);
                YearText(c, stats[i].Label, left + used + 20, y, 52, room - used - 20, 40, YearSemi.Value, YearColor("cream"));
            }
        }
    }

    private static void WinStrip(SKCanvas c, SKRect r, string name, int? rating)
    {
        using (var frame = Stroke(YearColor("line"), 3)) c.DrawRect(SKRect.Inflate(r, -1.5f, -1.5f), frame);
        using (var bar = Fill(YearColor("orange"))) c.DrawRect(r.Left, r.Top, 14, r.Height, bar);
        if (r.Height > 200)
        {
            // Einziger Inhalt: groß und mittig statt einer Zeile in einer leeren Fläche.
            YearText(c, "Best win", r.MidX, r.Top + 92, 64, r.Width - 80, 40, YearBold.Value, YearColor("orange"), SKTextAlign.Center);
            YearText(c, name, r.MidX, r.Top + (rating is null ? 250 : 196), 96, r.Width - 80, 48, YearSemi.Value, YearColor("cream"), SKTextAlign.Center);
            if (rating is { } big) YearText(c, big.ToString(CultureInfo.InvariantCulture), r.MidX, r.Top + 358, 170, r.Width - 80, 60, YearBold.Value, YearColor("green"), SKTextAlign.Center);
            return;
        }
        float left = r.Left + 40, right = r.Right - 26, y = r.MidY + 21;
        if (rating is { } elo)
            right -= YearText(c, elo.ToString(CultureInfo.InvariantCulture), right, r.MidY + 33, 92, 260, 60, YearBold.Value, YearColor("green"), SKTextAlign.Right) + 28;
        left += YearText(c, "Best win", left, y, 46, 260, 40, YearBold.Value, YearColor("orange")) + 28;
        YearText(c, name, left, y, 62, right - left, 42, YearSemi.Value, YearColor("cream"));
    }

    /// <summary>Geschlossenes Vieleck durch die Punkte.</summary>
    private static SKPath Polygon(params SKPoint[] points)
    {
        using var builder = new SKPathBuilder();
        builder.AddPoly(points, close: true);
        return builder.Detach();
    }

    private static SKPaint Fill(SKColor color) => new() { Color = color, Style = SKPaintStyle.Fill, IsAntialias = true };
    private static SKPaint Stroke(SKColor color, float width) => new() { Color = color, Style = SKPaintStyle.Stroke, StrokeWidth = width, IsAntialias = true };

    private static bool HasGlyphs(SKTypeface face, string text)
    {
        using var font = new SKFont(face);
        return font.ContainsGlyphs(text);
    }

    /// <summary>Fehlt der Schrift ein Zeichen (Barlow kennt z. B. kein Kyrillisch), nimmt der ganze Text DejaVu statt leerer Kästchen.</summary>
    private static TextPen Paint(float size, SKTypeface? face, SKColor color, string text) => new()
    {
        Color = color, IsAntialias = true, TextSize = size,
        Typeface = (face is not null && HasGlyphs(face, text) ? face : FontBold.Value) ?? SKTypeface.Default,
    };

    /// <summary>Text in einer Zeile: schrumpft bis <paramref name="min"/>, danach „…". Liefert die gezeichnete Breite.</summary>
    private static float YearText(SKCanvas c, string text, float x, float y, float size, float max, float min, SKTypeface? face, SKColor color, SKTextAlign align = SKTextAlign.Left)
    {
        using var paint = Paint(size, face, color, text);
        while (paint.MeasureText(text) > max && paint.TextSize > min) paint.TextSize -= 1;
        if (paint.MeasureText(text) > max)
        {
            var chars = StringInfo.ParseCombiningCharacters(text);
            var n = chars.Length;
            while (n > 1 && paint.MeasureText(text[..chars[n - 1]].TrimEnd() + "…") > max) n--;
            text = text[..(n > 1 ? chars[n - 1] : text.Length)].TrimEnd() + "…";
        }
        paint.TextAlign = align;
        paint.Draw(c, text, x, y);
        return paint.MeasureText(text);
    }
}
