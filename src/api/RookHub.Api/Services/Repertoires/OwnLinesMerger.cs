using System.Text.RegularExpressions;
using Chess;
using RookHub.Api.Services.Chessable;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// Fügt eine eigene Linie in die eigene Datei eines Repertoires ein oder entfernt Züge daraus — rein, ohne Datenbank. Schon Hauptlinienanfang einer
/// Linie dieser Farbe (bei einem Kurs: nur der eigenen Datei) → <see cref="Unchanged"/>; verlängert sie eigene Linien → diese werden ersetzt (<see cref="Extended"/>);
/// sonst kommt sie dazu (<see cref="Added"/>). Verglichen werden Zugfolgen, nicht Stellungen: eine Zugumstellung ist eine
/// eigene Linie. Die Texte aller anderen Partien der eigenen Datei bleiben, hochgeladene Dateien werden nur gelesen.
///
/// <para>Zeichen und Kommentare (<see cref="OwnLineNotes"/>) gehören zum Zug nach dieser Zugfolge, nicht zu einer einzelnen Partie: alle eigenen
/// Linien der Farbe, die ihn so erreichen, tragen dieselben. Eine neue oder verkürzte Linie übernimmt sie.</para>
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
    /// <param name="Notes">Je Halbzug (ab 0), was an diesen Zug geschrieben wird; ersetzt, was dort steht.</param>
    public sealed record Request(string RepertoireName, char Color, IReadOnlyList<string> Moves, string? Chapter,
        bool Course = false, char? RepertoireColor = null, IReadOnlyDictionary<int, MoveNote>? Notes = null);

    /// <param name="OwnPgn">Neuer Text der eigenen Datei; <c>null</c>, wenn er bleibt: bei <see cref="Unchanged"/> ohne neue Notizen.</param>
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
        bool Ours(Line l) => IsOurs(l, color, OfColor) || IsNote(l, color);
        if (containing != null)
        {
            // Die Züge gibt es schon, die Notizen vielleicht nicht.
            var texts = lines.Where(l => l.Own).Select(l => (l.Raw, New: Ours(l) ? WithNotes(l, Common(l.Sans), request.Notes) : l.Raw)).ToList();
            return new Result(Unchanged, KeyOf(containing.Sans, containing.Section.StartFen),
                texts.Any(t => t.New != t.Raw) ? Join(texts.Select(t => t.New)) : null, []);
        }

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

        var notes = NotesOf(lines.Where(Ours), Common);
        foreach (var (ply, note) in request.Notes ?? NoNotes) notes[ply] = note;
        var game = Game(request, chapter, notes);
        var games = remaining.Where(l => l.Own).Select(l => Ours(l) ? WithNotes(l, Common(l.Sans), request.Notes) : l.Raw).Append(game);
        return new Result(replaced.Count > 0 ? Extended : Added,
            KeyOf(ChessableTrainedLineService.MainlineSans(game), null),
            Join(games),
            retired,
            Carried(remaining, Common, moves.Count));
    }

    /// <summary>So viele der ersten <paramref name="moves"/> stehen am Anfang einer Linie dieses Textes.</summary>
    public static int SharedWith(string? pgn, IReadOnlyList<string> moves)
    {
        var common = CommonPrefixWith(moves);
        return LinesOf(pgn, own: false).Where(l => !l.Info && l.FromStart).Select(l => common(l.Sans)).DefaultIfEmpty(0).Max();
    }

    /// <summary>Trägt eine der Linien genau die ersten <paramref name="plies"/> Halbzüge, also deren Schlüssel? Er hängt nur an
    /// den Zügen, die Farbe zählt nicht. Eine Notiz-Partie ist keine Linie.</summary>
    private static bool Carried(List<Line> lines, Func<List<string>, int> common, int plies) =>
        lines.Any(l => !OwnLineNotes.IsNoteLine(l.Raw) && l.Sans.Count == plies && common(l.Sans) == plies);

    /// <param name="RemovedLines">Eigene Linien, die den Zug enthalten; 0 = keine, dann ist <paramref name="OwnPgn"/> unverändert.</param>
    /// <param name="OwnPgn">Neuer Text der eigenen Datei, leer = keine Linie mehr.</param>
    /// <param name="RestKey">Schlüssel der verkürzten Linie, wenn eine dazukam und ihn noch keine andere trägt; sonst <c>null</c>.
    /// Dorthin wird der Lernstand der entfernten Linien (<paramref name="RemovedKeys"/>) kopiert.</param>
    public sealed record Removal(int RemovedLines, string OwnPgn, string? RestKey, IReadOnlyList<string> RemovedKeys);

    /// <summary>
    /// Entfernt den letzten Zug von <see cref="Request.Moves"/> und alles dahinter aus allen eigenen Linien der Farbe, die
    /// so beginnen. Ihr gemeinsamer Rest (die Züge davor) bleibt als EINE Linie im Kapitel der ersten (zuerst: in einem der Farbe) — außer er ist leer
    /// oder Anfang einer anderen Linie des Repertoires, bei einem Kurs: einer anderen eigenen.
    /// Alle übrigen Partien bleiben wörtlich. Mit <paramref name="whole"/> fällt genau die Linie mit diesen Zügen ganz weg, ohne Rest.
    /// </summary>
    public static Removal Remove(Request request, IEnumerable<string> coursePgns, string? ownPgn,
        IReadOnlyDictionary<string, char> chapterColors, bool whole = false)
    {
        var moves = request.Moves;
        var color = request.Color;
        var lines = AllLines(coursePgns, ownPgn);
        var common = CommonPrefixWith(moves);
        var colors = ColorsOf(lines, chapterColors, request.RepertoireColor);
        bool OfColor(Line l) => colors.TryGetValue(l.Chapter, out var c) && c == color;

        // Wegnehmen auch nach dem Kopf der Linie: der Nutzer kann ihr Kapitel umgefärbt haben.
        var hit = lines.Where(l => IsOurs(l, color, OfColor) && l.Sans.Count >= moves.Count && common(l.Sans) == moves.Count
            && (!whole || l.Sans.Count == moves.Count)).ToList();
        if (hit.Count == 0) return new Removal(0, ownPgn ?? string.Empty, null, []);

        var rest = moves.Count - 1;
        // Decken kann nur, was im Gesamtbaum denselben Status gibt: Linien der Kapitelfarbe, bei einem Kurs nur eigene.
        var covered = whole || rest == 0
            || lines.Any(l => (l.Own || !request.Course) && !l.Info && l.FromStart && OfColor(l)
                              && !hit.Contains(l, ReferenceEqualityComparer.Instance) && common(l.Sans) >= rest);
        // Der Rest gehört in ein Kapitel der Farbe, wenn eine der Linien in einem steht.
        var keep = hit.FirstOrDefault(OfColor) ?? hit[0];
        var games = new List<string>();
        foreach (var line in lines.Where(l => l.Own))
        {
            if (!hit.Contains(line, ReferenceEqualityComparer.Instance)) games.Add(line.Raw);
            else if (!covered && ReferenceEquals(line, keep))
                games.Add(Game(request with { Moves = [.. moves.Take(rest)] }, Clean(line.Chapter) ?? DefaultChapter,
                    NotesOf(hit, sans => Math.Min(common(sans), rest))));
        }
        var restKey = covered || Carried(lines, common, rest) ? null : ChessableTrainedLineService.LineKeyFromSans(moves.Take(rest));
        return new Removal(hit.Count, games.Count == 0 ? string.Empty : Join(games), restKey,
            hit.Select(l => KeyOf(l.Sans, null)).Distinct().ToList());
    }

    /// <summary>
    /// Die Notiz am letzten Zug von <see cref="Request.Moves"/>, gelesen und auf Wunsch (<paramref name="note"/>) gesetzt, in allen eigenen Linien, die
    /// ihn enthalten. <c>null</c> = keine enthält ihn. <c>OwnPgn</c> ist <c>null</c>, wenn sich nichts ändert. <c>Path</c> = beim Lesen die Notizen des
    /// ganzen Wegs, je Halbzug ab 0.
    /// </summary>
    /// <param name="course">Auch Kurszüge: ihre Notiz bekommt eine eigene Partie (<see cref="OwnLineNotes.NoteTag"/>), der Kurs bleibt, wie er ist.</param>
    public static (MoveNote Note, string? OwnPgn, IReadOnlyDictionary<int, MoveNote> Path)? Note(Request request, IEnumerable<string> coursePgns, string? ownPgn,
        IReadOnlyDictionary<string, char> chapterColors, MoveNote? note = null, bool course = false)
    {
        var moves = request.Moves;
        var lines = AllLines(coursePgns, ownPgn);
        var common = CommonPrefixWith(moves);
        var colors = ColorsOf(lines, chapterColors, request.RepertoireColor);
        bool OfColor(Line l) => colors.TryGetValue(l.Chapter, out var c) && c == request.Color;
        var hit = lines.Where(l => (IsOurs(l, request.Color, OfColor) || IsNote(l, request.Color)) && common(l.Sans) == moves.Count)
            .ToHashSet<Line>(ReferenceEqualityComparer.Instance);
        var source = course ? lines.FirstOrDefault(l => !l.Own && l.FromStart && (l.Info || OfColor(l)) && common(l.Sans) == moves.Count) : null;
        if (hit.Count == 0 && source == null) return null;

        var at = moves.Count - 1;
        if (note == null)
        {
            var path = NotesOf(hit, common);
            return (path.GetValueOrDefault(at, MoveNote.Empty), null, path);
        }
        var changes = new Dictionary<int, MoveNote> { [at] = note };
        var games = lines.Where(l => l.Own).Select(l => (l.Raw, New: hit.Contains(l) ? WithNotes(l, moves.Count, changes) : l.Raw)).ToList();
        if (source != null && note != MoveNote.Empty && !hit.Any(l => l.Info))
            games.Add(("", Game(request, Clean(source.Chapter) ?? DefaultChapter, changes, onlyNotes: true)));
        if (games.All(g => g.New == g.Raw)) return (note, null, NoNotes);
        var kept = games.Select(g => g.New).Where(g => !OwnLineNotes.IsNoteLine(g) || OwnLineNotes.Split(g).MoveText.AsSpan().IndexOfAny('{', '$') >= 0).ToList();
        return (note, kept.Count == 0 ? string.Empty : Join(kept), NoNotes);
    }

    private static readonly IReadOnlyDictionary<int, MoveNote> NoNotes = new Dictionary<int, MoveNote>();

    /// <summary>Eigene Linie dieser Farbe, nach ihrem Kapitel oder ihrem Kopf: der Nutzer kann das Kapitel umgefärbt haben.</summary>
    private static bool IsOurs(Line l, char color, Func<Line, bool> ofColor) =>
        l.Own && !l.Info && l.FromStart && (ofColor(l) || l.Section.ChessableColor == color);

    private static bool IsNote(Line l, char color) => l.Own && l.Info && l.FromStart && l.Section.ChessableColor == color && OwnLineNotes.IsNoteLine(l.Raw);

    /// <summary>Was an den ersten <paramref name="common"/> Zügen der Linien steht; je Zug zählt die erste mit einer Notiz.</summary>
    private static Dictionary<int, MoveNote> NotesOf(IEnumerable<Line> lines, Func<List<string>, int> common)
    {
        var found = new Dictionary<int, MoveNote>();
        foreach (var line in lines.Where(HasNotes))
        {
            var shared = common(line.Sans);
            foreach (var (ply, note) in OwnLineNotes.Read(OwnLineNotes.Split(line.Raw).MoveText).Notes)
                if (ply < shared) found.TryAdd(ply, note);
        }
        return found;
    }

    private static bool HasNotes(Line line) => line.Raw.AsSpan().IndexOfAny('{', '$') >= 0;

    /// <summary>Text der Linie mit den Notizen an ihren ersten <paramref name="shared"/> Zügen; ohne Änderung bleibt er wörtlich.</summary>
    private static string WithNotes(Line line, int shared, IReadOnlyDictionary<int, MoveNote>? changes)
    {
        var mine = changes?.Where(c => c.Key < shared).ToList() ?? [];
        if (mine.Count == 0) return line.Raw;
        var (headers, text) = OwnLineNotes.Split(line.Raw);
        var (moves, notes) = OwnLineNotes.Read(text);
        if (mine.All(c => notes.GetValueOrDefault(c.Key, MoveNote.Empty) == c.Value)) return line.Raw;
        foreach (var (ply, note) in mine) notes[ply] = note;
        return (headers + "\n\n" + OwnLineNotes.MoveText(moves, notes)).Trim();
    }

    /// <summary>Notizen an Kurszügen zuletzt: der Index überspringt sie, die Nummern der Linien davor müssen stimmen.</summary>
    private static string Join(IEnumerable<string> games) => string.Join("\n\n", games.OrderBy(OwnLineNotes.IsNoteLine)) + "\n";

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

    private static string Game(Request request, string chapter, IReadOnlyDictionary<int, MoveNote> notes, bool onlyNotes = false)
    {
        var name = PgnWriter.MoveText(request.Moves, result: null);
        if (name.Length > MaxLineNameLength) name = "…" + name[^(MaxLineNameLength - 1)..];
        return PgnWriter.Tag("Event", Clean(request.RepertoireName) ?? "Repertoire")
            + PgnWriter.Tag("White", onlyNotes ? "Info | " + name : name)
            + PgnWriter.Tag("Black", chapter)
            + PgnWriter.Tag("Result", "*")
            + PgnWriter.Tag("ChessableColor", request.Color == 'w' ? "white" : "black")
            + (onlyNotes ? PgnWriter.Tag(OwnLineNotes.NoteTag, "1") : "")
            + "\n" + OwnLineNotes.MoveText(request.Moves, notes);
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
