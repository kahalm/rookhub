using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Chess;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Ebooks;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Courses;
using RookHub.Api.Services.Puzzles;

namespace RookHub.Api.Services.Ebooks;

/// <summary>
/// „Als Kurs anlegen“ (0.785.0): macht aus den erkannten Diagrammen eines Buchs einen PERSÖNLICHEN Kurs des Aufrufers.
/// Jedes Diagramm mit Lösung (aus dem Buch oder von Stockfish, <see cref="EbookDiagram.SolutionSan"/>) wird eine
/// Aufgabe; Diagramme ohne Lösung kommen als Info-Linie mit (nur Stellung + Bildunterschrift), damit der Kurs dem Buch
/// folgt. Der ERSTE Lauf geht über den normalen PGN-Import (<see cref="CourseService.UploadPersonalCourseAsync"/>) —
/// derselbe Kurs, als hätte man das PGN hochgeladen.
/// <para><b>Ein Kurs je Besitzer und E-Book</b> (Wunsch 2026-12-04): der Kurs merkt sich sein E-Book
/// (<see cref="Book.SourceEbookId"/>) und den Hash des PGN (<see cref="Book.SourceContentHash"/>). Ein weiterer Lauf
/// desselben Nutzers legt keinen zweiten Kurs an: gleicher Hash → „Kurs ist aktuell“, nichts wird geschrieben; sonst wird
/// DERSELBE Kurs angeglichen (<see cref="SyncAsync"/>) — Linien, die bleiben, behalten ihre Zeile und damit Fortschritt,
/// Wiederholung und Woodpecker-Daten; Freigaben hängen an der Kurs-Id und bleiben ohnehin. Ein anderer Nutzer bekommt
/// seinen eigenen Kurs.</para>
/// </summary>
public class EbookCourseBuilder
{
    /// <summary>PGN-Header mit der Id des Diagramms (seit 1.100.0): daran erkennt der nächste Lauf eine Linie wieder,
    /// auch wenn ihre Stellung inzwischen korrigiert wurde.</summary>
    internal const string DiagramHeader = "EbookDiagram";

    private readonly AppDbContext _db;
    private readonly CourseService _courses;
    private readonly EbookStorage? _storage;
    private readonly IHintTaskQueue? _hintQueue;
    private readonly CourseTranslationJobService? _translationJobs;

    public EbookCourseBuilder(AppDbContext db, CourseService courses, EbookStorage? storage = null,
        IHintTaskQueue? hintQueue = null, CourseTranslationJobService? translationJobs = null)
    {
        _db = db;
        _courses = courses;
        _storage = storage;
        _hintQueue = hintQueue;
        _translationJobs = translationJobs;
    }

