using System.Text;
using System.Text.RegularExpressions;

namespace RookHub.Api.Services.Ebooks;

/// <summary>
/// Zugrecht eines Scan-Diagramms aus der Bildunterschrift (0.823.0): viele Bücher schreiben „White to move“ / „Black to
/// move“ (auch „Weiß am Zug“, „Juegan las blancas“, „Les Noirs jouent“, „Ход белых“ …) als Zeile unter das Brett statt eines Dreiecks daneben (Pongó „Tactical Targets“).
/// Die OCR-Textebene zerreißt solche Wörter gern („B l ack to move“), deshalb wird je Zeile ohne Leerzeichen gesucht.
/// Unterschrift DARUNTER geht vor: die Zeile knapp über einem Brett ist meist die Unterschrift des Bretts darüber.
/// </summary>
public static class ScanCaptionSide
{
    /// <summary>Wortlaut je Sprache, kleingeschrieben, ohne Akzente und Leerzeichen (<see cref="Fold"/>); <c>w</c>/<c>b</c> = Seite.</summary>
    private static readonly Regex Caption = new(string.Join('|',
        "(?:(?<w>wh[il1]te)|(?<b>b[l1]ack))to(?:move|play)",                                             // en
        "(?:(?<w>wei(?:ß|ss))|(?<b>schwarz))(?:amzug|zieht)",                                            // de
        "(?:juegan|mueven)(?:las)?(?:(?<w>blancas)|(?<b>negras))|(?:(?<w>blancas)|(?<b>negras))(?:juegan|mueven)",   // es
        "(?:(?<w>blancs)|(?<b>noirs))jouent|traitaux(?:(?<w>blancs)|(?<b>noirs))",                       // fr
        "(?:(?<w>bianco)|(?<b>nero))muove|muoveil(?:(?<w>bianco)|(?<b>nero))",                           // it
        "jogam(?:as)?(?:(?<w>brancas)|(?<b>pretas|negras))|(?:(?<w>brancas)|(?<b>pretas|negras))jogam",  // pt
        "(?:(?<w>wit)|(?<b>zwart))aanzet",                                                               // nl
        "(?:ruch|posuniecie)(?:(?<w>bialych)|(?<b>czarnych))|(?:(?<w>biale)|(?<b>czarne))zaczynaja|zaczynaja(?:(?<w>biale)|(?<b>czarne))",   // pl
        "(?:(?<w>bily)|(?<b>cerny))natahu|natahu(?:je)?(?:(?<w>bily)|(?<b>cerny))",                      // cs
        "ход(?:за)?(?:(?<w>белы[хм]и?)|(?<b>черны[хм]и?))|(?:(?<w>белые)|(?<b>черные))начинают|начинают(?:(?<w>белые)|(?<b>черные))"),   // ru
        RegexOptions.Compiled);

    private static char SideOf(Match m) => m.Groups["w"].Success ? 'w' : 'b';

