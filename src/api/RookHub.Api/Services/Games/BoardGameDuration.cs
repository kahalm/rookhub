namespace RookHub.Api.Services.Games;

/// <summary>
/// Dauer einer Partie am Brett aus den notierten RESTZEITEN (<c>[%clk]</c>, vom Partieformular): verbrauchte Zeit je Seite =
/// Grundzeit + Inkremente + Zeitzugabe − letzte notierte Restzeit; die Partiedauer ist die Summe beider Seiten. Brauchbar nur,
/// wenn alles zusammenpasst — sonst <c>null</c> und es gilt <see cref="FlatSeconds"/>:
/// <list type="bullet">
/// <item>Die Bedenkzeit ist bekannt (<see cref="BoardTimeControl"/>).</item>
/// <item>Jede Seite hat mindestens <see cref="MinNotes"/> Uhrzeiten, die letzte höchstens <see cref="MaxOpenMoves"/> Züge vor Schluss.</item>
/// <item>Die verbrauchte Zeit ist nie negativ und nimmt nie ab (je <see cref="ToleranceSeconds"/> Toleranz, notiert werden Minuten).</item>
/// <item>Ob die Zeitzugabe schon auf der Uhr steht, ist am Sprung zu sehen; liegt um die Zeitkontrolle eine Lücke von mehr als
/// <see cref="MaxOpenMoves"/> Zügen, ist es offen.</item>
/// </list>
/// Züge nach der letzten Notiz zählen nicht mit: die Dauer ist dann eher etwas zu kurz als geraten.
/// </summary>
internal static class BoardGameDuration
{
    /// <summary>Pauschale je Partie, wenn die Uhrzeiten nicht reichen: 4 Stunden.</summary>
    public const int FlatSeconds = 4 * 3600;
    public const int MinNotes = 5;
    public const int MaxOpenMoves = 5;
    public const int ToleranceSeconds = 3 * 60;

    /// <param name="clocks">Restzeit je Halbzug ab der Grundstellung (<c>null</c> = nicht notiert).</param>
    public static int? FromClocks(IReadOnlyList<int?> clocks, BoardTimeControl? tc)
    {
        if (tc is null) return null;
        if (Used(Side(clocks, 0), (clocks.Count + 1) / 2, tc) is not { } white) return null;
        if (Used(Side(clocks, 1), clocks.Count / 2, tc) is not { } black) return null;
        // Auf volle Minuten: genauer ist das Formular nicht.
        return (int)Math.Round((white + black) / 60.0, MidpointRounding.AwayFromZero) * 60;
    }

    private static List<(int Move, int Left)> Side(IReadOnlyList<int?> clocks, int parity) =>
        Enumerable.Range(0, clocks.Count).Where(i => i % 2 == parity && clocks[i] != null)
            .Select(i => (i / 2 + 1, clocks[i]!.Value)).ToList();

    private static int? Used(List<(int Move, int Left)> notes, int moves, BoardTimeControl tc)
    {
        if (notes.Count < MinNotes || moves - notes[^1].Move > MaxOpenMoves) return null;
        var bonus = 0;
        var highest = 0;
        var used = 0;
        for (var i = 0; i < notes.Count; i++)
        {
            var (move, left) = notes[i];
            if (tc.BonusSeconds > 0 && bonus == 0 && move >= tc.BonusAfterMove && i > 0)
            {
                var (before, leftBefore) = notes[i - 1];
                if (left - leftBefore - (move - before) * tc.IncrementSeconds >= tc.BonusSeconds / 2) bonus = tc.BonusSeconds;
                else if (before < tc.BonusAfterMove && move - before > MaxOpenMoves) return null;
            }
            used = tc.BaseSeconds + bonus + move * tc.IncrementSeconds - left;
            if (used < -ToleranceSeconds || used < highest - ToleranceSeconds) return null;
            highest = Math.Max(highest, used);
        }
        return Math.Max(used, highest);
    }
}
