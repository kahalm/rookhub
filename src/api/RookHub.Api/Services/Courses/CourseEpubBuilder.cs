using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Chess;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Courses;

/// <summary>Aufbau des Kurs-E-Books: <see cref="Alternate"/> = „Wechsel“ (je Aufgabe eine Seite Brett, die nächste Seite
/// die Lösung), <see cref="Lines"/> = Kapitel mit Linien, Kommentaren und eingestreuten Diagrammen.</summary>
public enum CourseEpubMode { Alternate, Lines }

/// <summary>Was im E-Book steckt (für Log und Test).</summary>
public sealed record CourseEpubStats(CourseEpubMode Mode, int Chapters, int Exercises, int Boards, int Documents);

/// <summary>
/// Baut aus den Linien eines Kurses ein EPUB 3 (mit NCX für ältere Lesegeräte) für den Kindle Paperwhite und andere
/// E-Reader. Übertragen aus dem erprobten Python-Werkzeug <c>~/claude/kindle-export</c> (Stand 02.12.2026):
/// <list type="bullet">
/// <item>Popup-Fußnoten gehen am Paperwhite NICHT (er springt in die Datei mit allen Lösungen) — darum der Modus
/// „Wechsel“: jede Seite eine eigene XHTML-Datei, alle linear, keine Links nötig; Brett, umblättern, Lösung.</item>
/// <item>Bretter als PNG (Graustufen, <see cref="CourseEpubBoardImage"/>), nicht als SVG.</item>
/// <item>Das Inhaltsverzeichnis steht hinten im Lesefluss, damit das Buch gleich mit der ersten Aufgabe aufgeht.</item>
/// </list>
/// Quelle sind die gespeicherten Linien (<see cref="BookPuzzle"/>, Lesereihenfolge wie überall: <see cref="ChapterOrder"/>);
/// Varianten stecken dort schon als Text im Zugkommentar (Import mit <c>foldAllVariations</c>).
/// <para>Speicher: die XHTML-Seiten entstehen zuerst (klein), die Brettbilder danach in Blöcken parallel und werden
/// sofort ins ZIP geschrieben — ein Kurs mit 1000 Aufgaben hält nie alle Bilder gleichzeitig.</para>
/// </summary>
public static partial class CourseEpubBuilder
{
    public const int ExercisesPerNavBlock = 50;
    public const int LinesPerDocument = 30;
    /// <summary>Lernlinie: nach so vielen Halbzügen ohne Brett kommt eines.</summary>
    public const int BoardEvery = 10;
    /// <summary>Lernlinie: nach einem so langen Kommentar (Zeichen) kommt ein Brett.</summary>
    public const int LongComment = 200;
    /// <summary>Höchstzahl Bretter im Linienmodus — darüber nur noch Start- und Endbretter, sonst Text.</summary>
    public const int MaxLineBoards = 3000;
    /// <summary>Höchstzahl Aufgaben im Wechsel-Modus (≈ 30 KB je Brett).</summary>
    public const int MaxExercises = 6000;
    private const int RenderBatch = 32;
    private const string InitialPlacement = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR";

    /// <summary>Übungskurs (überwiegend Aufgaben aus einer eigenen Stellung) → Wechsel, sonst Linien —
    /// dieselbe Regel wie im Python-Werkzeug: mindestens 60 % der Linien mit Zügen sind Aufgaben.</summary>
    public static CourseEpubMode DetectMode(IReadOnlyList<BookPuzzle> lines)
    {
        var played = lines.Where(HasMoves).ToList();
        if (played.Count == 0) return CourseEpubMode.Lines;
        var exercises = played.Count(IsExercise);
        return exercises >= 0.6 * played.Count ? CourseEpubMode.Alternate : CourseEpubMode.Lines;
    }

    private static bool HasMoves(BookPuzzle p) => !string.IsNullOrWhiteSpace(p.Moves);

    /// <summary>Aufgabe = Quiz-Linie (keine Info-Linie) aus einer eigenen Stellung, nicht aus der Grundstellung.</summary>
    internal static bool IsExercise(BookPuzzle p) =>
        !p.IsInfoOnly && !string.IsNullOrWhiteSpace(p.Fen) && Placement(p.Fen) != InitialPlacement;