    /// <param name="keepExisting">Einen schon vorhandenen Kurs aus diesem Buch unverändert zurückgeben (Woodpecker-Auswahl:
    /// dort soll kein Abgleich nebenbei Linien ändern oder entfernen).</param>
    public async Task<EbookCourseResultDto> CreateCourseAsync(EbookCaller caller, bool manageAll, int ebookId, CancellationToken ct = default,
        bool keepExisting = false)
    {
        if (caller.IsAnonymous || caller.UserId == null) throw new ForbiddenException("Sign in to create a course.");
        var userId = caller.UserId.Value;
        var book = await EbookAccess.Visible(_db, caller, manageAll).Where(b => b.Id == ebookId)
            .Select(b => new { b.Title, b.Author, b.DiagramState }).FirstOrDefaultAsync(ct)
            ?? throw new NotFoundException("E-book not found.");
        // Schon ein Kurs dieses Nutzers aus diesem E-Book? (Mehrere = Altbestand vor 1.100.0: der jüngste gilt.)
        var existing = await _db.Books.Where(b => b.OwnerUserId == userId && b.SourceEbookId == ebookId)
            .OrderByDescending(b => b.Id).FirstOrDefaultAsync(ct);
        if (keepExisting && existing != null)
            return ResultOf(existing, EbookCourseResultDto.Unchanged,
                await _db.BookPuzzles.CountAsync(bp => bp.BookId == existing.Id && !bp.IsInfoOnly, ct), 0, 0, 0);
        if (book.DiagramState != EbookDiagramState.Done) throw new DomainValidationException("This book has no recognised diagrams yet.");
        var diagrams = await _db.EbookDiagrams.Where(d => d.EbookId == ebookId).Readable()
            .OrderBy(d => d.Page).ThenBy(d => d.Y).ThenBy(d => d.X).ToListAsync(ct);
        var pgn = BuildPgn(book.Title, diagrams, await ChaptersAsync(ebookId, diagrams, ct));
        if (pgn.Puzzles == 0) throw new DomainValidationException("No diagram has a solution yet — wait until Stockfish has checked the book.");
        var hash = Hash(pgn.Text);

        if (existing != null) return await SyncAsync(existing.Id, pgn.Text, hash, ct);

        var created = await _courses.UploadPersonalCourseAsync(userId, book.Title + ".pgn", pgn.Text, book.Title, ct);
        var course = await _db.Books.FirstAsync(b => b.Id == created.BookId, ct);
        course.SourceEbookId = ebookId;
        course.SourceContentHash = hash;
        await _db.SaveChangesAsync(ct);
        return new EbookCourseResultDto
        {
            BookId = created.BookId, DisplayName = created.DisplayName, Status = EbookCourseResultDto.Created,
            PuzzleCount = created.PuzzleCount, Added = created.PuzzleCount,
        };
    }

