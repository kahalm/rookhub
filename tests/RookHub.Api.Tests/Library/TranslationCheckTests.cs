using System.Text.Json;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Services;
using RookHub.Api.Services.Library;

namespace RookHub.Api.Tests.Library;

/// <summary>
/// Die beiden Pruefungen des Uebersetzers, die im Dezember 2026 richtige Uebersetzungen verwarfen (433 dauerhaft offene
/// Kurs-Linien): die Sprachpruefung las deutsche Figurenbuchstaben als Woerter anderer Sprachen („De2" → „de",
/// „Da5" → „da", „Le7" → „le", „Se5" → „se"), und die Zitat-Pruefung kannte an der Vorlage nur typografische
/// Anfuehrungszeichen — ein Zitat ueber mehrere Zugkommentare mit geraden ' oder " galt als Abschneide-Fehler.
/// Beispiele abgewandelt, keine Nutzerdaten.
/// </summary>
public class TranslationCheckTests
{
    private readonly FakeCourseTranslator _llm = new();
    private CommentTranslator Translator() => new(_llm, NullLogger.Instance);

    private static string Answer(params (int Ply, string Text)[] items)
        => JsonSerializer.Serialize(new { items = items.Select(i => new { ply = i.Ply, text = i.Text }) });

    // ── Fix 1: Schachnotation vor der Sprachpruefung entfernen ───────────────────────────────────

    [Fact]
    public void StripNotation_EntferntZuegeAllerSprachenZugnummernUndFigurinen()
    {
        var stripped = PieceLetters.StripNotation("22.De2 Da5 23.Le7 Se5 24...Qxe4+ Nbd7 0-0 O-O-O ♘f3 exd5 e8=D+ Vxe2 Hc3");

        Assert.Equal("", stripped.Trim());
    }

    [Fact]
    public void StripNotation_LaesstProsaStehen()
    {
        var stripped = PieceLetters.StripNotation("Damit droht De2, und Le Monde schrieb: Weiss steht besser.");

        Assert.Contains("Damit droht", stripped);
        Assert.Contains("Le Monde", stripped);
        Assert.DoesNotContain("De2", stripped);
    }

    /// <summary>Viele Zuege, wenig Text: die alte Pruefung las das als tuerkisch.</summary>
    [Fact]
    public void Detect_NotationAlsTuerkisch_DetectProse_Nicht()
    {
        const string text = "Nach 22.De2 Da5 23.De3 Da4 24.De4 Da3 25.Le7 Se5 26.Le6 Se4 steht Weiss besser.";

        Assert.Equal("tr", CommentLanguage.Detect(text));      // der Fehler von vorher
        Assert.Null(CommentLanguage.DetectProse(text));        // zu wenige echte Woerter: nicht pruefen
    }

    [Fact]
    public void DetectProse_DeutschMitVielenZuegen_IstDeutsch()
    {
        const string text = "Nach 22.De2 Da5 23.De3 Da4 24.De4 Da3 25.De5 Da2 26.De6 Da1 ist die Stellung klar: Weiss steht besser, "
                            + "und Schwarz muss sich auf eine lange Verteidigung einstellen.";

        Assert.StartsWith("tr", CommentLanguage.Detect(text));  // vorher verworfen
        Assert.Equal("de", CommentLanguage.DetectProse(text));
    }

    [Fact]
    public async Task CourseLine_DeutscheZugtexte_MitDe2Se5Le7_WerdenAngenommen()
    {
        _llm.Answer = Answer(
            (0, "22.De2 Da5 23.De3 Da4 24.De4 Da3 wurde in der Partie gespielt."),
            (1, "25.Le7 Se5 26.Le6 Se4 27.De5 Da2 und Weiss gewinnt."));

        var result = await Translator().TranslateAsync(
            [(0, "22.Qe2 Qa5 23.Qe3 Qa4 24.Qe4 Qa3 was played in the game."),
             (1, "25.Be7 Ne5 26.Be6 Ne4 27.Qe5 Qa2 and White wins.")],
            "en", "de", TranslationSubject.CourseLine, 1);

        Assert.NotNull(result);
        Assert.Contains("Le7 Se5", result![1]);
    }

    [Fact]
    public async Task CourseLine_EchteFremdspracheMitZuegen_WirdWeiterVerworfen()
    {
        const string english = "After 22.Qe2 Qa5 White is better and the position is very difficult for Black, "
                               + "but this move would not help, because the knight has no squares now.";
        _llm.Answer = Answer((0, english));

        Assert.Null(await Translator().TranslateAsync([(0, english)], "en", "de", TranslationSubject.CourseLine, 1));
    }

    [Fact]
    public async Task Game_DeutscheZugtexte_WerdenAngenommen()
    {
        _llm.Answer = Answer((3, "Nach 22.De2 Da5 23.De3 Da4 24.De4 Da3 25.Le7 Se5 steht Weiss besser."));

        var result = await Translator().TranslateAsync(
            [(3, "After 22.Qe2 Qa5 23.Qe3 Qa4 24.Qe4 Qa3 25.Be7 Ne5 White is better.")],
            "en", "de", TranslationSubject.Game, 1);

        Assert.NotNull(result);
        Assert.Single(result!);
    }

    // ── Fix 2: Zitat ueber mehrere Zugkommentare ─────────────────────────────────────────────────

    [Theory]
    [InlineData("Tal wrote: 'Sacrifice first, think", true)]                   // gerade ', offen
    [InlineData("later.' A fine idea.", true)]                                  // gerade ', schliesst nur
    [InlineData("Tal wrote: \"Sacrifice first, think", true)]                  // gerades ", ungerade Zahl
    [InlineData("He comments, ‘This position was", true)]                     // ‘ ohne ’
    [InlineData("think later” (Tal, Life and Games)", true)]                   // ” ohne “
    [InlineData("Tal wrote: 'Sacrifice first.' Then he did.", false)]          // ausgeglichen
    [InlineData("White doesn't want Black's knight on e5.", false)]             // Apostrophe
    [InlineData("Dvoretsky’s manual and the players' notes.", false)]          // Apostrophe, auch s'
    [InlineData("No quotation here at all.", false)]
    public void SourceHasOpenQuote_ZaehltAuchGeradeZeichen(string text, bool expected)
        => Assert.Equal(expected, CommentTranslator.SourceHasOpenQuote(text));

    [Fact]
    public async Task CourseLine_ZitatUeberZwei_Zugkommentare_WirdAngenommen()
    {
        _llm.Answer = Answer(
            (0, "Kortschnoi meinte: »Schwarz spielt diesen Zug nur"),
            (2, "weil er muss.« Eine feine Idee."));

        var result = await Translator().TranslateAsync(
            [(0, "Kortchnoi said: 'Black plays this move only"), (2, "because he must.' A fine idea.")],
            "en", "de", TranslationSubject.CourseLine, 1);

        Assert.NotNull(result);
        Assert.EndsWith("nur", result![0]);
    }

    [Fact]
    public async Task CourseLine_OffenesZitatOhneZitatInDerVorlage_WirdWeiterVerworfen()
    {
        _llm.Answer = Answer((0, "Weiss will den Springer von Schwarz nicht auf e5 »sehen"));

        Assert.Null(await Translator().TranslateAsync(
            [(0, "White doesn't want Black's knight on e5.")], "en", "de", TranslationSubject.CourseLine, 1));
    }
}