    private static string Placement(string fen) => fen.Trim().Split(' ')[0];

    /// <summary>Schreibt das EPUB nach <paramref name="output"/> (muss nicht suchbar sein, wird aber nicht geschlossen).</summary>
    public static CourseEpubStats Write(Stream output, string identifier, string title, string? bookLanguage, string uiLanguage,
        IReadOnlyList<BookPuzzle> lines, CourseEpubMode mode, CancellationToken ct = default)
    {
        var t = EpubTexts.For(uiLanguage);
        var lang = string.IsNullOrWhiteSpace(bookLanguage) ? t.Lang : bookLanguage.Trim();
        var ctx = new BuildContext(t, lang, title);
        var parsed = lines.Select(l => ParsedLine.From(l)).ToList();
        if (mode == CourseEpubMode.Alternate) BuildAlternate(ctx, parsed);
        else BuildLines(ctx, parsed);
        ct.ThrowIfCancellationRequested();

        var uid = "urn:uuid:" + StableUuid("rookhub-course-epub/" + identifier + "/" + mode);
        var nav = Doc(ctx, t.Contents, $"<nav epub:type=\"toc\" id=\"toc\"><h1>{Esc(t.Contents)}</h1>{NestedOl(ctx.Nav)}</nav>");
        var ncx = Ncx(uid, title, ctx.Nav);
        var images = ctx.Boards.Values.OrderBy(b => b.Index).ToList();
        var opf = Opf(uid, title, lang, ctx.Docs.Select(d => d.Name).ToList(), images.Select(i => i.File).ToList());

        using (var zip = new ZipArchive(output, ZipArchiveMode.Create, leaveOpen: true, Encoding.UTF8))
        {
            // mimetype zuerst und unkomprimiert (EPUB-OCF); danach der Rest.
            AddText(zip, "mimetype", "application/epub+zip", CompressionLevel.NoCompression);
            AddText(zip, "META-INF/container.xml",
                "<?xml version=\"1.0\" encoding=\"UTF-8\"?><container version=\"1.0\" xmlns=\"urn:oasis:names:tc:opendocument:xmlns:container\">" +
                "<rootfiles><rootfile full-path=\"OEBPS/content.opf\" media-type=\"application/oebps-package+xml\"/></rootfiles></container>");
            AddText(zip, "OEBPS/content.opf", opf);
            AddText(zip, "OEBPS/toc.ncx", ncx);
            AddText(zip, "OEBPS/nav.xhtml", nav);
            AddText(zip, "OEBPS/style.css", Css);
            foreach (var d in ctx.Docs) AddText(zip, "OEBPS/" + d.Name, d.Html);
            var degree = Math.Clamp(Environment.ProcessorCount / 2, 1, 4);
            for (var i = 0; i < images.Count; i += RenderBatch)
            {
                ct.ThrowIfCancellationRequested();
                var batch = images.Skip(i).Take(RenderBatch).ToList();
                var pngs = new byte[batch.Count][];
                Parallel.For(0, batch.Count, new ParallelOptions { MaxDegreeOfParallelism = degree, CancellationToken = ct },
                    k => pngs[k] = CourseEpubBoardImage.Render(batch[k].Fen, batch[k].Label, batch[k].SideText, batch[k].Flip));
                for (var k = 0; k < batch.Count; k++)
                {
                    var entry = zip.CreateEntry("OEBPS/" + batch[k].File, CompressionLevel.NoCompression);   // PNG ist schon gepackt
                    using var s = entry.Open();
                    s.Write(pngs[k]);
                }
            }
        }
        return new CourseEpubStats(mode, ctx.ChapterCount, ctx.ExerciseCount, images.Count, ctx.Docs.Count);
    }

    // ------------------------------------------------------------------ Modus „Wechsel“

