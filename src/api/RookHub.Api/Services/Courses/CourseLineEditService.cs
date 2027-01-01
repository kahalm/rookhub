using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Courses;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Courses;

/// <summary>
/// Linien eines Kurses von Hand anlegen und ändern (Linien-Editor) und einen Kurs als eigenen kopieren.
/// <para>Ändern dürfen Besitzer und Admin, und nur in Kursen OHNE Quell-PGN: aus der Quelle wird ein importierter Kurs neu aufbereitet und
/// heruntergeladen, eine Änderung an der Linie ginge dort verloren. Der Weg dafür ist die Kopie, sie hat keine Quelle.</para>
/// </summary>
public class CourseLineEditService(AppDbContext db, ILogger<CourseLineEditService> logger, CourseTranslationJobService? translationJobs = null)
{
    /// <summary>Lässt sich dieses Buch von Hand bearbeiten? Kein Kalkulationsbuch (dort bleibt die Lösung verborgen), kein Quell-PGN.</summary>
    public static IQueryable<Book> Editable(IQueryable<Book> books) => books.Where(b => !b.IsCalculation && !b.Source.HasPgn);

    public async Task<CourseLineEditDto> GetAsync(int userId, int bookId, int lineId, bool isAdmin, CancellationToken ct = default)
    {
        await LoadEditableAsync(userId, bookId, isAdmin, ct);
        return await ToDtoAsync(userId, await LoadLineAsync(bookId, lineId, ct), ct);
    }

    public async Task<CourseLineEditDto> CreateAsync(int userId, int bookId, SaveCourseLineDto dto, bool isAdmin, CancellationToken ct = default)
    {
        var book = await LoadEditableAsync(userId, bookId, isAdmin, ct);
        var line = new BookPuzzle { BookId = book.Id, BookFileName = book.FileName };
        CourseLineContent.Apply(dto, line);

        var existing = await db.BookPuzzles.Where(bp => bp.BookId == bookId).Select(bp => new { bp.LineId, bp.Round }).ToListAsync(ct);
        var (next, width, afterForeign) = CourseAuthoringService.NextRound(existing.Select(e => e.Round));
        (line.LineId, line.Round) = PgnImportService.FreeLineId(book.FileName, CourseAuthoringService.RoundLabel(next, width, afterForeign),
            existing.Select(e => e.LineId).ToHashSet(StringComparer.Ordinal));
        db.BookPuzzles.Add(line);
        await SaveAsync(book, ct);
        return await ToDtoAsync(userId, line, ct);
    }

    public async Task<CourseLineEditDto> UpdateAsync(int userId, int bookId, int lineId, SaveCourseLineDto dto, bool isAdmin, CancellationToken ct = default)
    {
        var book = await LoadEditableAsync(userId, bookId, isAdmin, ct);
        var line = await LoadLineAsync(bookId, lineId, ct);
        if (dto.Version != CourseLineContent.VersionOf(line))
            throw new ConflictException("This line has been changed in the meantime.") { Code = ApiErrorCodes.CourseLineChanged };
        var chapterBefore = ChapterOrder.NormalizeChapter(line.Chapter);
        var taskChanged = CourseLineContent.Apply(dto, line);
        if (ChapterOrder.NormalizeChapter(line.Chapter) is var chapter && chapter != chapterBefore)
        {
            line.Chapter = chapterBefore;
            await PlaceInChapterAsync(bookId, [lineId], chapter, ct);
        }
        if (taskChanged)
        {
            // Tipps und Buchstelle gehören zur alten Aufgabe.
            line.HintsJson = null;
            line.HintsVersion = 0;
            line.HintsFlagged = false;
            db.CourseLineEbookRefs.RemoveRange(await db.CourseLineEbookRefs.Where(r => r.BookPuzzleId == lineId).ToListAsync(ct));
        }
        await SaveAsync(book, ct);
        return await ToDtoAsync(userId, line, ct);
    }

    /// <summary>Linien einem Kapitel zuordnen (<c>null</c>/leer = „ohne Kapitel“); ein unbekannter Name legt es am Ende des Kurses an.
    /// Liefert die Zahl der verschobenen Linien.</summary>
    public async Task<int> MoveToChapterAsync(int userId, int bookId, MoveCourseLinesDto dto, bool isAdmin, CancellationToken ct = default)
    {
        var book = await LoadEditableAsync(userId, bookId, isAdmin, ct);
        var moved = await PlaceInChapterAsync(bookId, dto.LineIds.ToHashSet(), ChapterOrder.NormalizeChapter(dto.Chapter), ct);
        if (moved > 0) await SaveAsync(book, ct);
        return moved;
    }

