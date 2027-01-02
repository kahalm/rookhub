using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.DTOs.Courses;

namespace RookHub.Api.Services.Courses;

/// <summary>
/// Kurs-Detailseite + Inhaltspflege: Metadaten/Fortschritt/Kapitel für die Detailansicht sowie das
/// Anlegen von Kapiteln und Linien direkt in der Oberfläche (Stellungen als Text einfügen),
/// Umbenennen/Löschen von Kapiteln, Löschen einzelner Linien und der Einzel-Kapitel-Reset des
/// eigenen Fortschritts.
///
/// <para><b>Rechte</b>: LESEN wie überall im Kurs-Kontext (<see cref="CourseAccess"/>, kein Zugriff →
/// 404). <b>ÄNDERN</b> von Inhalten darf nur der Besitzer eines persönlichen Buchs oder ein Admin
/// (sonst 403) — analog <c>CourseService.SetBookThemesAsync</c>. Den eigenen Fortschritt
/// (Kapitel-Reset) darf hingegen jeder zurücksetzen, der den Kurs sehen darf.</para>
///
/// <para>Manuell angelegte Linien sind <see cref="BookPuzzle.IsInfoOnly"/> = true: sie tragen keine
/// Lösung und dürfen darum nie abgefragt werden (auch nicht in Daily-/Random-Pools). Genau diese
/// Linien sind die Stellungen des Kalkulations-Modus.</para>
/// </summary>
public class CourseAuthoringService
{
    private readonly AppDbContext _db;
    private readonly CourseTranslationJobService? _translationJobs;

    /// <param name="translationJobs">Optional (per DI): nach dem Einfuegen von Linien und dem Umbenennen eines Kapitels
    /// zieht ein Automatik-Auftrag vorhandene Uebersetzungen des Kurses nach (0.548.0). Tests ohne ihn: nichts.</param>
    public CourseAuthoringService(AppDbContext db, CourseTranslationJobService? translationJobs = null)
    {
        _db = db;
        _translationJobs = translationJobs;
    }

    private const string NoChapterKey = "\0__none__";

    private static string? Normalize(string? chapter) => ChapterOrder.NormalizeChapter(chapter);

    /// <summary>Liegt die Linie/das Kapitel in einer für den Betrachter gesperrten Woche
    /// (<see cref="CalcVisibility.HiddenChaptersAsync"/>)? Verglichen wird der NORMALISIERTE Name — so
    /// gruppiert die Detailseite, und so speichert <c>CalcEditionService.UpsertAsync</c> (getrimmt).</summary>
    private static bool IsHidden(HashSet<string> hidden, string? chapter) => CalcVisibility.IsHidden(hidden, chapter);

    /// <summary>Buch laden + Lese-Zugriff erzwingen (kein Zugriff → 404).</summary>
    private async Task<Book> LoadReadableAsync(int userId, int bookId, bool isAdmin, CancellationToken ct)
    {
        if (!await CourseAccess.CanAccessAsync(_db, userId, bookId, isAdmin, ct))
            throw new NotFoundException("Book not found.");
        return await _db.Books.FirstAsync(b => b.Id == bookId, ct);
    }

    /// <summary>Buch laden + Schreib-Recht erzwingen: Besitzer oder Admin (sonst 403) — die eine Regel in
    /// <see cref="CourseAccess.LoadManageableAsync"/>.</summary>
    private Task<Book> LoadManageableAsync(int userId, int bookId, bool isAdmin, CancellationToken ct)
        => CourseAccess.LoadManageableAsync(_db, userId, bookId, isAdmin, ct);

    // ===== Detailseite =======================================================

    /// <summary>Eine Linie, wie die Detailseite sie zählt (ohne Stellung/Züge).</summary>
    internal sealed class DetailLine
    {
        public int Id { get; init; }
        public string? Chapter { get; init; }
        public bool IsInfoOnly { get; init; }
    }

    /// <summary>Was an (User, Kurs) persönlich hängt: Modus/Zeitpunkt/„Info überspringen", „geteilt von",
    /// Verknüpfung, Pin.</summary>
    private sealed record DetailPersonal(string? LastMode, DateTime? UpdatedAt, bool SkipInfoLines,
        string? SharedBy, int LinkedBookId, string? LinkedName, bool IsPinned);