    private static void BuildAlternate(BuildContext ctx, List<ParsedLine> lines)
    {
        var t = ctx.T;
        if (lines.Count(l => l.IsExercise) > MaxExercises)
            throw new Exceptions.DomainValidationException($"The course has more than {MaxExercises} exercises — too large for one e-book.");
        foreach (var (chapter, group) in Chapters(lines, t))
        {
            ctx.ChapterCount++;
            var head = ctx.AddDoc($"k{ctx.ChapterCount:000}.xhtml", chapter, $"<h1 class=\"chapter\">{Esc(chapter)}</h1>");
            ctx.Nav.Add((1, head, chapter));
            var exercises = new List<(string Doc, string Title)>();
            foreach (var line in group)
            {
                if (!line.IsExercise)
                {
                    var html = new StringBuilder();
                    RenderLine(ctx, line, chapter, html, inlineBoards: true);
                    ctx.AddDoc($"t{ctx.Docs.Count + 1:00000}.xhtml", line.Title ?? chapter, html.ToString());
                    continue;
                }
                var k = ++ctx.ExerciseCount;
                var name = line.Title ?? $"{t.Exercise} {k}";
                var solverIdx = line.SolverIndex;
                var fen = line.FenAt(solverIdx);
                var img = ctx.Board(fen, Trim(name, 22), flip: false);
                var last = solverIdx > 0 && solverIdx <= line.Plies.Count
                    ? $"<p class=\"t\">{Esc(t.LastMove)} {Esc(line.Plies[solverIdx - 1].Number + line.Plies[solverIdx - 1].San)}</p>"
                    : "";
                var boardDoc = ctx.AddDoc($"b{k:00000}.xhtml", name,
                    $"<section class=\"bo\" id=\"b{k}\"><img src=\"{img}\" alt=\"{Esc(name)}: {Esc(fen)}\"/>{last}</section>");
                var sol = new StringBuilder();
                sol.Append($"<div class=\"sol1\"><h2>{Esc(name)} – {Esc(t.Solution)}</h2>");
                var intro = string.Join(" ", Enumerable.Range(-1, solverIdx + 1).Select(line.CommentAt).Where(c => c.Length > 0));
                if (intro.Length > 0) sol.Append($"<p>{Esc(intro)}</p>");
                var moves = MoveText(line, solverIdx, line.Plies.Count, t);
                sol.Append(moves.Length > 0 ? $"<p class=\"mvs\">{moves}</p>" : $"<p><i>{Esc(t.NoSolution)}</i></p>");
                sol.Append("</div>");
                ctx.AddDoc($"l{k:00000}.xhtml", name + " – " + t.Solution, sol.ToString());
                exercises.Add((boardDoc, name));
            }
            if (exercises.Count > ExercisesPerNavBlock)
                for (var j = 0; j < exercises.Count; j += ExercisesPerNavBlock)
                {
                    var blk = exercises.Skip(j).Take(ExercisesPerNavBlock).ToList();
                    ctx.Nav.Add((2, blk[0].Doc, $"{blk[0].Title} – {blk[^1].Title}"));
                }
        }
    }

    // ------------------------------------------------------------------ Modus „Linien“

    private static void BuildLines(BuildContext ctx, List<ParsedLine> lines)
    {
        foreach (var (chapter, group) in Chapters(lines, ctx.T))
        {
            ctx.ChapterCount++;
            var part = 0;
            for (var j = 0; j < group.Count; j += LinesPerDocument)
            {
                part++;
                var html = new StringBuilder();
                if (j == 0) html.Append($"<h2>{Esc(chapter)}</h2>");
                foreach (var line in group.Skip(j).Take(LinesPerDocument))
                {
                    if (line.IsExercise) ctx.ExerciseCount++;
                    RenderLine(ctx, line, chapter, html, inlineBoards: true);
                }
                var doc = ctx.AddDoc($"c{ctx.ChapterCount:000}_{part:000}.xhtml", chapter, html.ToString());
                if (j == 0) ctx.Nav.Add((1, doc, chapter));
            }
        }
    }