    /// <summary>
    /// Gleicht einen vorhandenen E-Book-Kurs mit dem neu gebauten PGN ab — in place, dieselbe Kurs-Id.
    /// <para>Wiedererkannt wird eine Linie (in dieser Reihenfolge) über das Diagramm (<see cref="DiagramHeader"/> im
    /// gespeicherten PGN, Zuordnung über die Rundennummer), dann über Stellung + Züge, dann über die Stellung allein.
    /// Eine wiedererkannte Linie behält ihre Zeile (Fortschritt, Wiederholung, Woodpecker, Favoriten hängen an der
    /// <see cref="BookPuzzle.Id"/>) und bekommt nur den neuen Inhalt; geänderte Stellung/Lösung setzt ihre Tipps zurück.
    /// Weg fallen nur Linien, die aus dem E-Book stammten (Runde + Stellung stehen im gespeicherten PGN) und es nicht mehr
    /// gibt — von Hand dazugefügte Linien bleiben unberührt.</para>
    /// </summary>
    private async Task<EbookCourseResultDto> SyncAsync(int bookId, string pgn, string hash, CancellationToken ct)
    {
        // Roh-PGN wird gebraucht: daraus stammt die Zuordnung Runde → Diagramm des letzten Laufs, und es wird ersetzt.
        var course = await _db.Books.Include(b => b.Source).FirstAsync(b => b.Id == bookId, ct);
        var lines = await _db.BookPuzzles.Where(bp => bp.BookId == course.Id).ToListAsync(ct);
        var nonInfo = lines.Count(l => !l.IsInfoOnly);
        if (course.SourceContentHash == hash)
            return ResultOf(course, EbookCourseResultDto.Unchanged, nonInfo, 0, 0, 0);

        var parsed = PgnImportService.ParsePgn(course.FileName, pgn, keepCommentOnlyAsInfo: true, playFromStartPosition: true).Puzzles;
        var newDiagrams = DiagramsByRound(pgn);
        var old = DiagramsByRound(course.Source.SourcePgn);

        // Linien aus dem letzten E-Book-Lauf: Runde + Stellung stehen im gespeicherten PGN.
        var fromBook = lines.Where(l => old.TryGetValue(l.Round, out var o) && SamePosition(o.Fen, l.Fen)).ToList();
        var free = new HashSet<BookPuzzle>(fromBook);
        var byDiagram = new Dictionary<int, BookPuzzle>();
        foreach (var l in fromBook)
            if (old[l.Round].DiagramId is { } d) byDiagram.TryAdd(d, l);

        var pairs = new List<(PgnImportService.ParsedPuzzle P, BookPuzzle? Line)>();
        foreach (var p in parsed)
        {
            BookPuzzle? match = null;
            if (newDiagrams.TryGetValue(p.Round, out var nd) && nd.DiagramId is { } d
                && byDiagram.TryGetValue(d, out var l) && free.Contains(l))
                match = l;
            if (match != null) free.Remove(match);
            pairs.Add((p, match));
        }
        // Zweite Stufe: Stellung + Züge, dann Stellung allein (Altbestand ohne Diagramm-Header).
        foreach (var exact in new[] { true, false })
            for (var i = 0; i < pairs.Count; i++)
            {
                if (pairs[i].Line != null) continue;
                var p = pairs[i].P;
                var m = free.FirstOrDefault(l => SamePosition(l.Fen, p.Fen) && (!exact || l.Moves == p.Moves));
                if (m == null) continue;
                free.Remove(m);
                pairs[i] = (p, m);
            }

        var lineIds = lines.Select(l => l.LineId).ToHashSet(StringComparer.Ordinal);
        int added = 0, changed = 0;
        var contentChanged = false;
        foreach (var (p, line) in pairs)
        {
            var moveComments = p.MoveComments == null ? null : JsonSerializer.Serialize(p.MoveComments);
            var moveShapes = p.MoveShapes == null ? null : JsonSerializer.Serialize(p.MoveShapes);
            var altMoves = p.AltMoves == null ? null : JsonSerializer.Serialize(p.AltMoves);
            if (line == null)
            {
                _db.BookPuzzles.Add(new BookPuzzle
                {
                    LineId = FreeLineId(course.FileName, p.Round, lineIds),
                    BookFileName = course.FileName,
                    BookId = course.Id,
                    Round = p.Round,
                    Fen = p.Fen,
                    Moves = p.Moves,
                    StartPly = p.StartPly,
                    Title = p.Title,
                    Chapter = p.Chapter,
                    Comment = p.Comment,
                    MoveComments = moveComments,
                    MoveShapes = moveShapes,
                    AltMoves = altMoves,
                    IsInfoOnly = p.IsInfoOnly,
                });
                added++;
                contentChanged = true;
                continue;
            }
            var puzzleChanged = line.Fen != p.Fen || line.Moves != p.Moves || line.StartPly != p.StartPly || line.IsInfoOnly != p.IsInfoOnly;
            var textChanged = line.Title != p.Title || line.Chapter != p.Chapter || line.Comment != p.Comment
                || line.MoveComments != moveComments || line.MoveShapes != moveShapes || line.AltMoves != altMoves;
            if (puzzleChanged)
            {
                // Andere Aufgabe → alte Tipps passen nicht mehr; die Tipp-Queue holt sie neu.
                line.HintsJson = null;
                line.HintsVersion = 0;
            }
            if (puzzleChanged || textChanged) { changed++; contentChanged = true; }
            line.Round = p.Round;   // Reihenfolge folgt dem Buch; die LineId bleibt (nur ein Etikett)
            line.Fen = p.Fen;
            line.Moves = p.Moves;
            line.StartPly = p.StartPly;
            line.IsInfoOnly = p.IsInfoOnly;
            line.Title = p.Title;
            line.Chapter = p.Chapter;
            line.Comment = p.Comment;
            line.MoveComments = moveComments;
            line.MoveShapes = moveShapes;
            line.AltMoves = altMoves;
        }

        var removed = free.Count;
        if (removed > 0)
        {
            var ids = free.Select(l => l.Id).ToList();
            await BookPuzzleDependents.RemoveForLinesAsync(_db, _db.BookPuzzles.Where(bp => ids.Contains(bp.Id)).Select(bp => bp.Id), ct);
            _db.BookPuzzles.RemoveRange(free);
            contentChanged = true;
        }

        if (!string.Equals(course.Source.SourcePgn, pgn, StringComparison.Ordinal))
            course.Source.SourcePgn = pgn;
        course.SourceContentHash = hash;
        course.ImportVersion = ImportPipeline.CurrentVersion;
        if (contentChanged) course.UpdatedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync(ct);

        if (contentChanged)
        {
            if (_translationJobs is not null) await _translationJobs.NotifyCourseChangedAsync(course.Id, ct);
            _hintQueue?.TryEnqueueBook(course.Id, course.OwnerUserId);
        }
        var puzzles = await _db.BookPuzzles.CountAsync(bp => bp.BookId == course.Id && !bp.IsInfoOnly, ct);
        return ResultOf(course, contentChanged ? EbookCourseResultDto.Updated : EbookCourseResultDto.Unchanged,
            puzzles, added, changed, removed);
    }