    public async Task<CourseDetailDto> GetDetailAsync(int userId, int bookId, bool isAdmin,
        CancellationToken ct = default)
    {
        var book = await LoadReadableAsync(userId, bookId, isAdmin, ct);
        var lines = await LoadVisibleLinesAsync(userId, bookId, isAdmin, ct);

        // Beim Kalkulationsbuch gibt es kein „gelöst": Fortschritt = Stellungen mit eigenem Baum,
        // Gesamtzahl = alle für DIESEN Betrachter sichtbaren Linien (gesperrte Wochen sind oben schon
        // herausgefiltert). Die Kursübersicht (CourseService.GetCourses) zählt dagegen weiter ALLE Linien
        // des Buchs — bei einem Betrachter mit gesperrten Wochen liegt ihre Zahl deshalb höher.
        var isCalc = book.IsCalculation;
        var doneIds = await LoadDoneIdsAsync(userId, bookId, isCalc, ct);

        // Solver-Kapitelindex (nur Quiz-Linien) — für „Kapitel starten" im Solver.
        var solverNames = await ChapterOrder.GetOrderedChapterNamesAsync(_db, bookId);
        var chapters = BuildChapters(lines, doneIds, isCalc, solverNames);

        var personal = await LoadDetailPersonalAsync(userId, bookId, ct);

        var quizCount = lines.Count(l => !l.IsInfoOnly);
        var total = isCalc ? lines.Count : quizCount;
        var done = lines.Count(l => (isCalc || !l.IsInfoOnly) && doneIds.Contains(l.Id));
        var calcPoints = isCalc ? await LoadCalcPointsAsync(userId, bookId, ct) : 0;

        return new CourseDetailDto
        {
            BookId = book.Id,
            FileName = book.FileName,
            DisplayName = book.DisplayName,
            Description = book.Description,
            Difficulty = book.Difficulty,
            Rating = book.Rating,
            MinElo = book.MinElo,
            MaxElo = book.MaxElo,
            Tags = book.Tags,
            Themes = BookThemeTags.ParseKeys(book.Themes),
            Kind = book.Kind,
            IsCalculation = isCalc,
            IsPublic = book.IsPublic,
            PublicSlug = book.PublicSlug,
            IsOwned = book.OwnerUserId == userId,
            IsShared = personal.SharedBy != null,
            SharedByUsername = personal.SharedBy,
            IsPinned = personal.IsPinned,
            CanManage = isAdmin || book.OwnerUserId == userId,
            CanEditLines = (isAdmin || book.OwnerUserId == userId)
                && await CourseLineEditService.Editable(_db.Books.Where(b => b.Id == bookId)).AnyAsync(ct),
            PuzzleCount = total,
            SolvedCount = Math.Min(done, total),
            ProgressPercent = CourseProgressRules.Percent(done, total),
            TotalLines = lines.Count,
            InfoLineCount = lines.Count - quizCount,
            // Selbstbewertung nur beim Kalkulationsbuch — bei einem normalen Kurs gäbe es nichts
            // zu bewerten, und 0 würde „alles danebengelegen" behaupten (null ≠ 0). Gespeichert
            // sind STUFEN; die Punkte entstehen über CalculationGrades.PointsFor.
            CalcPoints = isCalc ? calcPoints : null,
            // Summe immer MIT Maximum: 4 Punkte × ALLE Stellungen des Kurses.
            CalcMaxPoints = isCalc ? CalculationGrades.MaxPointsFor(total) : null,
            LastMode = personal.LastMode,
            SkipInfoLines = personal.SkipInfoLines,
            LastActivityAt = personal.UpdatedAt,
            LinkedBookId = personal.LinkedBookId == 0 ? null : personal.LinkedBookId,
            LinkedDisplayName = personal.LinkedName,
            Chapters = chapters,
            CreatedAt = book.CreatedAt,
            UpdatedAt = book.UpdatedAt,
        };
    }

