using System.Text.RegularExpressions;
using RookHub.Api.Models;
using RookHub.Api.Services.Repertoires;

namespace RookHub.Api.Services.Courses;

/// <summary>
/// Wiedererkennen vorhandener Linien, wenn ein ganzer Kurs einer anderen Lernseite erneut kommt (RepCheck, Ziel „Kurs"). Die
/// Rundennummer zählt dort die Lektionen durch — kommt vorne eine dazu oder fehlt ein Kapitel, rückt alles dahinter nach. Sie
/// ist deshalb nur ein Etikett für die Reihenfolge; welche Linie es IST, sagen Lektion und Inhalt:
/// <list type="number">
/// <item>gleiche Kennung (<see cref="PgnImportService.ParsedPuzzle.LessonKey"/>) und gleicher Inhalt,</item>
/// <item>gleicher Inhalt in derselben Lektion (eine Linie davor kam dazu oder fiel weg) bzw. in einer, die nur einmal kommt, weil
/// mehrere Lektionen dieselbe Linie haben (<see cref="AlsoInHeader"/>), bzw. an einer Zeile ohne bekannte Kennung,</item>
/// <item>gleiche Kennung und erkennbar dieselbe Linie (<see cref="SameLineEdited"/>: überarbeitet oder verlängert),</item>
/// <item>ohne Kennung: gleiche Rundennummer, gleicher Titel und erkennbar dieselbe Linie.</item>
/// </list>
/// Alles andere ist eine NEUE Linie; eine vorhandene Zeile wird nie mit einer fremden Linie überschrieben. Zeilen, zu denen
/// nichts kam, bleiben mit ihrem Fortschritt stehen.
/// <para>Die Kennung steht nicht an der Zeile, sondern im gespeicherten Roh-PGN des Kurses (<c>BookSource.SourcePgn</c>) — für
/// jeden schon importierten Kurs ist sie damit da, ohne Schema und ohne Nachlauf. Denselben Weg nimmt der PGN-Export
/// (<see cref="SourceGamesOf"/>): welche Partie zu welcher Zeile gehört, steht nur hier.</para>
/// Reine Funktionen ohne Datenbank.
/// </summary>
public static partial class CourseLineIdentity
{
    /// <param name="Rows">Je Eintrag der gelesenen Linien die vorhandene Zeile, <c>null</c> = neue Linie.</param>
    /// <param name="KeptSource">Partien des bisherigen Roh-PGN, deren Zeile bleibt, obwohl sie im neuen Text fehlt.</param>
    public sealed record Result(BookPuzzle?[] Rows, IReadOnlyList<string> KeptSource);

    /// <summary>Weitere Lektionen, deren gleiche Linie RepCheck beim Zusammenführen weggelassen hat (Kennungen, mit Leerzeichen getrennt).</summary>
    public const string AlsoInHeader = "ChesslyAlsoIn";

    /// <summary>Gelten für diesen Kurs Lektion und Inhalt statt der Rundennummer? Kurse aus <c>course-import</c> und jeder Text mit
    /// Lektionskennungen.</summary>
    public static bool AppliesTo(string fileName, string? pgn)
        => ExternalCourseImportService.IsCourseFileName(fileName)
            || pgn?.Contains("[" + PgnImportService.ChesslyLessonHeader + " ", StringComparison.OrdinalIgnoreCase) == true;

    [GeneratedRegex(@"^[^\S\n]*\[Event\s+""", RegexOptions.Multiline)]
    private static partial Regex GameStart();

    /// <summary>Kennung aus den Kopfzeilen einer Chessly-Partie: Lektion + Variante bzw. laufende Linie der Lektion.</summary>
    public static string? KeyOf(IReadOnlyDictionary<string, string> headers)
    {
        string Value(string name) => headers.TryGetValue(name, out var v) ? v.Trim().ToLowerInvariant() : "";
        var lesson = Value(PgnImportService.ChesslyLessonHeader);
        if (lesson.Length == 0) return null;
        var variation = Value("ChesslyVariationId");
        var line = Value("ChesslyLine");
        return PgnParser.Truncate(lesson + "." + (variation.Length > 0 ? "v" + variation : line.Length > 0 ? line : "1"), 120);
    }