    /// <summary>
    /// Setzt die Linien ans Ende des Zielkapitels. Kapitel stehen in der Reihenfolge ihrer ersten Linie (<see cref="ChapterOrder"/>); mit dem
    /// Namen allein spränge ein Kapitel nach vorn, sobald es eine frühere Linie bekommt. Deshalb werden die vorhandenen Rundennummern neu
    /// verteilt; <see cref="BookPuzzle.LineId"/> bleibt. Linien, die schon im Zielkapitel stehen, behalten ihren Platz.
    /// </summary>
    private async Task<int> PlaceInChapterAsync(int bookId, HashSet<int> lineIds, string? chapter, CancellationToken ct)
    {
        var all = await db.BookPuzzles.Where(bp => bp.BookId == bookId).InReadingOrder().ToListAsync(ct);
        if (all.Count(l => lineIds.Contains(l.Id)) != lineIds.Count) throw new NotFoundException("Line not found.");
        // Dieselbe Schreibweise wie ein vorhandenes Kapitel, sonst stünden „Taktik“ und „taktik“ nebeneinander.
        var names = all.Where(l => !lineIds.Contains(l.Id)).Select(l => ChapterOrder.NormalizeChapter(l.Chapter)).OfType<string>().ToList();
        if (chapter is not null && !names.Contains(chapter))
            chapter = names.FirstOrDefault(n => string.Equals(n, chapter, StringComparison.OrdinalIgnoreCase)) ?? chapter;

        var moving = all.Where(l => lineIds.Contains(l.Id) && ChapterOrder.NormalizeChapter(l.Chapter) != chapter).ToList();
        if (moving.Count == 0) return 0;
        var rounds = all.Select(l => l.Round).ToList();
        var order = all.Except(moving).ToList();
        var last = order.FindLastIndex(l => ChapterOrder.NormalizeChapter(l.Chapter) == chapter);
        order.InsertRange(last < 0 ? order.Count : last + 1, moving);
        foreach (var line in moving) line.Chapter = chapter;
        for (var i = 0; i < order.Count; i++) order[i].Round = rounds[i];
        return moving.Count;
    }

    /// <summary>Eigene Kurse, in die sich eine Linie schreiben lässt, zuletzt geänderte zuerst.</summary>
    public async Task<List<EditableCourseDto>> GetEditableAsync(int userId, CancellationToken ct = default)
    {
        var books = await Editable(db.Books.Where(b => b.OwnerUserId == userId)).OrderByDescending(b => b.UpdatedAt)
            .Select(b => new { b.Id, b.DisplayName }).ToListAsync(ct);
        var ids = books.Select(b => b.Id).ToList();
        var chapters = (await db.BookPuzzles.Where(bp => bp.BookId != null && ids.Contains(bp.BookId.Value)).InReadingOrder()
            .Select(bp => new { bp.BookId, bp.Chapter }).ToListAsync(ct)).ToLookup(x => x.BookId!.Value, x => ChapterOrder.NormalizeChapter(x.Chapter));
        return books.Select(b => new EditableCourseDto
        {
            BookId = b.Id, Name = b.DisplayName, Chapters = chapters[b.Id].OfType<string>().Distinct().ToList(),
        }).ToList();
    }