    /// <summary>Alle Linien des Buchs in Lesereihenfolge, OHNE die für diesen Betrachter gesperrten Wochen:
    /// Kalkulations-Serie — eine terminierte, für diesen Betrachter noch nicht freigegebene Woche gibt
    /// es auf der Detailseite nicht, weder in der Kapitelliste noch in den Zählern (dieselbe Regel wie
    /// im Kalkulations-Modus; Besitzer/Admin sehen alles).</summary>
    private async Task<List<DetailLine>> LoadVisibleLinesAsync(int userId, int bookId, bool isAdmin, CancellationToken ct)
    {
        var lines = await _db.BookPuzzles
            .Where(bp => bp.BookId == bookId)
            .InReadingOrder()
            .Select(bp => new DetailLine { Id = bp.Id, Chapter = bp.Chapter, IsInfoOnly = bp.IsInfoOnly })
            .ToListAsync(ct);
        var hidden = await CalcVisibility.HiddenChaptersAsync(_db, bookId, userId, isAdmin, ct);
        if (hidden.Count > 0)
            lines = lines.Where(l => !IsHidden(hidden, l.Chapter)).ToList();
        return lines;
    }

    /// <summary>Die als „erledigt" zählenden Linien: gelöste (normaler Kurs) bzw. Stellungen mit eigenem
    /// Analysebaum (Kalkulationsbuch).</summary>
    private async Task<HashSet<int>> LoadDoneIdsAsync(int userId, int bookId, bool isCalc, CancellationToken ct)
    {
        var solvedIds = (await _db.CoursePuzzleResults
            .Where(cr => cr.UserId == userId && cr.BookId == bookId)
            .Select(cr => cr.BookPuzzleId)
            .ToListAsync(ct)).ToHashSet();
        // Nur Zeilen mit ECHTEM Baum zählen als bearbeitet — eine Zeile mit leerem TreeJson trägt
        // bloß die Trainings-Werte (Zeit/Festlegung/Punkte, per PATCH ohne Baum gesetzt).
        var treeIds = (await _db.CalculationTrees
            .Where(t => t.UserId == userId && t.BookId == bookId && t.TreeJson != "")
            .Select(t => t.BookPuzzleId)
            .ToListAsync(ct)).ToHashSet();
        return isCalc ? treeIds : solvedIds;
    }

    /// <summary>
    /// Die Kapitel der Detailseite in Lesereihenfolge — hier ALLE (auch reine Stellungs-/Info-Kapitel) —
    /// mit Linien-, Quiz- und Erledigt-Zahl, erster Linie und dem Solver-Index (<paramref name="solverNames"/>
    /// aus <see cref="ChapterOrder.GetOrderedChapterNamesAsync"/>; reine Info-Kapitel haben keinen). Rein,
    /// ohne Datenbank. Im Kalkulationsbuch zählt jede Linie, sonst nur Quiz-Linien.
    /// </summary>
    internal static List<CourseManageChapterDto> BuildChapters(IReadOnlyList<DetailLine> lines,
        IReadOnlySet<int> doneIds, bool isCalc, IReadOnlyList<string?> solverNames)
    {
        var order = new List<string?>();
        var seen = new HashSet<string>();
        var byKey = new Dictionary<string, (int Lines, int Quiz, int Done, int FirstId)>();
        foreach (var line in lines)
        {
            var name = Normalize(line.Chapter);
            var key = name ?? NoChapterKey;
            if (seen.Add(key)) { order.Add(name); byKey[key] = (0, 0, 0, line.Id); }
            var cur = byKey[key];
            var counts = isCalc || !line.IsInfoOnly;      // was im Kapitel als „zählbar" gilt
            byKey[key] = (
                cur.Lines + 1,
                cur.Quiz + (line.IsInfoOnly ? 0 : 1),
                cur.Done + (counts && doneIds.Contains(line.Id) ? 1 : 0),
                cur.FirstId);
        }

        var solverIndexByKey = solverNames
            .Select((name, index) => (Key: name ?? NoChapterKey, Index: index))
            .ToDictionary(x => x.Key, x => x.Index);

        return order.Select(name =>
        {
            var key = name ?? NoChapterKey;
            var c = byKey[key];
            var total = isCalc ? c.Lines : c.Quiz;
            return new CourseManageChapterDto
            {
                Name = name,
                LineCount = c.Lines,
                QuizCount = c.Quiz,
                SolvedCount = Math.Min(c.Done, total),
                ProgressPercent = CourseProgressRules.Percent(c.Done, total),
                SolverIndex = solverIndexByKey.TryGetValue(key, out var si) ? si : null,
                FirstLineId = c.FirstId,
            };
        }).ToList();
    }

