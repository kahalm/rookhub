using System.Globalization;
using System.Text;

namespace RookHub.Api.Services.Og;

/// <summary>
/// Schrift für Vorschaubilder: Skia zeichnet Zeichen für Zeichen von links nach rechts, ohne arabische Buchstaben zu verbinden und
/// ohne Rechts-nach-links-Folge. Turniernamen kommen aber in allen Schriften. <see cref="Shape"/> verbindet arabische Buchstaben
/// (Darstellungsformen, die DejaVu mitbringt), <see cref="Visual"/> ordnet eine fertig umbrochene Zeile zum Zeichnen um.
/// Bewusst einfach (kein voller Bidi-Algorithmus): reicht für Namen und Orte, auch gemischt mit Zahlen und Latein.
/// </summary>
internal static class OgText
{
    // Arabische Buchstaben in der Reihenfolge des Blocks U+FE80 ff.: je Buchstabe allein, am Ende, am Anfang, in der Mitte;
    // Buchstaben, die nach links nicht verbinden, haben nur die ersten beiden Formen, Hamza nur eine.
    private const string FourForms = "ئبتثجحخسشصضطظعغفقكلمنهي";
    private const string BlockOrder = "ءآأؤإئابةتثجحخدذرزسشصضطظعغفقكلمنهوىي";
    private const char Hamza = 'ء', Tatweel = 'ـ', Lam = 'ل';
    private static readonly Dictionary<char, (int First, bool Joins)> Forms = BuildForms();

    private static Dictionary<char, (int, bool)> BuildForms()
    {
        var map = new Dictionary<char, (int, bool)>();
        var code = 0xFE80;
        foreach (var c in BlockOrder)
        {
            var four = FourForms.Contains(c);
            map[c] = (code, four);
            code += c == Hamza ? 1 : four ? 4 : 2;
        }
        // Persisch/Urdu aus dem Block U+FB50 ff.
        map['پ'] = (0xFB56, true);
        map['چ'] = (0xFB7A, true);
        map['ژ'] = (0xFB8A, false);
        map['ک'] = (0xFB8E, true);
        map['گ'] = (0xFB92, true);
        map['ی'] = (0xFBFC, true);
        return map;
    }

    /// <summary>Steuerzeichen und Mehrfach-Leerraum weg, Akzente zusammengesetzt, arabische Buchstaben verbunden (Reihenfolge bleibt logisch).</summary>
    public static string Shape(string? text)
    {
        if (string.IsNullOrWhiteSpace(text)) return string.Empty;
        var clean = new StringBuilder();
        foreach (var rune in text.EnumerateRunes())
        {
            if (Rune.IsWhiteSpace(rune))
            {
                if (clean.Length > 0 && clean[^1] != ' ') clean.Append(' ');
            }
            else if (rune != Rune.ReplacementChar && Rune.GetUnicodeCategory(rune) is not
                     (UnicodeCategory.Control or UnicodeCategory.Format or UnicodeCategory.PrivateUse or UnicodeCategory.OtherNotAssigned))
                clean.Append(rune.ToString());
        }
        var s = clean.ToString().TrimEnd().Normalize(NormalizationForm.FormC);
        if (!s.Any(IsArabic)) return s;

        var letters = s.Where(c => !IsArabicMark(c)).ToArray();   // Vokalzeichen: ohne Positionierung säßen sie daneben
        var sb = new StringBuilder();
        for (var i = 0; i < letters.Length; i++)
        {
            var c = letters[i];
            if (!Forms.TryGetValue(c, out var form)) { sb.Append(c); continue; }
            var before = c != Hamza && i > 0 && JoinsForward(letters[i - 1]);
            if (c == Lam && i + 1 < letters.Length && LamAlef(letters[i + 1]) is var ligature and > 0)
            {
                sb.Append((char)(ligature + (before ? 1 : 0)));
                i++;
                continue;
            }
            var after = form.Joins && i + 1 < letters.Length && JoinsBackward(letters[i + 1]);
            sb.Append((char)(form.First + (after ? before ? 3 : 2 : before ? 1 : 0)));
        }
        return sb.ToString();
    }

    private static bool JoinsForward(char c) => c == Tatweel || (Forms.TryGetValue(c, out var f) && f.Joins);
    private static bool JoinsBackward(char c) => c == Tatweel || (c != Hamza && Forms.ContainsKey(c));
    private static int LamAlef(char next) => next switch { 'آ' => 0xFEF5, 'أ' => 0xFEF7, 'إ' => 0xFEF9, 'ا' => 0xFEFB, _ => 0 };

    private static bool IsArabic(char c) => (int)c is >= 0x0600 and <= 0x06FF;
    private static bool IsArabicMark(char c) => (int)c is >= 0x064B and <= 0x065F or 0x0670 or >= 0x0610 and <= 0x061A;
    private static bool IsArabicDigit(char c) => (int)c is >= 0x0660 and <= 0x0669 or >= 0x06F0 and <= 0x06F9;

    private static bool IsRightToLeft(char c) =>
        !IsArabicDigit(c) && (int)c is >= 0x0590 and <= 0x08FF or >= 0xFB1D and <= 0xFDFF or >= 0xFE70 and <= 0xFEFC;

    /// <summary>Eine Zeile in Zeichenfolge von links nach rechts; Text ohne Hebräisch/Arabisch bleibt unverändert.</summary>
    public static string Visual(string line)
    {
        if (!line.Any(IsRightToLeft)) return line;
        // Je Zeichen: true = rechts nach links, false = links nach rechts, null = neutral (Leerzeichen, Satzzeichen).
        var dir = new bool?[line.Length];
        for (var i = 0; i < line.Length; i++)
            dir[i] = IsRightToLeft(line[i]) ? true : char.IsLetterOrDigit(line[i]) || char.IsSurrogate(line[i]) ? false : null;
        // Eine Zeile mit rechtsläufigem Text liest sich von rechts, wenn ihr erster BUCHSTABE rechtsläufig ist („4. Turnier“ zählt nicht).
        var first = Enumerable.Range(0, line.Length).First(i => char.IsLetter(line[i]) || IsRightToLeft(line[i]));
        var baseRtl = IsRightToLeft(line[first]);
        for (var i = 0; i < dir.Length; i++)
        {
            if (dir[i] is not null) continue;
            var end = i;
            while (end < dir.Length && dir[end] is null) end++;
            var left = i == 0 ? baseRtl : dir[i - 1]!.Value;
            var right = end == dir.Length ? baseRtl : dir[end]!.Value;
            for (var k = i; k < end; k++) dir[k] = left == right ? left : baseRtl;
            i = end - 1;
        }
        var runs = new List<string>();
        for (var i = 0; i < line.Length;)
        {
            var end = i;
            while (end < line.Length && dir[end] == dir[i]) end++;
            var run = line[i..end];
            runs.Add(dir[i]!.Value ? new string(run.Reverse().Select(Mirror).ToArray()) : run);
            i = end;
        }
        if (baseRtl) runs.Reverse();
        return string.Concat(runs);
    }

    private static char Mirror(char c) => c switch
    {
        '(' => ')', ')' => '(', '[' => ']', ']' => '[', '{' => '}', '}' => '{', '<' => '>', '>' => '<', '«' => '»', '»' => '«', _ => c,
    };
}