    /// <summary>
    /// „Als eigenen Kurs kopieren“: alle Linien in einen neuen persönlichen Kurs ohne Quell-PGN. Lesezugriff genügt, wie beim PGN-Download;
    /// Kalkulationsbücher sind wie dort gesperrt. Varianten des Quell-PGN stehen in der Kopie als Text in den Zugkommentaren, so wie der Import
    /// sie abgelegt hat. Versuche und Zeiten bleiben beim Original.
    /// </summary>
    public async Task<CourseListItemDto> CopyAsync(int userId, int bookId, CopyCourseDto dto, bool isAdmin, CancellationToken ct = default)
    {
        if (!await CourseAccess.CanAccessAsync(db, userId, bookId, isAdmin, ct) || await CourseAccess.IsCalculationBookAsync(db, bookId, ct))
            throw new NotFoundException("Book not found.");
        var name = dto.Name.Trim();
        if (name.Length == 0) throw new DomainValidationException("A course name is required.");
        var source = await db.Books.AsNoTracking().FirstAsync(b => b.Id == bookId, ct);
        var lines = await db.BookPuzzles.AsNoTracking().Where(bp => bp.BookId == bookId).InReadingOrder().ToListAsync(ct);
        if (lines.Count == 0) throw new DomainValidationException("This course has no lines.") { Code = ApiErrorCodes.CourseNoLines };
        var solved = dto.WithProgress
            ? await db.CoursePuzzleResults.Where(r => r.UserId == userId && r.BookId == bookId).ToDictionaryAsync(r => r.BookPuzzleId, r => r.SolvedAt, ct) : [];
        var seen = dto.WithProgress
            ? await db.CourseInfoViews.Where(v => v.UserId == userId && v.BookId == bookId).ToDictionaryAsync(v => v.BookPuzzleId, v => v.SeenAt, ct) : [];

        var now = DateTime.UtcNow;
        var copy = new Book
        {
            FileName = $"user-u{userId}-{Guid.NewGuid():N}.pgn", OwnerUserId = userId, DisplayName = name, Kind = source.Kind, Tags = "personal",
            Description = source.Description, Difficulty = source.Difficulty, Rating = source.Rating, MinElo = source.MinElo, MaxElo = source.MaxElo,
            Themes = source.Themes, ImportVersion = ImportPipeline.CurrentVersion, CreatedAt = now, UpdatedAt = now,
            Source = new BookSource(),   // ohne Quell-PGN: genau das macht die Kopie bearbeitbar
        };
        db.Books.Add(copy);
        var taken = new HashSet<string>(StringComparer.Ordinal);
        foreach (var old in lines)
        {
            var (lineId, round) = PgnImportService.FreeLineId(copy.FileName, old.Round, taken);
            var line = new BookPuzzle
            {
                Book = copy, BookFileName = copy.FileName, LineId = lineId, Round = round, Fen = old.Fen, Moves = old.Moves, StartPly = old.StartPly,
                Title = old.Title, Chapter = old.Chapter, Comment = old.Comment, MoveComments = old.MoveComments, MoveShapes = old.MoveShapes,
                AltMoves = old.AltMoves, Difficulty = old.Difficulty, BookRating = old.BookRating, Tags = old.Tags, HintsJson = old.HintsJson,
                HintsVersion = old.HintsVersion, IsInfoOnly = old.IsInfoOnly, Quiz = old.Quiz, SourceGame = old.SourceGame, Why = old.Why,
            };
            db.BookPuzzles.Add(line);
            if (solved.TryGetValue(old.Id, out var at))
                db.CoursePuzzleResults.Add(new CoursePuzzleResult { UserId = userId, Book = copy, BookPuzzle = line, SolvedAt = at, TimeSeconds = 0 });
            if (seen.TryGetValue(old.Id, out var viewed))
                db.CourseInfoViews.Add(new CourseInfoView { UserId = userId, Book = copy, BookPuzzle = line, SeenAt = viewed });
        }
        await db.SaveChangesAsync(ct);
        logger.LogInformation("Kurs {BookId} als Kurs {CopyId} kopiert ({Lines} Linien).", bookId, copy.Id, lines.Count);
        return CourseCreationService.NewOwnedCourseItem(copy, lines.Count(l => !l.IsInfoOnly));
    }

    private async Task<Book> LoadEditableAsync(int userId, int bookId, bool isAdmin, CancellationToken ct)
    {
        var book = await CourseAccess.LoadManageableAsync(db, userId, bookId, isAdmin, ct);
        if (!await Editable(db.Books.Where(b => b.Id == bookId)).AnyAsync(ct))
            throw new DomainValidationException("Lines of this course cannot be edited; copy it to a course of your own first.") { Code = ApiErrorCodes.CourseNotEditable };
        return book;
    }

    private async Task<BookPuzzle> LoadLineAsync(int bookId, int lineId, CancellationToken ct)
    {
        var line = await db.BookPuzzles.FirstOrDefaultAsync(bp => bp.Id == lineId && bp.BookId == bookId, ct)
            ?? throw new NotFoundException("Line not found.");
        // Auswahl- und Felderfragen hängen an der Stellung ihrer Frage; der Editor kennt sie nicht.
        if (line.Quiz is not null)
            throw new DomainValidationException("This kind of line cannot be edited.") { Code = ApiErrorCodes.CourseNotEditable };
        return line;
    }

    private async Task SaveAsync(Book book, CancellationToken ct)
    {
        book.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync(ct);
        if (translationJobs is not null) await translationJobs.NotifyCourseChangedAsync(book.Id, ct);
    }

    private async Task<CourseLineEditDto> ToDtoAsync(int userId, BookPuzzle line, CancellationToken ct)
    {
        var dto = CourseLineContent.Read(line, new CourseLineEditDto { Id = line.Id, Round = line.Round, Version = CourseLineContent.VersionOf(line) });
        dto.Solved = await db.CoursePuzzleResults.AnyAsync(r => r.UserId == userId && r.BookPuzzleId == line.Id, ct);
        return dto;
    }
}