    /// <summary>Die Lektionen aus <see cref="AlsoInHeader"/>, <c>null</c> = keine.</summary>
    public static IReadOnlyList<string>? AlsoIn(IReadOnlyDictionary<string, string> headers)
    {
        if (!headers.TryGetValue(AlsoInHeader, out var v)) return null;
        var ids = v.ToLowerInvariant().Split([' ', ',', '\t'], StringSplitOptions.RemoveEmptyEntries);
        return ids.Length == 0 ? null : ids;
    }

    /// <param name="parsed">Die neu gelesenen Linien; solche mit Chessable-oid bleiben außen vor (eigener Abgleich).</param>
    /// <param name="existing">Vorhandene Zeilen des Kurses.</param>
    /// <param name="storedSource">Bisher gespeichertes Roh-PGN (für die Kennungen der vorhandenen Zeilen).</param>
    /// <param name="sameSource">Neu-Aufbereitung: es ist derselbe Text. Die Kennung genügt dann — liest eine neuere Aufbereitung
    /// dieselbe Partie anders, bleibt es dieselbe Linie.</param>
    public static Result Match(string fileName, IReadOnlyList<PgnImportService.ParsedPuzzle> parsed,
        IEnumerable<BookPuzzle> existing, string? storedSource, bool sameSource = false)
    {
        var free = existing.Where(r => string.IsNullOrEmpty(r.ChessableOid)).OrderBy(r => r.Id).ToList();
        var known = string.IsNullOrEmpty(storedSource) ? [] : Assign(fileName, free, Games(storedSource));
        var keys = new Dictionary<BookPuzzle, PgnImportService.ParsedPuzzle>(ReferenceEqualityComparer.Instance);
        foreach (var g in known) if (g.Line.LessonKey is not null) keys[g.Row] = g.Line;

        var rows = new BookPuzzle?[parsed.Count];
        var taken = new HashSet<BookPuzzle>(ReferenceEqualityComparer.Instance);
        void Pass(Func<PgnImportService.ParsedPuzzle, string?> want, Func<BookPuzzle, string?> have,
            Func<PgnImportService.ParsedPuzzle, BookPuzzle, bool> ok)
        {
            var lookup = free.Where(r => !taken.Contains(r)).Select(r => (Key: have(r), Row: r)).Where(x => x.Key is not null)
                .ToLookup(x => x.Key!, x => x.Row, StringComparer.Ordinal);
            for (var i = 0; i < parsed.Count; i++)
            {
                var p = parsed[i];
                if (rows[i] is not null || !string.IsNullOrEmpty(p.ChessableOid) || want(p) is not { } key) continue;
                if (lookup[key].FirstOrDefault(r => !taken.Contains(r) && ok(p, r)) is not { } row) continue;
                rows[i] = row;
                taken.Add(row);
            }
        }

        string? KeyOfRow(BookPuzzle r) => keys.GetValueOrDefault(r)?.LessonKey;
        Pass(p => p.LessonKey, KeyOfRow, (p, r) => ContentOf(p) == ContentOf(r));
        Pass(ContentOf, ContentOf, (p, r) => p.LessonKey is not null && LessonOf(p.LessonKey) == LessonOf(KeyOfRow(r)));
        Pass(ContentOf, ContentOf, (p, r) => keys.TryGetValue(r, out var g) && LessonsOf(p).Overlaps(LessonsOf(g)));
        Pass(p => ContentOf(p) + "|" + p.Title, r => ContentOf(r) + "|" + r.Title, (p, r) => p.LessonKey is null || KeyOfRow(r) is null);
        Pass(ContentOf, ContentOf, (p, r) => p.LessonKey is null || KeyOfRow(r) is null);
        Pass(p => p.LessonKey, KeyOfRow, (p, r) => sameSource || SameLineEdited(p, r));
        Pass(p => p.Round + "|" + p.Title, r => r.Round + "|" + r.Title,
            (p, r) => (p.LessonKey is null || KeyOfRow(r) is null) && (sameSource || SameLineEdited(p, r)));

        return new Result(rows, sameSource ? [] : known.Where(g => !taken.Contains(g.Row)).Select(g => g.Text).ToList());
    }