    private static EbookCourseResultDto ResultOf(Book course, string status, int puzzles, int added, int changed, int removed) => new()
    {
        BookId = course.Id, DisplayName = course.DisplayName, Status = status, PuzzleCount = puzzles,
        Added = added, Changed = changed, Removed = removed,
    };

    /// <summary>Runde → (Diagramm-Id aus <see cref="DiagramHeader"/>, FEN) eines gespeicherten bzw. neu gebauten PGN.</summary>
    private static Dictionary<string, (int? DiagramId, string Fen)> DiagramsByRound(string? pgn)
    {
        var result = new Dictionary<string, (int?, string)>(StringComparer.Ordinal);
        if (string.IsNullOrEmpty(pgn)) return result;
        foreach (var (headers, _) in PgnParser.SplitGames(pgn))
        {
            var round = headers.GetValueOrDefault("Round", "").Trim();
            if (round.Length == 0) continue;
            int? diagram = int.TryParse(headers.GetValueOrDefault(DiagramHeader), out var d) ? d : null;
            result.TryAdd(round, (diagram, headers.GetValueOrDefault("FEN", "").Trim()));
        }
        return result;
    }

    /// <summary>Gleiche Stellung = gleiche Figuren und gleiche Seite am Zug (Zugzähler u. Ä. zählen nicht).</summary>
    private static bool SamePosition(string a, string b)
    {
        static string Key(string fen) => string.Join(' ', fen.Trim().Split(' ', StringSplitOptions.RemoveEmptyEntries).Take(2));
        return Key(a) == Key(b);
    }

    /// <summary>Freie LineId für eine neue Linie, OHNE die Runde zu verschieben (die Reihenfolge folgt dem Buch): eine
    /// wiedererkannte Linie behält ihr altes Etikett, das jetzt auf eine andere Runde zeigen kann.</summary>
    private static string FreeLineId(string fileName, string round, HashSet<string> taken)
    {
        var id = PgnParser.Truncate($"{fileName}:{round}", 300);
        for (var i = 2; !taken.Add(id); i++)
            id = PgnParser.Truncate($"{fileName}:{round}-{i}", 300);
        return id;
    }