    /// <summary>Modus/Zeitpunkt, „geteilt von", Verknüpfung und Pin des Betrachters an diesem Kurs.</summary>
    private async Task<DetailPersonal> LoadDetailPersonalAsync(int userId, int bookId, CancellationToken ct)
    {
        var progress = await _db.CourseProgresses
            .Where(cp => cp.UserId == userId && cp.BookId == bookId)
            .Select(cp => new { cp.LastMode, cp.UpdatedAt, cp.SkipInfoLines })
            .FirstOrDefaultAsync(ct);
        var sharedBy = await _db.CourseShares
            .Where(cs => cs.BookId == bookId && cs.RecipientId == userId)
            .Select(cs => cs.Owner!.Username)
            .FirstOrDefaultAsync(ct);
        var link = await _db.CourseLinks
            .Where(l => l.UserId == userId && l.BookId == bookId)
            .Select(l => l.LinkedBookId)
            .FirstOrDefaultAsync(ct);
        var linkedName = link == 0 ? null : await _db.Books
            .Where(b => b.Id == link).Select(b => b.DisplayName).FirstOrDefaultAsync(ct);
        var isPinned = await _db.CoursePins.AnyAsync(p => p.UserId == userId && p.BookId == bookId, ct);
        return new DetailPersonal(progress?.LastMode, progress?.UpdatedAt, progress?.SkipInfoLines ?? false,
            sharedBy, link, linkedName, isPinned);
    }

    /// <summary>Summe der Selbstbewertung (Punkte aus den gespeicherten STUFEN) im Kalkulationsbuch. Bewusst auch
    /// Zeilen mit LEEREM TreeJson: anders als beim Fortschritt („bearbeitet" = echter Baum) zählt jede Bewertung,
    /// mit oder ohne Baum (Entscheidung User 25.10., gleich wie die Kursliste in <c>CourseListQuery</c>).</summary>
    private async Task<int> LoadCalcPointsAsync(int userId, int bookId, CancellationToken ct)
    {
        var grades = await _db.CalculationTrees
            .Where(t => t.UserId == userId && t.BookId == bookId && t.Grade != null)
            .Select(t => t.Grade!.Value)
            .ToListAsync(ct);
        return grades.Sum(CalculationGrades.PointsFor);
    }

    /// <summary>Linien EINES Kapitels (Verwaltungssicht). Liefert bewusst keine Zugfolge, nur deren Länge.</summary>
    public async Task<List<CourseLineDto>> GetChapterLinesAsync(int userId, int bookId, string? chapter,
        bool isAdmin, CancellationToken ct = default)
    {
        await LoadReadableAsync(userId, bookId, isAdmin, ct);
        var wanted = Normalize(chapter);
        // Terminierte, noch gesperrte Woche: wie ein unbekanntes Kapitel (leere Liste, kein Orakel).
        if (IsHidden(await CalcVisibility.HiddenChaptersAsync(_db, bookId, userId, isAdmin, ct), wanted))
            return new List<CourseLineDto>();
        var lines = await _db.BookPuzzles
            .Where(bp => bp.BookId == bookId)
            .InReadingOrder()
            .Select(bp => new
            {
                bp.Id, bp.LineId, bp.Round, bp.Title, bp.Chapter, bp.Fen, bp.Comment, bp.IsInfoOnly, bp.Moves, IsQuiz = bp.Quiz != null,
                Solved = _db.CoursePuzzleResults.Any(r => r.UserId == userId && r.BookPuzzleId == bp.Id)
                    || _db.CourseInfoViews.Any(v => v.UserId == userId && v.BookPuzzleId == bp.Id),
            })
            .ToListAsync(ct);
        return lines
            .Where(l => Normalize(l.Chapter) == wanted)
            .Select(l => new CourseLineDto
            {
                Id = l.Id,
                LineId = l.LineId,
                Round = l.Round,
                Title = l.Title,
                Chapter = Normalize(l.Chapter),
                Fen = l.Fen,
                Comment = l.Comment,
                IsInfoOnly = l.IsInfoOnly,
                MoveCount = string.IsNullOrWhiteSpace(l.Moves)
                    ? 0
                    : l.Moves.Split(' ', StringSplitOptions.RemoveEmptyEntries).Length,
                Solved = l.Solved,
                IsQuiz = l.IsQuiz,
            })
            .ToList();
    }

    // ===== Inhalte pflegen ===================================================

