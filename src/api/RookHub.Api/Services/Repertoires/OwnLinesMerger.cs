using System.Text.RegularExpressions;
using Chess;
using RookHub.Api.Services.Chessable;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// Fügt eine eigene Linie in die eigene Datei eines Repertoires ein oder entfernt Züge daraus — rein, ohne Datenbank. Schon Hauptlinienanfang einer
/// Linie dieser Farbe (bei einem Kurs: nur der eigenen Datei) → <see cref="Unchanged"/>; verlängert sie eigene Linien → diese werden ersetzt (<see cref="Extended"/>);
/// sonst kommt sie dazu (<see cref="Added"/>). Verglichen werden Zugfolgen, nicht Stellungen: eine Zugumstellung ist eine
/// eigene Linie. Die Texte aller anderen Partien der eigenen Datei bleiben, hochgeladene Dateien werden nur gelesen.
/// </summary>
public static class OwnLinesMerger
{
    public const string Added = "added";
    public const string Extended = "extended";
    public const string Unchanged = "unchanged";

    public const string DefaultChapter = "Eigene Züge";
    public const int MaxChapterLength = 120;
    private const int MaxLineNameLength = 80;

    /// <summary><see cref="ChessableTrainedLineService.MainlineSans"/> verwirft Züge mit angeklebter Nummer („1.e4“, so
    /// exportiert ChessBase); der Trainer liest sie, also fällt die Nummer vorher weg.</summary>
    private static readonly Regex MoveNumber = new(@"\d+\.+", RegexOptions.Compiled);

    /// <param name="Moves">SAN in der Schreibweise des Bretts (<see cref="ChessableTrainedLineService.BoardCanonicalSans"/>),
    /// ab der Grundstellung, mindestens ein Halbzug.</param>
    /// <param name="Course">Das Repertoire ist ein Kurs (<see cref="RepertoireCourse"/>): nur eigene Linien zählen für
    /// <see cref="Unchanged"/>, und nur sie decken beim Entfernen den Rest.</param>
    /// <param name="RepertoireColor">Farbe des Repertoires; <c>null</c> = automatisch.</param>
    public sealed record Request(string RepertoireName, char Color, IReadOnlyList<string> Moves, string? Chapter,
        bool Course = false, char? RepertoireColor = null);

    /// <param name="OwnPgn">Neuer Text der eigenen Datei; <c>null</c> bei <see cref="Unchanged"/>.</param>
    /// <param name="RetiredKeys">Schlüssel ersetzter Linien, die keine andere Linie mehr trägt — längste zuerst. Ihr
    /// Lernstand zieht auf <paramref name="LineKey"/> um.</param>
    /// <param name="KeyInUse">Eine andere Linie trägt <paramref name="LineKey"/> schon (andere Farbe oder Kursdatei): der
    /// Lernstand darunter gehört ihr. Sonst ist er ein Überbleibsel.</param>
    public sealed record Result(string Outcome, string LineKey, string? OwnPgn, IReadOnlyList<string> RetiredKeys, bool KeyInUse = false);

    private sealed record Line(string Raw, bool Own, bool Info, ParsedSection Section, List<string> Sans, bool FromStart)
    {
        public string Chapter => RepertoireChapterColors.Chapter(Section);
    }

    /// <param name="coursePgns">Texte aller übrigen Dateien des Repertoires, ohne Ausgeblendetes.</param>
    /// <param name="ownPgn">Bisheriger Text der eigenen Datei; <c>null</c> = es gibt noch keine.</param>
    /// <param name="chapterColors">Die vom Besitzer festgelegten Kapitelfarben.</param>
    public static Result Merge(Request request, IEnumerable<string> coursePgns, string? ownPgn,
        IReadOnlyDictionary<string, char> chapterColors)
    {
        var moves = request.Moves;
        var color = request.Color;
        var lines = AllLines(coursePgns, ownPgn);
        var Common = CommonPrefixWith(moves);

        var colors = ColorsOf(lines, chapterColors, request.RepertoireColor);
        // Nur die Farbe des Kapitels, wie im Gesamtbaum: sonst hieße es „schon enthalten“, ohne dass der Zug dort erschiene.
        bool OfColor(Line l) => colors.TryGetValue(l.Chapter, out var c) && c == color;
        var containing = lines
            .Where(l => (l.Own || !request.Course) && !l.Info && l.FromStart && l.Sans.Count >= moves.Count && OfColor(l) && Common(l.Sans) == moves.Count)
            .OrderBy(l => l.Sans.Count)
            .FirstOrDefault();
        if (containing != null)
            return new Result(Unchanged, KeyOf(containing.Sans, containing.Section.StartFen), null, []);

        var replaced = lines
            .Where(l => l.Own && !l.Info && l.FromStart && l.Section.ChessableColor == color
                        && l.Sans.Count > 0 && l.Sans.Count < moves.Count && Common(l.Sans) == l.Sans.Count)
            .OrderByDescending(l => l.Sans.Count)
            .ToList();
        var remaining = lines.Where(l => !replaced.Any(r => ReferenceEquals(r, l))).ToList();

        // Der Schlüssel hängt nur an den Zügen: trägt ihn noch eine andere Linie, bleibt ihr Lernstand, wo er ist.
        var retired = replaced
            .Select(l => l.Sans.Count)
            .Distinct()
            .Where(k => !Carried(remaining, Common, k))
            .Select(k => ChessableTrainedLineService.LineKeyFromSans(moves.Take(k)))
            .ToList();

        var chapter = Clean(request.Chapter) ?? Clean(replaced.FirstOrDefault()?.Chapter) ?? DefaultChapter;
        var taken = ColorsOf(remaining, chapterColors, request.RepertoireColor);
        while (taken.TryGetValue(chapter, out var other) && other != color)
            chapter += color == 'w' ? " (Weiß)" : " (Schwarz)";

        var game = Game(request, chapter);
        var games = remaining.Where(l => l.Own).Select(l => l.Raw).Append(game);
        return new Result(replaced.Count > 0 ? Extended : Added,
            KeyOf(ChessableTrainedLineService.MainlineSans(game), null),
            string.Join("\n\n", games) + "\n",
            retired,
            Carried(remaining, Common, moves.Count));
    }