    /// <summary>Je Zeile die Partie des Roh-PGN, aus der sie stammt (unverändert); Zeilen ohne Gegenstück fehlen. Braucht ALLE
    /// Zeilen des Kurses: gleiche Nummern lassen sich nur im Ganzen zuordnen.</summary>
    public static Dictionary<BookPuzzle, string> SourceGamesOf(string fileName, IEnumerable<BookPuzzle> rows, string storedSource)
    {
        var result = new Dictionary<BookPuzzle, string>(ReferenceEqualityComparer.Instance);
        foreach (var g in Assign(fileName, rows.OrderBy(r => r.Id).ToList(), PgnParser.SplitGameBlocks(storedSource).Select(g => g.Raw)))
            result[g.Row] = g.Text;
        return result;
    }

    /// <summary>
    /// Linien ZWEIER Kurse einander zuordnen (derselbe Kurs in zwei Konten): Zeilen-Id aus <paramref name="from"/> → Zeilen-Id aus
    /// <paramref name="to"/>. Gleiche Chessable-oid zuerst, dann dieselben Regeln wie beim erneuten Import (<see cref="Match"/>),
    /// zuletzt derselbe Inhalt, wenn er im Ziel nur einmal vorkommt. Die Rundennummer allein ordnet nichts zu: sie verschiebt sich,
    /// sobald einer der beiden Kurse eine Lektion mehr hat. Was übrig bleibt, hat im Ziel keine Entsprechung.
    /// </summary>
    public static Dictionary<int, int> MapRows(string fromFile, IReadOnlyList<BookPuzzle> from, string? fromSource,
        string toFile, IReadOnlyList<BookPuzzle> to, string? toSource)
    {
        var map = new Dictionary<int, int>();
        var byOid = to.Where(r => !string.IsNullOrEmpty(r.ChessableOid)).ToLookup(r => r.ChessableOid!, StringComparer.Ordinal);
        foreach (var r in from)
            if (!string.IsNullOrEmpty(r.ChessableOid) && byOid[r.ChessableOid].Take(2).ToList() is [var only]) map[r.Id] = only.Id;

        var open = from.Where(r => !map.ContainsKey(r.Id)).ToList();
        if (open.Count == 0) return map;
        var known = string.IsNullOrEmpty(fromSource) ? []
            : Assign(fromFile, from.Where(r => string.IsNullOrEmpty(r.ChessableOid)).OrderBy(r => r.Id).ToList(), Games(fromSource))
                .ToDictionary(g => g.Row.Id, g => g.Line);
        var lines = open.Select(r => new PgnImportService.ParsedPuzzle(r.LineId, r.Round, r.Fen, r.Moves, r.StartPly, r.Title, r.Chapter,
            r.Comment, Quiz: r.Quiz, LessonKey: known.GetValueOrDefault(r.Id)?.LessonKey, AlsoIn: known.GetValueOrDefault(r.Id)?.AlsoIn)).ToList();
        var taken = map.Values.ToHashSet();
        var rows = Match(toFile, lines, to.Where(r => !taken.Contains(r.Id)), toSource).Rows;

        var byContent = to.ToLookup(r => ContentOf(r) + "|" + r.StartPly, StringComparer.Ordinal);
        for (var i = 0; i < open.Count; i++)
        {
            if (rows[i] is { } row) map[open[i].Id] = row.Id;
            else if (byContent[ContentOf(open[i]) + "|" + open[i].StartPly].Take(2).ToList() is [var same]) map[open[i].Id] = same.Id;
        }
        return map;
    }

    private sealed record SourceGame(BookPuzzle Row, string Text, PgnImportService.ParsedPuzzle Line);