    /// <summary>Eine Linie als Text: Titel, Einleitung, Startbrett (wenn nicht Grundstellung), Züge mit Kommentaren; Bretter
    /// nach langen Kommentaren, alle <see cref="BoardEvery"/> Halbzüge und am Ende. Ein Kommentar, der an derselben Stellung
    /// zum selben Zug schon stand (Repertoire-Kurse wiederholen die Anfangszüge in jeder Linie), kommt nur einmal.</summary>
    private static void RenderLine(BuildContext ctx, ParsedLine line, string chapter, StringBuilder html, bool inlineBoards)
    {
        var t = ctx.T;
        var title = line.Title ?? t.Line;
        html.Append($"<h3>{Esc(title)}</h3>");
        var intro = line.CommentAt(-1);
        if (intro.Length > 0) html.Append($"<p class=\"ni\">{Esc(intro)}</p>");
        var flip = !line.LearnerIsWhite;
        if (Placement(line.StartFen) != InitialPlacement)
            AddFigure(ctx, html, line.StartFen, Trim(title, 22), flip, force: true);
        var cur = new StringBuilder();
        var since = 0;
        var first = true;
        void Flush()
        {
            if (cur.Length == 0) return;
            html.Append($"<p class=\"mvs\">{cur.ToString().TrimEnd()}</p>");
            cur.Clear();
        }
        for (var i = 0; i < line.Plies.Count; i++)
        {
            var ply = line.Plies[i];
            var no = ply.White || first ? ply.Number : "";
            cur.Append($"<b>{Esc(no + ply.San)}</b> ");
            first = false;
            since++;
            var c = line.CommentAt(i);
            var longComment = false;
            if (c.Length > 0 && !ctx.SeenComments.Add((ply.FenBefore ?? "", ply.Uci, c))) c = "";
            if (c.Length > 0)
            {
                cur.Append($"<span class=\"cm\">{Esc(c)}</span> ");
                first = true;
                longComment = c.Length >= LongComment;
            }
            if (line.Alts.TryGetValue(i, out var alts) && alts.Count > 0 && ctx.SeenComments.Add((ply.FenBefore ?? "", "alt", "")))
                cur.Append($"<span class=\"alt\">[{Esc(t.Also)} {Esc(string.Join(", ", alts))}]</span> ");
            var last = i == line.Plies.Count - 1;
            if (inlineBoards && ply.FenAfter != null && (longComment || since >= BoardEvery || (last && since >= 3)))
            {
                Flush();
                if (AddFigure(ctx, html, ply.FenAfter, Trim($"{t.After} {ply.Number}{ply.San}", 22), flip, force: last))
                {
                    since = 0;
                    first = true;
                }
            }
        }
        Flush();
    }

    private static bool AddFigure(BuildContext ctx, StringBuilder html, string fen, string label, bool flip, bool force)
    {
        if (ctx.LineBoards >= MaxLineBoards && !(force && ctx.LineBoards < MaxLineBoards * 2)) return false;
        ctx.LineBoards++;
        var img = ctx.Board(fen, label, flip);
        html.Append($"<div class=\"fig\"><img src=\"{img}\" alt=\"{Esc(label)}: {Esc(fen)}\"/></div>");
        return true;
    }

    /// <summary>Zugtext der Halbzüge [from, to) mit Kommentaren und Alternativzügen (für die Lösungsseite).</summary>
    private static string MoveText(ParsedLine line, int from, int to, EpubTexts t)
    {
        var sb = new StringBuilder();
        var first = true;
        for (var i = Math.Max(0, from); i < to && i < line.Plies.Count; i++)
        {
            var ply = line.Plies[i];
            var no = ply.White || first ? ply.Number : "";
            sb.Append($"<b>{Esc(no + ply.San)}</b> ");
            first = false;
            var c = line.CommentAt(i);
            if (c.Length > 0)
            {
                sb.Append($"<span class=\"cm\">{Esc(c)}</span> ");
                first = true;
            }
            if (line.Alts.TryGetValue(i, out var alts) && alts.Count > 0)
                sb.Append($"<span class=\"alt\">[{Esc(t.Also)} {Esc(string.Join(", ", alts))}]</span> ");
        }
        return sb.ToString().TrimEnd();
    }