    /// <summary>Seite aus einem kurzen Absatz (EPUB); <c>null</c>, wenn keine (oder keine eindeutige) Zugrecht-Angabe darin steht.</summary>
    public static char? SideOf(string text)
    {
        var (folded, _) = Join(text.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        return Readings(folded).Select(m => (char?)SideOf(m)).FirstOrDefault();
    }

    /// <summary>Steht zwischen zwei Satzteilen; keine Angabe reicht darüber hinweg.</summary>
    private const char Break = '|';

    /// <summary>Wörter gefaltet aneinander, dazu je Zeichen das Wort, aus dem es stammt. Satzzeichen bleiben als
    /// <see cref="Break"/> stehen — sonst liest sich „Ganan las blancas. Juegan las negras“ als „blancas juegan“.</summary>
    private static (string Text, List<int> Owner) Join(IReadOnlyList<string> words)
    {
        var text = new StringBuilder();
        var owner = new List<int>();
        for (var k = 0; k < words.Count; k++)
            foreach (var ch in words[k].ToLowerInvariant())
            {
                var letter = ch is '.' or ',' or ';' or ':' or '!' or '?' or '…' or '–' or '—' || words[k] == "-" ? Break : Fold(ch);
                if (letter != '\0') { text.Append(letter); owner.Add(k); }
            }
        return (text.ToString(), owner);
    }

    /// <summary>Angaben im gefalteten Text. Überlappen sich zwei widersprüchliche Lesungen („blancas juegan negras“ — die Sprachen
    /// kennen beide Wortstellungen), gilt keine davon.</summary>
    private static List<Match> Readings(string folded)
    {
        var result = new List<Match>();
        int end = 0; var clash = false;   // Ende der laufenden Gruppe überlappender Lesungen
        for (var m = Caption.Match(folded); m.Success; m = Caption.Match(folded, m.Index + 1))
        {
            if (m.Index >= end) { result.Add(m); clash = false; }
            else if (!clash && SideOf(m) != SideOf(result[^1])) { result.RemoveAt(result.Count - 1); clash = true; }
            end = Math.Max(end, m.Index + m.Length);
        }
        return result;
    }

    /// <summary>Buchstabe ohne Akzent (eigene Tabelle — das Kommandozeilenprogramm läuft ohne ICU); sonst <c>'\0'</c>.</summary>
    private static char Fold(char c) => c switch
    {
        >= 'a' and <= 'z' or 'ß' or '1' or >= 'а' and <= 'я' => c,
        'ё' => 'е',
        'á' or 'à' or 'â' or 'ä' or 'ã' or 'ą' => 'a',
        'é' or 'è' or 'ê' or 'ë' or 'ę' or 'ě' => 'e',
        'í' or 'ì' or 'î' or 'ï' => 'i',
        'ó' or 'ò' or 'ô' or 'ö' or 'õ' => 'o',
        'ú' or 'ù' or 'û' or 'ü' or 'ů' => 'u',
        'ý' => 'y', 'ç' or 'č' or 'ć' => 'c', 'ł' => 'l', 'ñ' or 'ń' => 'n', 'ś' or 'š' => 's',
        _ => '\0',
    };

    /// <summary>Zeilen „X to move“ einer Seite: Seite ('w'/'b'), Mitte waagrecht und senkrecht (Punkte, links oben).</summary>
    public static List<(char Side, double Xc, double Yc)> Captions(IReadOnlyList<PageWord> words)
    {
        var result = new List<(char, double, double)>();
        if (words.Count == 0) return result;
        var lines = new List<List<PageWord>>();
        foreach (var w in words.OrderBy(w => Math.Round(w.Y1)).ThenBy(w => w.X0))
        {
            var last = lines.Count > 0 ? lines[^1] : null;
            if (last != null && Math.Abs(last[^1].Y1 - w.Y1) < (w.Y1 - w.Y0) * 0.6) last.Add(w);
            else lines.Add([w]);
        }
        foreach (var line in lines)
        {
            line.Sort((a, b) => a.X0.CompareTo(b.X0));
            var (text, owner) = Join(line.Select(w => w.Text).ToList());
            foreach (var m in Readings(text))
            {
                var first = line[owner[m.Index]];
                var lastW = line[owner[m.Index + m.Length - 1]];
                var ws = line.Skip(owner[m.Index]).Take(owner[m.Index + m.Length - 1] - owner[m.Index] + 1).ToList();
                result.Add((SideOf(m), (first.X0 + lastW.X1) / 2, (ws.Min(w => w.Y0) + ws.Max(w => w.Y1)) / 2));
            }
        }
        return result;
    }

    /// <summary>Zugrecht für das Brett (x0, y0)–(x1, y1) in Punkten; <c>null</c> ohne passende Unterschrift.</summary>
    public static char? Find(IReadOnlyList<(char Side, double Xc, double Yc)> captions, double x0, double y0, double x1, double y1, double pageWidth, double pageHeight)
    {
        var dx = pageWidth * 0.02;
        var inX = captions.Where(c => c.Xc >= x0 - dx && c.Xc <= x1 + dx).ToList();
        var below = inX.Where(c => c.Yc >= y1 - pageHeight * 0.01 && c.Yc <= y1 + pageHeight * 0.08).OrderBy(c => c.Yc - y1).ToList();
        if (below.Count > 0) return below[0].Side;
        var above = inX.Where(c => c.Yc >= y0 - pageHeight * 0.05 && c.Yc <= y0 + pageHeight * 0.01).OrderBy(c => y0 - c.Yc).ToList();
        return above.Count > 0 ? above[0].Side : null;
    }
}
