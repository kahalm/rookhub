namespace RookHub.Api.Services;

/// <summary>Stand einer Fassung in einer ANDEREN Sprache als der gezeigten (Partie-Zusammenfassung, 1.150.0): die angeforderte
/// Übersetzung bzw. Neufassung in der Sprache des Lesers, solange sie noch nicht fertig ist. <c>Status</c> = <c>requested</c> |
/// <c>running</c> | <c>failed</c>.</summary>
public sealed record SummaryTranslationDto(string Lang, string Status, DateTime? RequestedAt, int? RunningSeconds, string? Error);

/// <summary>
/// Sprachen der Partie-Zusammenfassungen (1.150.0, Patrik 2026-12-12: „ja, in Sprache des Spielers“). Je Partie gibt es eine Zeile
/// je Sprache (<c>ClubGameSummaries</c>/<c>OwnGameSummaries</c>, eindeutig je (Partie, <c>Lang</c>)); Deutsch bleibt die Sprache der
/// automatischen Liga-Zusammenfassungen und aller Zeilen von vor 1.150.0. Erlaubt sind die 25 Oberflächensprachen
/// (<see cref="Courses.CourseTranslationLanguages"/>). Welche Fassung ein Leser sieht, entscheidet <see cref="Pick{T}"/> —
/// für alle Wege (Partieseite, eigene Partie, Teilen-Links) dieselbe Regel. docs/api/partie-zusammenfassung.md, Abschnitt „Sprachen“.
/// </summary>
public static class SummaryLanguages
{
    /// <summary>Sprache der automatischen Zusammenfassungen und aller Bestandszeilen.</summary>
    public const string Default = "de";

    /// <summary>Das Kürzel in Speicherform (klein, ohne Region) — <c>null</c>, wenn es keine der 25 Oberflächensprachen ist.</summary>
    public static string? Normalize(string? lang) => Courses.CourseTranslationLanguages.Normalize(lang);

    /// <summary>Sprache aus <c>?lang=</c> der Watcher-Wege: fehlt sie, Deutsch (Watcher vor 1.150.0); unbekannt → <c>null</c>
    /// (400 — nie still Deutsch, sonst landete eine Übersetzung in der deutschen Fassung).</summary>
    public static string? OfWatcher(string? lang) => string.IsNullOrWhiteSpace(lang) ? Default : Normalize(lang);

    /// <summary>
    /// Welche Zeile der Leser sieht (<c>Main</c>) und welche Fassung in seiner Sprache noch unterwegs ist (<c>Translation</c>).
    /// Reihenfolge für <c>Main</c>: (1) Text in <paramref name="want"/>; (2) Text in einer anderen Sprache — Deutsch zuerst, sonst
    /// die jüngste; (3) die Zeile in <paramref name="want"/> (angefordert, läuft, gescheitert); (4) irgendeine offene, Deutsch
    /// zuerst; (5) irgendeine andere. <c>Translation</c> = die Zeile in <paramref name="want"/>, wenn sie nicht selbst <c>Main</c> ist.
    /// </summary>
    public static (T? Main, T? Translation) Pick<T>(IReadOnlyCollection<T> rows, string want, Func<T, string> lang,
        Func<T, bool> hasText, Func<T, bool> open, Func<T, DateTime?> doneAt) where T : class
    {
        if (rows.Count == 0) return (null, null);
        var wanted = rows.FirstOrDefault(r => lang(r) == want);
        var main = wanted is not null && hasText(wanted) ? wanted
            : rows.Where(hasText).OrderBy(r => lang(r) == Default ? 0 : 1).ThenByDescending(doneAt).FirstOrDefault()
              ?? wanted
              ?? rows.Where(open).OrderBy(r => lang(r) == Default ? 0 : 1).FirstOrDefault()
              ?? rows.OrderBy(r => lang(r) == Default ? 0 : 1).First();
        return (main, wanted is not null && !ReferenceEquals(wanted, main) ? wanted : null);
    }