    /// <summary>Trägt eine der Linien genau die ersten <paramref name="plies"/> Halbzüge, also deren Schlüssel? Er hängt nur an
    /// den Zügen, die Farbe zählt nicht.</summary>
    private static bool Carried(List<Line> lines, Func<List<string>, int> common, int plies) =>
        lines.Any(l => l.Sans.Count == plies && common(l.Sans) == plies);

    /// <param name="RemovedLines">Eigene Linien, die den Zug enthalten; 0 = keine, dann ist <paramref name="OwnPgn"/> unverändert.</param>
    /// <param name="OwnPgn">Neuer Text der eigenen Datei, leer = keine Linie mehr.</param>
    /// <param name="RestKey">Schlüssel der verkürzten Linie, wenn eine dazukam und ihn noch keine andere trägt; sonst <c>null</c>.
    /// Dorthin wird der Lernstand der entfernten Linien (<paramref name="RemovedKeys"/>) kopiert.</param>
    public sealed record Removal(int RemovedLines, string OwnPgn, string? RestKey, IReadOnlyList<string> RemovedKeys);

    /// <summary>
    /// Entfernt den letzten Zug von <see cref="Request.Moves"/> und alles dahinter aus allen eigenen Linien der Farbe, die
    /// so beginnen. Ihr gemeinsamer Rest (die Züge davor) bleibt als EINE Linie im Kapitel der ersten (zuerst: in einem der Farbe) — außer er ist leer
    /// oder Anfang einer anderen Linie des Repertoires, bei einem Kurs: einer anderen eigenen.
    /// Alle übrigen Partien bleiben wörtlich.
    /// </summary>
    public static Removal Remove(Request request, IEnumerable<string> coursePgns, string? ownPgn,
        IReadOnlyDictionary<string, char> chapterColors)
    {
        var moves = request.Moves;
        var color = request.Color;
        var lines = AllLines(coursePgns, ownPgn);
        var common = CommonPrefixWith(moves);
        var colors = ColorsOf(lines, chapterColors, request.RepertoireColor);
        bool OfColor(Line l) => colors.TryGetValue(l.Chapter, out var c) && c == color;

        // Wegnehmen auch nach dem Kopf der Linie: der Nutzer kann ihr Kapitel umgefärbt haben.
        var hit = lines.Where(l => l.Own && !l.Info && l.FromStart && (OfColor(l) || l.Section.ChessableColor == color)
                                    && l.Sans.Count >= moves.Count && common(l.Sans) == moves.Count).ToList();
        if (hit.Count == 0) return new Removal(0, ownPgn ?? string.Empty, null, []);

        var rest = moves.Count - 1;
        // Decken kann nur, was im Gesamtbaum denselben Status gibt: Linien der Kapitelfarbe, bei einem Kurs nur eigene.
        var covered = rest == 0
            || lines.Any(l => (l.Own || !request.Course) && !l.Info && l.FromStart && OfColor(l)
                              && !hit.Contains(l, ReferenceEqualityComparer.Instance) && common(l.Sans) >= rest);
        // Der Rest gehört in ein Kapitel der Farbe, wenn eine der Linien in einem steht.
        var keep = hit.FirstOrDefault(OfColor) ?? hit[0];
        var games = new List<string>();
        foreach (var line in lines.Where(l => l.Own))
        {
            if (!hit.Contains(line, ReferenceEqualityComparer.Instance)) games.Add(line.Raw);
            else if (!covered && ReferenceEquals(line, keep))
                games.Add(Game(request with { Moves = [.. moves.Take(rest)] }, Clean(line.Chapter) ?? DefaultChapter));
        }
        var restKey = covered || Carried(lines, common, rest) ? null : ChessableTrainedLineService.LineKeyFromSans(moves.Take(rest));
        return new Removal(hit.Count, games.Count == 0 ? string.Empty : string.Join("\n\n", games) + "\n", restKey,
            hit.Select(l => KeyOf(l.Sans, null)).Distinct().ToList());
    }

