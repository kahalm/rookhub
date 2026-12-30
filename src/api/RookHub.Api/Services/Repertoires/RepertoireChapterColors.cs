using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// Trainingsfarbe je Kapitel eines Repertoires — der Spiegel von <c>chapterColorsOf</c> (<c>repertoire-color.util.ts</c>): die
/// Mehrheit der <c>[ChessableColor]</c>-Köpfe eines Kapitels; ohne Kopf oder bei Gleichstand die Seite, die in der Mehrheit seiner
/// Linien den letzten Halbzug zieht; auch dort Gleichstand → die Gegenseite der Wurzel. Darüber steht die Farbe des Repertoires
/// (<see cref="Models.Repertoire.Color"/>), über beidem die eigene Festlegung je Kapitel.
/// Kapitel = <c>[Black]</c>-Kopf. Info-Linien (<see cref="IsInfo"/>) zählt der Trainer nicht mit, das filtert der Aufrufer.
/// </summary>
internal static class RepertoireChapterColors
{
    private static readonly Regex InfoMarker = new(@"\[%info\b", RegexOptions.Compiled | RegexOptions.IgnoreCase);
    private static readonly Regex InfoWhite = new(@"^[ \t]*\[White[ \t]+""Info \| ", RegexOptions.Compiled | RegexOptions.Multiline);

    /// <summary>Erklärung statt Linie? (<c>isInfoLineGame</c> in <c>repertoire-info-line.util.ts</c>, dieselben zwei Merkmale)</summary>
    /// <param name="rawSection">Unveränderter PGN-Text EINES Abschnitts.</param>
    public static bool IsInfo(string rawSection) => InfoMarker.IsMatch(rawSection) || InfoWhite.IsMatch(rawSection);

    public static string Chapter(ParsedSection s) => (s.Black ?? "").Trim();

    /// <summary>Farbe (<c>w</c>/<c>b</c>) je Kapitel aller <paramref name="sections"/>.</summary>
    /// <param name="repertoire">Farbe des Repertoires; <c>null</c> = automatisch.</param>
    public static Dictionary<string, char> Of(IEnumerable<ParsedSection> sections, IReadOnlyDictionary<string, char> overrides,
        char? repertoire = null)
    {
        var tally = new Tally();
        foreach (var s in sections) tally.Add(s);
        return tally.Resolve(overrides, repertoire);
    }

    /// <summary>Die im Trainer selbst festgelegten Kapitelfarben des Nutzers, je Repertoire.</summary>
    public static async Task<Dictionary<int, Dictionary<string, char>>> OwnAsync(AppDbContext db, int userId, CancellationToken ct = default)
    {
        var prefs = await db.RepertoireTrainingPrefs.AsNoTracking()
            .Where(p => p.UserId == userId && p.ChapterColorsJson != null)
            .Select(p => new { p.RepertoireId, p.ChapterColorsJson }).ToListAsync(ct);
        var result = new Dictionary<int, Dictionary<string, char>>();
        foreach (var p in prefs)
        {
            var colors = result[p.RepertoireId] = new Dictionary<string, char>(StringComparer.Ordinal);
            foreach (var (chapter, color) in RepertoireTrainingService.ReadChapterColors(p.ChapterColorsJson) ?? new())
                colors[chapter.Trim()] = color[0];
        }
        return result;
    }

    /// <summary>Spaltenwert <see cref="Models.Repertoire.Color"/> als Farbe; alles andere = automatisch.</summary>
    public static char? Parse(string? color) => color is "w" or "b" ? color[0] : null;

    /// <summary>Die festgelegten Farben unter <paramref name="repertoires"/>; ein Repertoire auf „Automatisch“ fehlt.</summary>
    public static async Task<Dictionary<int, char>> FixedAsync(IQueryable<Repertoire> repertoires, CancellationToken ct = default) =>
        (await repertoires.AsNoTracking().Where(r => r.Color != null).Select(r => new { r.Id, r.Color }).ToListAsync(ct))
        .Where(r => Parse(r.Color) != null).ToDictionary(r => r.Id, r => r.Color![0]);

    /// <summary>Zählt die Merkmale Abschnitt für Abschnitt — für Leser, die ein Repertoire nicht am Stück im Speicher halten.</summary>
    public sealed class Tally
    {
        private readonly Dictionary<string, (int W, int B, int HeaderW, int HeaderB, char Root)> _agg = new(StringComparer.Ordinal);

        public void Add(ParsedSection s)
        {
            var root = FenFields.WhiteToMove(s.StartFen ?? "") ? 'w' : 'b';
            var ch = Chapter(s);
            if (!_agg.TryGetValue(ch, out var a)) a = (0, 0, 0, 0, root);
            if (s.Moves.Count > 0)
            {
                var last = (s.Moves.Count - 1) % 2 == 0 ? root : root == 'w' ? 'b' : 'w';
                if (last == 'w') a.W++; else a.B++;
            }
            if (s.ChessableColor == 'w') a.HeaderW++;
            else if (s.ChessableColor == 'b') a.HeaderB++;
            _agg[ch] = a;
        }

        public Dictionary<string, char> Resolve(IReadOnlyDictionary<string, char> overrides, char? repertoire = null)
        {
            var res = _agg.ToDictionary(x => x.Key, x => repertoire ?? Majority(x.Value.HeaderW, x.Value.HeaderB) ?? Majority(x.Value.W, x.Value.B)
                ?? (x.Value.Root == 'w' ? 'b' : 'w'), StringComparer.Ordinal);
            foreach (var (k, v) in overrides) res[k] = v;
            return res;
        }

        /// <summary>Nur was FESTSTEHT: eigene Festlegung, Farbe des Repertoires oder die Mehrheit der <c>[ChessableColor]</c>-Köpfe. <c>null</c> = das
        /// Kapitel gibt es, seine Farbe wäre aber aus dem letzten Halbzug geraten. Der Trainer braucht eine Seite und rät weiter
        /// (<see cref="Resolve"/>); wer Linien nach Farbe WEGLÄSST, nimmt diese Fassung (Issue #2).</summary>
        public Dictionary<string, char?> Settled(IReadOnlyDictionary<string, char> overrides, char? repertoire = null)
        {
            var res = _agg.ToDictionary(x => x.Key, x => repertoire ?? Majority(x.Value.HeaderW, x.Value.HeaderB), StringComparer.Ordinal);
            foreach (var (k, v) in overrides) res[k] = v;
            return res;
        }

        private static char? Majority(int white, int black) => white > black ? 'w' : black > white ? 'b' : null;
    }
}