    /// <summary>Kapitel in der Reihenfolge ihres ersten Auftretens (Linien kommen schon in Lesereihenfolge).</summary>
    private static List<(string Chapter, List<ParsedLine> Lines)> Chapters(List<ParsedLine> lines, EpubTexts t)
    {
        var order = new List<(string, List<ParsedLine>)>();
        var index = new Dictionary<string, List<ParsedLine>>(StringComparer.Ordinal);
        foreach (var l in lines)
        {
            var name = ChapterOrder.NormalizeChapter(l.Chapter) ?? t.NoChapter;
            if (!index.TryGetValue(name, out var list))
            {
                list = [];
                index[name] = list;
                order.Add((name, list));
            }
            list.Add(l);
        }
        return order;
    }

    // ------------------------------------------------------------------ Linie aufbereiten

    internal sealed record Ply(string San, string Uci, string Number, bool White, string? FenBefore, string? FenAfter);

    internal sealed class ParsedLine
    {
        public string? Title { get; private init; }
        public string? Chapter { get; private init; }
        public bool IsExercise { get; private init; }
        public string StartFen { get; private init; } = "";
        public int SolverIndex { get; private set; }
        public bool LearnerIsWhite { get; private set; }
        public List<Ply> Plies { get; } = [];
        public Dictionary<int, string> Comments { get; private init; } = [];
        public Dictionary<int, List<string>> Alts { get; } = [];

        public string CommentAt(int ply) => Comments.TryGetValue(ply, out var c) ? c : "";

        /// <summary>Stellung VOR Halbzug <paramref name="ply"/> (= nach den ersten <paramref name="ply"/> Zügen).</summary>
        public string FenAt(int ply) =>
            ply <= 0 || Plies.Count == 0 ? StartFen
            : ply <= Plies.Count ? Plies[ply - 1].FenAfter ?? StartFen
            : Plies[^1].FenAfter ?? StartFen;

        public static ParsedLine From(BookPuzzle p)
        {
            var fen = string.IsNullOrWhiteSpace(p.Fen) ? PgnParser.StartPositionFen : p.Fen.Trim();
            var comments = ParseComments(p.MoveComments);
            var intro = CleanComment(p.Comment);
            if (!comments.ContainsKey(-1) && intro.Length > 0) comments[-1] = intro;
            var line = new ParsedLine
            {
                Title = string.IsNullOrWhiteSpace(p.Title) ? null : p.Title.Trim(),
                Chapter = p.Chapter,
                IsExercise = IsExercise(p),
                StartFen = fen,
                Comments = comments,
            };
            var altUcis = ParseAlts(p.AltMoves);
            var ucis = (p.Moves ?? "").Split(' ', StringSplitOptions.RemoveEmptyEntries);
            ChessBoard? board = null;
            try { board = ChessBoard.LoadFromFen(fen); } catch { /* illegale Muster-Stellung: Züge als UCI, ohne Bretter */ }
            var white = FenFields.WhiteToMove(fen);
            var parts = fen.Split(' ', StringSplitOptions.RemoveEmptyEntries);
            var moveNo = parts.Length >= 6 && int.TryParse(parts[5], out var n) && n > 0 ? n : 1;
            for (var i = 0; i < ucis.Length; i++)
            {
                var uci = ucis[i];
                string san = uci;
                string? before = board != null ? fen : null, after = null;
                if (board != null)
                {
                    try
                    {
                        var legal = board.Moves(generateSan: true);
                        if (altUcis.TryGetValue(i, out var alts))
                        {
                            var sans = alts.Select(a => Array.Find(legal, m => PgnParser.ToUci(m) == a)?.San).OfType<string>().ToList();
                            if (sans.Count > 0) line.Alts[i] = sans;
                        }
                        var mv = Array.Find(legal, m => PgnParser.ToUci(m) == uci);
                        if (mv is null) board = null;
                        else
                        {
                            san = string.IsNullOrEmpty(mv.San) ? uci : mv.San;
                            board.Move(mv);
                            fen = board.ToFen();
                            after = fen;
                        }
                    }
                    catch { board = null; }
                }
                line.Plies.Add(new Ply(san, uci, white ? $"{moveNo}." : $"{moveNo}...", white, before, after));
                if (!white) moveNo++;
                white = !white;
            }
            // Wie der Löser: StartPly < 0 → ab moves[0] lösen, sonst sind moves[0..StartPly] vorgespielt.
            var solver = p.StartPly < 0 ? 0 : p.StartPly + 1;
            if (solver >= line.Plies.Count) solver = 0;
            line.SolverIndex = solver;
            line.LearnerIsWhite = solver < line.Plies.Count ? line.Plies[solver].White : FenFields.WhiteToMove(line.StartFen);
            return line;
        }
    }