    /// <summary>
    /// Überschrift des Abschnitts mit der ganzen Partie je Sprache — so schreibt sie der Watcher (instructions-summary.md, Tafel
    /// „Sprachen“; lib/summary_langs.py) und so erkennt sie die Seite (<c>SUMMARY_GAME_HEADINGS</c> in summary-languages.ts).
    /// Handgespiegelt: beide Seiten halten die Tafel mit LITERALEN Werten in einem Test fest.
    /// </summary>
    public static readonly IReadOnlyDictionary<string, string> GameHeadings = new Dictionary<string, string>(StringComparer.Ordinal)
    {
        ["de"] = "Die Partie", ["en"] = "The game", ["hr"] = "Partija", ["es"] = "La partida", ["fr"] = "La partie",
        ["it"] = "La partita", ["pt"] = "A partida", ["nl"] = "De partij", ["sv"] = "Partiet", ["pl"] = "Partia", ["cs"] = "Partie",
        ["ro"] = "Partida", ["hu"] = "A játszma", ["el"] = "Η παρτίδα", ["tr"] = "Oyun", ["ru"] = "Партия", ["uk"] = "Партія",
        ["ar"] = "المباراة", ["fa"] = "بازی", ["hi"] = "खेल", ["id"] = "Partai", ["vi"] = "Ván đấu", ["zh"] = "对局", ["ja"] = "対局",
        ["ko"] = "대국",
    };

    /// <summary>Womit der Absatz mit dem roten Faden je Sprache beginnt (Einzahl, ggf. Mehrzahl) — <see cref="SummaryRedThread"/>
    /// erkennt übersetzte Texte daran. Deutsch und Englisch erkennt er zusätzlich an freieren Wendungen (Bestand).</summary>
    public static readonly IReadOnlyDictionary<string, string[]> RedThreadStarts = new Dictionary<string, string[]>(StringComparer.Ordinal)
    {
        ["de"] = ["Der rote Faden", "Die roten Fäden"], ["en"] = ["The red thread", "The red threads"],
        ["hr"] = ["Crvena nit", "Crvene niti"], ["es"] = ["El hilo conductor", "Los hilos conductores"],
        ["fr"] = ["Le fil rouge", "Les fils rouges"], ["it"] = ["Il filo conduttore", "I fili conduttori"],
        ["pt"] = ["O fio condutor", "Os fios condutores"], ["nl"] = ["De rode draad", "De rode draden"],
        ["sv"] = ["Den röda tråden", "De röda trådarna"], ["pl"] = ["Główny wątek", "Główne wątki"],
        ["cs"] = ["Červená nit", "Červené nitě"], ["ro"] = ["Firul roșu", "Firele roșii"], ["hu"] = ["A vezérfonal", "A vezérfonalak"],
        ["el"] = ["Ο κόκκινος μίτος", "Οι κόκκινοι μίτοι"], ["tr"] = ["Ana tema", "Ana temalar"], ["ru"] = ["Красная нить", "Красные нити"],
        ["uk"] = ["Червона нитка", "Червоні нитки"], ["ar"] = ["الخيط الناظم", "الخيوط الناظمة"], ["fa"] = ["رشته اصلی", "رشته‌های اصلی"],
        ["hi"] = ["मुख्य सूत्र"], ["id"] = ["Benang merah"], ["vi"] = ["Sợi chỉ đỏ", "Những sợi chỉ đỏ"], ["zh"] = ["主线"],
        ["ja"] = ["全体を貫くテーマ"], ["ko"] = ["핵심 흐름"],
    };

    /// <summary>Die Sprachen mit fertigem Text, sortiert (Deutsch zuerst).</summary>
    public static List<string> WithText<T>(IEnumerable<T> rows, Func<T, string> lang, Func<T, bool> hasText) =>
        rows.Where(hasText).Select(lang).Distinct().OrderBy(l => l == Default ? 0 : 1).ThenBy(l => l, StringComparer.Ordinal).ToList();
}