    internal static string Hash(string text) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(text))).ToLowerInvariant();

    public sealed record Result(string Text, int Puzzles, int InfoLines);

    /// <summary>Kapitel je Diagramm aus dem Inhaltsverzeichnis des Buchs (0.805.0): PDF-Diagramme (mit Lage, W &gt; 0) über
    /// die Lesezeichen des Original-PDFs, EPUB-Diagramme über das Inhaltsverzeichnis des Original-EPUBs. Fehlt beides,
    /// bleibt der Kurs ungegliedert.</summary>
    private async Task<IReadOnlyDictionary<int, string>> ChaptersAsync(int ebookId, IReadOnlyList<EbookDiagram> diagrams, CancellationToken ct)
    {
        var result = new Dictionary<int, string>();
        if (_storage?.Root == null || diagrams.Count == 0) return result;
        // PDF ohne Lesezeichen: die Diagramme kennen ihr Kapitel im EPUB (EpubChapter) — im echten EPUB des Buchs
        // (0.793.0) oder im Fließtext-EPUB (0.802.0), dessen Kapitel aus den Überschriften stammen (EbookChapterLookup).
        var lookup = await EbookChapterLookup.ForBookAsync(_db, _storage, ebookId, ct);
        foreach (var d in diagrams)
            if (lookup.Of(d) is { } chapter) result[d.Id] = chapter;
        return result;
    }

    /// <summary>PGN im Kurs-Format: <c>[White]</c> = Titel der Linie, <c>[Black]</c> = Buchkapitel (falls bekannt), <c>[Round]</c> = laufende Nummer (Reihenfolge),
    /// <c>[FEN]</c> = Diagramm; Züge = Lösung. Unspielbare Stellungen (ohne König u. Ä.) fallen weg.</summary>
    public static Result BuildPgn(string bookTitle, IReadOnlyList<EbookDiagram> diagrams, IReadOnlyDictionary<int, string>? chapters = null)
    {
        var sb = new StringBuilder();
        int puzzles = 0, info = 0, n = 0;
        foreach (var d in diagrams)
        {
            if (!EbookSolutionChecker.IsLegal(d.Fen)) continue;
            var moves = MoveText(d.Fen, d.SolutionSan);
            var title = string.IsNullOrWhiteSpace(d.Label) ? $"S. {d.Page}" : $"Diagramm {d.Label}";
            var comment = string.Join(" — ", new[] { d.Caption, d.SolutionText }.Where(s => !string.IsNullOrWhiteSpace(s)));
            if (moves == null && comment.Length == 0) comment = title;
            n++;
            sb.Append("[Event \"").Append(Escape(bookTitle)).Append("\"]\n");
            sb.Append("[White \"").Append(Escape(title)).Append("\"]\n");
            // [Black] = Kapitel im Kurs-Format (PgnImportService) — gliedert den Kurs wie das Buch.
            sb.Append("[Black \"").Append(chapters != null && chapters.TryGetValue(d.Id, out var ch) ? Escape(ch) : "").Append("\"]\n");
            sb.Append("[Round \"").Append(n.ToString("D4")).Append("\"]\n");
            if (d.Id > 0) sb.Append('[').Append(DiagramHeader).Append(" \"").Append(d.Id).Append("\"]\n");
            sb.Append("[SetUp \"1\"]\n[FEN \"").Append(d.Fen).Append("\"]\n\n");
            if (comment.Length > 0) sb.Append('{').Append(comment.Replace("{", "(").Replace("}", ")")).Append("} ");
            if (moves != null) { sb.Append(moves); puzzles++; }
            else { sb.Append("{[%info]}"); info++; }
            sb.Append(" *\n\n");
        }
        return new Result(sb.ToString(), puzzles, info);
    }

    /// <summary>Lösung als PGN-Zugtext mit Zugnummern (ab der Seite am Zug); <c>null</c>, wenn sie sich nicht nachspielen lässt.</summary>
    internal static string? MoveText(string fen, string? solutionSan)
    {
        if (string.IsNullOrWhiteSpace(solutionSan)) return null;
        try
        {
            var board = ChessBoard.LoadFromFen(fen);
            var parts = fen.Split(' ');
            var white = FenFields.WhiteToMove(fen);   // nach LoadFromFen: Feld ist w oder b
            var no = parts.Length >= 6 && int.TryParse(parts[5], out var f) && f > 0 ? f : 1;
            var sb = new StringBuilder();
            var first = true;
            foreach (var san in solutionSan.Split(' ', StringSplitOptions.RemoveEmptyEntries))
            {
                if (!board.Move(san)) return null;
                if (white) sb.Append(no).Append(". ");
                else if (first) sb.Append(no).Append("... ");
                sb.Append(san).Append(' ');
                if (!white) no++;
                white = !white;
                first = false;
            }
            return sb.ToString().TrimEnd();
        }
        catch { return null; }
    }

    private static string Escape(string s) => s.Replace("\\", "\\\\").Replace("\"", "\\\"");
}