    private static Dictionary<int, string> ParseComments(string? json)
    {
        var map = new Dictionary<int, string>();
        if (string.IsNullOrWhiteSpace(json)) return map;
        try
        {
            foreach (var kv in JsonSerializer.Deserialize<Dictionary<string, string>>(json) ?? [])
            {
                var c = CleanComment(kv.Value);
                if (int.TryParse(kv.Key, out var ply) && c.Length > 0) map[ply] = c;
            }
        }
        catch (JsonException) { /* defekte Kommentare: ohne */ }
        return map;
    }

    private static Dictionary<int, List<string>> ParseAlts(string? json)
    {
        var map = new Dictionary<int, List<string>>();
        if (string.IsNullOrWhiteSpace(json)) return map;
        try
        {
            foreach (var kv in JsonSerializer.Deserialize<Dictionary<string, List<string>>>(json) ?? [])
                if (int.TryParse(kv.Key, out var ply) && kv.Value is { Count: > 0 }) map[ply] = kv.Value;
        }
        catch (JsonException) { }
        return map;
    }

    [GeneratedRegex(@"\[%[^\]]*\]", RegexOptions.NonBacktracking)]
    private static partial Regex AnnotationRegex();
    [GeneratedRegex(@"\s+")]
    private static partial Regex SpaceRegex();

    private static string CleanComment(string? c) =>
        string.IsNullOrWhiteSpace(c) ? "" : SpaceRegex().Replace(AnnotationRegex().Replace(c, " "), " ").Trim();

    private static string Trim(string s, int max) => s.Length <= max ? s : s[..(max - 1)].TrimEnd() + "…";

    // ------------------------------------------------------------------ Bausteine

    private sealed class BuildContext(EpubTexts t, string lang, string title)
    {
        public EpubTexts T { get; } = t;
        public string Lang { get; } = lang;
        public string Title { get; } = title;
        public List<(string Name, string Html)> Docs { get; } = [];
        public List<(int Level, string Href, string Title)> Nav { get; } = [];
        public Dictionary<string, BoardSpec> Boards { get; } = new(StringComparer.Ordinal);
        public HashSet<(string, string, string)> SeenComments { get; } = [];
        public int ChapterCount { get; set; }
        public int ExerciseCount { get; set; }
        public int LineBoards { get; set; }

        public string AddDoc(string name, string docTitle, string body)
        {
            Docs.Add((name, Doc(this, docTitle, body)));
            return name;
        }

        /// <summary>Bild für diese Stellung (gleiche Stellung + Beschriftung = dieselbe Datei) → relativer Pfad.</summary>
        public string Board(string fen, string label, bool flip)
        {
            var key = $"{fen}|{label}|{flip}";
            if (!Boards.TryGetValue(key, out var spec))
            {
                var index = Boards.Count + 1;
                var side = FenFields.WhiteToMove(fen) ? T.WhiteToMove : T.BlackToMove;
                spec = new BoardSpec(index, $"img/d{index:00000}.png", fen, label, side, flip);
                Boards[key] = spec;
            }
            return spec.File;
        }
    }

    private sealed record BoardSpec(int Index, string File, string Fen, string Label, string SideText, bool Flip);