    /// <summary>
    /// Schaltet den Kalkulations-Modus des Kurses um (<see cref="Book.IsCalculation"/>) — der
    /// Schalter gehört dem Besitzer des Kurses (bzw. einem Admin), nicht der Admin-Bücherverwaltung:
    /// wer die Stellungen einfügt, entscheidet auch, wie sie serviert werden.
    /// <para>Verändert KEINE Linien — nur, ob der Kurs den Kalkulations-Modus statt des Solvers
    /// anbietet und wie Fortschritt gezählt wird (bearbeitete Stellungen statt gelöster Linien).
    /// Bereits gespeicherte Analysebäume bzw. Lösungen bleiben beim Umschalten erhalten.</para>
    /// </summary>
    public async Task<bool> SetCalculationAsync(int userId, int bookId, bool isCalculation, bool isAdmin,
        CancellationToken ct = default)
    {
        var book = await LoadManageableAsync(userId, bookId, isAdmin, ct);
        if (book.IsCalculation != isCalculation)
        {
            book.IsCalculation = isCalculation;
            book.UpdatedAt = DateTime.UtcNow;
            await _db.SaveChangesAsync(ct);
        }
        return book.IsCalculation;
    }

    /// <summary>
    /// Fügt Stellungen aus dem Memo-Text als neue Linien ins (ggf. neue) Kapitel ein. Jede Zeile wird
    /// zu einer Stellungs-Linie ohne Lösung (<see cref="BookPuzzle.IsInfoOnly"/>); Stellungen, die im
    /// Buch schon vorkommen, werden mit Grund <c>duplicate</c> übersprungen.
    /// </summary>
    public async Task<AddCourseLinesResultDto> AddLinesAsync(int userId, int bookId, AddCourseLinesDto dto,
        bool isAdmin, CancellationToken ct = default)
    {
        var book = await LoadManageableAsync(userId, bookId, isAdmin, ct);
        var parsed = FenListParser.Parse(dto.Text);
        var issues = parsed.Errors
            .Select(e => new CourseLineIssueDto { LineNumber = e.LineNumber, Text = e.Text, Reason = e.Reason })
            .ToList();
        if (parsed.Positions.Count == 0 && issues.Count == 0)
            throw new DomainValidationException("No positions found.");

        var chapter = Normalize(dto.Chapter);
        if (chapter is { Length: > 200 }) chapter = chapter[..200];

        var existing = await _db.BookPuzzles
            .Where(bp => bp.BookId == bookId)
            .Select(bp => new { bp.Id, bp.LineId, bp.Round, bp.Fen })
            .ToListAsync(ct);
        var existingFens = existing.Select(e => e.Fen).ToHashSet(StringComparer.Ordinal);
        var existingLineIds = existing.Select(e => e.LineId).ToHashSet(StringComparer.Ordinal);

        var added = StagePositions(book, chapter, parsed.Positions, existing.Select(e => e.Round),
            existingFens, existingLineIds, issues);

        if (added > 0)
        {
            book.UpdatedAt = DateTime.UtcNow;
            // Handgepflegte Bücher haben kein Quell-PGN — sie sollen nicht als „veraltet"
            // im Aufbereitungs-Banner auftauchen (dort wären sie ohnehin nicht reprozessierbar).
            book.ImportVersion = ImportPipeline.CurrentVersion;
            await _db.SaveChangesAsync(ct);
            if (_translationJobs is not null) await _translationJobs.NotifyCourseChangedAsync(bookId, ct);
        }

        return new AddCourseLinesResultDto
        {
            Added = added,
            Chapter = chapter,
            Issues = issues,
            TotalLines = existing.Count + added,
        };
    }