    /// <summary>Partien des gespeicherten Roh-PGN den Zeilen zuordnen, in der Reihenfolge des Texts.</summary>
    private static List<SourceGame> Assign(string fileName, List<BookPuzzle> rows, IEnumerable<string> texts)
    {
        var games = texts.Select(text => (Text: text, Line: PgnImportService.ParsePgn(fileName, text, keepCommentOnlyAsInfo: true,
            playFromStartPosition: true).Puzzles.FirstOrDefault())).ToList();
        var rowOf = new BookPuzzle?[games.Count];
        var seen = new HashSet<BookPuzzle>(ReferenceEqualityComparer.Instance);
        // Erst genau (Rundennummer und Inhalt), dann der Inhalt allein, zuletzt die Nummer mit gleichem Titel bzw. erkennbar
        // derselben Zugfolge (von Hand geändert).
        void Pass(Func<PgnImportService.ParsedPuzzle, string> want, Func<BookPuzzle, string> have,
            Func<PgnImportService.ParsedPuzzle, BookPuzzle, bool>? ok = null)
        {
            var lookup = rows.Where(r => !seen.Contains(r)).ToLookup(have, StringComparer.Ordinal);
            for (var i = 0; i < games.Count; i++)
            {
                if (rowOf[i] is not null || games[i].Line is not { } line) continue;
                if (lookup[want(line)].FirstOrDefault(r => !seen.Contains(r) && ok?.Invoke(line, r) != false) is not { } row) continue;
                rowOf[i] = row;
                seen.Add(row);
            }
        }
        Pass(p => p.Round + "|" + p.Title + "|" + ContentOf(p), r => r.Round + "|" + r.Title + "|" + ContentOf(r));
        Pass(p => p.Title + "|" + ContentOf(p), r => r.Title + "|" + ContentOf(r));
        Pass(ContentOf, ContentOf);
        Pass(p => p.Round + "|" + p.Title, r => r.Round + "|" + r.Title);
        Pass(p => p.Round, r => r.Round, SameLineEdited);
        return games.Select((g, i) => rowOf[i] is { } row ? new SourceGame(row, g.Text, g.Line!) : null).OfType<SourceGame>().ToList();
    }

    private static IEnumerable<string> Games(string pgn)
    {
        var starts = GameStart().Matches(pgn).Select(m => m.Index).ToList();
        for (var i = 0; i < starts.Count; i++)
            yield return pgn[starts[i]..(i + 1 < starts.Count ? starts[i + 1] : pgn.Length)].Trim();
    }

    private static string? LessonOf(string? key) => key?[..key.IndexOf('.')];

    private static HashSet<string> LessonsOf(PgnImportService.ParsedPuzzle p)
    {
        var ids = new HashSet<string>(p.AlsoIn ?? [], StringComparer.Ordinal);
        if (LessonOf(p.LessonKey) is { } own) ids.Add(own);
        return ids;
    }

    internal static string ContentOf(PgnImportService.ParsedPuzzle p) => ContentOf(p.Fen, p.Moves, p.Quiz, p.Comment);
    private static string ContentOf(BookPuzzle r) => ContentOf(r.Fen, r.Moves, r.Quiz, r.Comment);

    /// <summary>Was eine Linie ausmacht: Stellung, Züge und Frage; bei einer Seite ohne Züge der Text.</summary>
    private static string ContentOf(string fen, string moves, string? quiz, string? comment)
        => fen + "|" + moves + "|" + quiz + "|" + (moves.Length == 0 && string.IsNullOrEmpty(quiz) ? comment : null);

    /// <summary>Erkennbar dieselbe Linie mit geändertem Inhalt: gleiche Ausgangsstellung und gleiche Züge, oder die erste
    /// Hälfte der längeren Zugfolge stimmt überein. Ohne Züge entscheidet der Titel.</summary>
    internal static bool SameLineEdited(PgnImportService.ParsedPuzzle p, BookPuzzle r)
    {
        if (p.Fen != r.Fen) return false;
        if (p.Moves == r.Moves) return p.Moves.Length > 0 || p.Title == r.Title;
        var a = p.Moves.Split(' ', StringSplitOptions.RemoveEmptyEntries);
        var b = r.Moves.Split(' ', StringSplitOptions.RemoveEmptyEntries);
        var common = 0;
        while (common < a.Length && common < b.Length && a[common] == b[common]) common++;
        return common > 0 && common * 2 >= Math.Max(a.Length, b.Length);
    }
}