    internal sealed record EpubTexts(string Lang, string WhiteToMove, string BlackToMove, string Solution, string NoSolution,
        string LastMove, string Contents, string NoChapter, string Also, string After, string Line, string Exercise)
    {
        public static EpubTexts For(string? uiLanguage) =>
            (uiLanguage ?? "").StartsWith("de", StringComparison.OrdinalIgnoreCase)
                ? new("de", "Weiß am Zug", "Schwarz am Zug", "Lösung", "keine Lösung vorhanden", "Letzter Zug:", "Inhalt",
                    "Ohne Kapitel", "auch:", "nach", "Linie", "Aufgabe")
                : new("en", "White to move", "Black to move", "Solution", "no solution available", "Last move:", "Contents",
                    "No chapter", "also:", "after", "Line", "Exercise");
    }

    private const string Css = """
        html, body { margin: 0; padding: 0; }
        body { margin: 0 2%; }
        p { margin: 0; text-align: left; }
        h1, h2, h3 { page-break-after: avoid; }
        h1.chapter { text-align: center; margin-top: 30%; }
        h3 { font-size: 1.05em; margin: 1em 0 .4em; }
        p.ni { margin: 0 0 .4em; }
        p.mvs { margin: .3em 0; }
        span.alt { font-size: .85em; }
        div.fig { text-align: center; margin: .8em 0 .4em; page-break-inside: avoid; }
        div.fig img { width: 60%; }
        section.bo { text-align: center; margin: 0; padding: 0; }
        section.bo img { width: 100%; max-height: 86vh; margin: 0; }
        p.t { text-align: center; font-size: .9em; margin: .2em 0 0; }
        div.sol1 { padding: 0 3%; }
        div.sol1 p { margin: 0 0 .4em; }
        """;

    private static string Doc(BuildContext ctx, string title, string body) =>
        "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<!DOCTYPE html>\n" +
        $"<html xmlns=\"http://www.w3.org/1999/xhtml\" xmlns:epub=\"http://www.idpf.org/2007/ops\" xml:lang=\"{Esc(ctx.Lang)}\" lang=\"{Esc(ctx.Lang)}\">" +
        $"<head><meta charset=\"utf-8\"/><title>{Esc(title)}</title><link rel=\"stylesheet\" type=\"text/css\" href=\"style.css\"/></head>" +
        $"<body>{body}</body></html>";

    private static string NestedOl(List<(int Level, string Href, string Title)> items)
    {
        if (items.Count == 0) return "<ol><li><a href=\"nav.xhtml\">-</a></li></ol>";
        var sb = new StringBuilder();
        var depth = 0;
        foreach (var (level, href, title) in items)
        {
            var lvl = Math.Clamp(level, 1, depth + 1);
            if (lvl > depth) { sb.Append("<ol>"); depth = lvl; }
            else
            {
                sb.Append("</li>");
                while (depth > lvl) { sb.Append("</ol></li>"); depth--; }
            }
            sb.Append($"<li><a href=\"{Esc(href)}\">{Esc(title)}</a>");
        }
        sb.Append("</li>");
        while (depth > 1) { sb.Append("</ol></li>"); depth--; }
        sb.Append("</ol>");
        return sb.ToString();
    }

    private static string Ncx(string uid, string title, List<(int Level, string Href, string Title)> items)
    {
        var sb = new StringBuilder();
        sb.Append("<?xml version=\"1.0\" encoding=\"UTF-8\"?><ncx xmlns=\"http://www.daisy.org/z3986/2005/ncx/\" version=\"2005-1\">");
        var depthMax = items.Count == 0 ? 1 : items.Max(i => i.Level);
        sb.Append($"<head><meta name=\"dtb:uid\" content=\"{Esc(uid)}\"/><meta name=\"dtb:depth\" content=\"{depthMax}\"/>" +
                  "<meta name=\"dtb:totalPageCount\" content=\"0\"/><meta name=\"dtb:maxPageNumber\" content=\"0\"/></head>");
        sb.Append($"<docTitle><text>{Esc(title)}</text></docTitle><navMap>");
        var depth = 0;
        var order = 0;
        if (items.Count == 0) items = [(1, "nav.xhtml", title)];
        foreach (var (level, href, text) in items)
        {
            var lvl = Math.Clamp(level, 1, depth + 1);
            while (depth >= lvl) { sb.Append("</navPoint>"); depth--; }
            order++;
            sb.Append($"<navPoint id=\"np{order}\" playOrder=\"{order}\"><navLabel><text>{Esc(text)}</text></navLabel><content src=\"{Esc(href)}\"/>");
            depth = lvl;
        }
        while (depth > 0) { sb.Append("</navPoint>"); depth--; }
        sb.Append("</navMap></ncx>");
        return sb.ToString();
    }