    /// <summary>Legt die neuen Stellungen als Linien ohne Lösung im Change-Tracker an (gespeichert wird beim
    /// Aufrufer) und meldet schon vorhandene Stellungen als <c>duplicate</c> in <paramref name="issues"/>.
    /// <paramref name="existingFens"/>/<paramref name="existingLineIds"/> wachsen mit. Gibt die Zahl der
    /// angelegten Linien zurück.</summary>
    private int StagePositions(Book book, string? chapter, IEnumerable<FenListParser.ParsedFen> positions,
        IEnumerable<string> existingRounds, HashSet<string> existingFens, HashSet<string> existingLineIds,
        List<CourseLineIssueDto> issues)
    {
        var (nextRound, width, afterForeign) = NextRound(existingRounds);
        var added = 0;
        foreach (var pos in positions)
        {
            if (!existingFens.Add(pos.Fen))
            {
                issues.Add(new CourseLineIssueDto
                {
                    LineNumber = pos.LineNumber, Text = pos.Fen, Reason = "duplicate",
                });
                continue;
            }

            // LineId ist global eindeutig → bei (unwahrscheinlicher) Kollision die Rundennummer vorrücken.
            string round, lineId;
            do
            {
                round = RoundLabel(nextRound, width, afterForeign);
                lineId = $"{book.FileName}:{round}";
                nextRound++;
            } while (!existingLineIds.Add(lineId));

            _db.BookPuzzles.Add(new BookPuzzle
            {
                LineId = PgnParser.Truncate(lineId, 300),
                BookFileName = book.FileName,
                BookId = book.Id,
                Round = PgnParser.Truncate(round, 20),
                Fen = pos.Fen,
                Moves = string.Empty,
                StartPly = -1,
                Chapter = chapter,
                Comment = pos.Comment,
                IsInfoOnly = true,
            });
            added++;
        }
        return added;
    }

    /// <summary>
    /// Nächste Rundennummer + Ziffernbreite der bestehenden Runden. Neue Runden übernehmen die
    /// Breite der bestehenden (aus „0007" wird „0008"). Wächst die Nummer über die Breite hinaus
    /// („9" → „10"), rettet die Lesereihenfolge das inzwischen selbst: sie sortiert Länge-vor-Text
    /// (numerisch korrekt für reine Zahlen, No-op für einheitlich gepolsterte Importe) — vorher
    /// stand „10" zwischen „1" und „2", und die Kapitel mischten sich (TestNoel, 0.331.x).
    /// </summary>
    internal static (int Next, int Width, bool AfterForeign) NextRound(IEnumerable<string> rounds)
    {
        var max = 0;
        var width = 1;
        var longestForeign = 0;
        foreach (var raw in rounds)
        {
            var text = (raw ?? string.Empty).Trim();
            if (text.Length == 0) continue;
            if (!int.TryParse(text, out var value))
            {
                // Chessable-Runden sehen aus wie „001.003" — nicht als Zahl parsbar. Sie wurden hier
                // schlicht übersprungen, sodass eine handgepflegte Linie Round „1" (Länge 1) bekam
                // und in der Lesereihenfolge (Länge ZUERST) VOR jede Import-Zeile (Länge 7) rutschte:
                // ein nachträglich eingefügtes Kapitel stand ganz vorn und verschob JEDEN
                // Solver-Kapitelindex um eins — geteilte Deep-Links zeigten aufs falsche Kapitel.
                if (text.Length > longestForeign) longestForeign = text.Length;
                continue;
            }
            if (value > max) max = value;
            if (text.Length > width) width = text.Length;
        }
        // Fremdes Rundenformat vorhanden → neue Runde GLEICH LANG und mit führender „9" bauen
        // (siehe RoundLabel): gleiche Länge + ordinal größer ⇒ sie sortiert hinter alles Bestehende.
        var afterForeign = longestForeign > 0;
        if (afterForeign && longestForeign > width) width = longestForeign;
        return (max + 1, width, afterForeign);
    }

    /// <summary>Runden-Beschriftung für eine neu eingefügte Linie. Ohne fremdes Format schlicht
    /// zero-gepolstert; MIT (z. B. Chessable „001.003") mit führender „9", damit sie bei gleicher
    /// Länge ordinal HINTER die Import-Zeilen sortiert statt vor sie.</summary>
    internal static string RoundLabel(int next, int width, bool afterForeign)
        => afterForeign
            ? "9" + next.ToString(new string('0', Math.Max(1, width - 1)))
            : next.ToString(new string('0', width));

