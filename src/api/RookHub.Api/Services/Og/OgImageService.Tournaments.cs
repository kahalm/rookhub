using System.Globalization;
using System.Text;
using SkiaSharp;

namespace RookHub.Api.Services.Og;

/// <summary>Eine Angabe der Turnierkarte: Bezeichnung links, Wert daneben.</summary>
public sealed record OgFact(string Label, string Value);

/// <summary>Turnierkarte (<see cref="OgBrand.Tournaments"/>): ohne Brett, Name groß, darunter Termin, Ort und Bedenkzeit.</summary>
public partial class OgImageService
{
    // Turnierseite: Farben ihres Vorschaubilds (public-turnier/og-image.png), dunkelblauer Grund mit orangem Feld.
    private static readonly Palette TournamentPalette = new(SKColor.Parse("#14213f"), SKColor.Parse("#2f406b"), SKColor.Parse("#ffffff"),
        SKColor.Parse("#b9c4de"), SKColor.Parse("#f9a51a"), SKColor.Parse("#1c2c52"), SKColor.Parse("#2f406b"), "Turniere");
    private static readonly SKColor CancelledFill = SKColor.Parse("#b3261e");

    private const float TournamentLeft = 72;
    private const float TournamentWidth = Width - 60 - TournamentLeft;

    private void DrawTournament(SKCanvas canvas, OgCard card, Palette pal)
    {
        using (var bar = new SKPaint { Color = pal.Accent, Style = SKPaintStyle.Fill }) canvas.DrawRect(0, 0, 16, Height, bar);
        var bold = FontBold.Value ?? SKTypeface.Default;

        // Kopf: Art der Seite, dahinter deutlich „Nicht mehr ausgeschrieben".
        using (var kicker = new TextPen { Color = pal.Accent, IsAntialias = true, Typeface = bold, TextSize = 34 })
        {
            var text = card.Kicker ?? string.Empty;
            kicker.Draw(canvas, text, TournamentLeft, 90);
            if (!string.IsNullOrWhiteSpace(card.Badge))
            {
                var x = TournamentLeft + kicker.MeasureText(text) + 28;
                using var pen = new TextPen { Color = SKColors.White, IsAntialias = true, Typeface = bold, TextSize = 34 };
                using var fill = new SKPaint { Color = CancelledFill, Style = SKPaintStyle.Fill, IsAntialias = true };
                canvas.DrawRoundRect(x, 51, pen.MeasureText(card.Badge!) + 44, 54, 27, 27, fill);
                pen.Draw(canvas, card.Badge!, x + 22, 90);
            }
        }

        // Angaben stehen unten fest, der Name nimmt den Platz darüber: so sitzt die Karte bei jeder Namenslänge gleich.
        const float rowHeight = 62;
        var facts = card.Facts.Select(f => (f.Label, Value: Drawable(f.Value, bold))).Where(f => f.Value.Length > 0).Take(3).ToList();
        var firstFact = Height - 104 - (facts.Count - 1) * rowHeight;
        using (var label = new TextPen { Color = pal.Muted, IsAntialias = true, Typeface = FontRegular.Value ?? SKTypeface.Default, TextSize = 32 })
        {
            var column = facts.Count == 0 ? 0 : facts.Max(f => label.MeasureText(f.Label)) + 32;
            for (var i = 0; i < facts.Count; i++)
            {
                var y = firstFact + i * rowHeight;
                label.Draw(canvas, facts[i].Label, TournamentLeft, y);
                using var pen = new TextPen { Color = pal.Ink, IsAntialias = true, Typeface = bold, TextSize = 42 };
                while (pen.MeasureText(facts[i].Value) > TournamentWidth - column && pen.TextSize > 32) pen.TextSize -= 1;
                pen.Draw(canvas, OgText.Visual(Ellipsize(facts[i].Value, pen, TournamentWidth - column)), TournamentLeft + column, y);
            }
        }

        var title = Drawable(card.Title, bold);
        if (title.Length == 0) title = OgMetaService.TournamentFallbackTitle;
        const float titleTop = 118;
        var titleBottom = facts.Count == 0 ? Height - 140 : firstFact - 74;
        using (var pen = new TextPen { Color = pal.Ink, IsAntialias = true, Typeface = bold, TextSize = 72 })
        {
            List<string> lines;
            while (true)
            {
                lines = Wrap(title, pen, TournamentWidth, Math.Max(1, (int)((titleBottom - titleTop) / (pen.TextSize * 1.16f))));
                if (pen.TextSize <= 46 || lines.All(l => pen.MeasureText(l) <= TournamentWidth)) break;
                pen.TextSize -= 2;
            }
            var y = titleTop;
            foreach (var line in lines)
                pen.Draw(canvas, OgText.Visual(Ellipsize(line, pen, TournamentWidth)), TournamentLeft, y += pen.TextSize * 1.16f);
        }

        using var mark = new TextPen { Color = pal.Muted, IsAntialias = true, Typeface = bold, TextSize = 30 };
        var markLeft = TournamentLeft + TournamentWidth - mark.MeasureText(pal.Wordmark);
        mark.Draw(canvas, pal.Wordmark, markLeft, Height - 34);
        DrawPieceAt(canvas, 'R', markLeft - 54, Height - 69, 46);
    }

    /// <summary>Text, den die Schrift auch zeichnen kann: fehlende Zeichen (z. B. Chinesisch, Emoji) entfallen; bleibt zu wenig
    /// übrig, entfällt der ganze Text statt leere Kästchen zu zeigen.</summary>
    internal static string Drawable(string? text, SKTypeface face)
    {
        var shaped = OgText.Shape(text);
        using var font = new SKFont(face);
        if (shaped.Length == 0 || font.ContainsGlyphs(shaped)) return shaped;
        var kept = new StringBuilder();
        for (var e = StringInfo.GetTextElementEnumerator(shaped); e.MoveNext();)
            if (font.ContainsGlyphs(e.GetTextElement())) kept.Append(e.GetTextElement());
        var rest = string.Join(' ', kept.ToString().Split(' ', StringSplitOptions.RemoveEmptyEntries));
        var letters = rest.Count(char.IsLetter);
        return letters == 0 || letters * 2 < shaped.Count(char.IsLetter) ? string.Empty : rest;
    }
}