    /// <summary>
    /// Nur bloße Zugfolgen, wie <see cref="Merge"/> sie schreibt? Kommentare, Varianten und Zeichen stehen in der eigenen Datei
    /// nie (kein anderer Schreiber fasst sie an); Ersetzen und Entfernen verlören sie. Kopfzeilen sind frei, damit ein Undo auch
    /// nach einer Änderung ihrer Form gilt.
    /// </summary>
    public static bool IsPlain(string pgn) =>
        pgn.Split('\n')
            .Select(line => line.Trim())
            .Where(line => !(line.StartsWith('[') && line.EndsWith(']')))
            .SelectMany(line => MoveNumber.Replace(line, " ").Split(' ', StringSplitOptions.RemoveEmptyEntries))
            .All(token => PgnMoveTree.IsResultToken(token)
                          || (PgnMoveTree.IsMoveToken(token) && token.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '=' or '+' or '#')));

    private static List<Line> AllLines(IEnumerable<string> coursePgns, string? ownPgn) =>
        coursePgns.SelectMany(p => LinesOf(p, own: false)).Concat(LinesOf(ownPgn, own: true)).ToList();

    /// <summary>Länge des gemeinsamen Anfangs einer Linie mit <paramref name="moves"/>; nur an abweichenden Schreibweisen
    /// wird nachgespielt, je (Halbzug, Token) einmal.</summary>
    private static Func<List<string>, int> CommonPrefixWith(IReadOnlyList<string> moves)
    {
        var resolved = new Dictionary<(int Ply, string Token), string?>();
        return sans =>
        {
            var n = Math.Min(sans.Count, moves.Count);
            for (var i = 0; i < n; i++)
            {
                if (ChessableTrainedLineService.CanonicalSan(sans[i]) == moves[i]) continue;
                if (!resolved.TryGetValue((i, sans[i]), out var san))
                    resolved[(i, sans[i])] = san =
                        ChessableTrainedLineService.BoardCanonicalSans(moves.Take(i).Append(sans[i]).ToList())?[^1];
                if (san != moves[i]) return i;
            }
            return n;
        };
    }

    private static IEnumerable<Line> LinesOf(string? pgn, bool own)
    {
        if (string.IsNullOrWhiteSpace(pgn)) yield break;
        var start = RepertoireReach.Key(new ChessBoard().ToFen());
        foreach (var raw in PgnMoveTree.EventHeaderSplit.Split(pgn))
        {
            if (PgnMoveTree.ParseSections(raw) is not [var section, ..]) continue;
            yield return new Line(raw.Trim(), own, RepertoireChapterColors.IsInfo(raw), section,
                ChessableTrainedLineService.MainlineSans(MoveNumber.Replace(raw, " ")),
                section.StartFen == null || RepertoireReach.Key(section.StartFen) == start);
        }
    }

    private static Dictionary<string, char> ColorsOf(IEnumerable<Line> lines, IReadOnlyDictionary<string, char> overrides,
        char? repertoire) =>
        RepertoireChapterColors.Of(lines.Where(l => !l.Info && l.Section.Moves.Count > 0).Select(l => l.Section), overrides, repertoire);

    private static string KeyOf(List<string> sans, string? startFen) =>
        ChessableTrainedLineService.LineKeyFromSans(ChessableTrainedLineService.BoardCanonicalSans(sans, startFen) ?? sans);

    private static string Game(Request request, string chapter)
    {
        var name = PgnWriter.MoveText(request.Moves, result: null);
        if (name.Length > MaxLineNameLength) name = "…" + name[^(MaxLineNameLength - 1)..];
        return PgnWriter.Tag("Event", Clean(request.RepertoireName) ?? "Repertoire")
            + PgnWriter.Tag("White", name)
            + PgnWriter.Tag("Black", chapter)
            + PgnWriter.Tag("Result", "*")
            + PgnWriter.Tag("ChessableColor", request.Color == 'w' ? "white" : "black")
            + "\n" + PgnWriter.MoveText(request.Moves);
    }

    /// <summary>Freitext für eine Kopfzeile: Die Leser verstehen dort weder maskierte Anführungszeichen noch Klammern
    /// (<c>[Event </c> trennte die Partie, <c>[%info</c> machte sie zur Info-Linie). <c>null</c> = nichts übrig.</summary>
    private static string? Clean(string? value)
    {
        if (value == null) return null;
        var text = new string(value.Select(c => c switch
        {
            '"' => '\'',
            '\\' => '/',
            '[' or '{' => '(',
            ']' or '}' => ')',
            _ => char.IsControl(c) ? ' ' : c,
        }).ToArray()).Trim();
        if (text.Length > MaxChapterLength) text = text[..MaxChapterLength].TrimEnd();
        return text.Length == 0 ? null : text;
    }
}