    /// <summary>Kapitel umbenennen (leerer neuer Name = „ohne Kapitel"). Ziel darf nicht schon existieren.
    /// <para>Eine terminierte Ausgabe der Kalkulations-Serie (<see cref="CalcEdition"/>) hängt allein per
    /// Kapitel-NAMEN am Buch und wird darum in derselben Speicherung mit umbenannt — sonst hielte die
    /// Termin-Sperre den alten Namen fest, die umbenannte Woche wäre sofort für alle sichtbar und die
    /// Ankündigung zeigte auf ein totes Kapitel. „Ohne Kapitel" kann keine Ausgabe tragen → 400.</para></summary>
    public async Task<int> RenameChapterAsync(int userId, int bookId, RenameCourseChapterDto dto, bool isAdmin,
        CancellationToken ct = default)
    {
        var book = await LoadManageableAsync(userId, bookId, isAdmin, ct);
        var from = Normalize(dto.Chapter);
        var to = Normalize(dto.NewName);
        if (to is { Length: > 200 }) to = to[..200];
        if (from == to) return 0;

        var all = await _db.BookPuzzles.Where(bp => bp.BookId == bookId).ToListAsync(ct);
        if (to != null && all.Any(bp => Normalize(bp.Chapter) == to))
            throw new DomainValidationException("A chapter with that name already exists.");

        var affected = all.Where(bp => Normalize(bp.Chapter) == from).ToList();
        if (affected.Count == 0) throw new NotFoundException("Chapter not found.");

        var edition = from == null ? null
            : await _db.CalcEditions.FirstOrDefaultAsync(e => e.BookId == bookId && e.Chapter == from, ct);
        if (edition != null)
        {
            if (to == null)
                throw new DomainValidationException("This chapter has a scheduled edition and needs a name.");
            // Eigene Ausgabe ausnehmen: in MariaDB vergleicht die Spalte ohne Groß-/Kleinschreibung,
            // eine reine Schreibweisen-Korrektur träfe sonst sich selbst.
            if (await _db.CalcEditions.AnyAsync(e => e.BookId == bookId && e.Chapter == to && e.Id != edition.Id, ct))
                throw new DomainValidationException("An edition for that chapter name already exists.");
            edition.Chapter = to;
            edition.UpdatedAt = DateTime.UtcNow;
        }

        foreach (var bp in affected) bp.Chapter = to;
        book.UpdatedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync(ct);
        // Der neue Kapitelname hat noch keine Uebersetzung — die Linien behalten bis dahin das Original-Label.
        if (_translationJobs is not null) await _translationJobs.NotifyCourseChangedAsync(bookId, ct);
        return affected.Count;
    }

    /// <summary>Löscht ein ganzes Kapitel = alle seine Linien (inkl. abhängiger Nutzerdaten) — und eine
    /// terminierte Ausgabe der Kalkulations-Serie zu diesem Kapitelnamen (samt „gesehen"-Vermerken per
    /// Cascade), statt sie als Waise stehen und später ankündigen zu lassen.</summary>
    public async Task<int> DeleteChapterAsync(int userId, int bookId, string? chapter, bool isAdmin,
        CancellationToken ct = default)
    {
        await LoadManageableAsync(userId, bookId, isAdmin, ct);
        var wanted = Normalize(chapter);
        var all = await _db.BookPuzzles.Where(bp => bp.BookId == bookId).ToListAsync(ct);
        var doomed = all.Where(bp => Normalize(bp.Chapter) == wanted).ToList();
        if (doomed.Count == 0) throw new NotFoundException("Chapter not found.");
        if (wanted != null)
            _db.CalcEditions.RemoveRange(
                await _db.CalcEditions.Where(e => e.BookId == bookId && e.Chapter == wanted).ToListAsync(ct));
        await RemoveLinesAsync(bookId, doomed, ct);   // speichert — Ausgabe und Linien in EINER Speicherung
        return doomed.Count;
    }

    /// <summary>Löscht eine einzelne Linie des Buchs (inkl. abhängiger Nutzerdaten).</summary>
    public async Task DeleteLineAsync(int userId, int bookId, int bookPuzzleId, bool isAdmin,
        CancellationToken ct = default)
    {
        await LoadManageableAsync(userId, bookId, isAdmin, ct);
        var line = await _db.BookPuzzles.FirstOrDefaultAsync(bp => bp.Id == bookPuzzleId && bp.BookId == bookId, ct)
            ?? throw new NotFoundException("Line not found.");
        await RemoveLinesAsync(bookId, new List<BookPuzzle> { line }, ct);
    }