    private static string Opf(string uid, string title, string lang, List<string> docs, List<string> images)
    {
        var sb = new StringBuilder();
        sb.Append($"<?xml version=\"1.0\" encoding=\"utf-8\"?><package xmlns=\"http://www.idpf.org/2007/opf\" version=\"3.0\" unique-identifier=\"uid\" xml:lang=\"{Esc(lang)}\">");
        sb.Append("<metadata xmlns:dc=\"http://purl.org/dc/elements/1.1/\">");
        sb.Append($"<dc:identifier id=\"uid\">{Esc(uid)}</dc:identifier><dc:title>{Esc(title)}</dc:title><dc:creator>RookHub</dc:creator>");
        sb.Append($"<dc:language>{Esc(lang)}</dc:language><meta property=\"dcterms:modified\">{DateTime.UtcNow:yyyy-MM-ddTHH:mm:ssZ}</meta></metadata>");
        sb.Append("<manifest>");
        sb.Append("<item id=\"nav\" href=\"nav.xhtml\" media-type=\"application/xhtml+xml\" properties=\"nav\"/>");
        sb.Append("<item id=\"ncx\" href=\"toc.ncx\" media-type=\"application/x-dtbncx+xml\"/>");
        sb.Append("<item id=\"css\" href=\"style.css\" media-type=\"text/css\"/>");
        for (var i = 0; i < docs.Count; i++) sb.Append($"<item id=\"x{i + 1}\" href=\"{Esc(docs[i])}\" media-type=\"application/xhtml+xml\"/>");
        for (var i = 0; i < images.Count; i++) sb.Append($"<item id=\"i{i + 1}\" href=\"{Esc(images[i])}\" media-type=\"image/png\"/>");
        sb.Append("</manifest><spine toc=\"ncx\">");
        for (var i = 0; i < docs.Count; i++) sb.Append($"<itemref idref=\"x{i + 1}\"/>");
        sb.Append("<itemref idref=\"nav\"/></spine></package>");
        return sb.ToString();
    }

    private static void AddText(ZipArchive zip, string name, string text, CompressionLevel level = CompressionLevel.Optimal)
    {
        var entry = zip.CreateEntry(name, level);
        using var s = entry.Open();
        s.Write(new UTF8Encoding(false).GetBytes(text));
    }

    /// <summary>XML-sicher maskieren; Steuerzeichen (in XML 1.0 verboten) fallen weg.</summary>
    internal static string Esc(string? s)
    {
        if (string.IsNullOrEmpty(s)) return "";
        var sb = new StringBuilder(s.Length + 16);
        foreach (var c in s)
        {
            switch (c)
            {
                case '&': sb.Append("&amp;"); break;
                case '<': sb.Append("&lt;"); break;
                case '>': sb.Append("&gt;"); break;
                case '"': sb.Append("&quot;"); break;
                default:
                    if (c < 0x20 && c != '\t' && c != '\n' && c != '\r') break;
                    if (c is '￾' or '￿') break;
                    sb.Append(c);
                    break;
            }
        }
        return sb.ToString();
    }

    /// <summary>Gleichbleibende UUID (Version 5 über SHA-1) — dasselbe Buch bekommt beim erneuten Laden dieselbe Kennung,
    /// der Kindle ersetzt es dann statt es doppelt abzulegen.</summary>
    private static string StableUuid(string name)
    {
        var hash = SHA1.HashData(Encoding.UTF8.GetBytes(name));
        hash[6] = (byte)((hash[6] & 0x0F) | 0x50);
        hash[8] = (byte)((hash[8] & 0x3F) | 0x80);
        return Convert.ToHexString(hash, 0, 16).ToLowerInvariant().Insert(20, "-").Insert(16, "-").Insert(12, "-").Insert(8, "-");
    }
}
