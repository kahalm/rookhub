using System.Globalization;
using System.Text.RegularExpressions;

namespace RookHub.Api.Services.Games;

/// <summary>
/// Bedenkzeit einer Partie am Brett, soweit man damit RECHNEN kann: Grundzeit, Zeitzugabe nach N Zügen und Inkrement je Zug.
/// Gelesen aus dem Freitext von chess-results („90min/40 Züge + 30min + 30s/Zug“) oder der PGN-Schreibweise
/// (<c>5400+30</c>, <c>40/5400+30:1800+30</c>). Was nicht eindeutig ist (drei Phasen, unbekannte Zahlen, zwei verschiedene
/// Inkremente), ergibt <c>null</c> — geraten wird nicht.
/// </summary>
internal sealed partial record BoardTimeControl(int BaseSeconds, int BonusAfterMove, int BonusSeconds, int IncrementSeconds)
{
    /// <summary>Grundzeit + 60 Züge Inkrement über 60 Minuten = klassisch (FIDE; wie <c>TournamentSpeedClassifier</c>).</summary>
    public bool IsClassical => BaseSeconds + 60 * IncrementSeconds > 3600;

    /// <summary>PGN-Schreibweise, Grundzeit in SEKUNDEN (<c>180+2</c> = 3 Minuten).</summary>
    public static BoardTimeControl? ParsePgn(string? text)
    {
        var m = PgnRe().Match(text?.Trim() ?? string.Empty);
        if (!m.Success) return null;
        int G(string n) => m.Groups[n].Success ? int.Parse(m.Groups[n].Value, CultureInfo.InvariantCulture) : 0;
        var tc = new BoardTimeControl(G("base"), G("moves"), G("bonus"), G("inc"));
        if (m.Groups["inc2"].Success && G("inc2") != tc.IncrementSeconds) return null;
        if ((tc.BonusAfterMove > 0) != (tc.BonusSeconds > 0)) return null;
        return Checked(tc);
    }

    /// <summary>Freitext von chess-results; die Kurzform „90+30“ meint dort MINUTEN + Sekunden.</summary>
    public static BoardTimeControl? ParseText(string? text)
    {
        if (string.IsNullOrWhiteSpace(text)) return null;
        if (ShortRe().Match(text) is { Success: true } s)
            return Checked(new(Number(s) * 60, 0, 0, int.Parse(s.Groups[2].Value, CultureInfo.InvariantCulture)));
        var rest = OrdinalRe().Replace(text.Replace("''", "\""), " ");
        var increments = new List<int>();
        rest = SecondsRe().Replace(rest, m => { increments.Add(Number(m)); return " "; });
        var phases = new List<(int At, int Seconds)>();
        rest = MinutesRe().Replace(rest, m => { phases.Add((m.Index, Number(m) * 60)); return new string(' ', m.Length); });
        rest = HoursRe().Replace(rest, m => { phases.Add((m.Index, Number(m) * 3600)); return new string(' ', m.Length); });
        var moves = new List<int>();
        rest = MovesRe().Replace(rest, m => { moves.Add(Number(m)); return " "; });
        if (rest.Any(char.IsDigit) || increments.Distinct().Count() > 1 || moves.Distinct().Count() > 1) return null;
        phases.Sort();
        var inc = increments.FirstOrDefault();
        return (phases.Count, moves.Count) switch
        {
            (1, 0) => Checked(new(phases[0].Seconds, 0, 0, inc)),
            (2, > 0) => Checked(new(phases[0].Seconds, moves[0], phases[1].Seconds, inc)),
            _ => null,
        };
    }

    private static int Number(Match m) => int.Parse(m.Groups[1].Value, CultureInfo.InvariantCulture);

    private static BoardTimeControl? Checked(BoardTimeControl tc) =>
        tc.BaseSeconds is >= 30 and <= 4 * 3600 && tc.BonusSeconds <= 2 * 3600 && tc.IncrementSeconds <= 120
            && tc.BonusAfterMove is 0 or (>= 20 and <= 60) ? tc : null;

    [GeneratedRegex(@"^(?:(?<moves>\d{1,2})/)?(?<base>\d{1,5})(?:\s*\+\s*(?<inc>\d{1,3}))?(?::(?<bonus>\d{3,5})(?:\+(?<inc2>\d{1,3}))?)?$")]
    private static partial Regex PgnRe();

    [GeneratedRegex(@"^\s*(\d{1,3})\s*\+\s*(\d{1,3})\s*$")]
    private static partial Regex ShortRe();

    /// <summary>„ab 1. Zug“, „from move 1“, „1st move“ — keine Zeitangabe.</summary>
    [GeneratedRegex(@"\b1\s*(?:\.|st)?\s*(?:zug|move)\b|\b(?:zug|move)\s*1\b", RegexOptions.IgnoreCase)]
    private static partial Regex OrdinalRe();

    [GeneratedRegex(@"(\d{1,3})\s*(?:sekunden|sekunde|seconds|second|sek|sec|s\b|""|″)", RegexOptions.IgnoreCase)]
    private static partial Regex SecondsRe();

    [GeneratedRegex(@"(\d{1,3})\s*(?:minuten|minutes|minute|min|'|′)", RegexOptions.IgnoreCase)]
    private static partial Regex MinutesRe();

    [GeneratedRegex(@"(\d)\s*(?:stunden|stunde|std|hours|hour|h\b)", RegexOptions.IgnoreCase)]
    private static partial Regex HoursRe();

    [GeneratedRegex(@"(\d{2})\s*(?:zügen|züge|zuege|moves|z\b|m\b)", RegexOptions.IgnoreCase)]
    private static partial Regex MovesRe();
}