    /// <summary>
    /// Entfernt Linien samt aller Datensätze, die daran hängen (Restrict-FKs, sonst blockt der
    /// DB-Constraint, dazu Verweise ohne FK und die Kurs-Übersetzungen) — dieselbe Liste wie beim
    /// Buch-Löschen, siehe <see cref="BookPuzzleDependents"/>.
    /// </summary>
    private async Task RemoveLinesAsync(int bookId, List<BookPuzzle> lines, CancellationToken ct)
    {
        var ids = lines.Select(l => l.Id).ToList();
        await BookPuzzleDependents.RemoveForLinesAsync(_db,
            _db.BookPuzzles.Where(bp => ids.Contains(bp.Id)).Select(bp => bp.Id), ct);
        _db.BookPuzzles.RemoveRange(lines);

        var book = await _db.Books.FirstOrDefaultAsync(b => b.Id == bookId, ct);
        if (book != null) book.UpdatedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync(ct);
    }

    // ===== Eigener Fortschritt ===============================================

    /// <summary>
    /// Setzt den EIGENEN Fortschritt eines Kapitels zurück: gelöste Linien und gesehene Info-Linien
    /// dieses Kapitels, dazu je Linie ein Reset-Zeitpunkt (<see cref="CourseLineReset"/>), ab dem Versuche wieder zählen. <c>Book</c>-weites <c>CourseProgress.ResetAt</c> bleibt unangetastet (das ist
    /// buchweit), ebenso die eigenen Analysebäume des Kalkulations-Modus (Arbeit des Nutzers) UND das
    /// Zeit-Log <c>CourseAttempts</c> — sonst schrumpfte die Trainingsziel-Historie rückwirkend,
    /// genau wie der buchweite Reset es begründet.
    /// <para>Braucht kein Schreibrecht am Buch: jeder, der den Kurs sehen darf, darf seinen eigenen
    /// Fortschritt zurücksetzen.</para>
    /// </summary>
    public async Task<int> ResetChapterProgressAsync(int userId, int bookId, string? chapter, bool isAdmin,
        CancellationToken ct = default)
    {
        await LoadReadableAsync(userId, bookId, isAdmin, ct);
        var wanted = Normalize(chapter);
        var all = await _db.BookPuzzles
            .Where(bp => bp.BookId == bookId)
            .Select(bp => new { bp.Id, bp.Chapter })
            .ToListAsync(ct);
        var ids = all.Where(bp => Normalize(bp.Chapter) == wanted).Select(bp => bp.Id).ToList();
        if (ids.Count == 0) throw new NotFoundException("Chapter not found.");

        var results = await _db.CoursePuzzleResults
            .Where(cr => cr.UserId == userId && ids.Contains(cr.BookPuzzleId)).ToListAsync(ct);
        var views = await _db.CourseInfoViews
            .Where(iv => iv.UserId == userId && ids.Contains(iv.BookPuzzleId)).ToListAsync(ct);

        _db.CoursePuzzleResults.RemoveRange(results);
        // Die `CourseAttempts` bleiben ausdrücklich STEHEN — genau wie beim buchweiten Reset, der das
        // schon so begründet: sie sind das Zeit-Log des Trainingsziel-Trackers. Wurden sie hier
        // gelöscht, schrumpfte die Historie RÜCKWIRKEND (ein gestern „voll" erreichter Tag fiel auf
        // „teilweise", die Wochen-Tage sanken). Für die Kurs-/Kapitelanzeige bringt das Löschen
        // nichts: die Statistik filtert ohnehin über `ResetAt` bzw. die gelösten Linien.
        _db.CourseInfoViews.RemoveRange(views);

        // Statt die Versuche zu löschen: je Linie den Reset-Zeitpunkt merken. Der Kurs zählt einen Versuch
        // nur, wenn er danach liegt (CourseProgressRules.AttemptsSinceReset) — sonst blieben die eben gespielten
        // Linien aus dem Pool ausgeschlossen und der Kurs meldete „abgeschlossen" (gemeldet 2026-10-05).
        var now = DateTime.UtcNow;
        var resets = await _db.CourseLineResets
            .Where(r => r.UserId == userId && ids.Contains(r.BookPuzzleId)).ToListAsync(ct);
        var known = resets.ToDictionary(r => r.BookPuzzleId);
        foreach (var id in ids)
        {
            if (known.TryGetValue(id, out var r)) r.ResetAt = now;
            else _db.CourseLineResets.Add(new CourseLineReset { UserId = userId, BookId = bookId, BookPuzzleId = id, ResetAt = now });
        }
        await _db.SaveChangesAsync(ct);
        return results.Count;
    }
}
