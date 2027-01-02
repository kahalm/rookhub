using System.Text;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Chessable;
using RookHub.Api.Services.Prep;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// Eigene Züge im Repertoire: geschrieben wird ausschließlich in die eine Datei mit <see cref="RepertoireFile.IsOwnLines"/>
/// (Zusammenführen: <see cref="OwnLinesMerger"/>). Sperre, Schreibziel und Inhalt werden unter der Zeilensperre auf das
/// Repertoire gelesen — zwei Geräte speichern nacheinander, keines überschreibt das andere.
/// </summary>
public class RepertoireOwnLinesService(AppDbContext db, RepertoireService repertoires)
{
    public const string FileName = "eigene-zuege.pgn";
    public const int MaxPlies = 200;

    public async Task<OwnLineResultDto> SaveAsync(int userId, int repertoireId, SaveOwnLineDto dto, CancellationToken ct = default)
    {
        var color = RepertoireColorFilter.Parse(dto.Color);
        var result = await UnderLockAsync(userId, repertoireId, rep => ApplyAsync(rep, color, dto, ct), ct);

        // Erst nach dem Commit: sonst könnte eine Suche den alten Stand gleich wieder in den Cache legen. Der
        // Stellungsindex erkennt die Änderung an UpdatedAt und baut wie nach einem Hochladen neu.
        if (result.Result != OwnLinesMerger.Unchanged || dto.Notes is { Count: > 0 })
            await repertoires.InvalidateContentCachesAsync(userId, repertoireId);
        return result;
    }

    /// <summary>
    /// Entfernt den letzten Zug von <c>moves</c> und alles dahinter aus der eigenen Datei
    /// (<see cref="OwnLinesMerger.Remove"/>); <paramref name="dryRun"/> zählt nur. Lernstand und Flashcard-Markierungen
    /// bleiben stehen, auch die der entfernten Linien: <see cref="RestoreAsync"/> bringt sie so wieder. Eine verkürzte Linie
    /// bekommt eine Kopie davon.
    /// </summary>
    public async Task<OwnLineRemovalDto> RemoveAsync(int userId, int repertoireId, OwnLineDto dto, bool dryRun,
        CancellationToken ct = default, bool whole = false)
    {
        var color = RepertoireColorFilter.Parse(dto.Color);
        var result = await UnderLockAsync(userId, repertoireId, async found =>
        {
            var rep = Writable(found, RepertoireSelection.TargetOf(color), dto.Supplement);
            var moves = Canonical(dto.Moves);
            var (files, chapterColors) = await ContentAsync(rep, ct);
            var own = files.FirstOrDefault(f => f.IsOwnLines);
            var removal = OwnLinesMerger.Remove(new OwnLinesMerger.Request(rep.Name, color, moves, null, !dto.Supplement && await IsCourseAsync(rep.Id, ct),
                RepertoireChapterColors.Parse(rep.Color)),
                Courses(files), own?.PgnContent, chapterColors, whole);
            if (removal.RemovedLines == 0 && dto.Supplement
                && await RemoveDirectAsync(rep, new OwnLinesMerger.Request(rep.Name, color, moves, null, RepertoireColor: RepertoireChapterColors.Parse(rep.Color)),
                    files, chapterColors, dryRun, whole, ct) is { } direct)
                return direct;
            if (own == null || removal.RemovedLines == 0)
                throw new ConflictException("This move is not part of your own lines.") { Code = ApiErrorCodes.NotOwnLine };
            if (dryRun) return new OwnLineRemovalDto(removal.RemovedLines, null);

            var before = own.PgnContent;
            // Die Datei bleibt auch ohne Linie bestehen: ein Repertoire ohne jede Datei gälte sonst als veraltet.
            Write(rep, own, removal.OwnPgn);
            if (removal.RestKey is { } restKey) await CopyLineStateAsync(rep, removal.RemovedKeys, restKey, ct);
            await db.SaveChangesAsync(ct);
            return new OwnLineRemovalDto(removal.RemovedLines, new OwnLinesUndoDto(before, rep.UpdatedAt, dto.Supplement));
        }, ct);

        if (!dryRun) await repertoires.InvalidateContentCachesAsync(userId, repertoireId);
        return result;
    }

    /// <summary>Zeichen und Kommentar am letzten Zug lesen (<paramref name="input"/> <c>null</c>) oder setzen, in allen eigenen Linien, die ihn
    /// enthalten; mit <c>supplement</c> auch an Zügen des Kurses. Züge und Reihenfolge der Linien bleiben, also bleibt auch der Stellungsindex gültig.</summary>
    public async Task<OwnLineNoteResultDto> NoteAsync(int userId, int repertoireId, OwnLineDto dto, OwnLineNoteDto? input, CancellationToken ct = default)
    {
        var color = RepertoireColorFilter.Parse(dto.Color);
        var wanted = input == null ? null : NoteOf(input);
        var written = false;
        var result = await UnderLockAsync(userId, repertoireId, async found =>
        {
            var rep = Writable(found, RepertoireSelection.TargetOf(color), dto.Supplement);
            var moves = Canonical(dto.Moves);
            var (files, chapterColors) = await ContentAsync(rep, ct);
            var own = files.FirstOrDefault(f => f.IsOwnLines);
            if (dto.Supplement && await NoteDirectAsync(rep, new OwnLinesMerger.Request(rep.Name, color, moves, null, RepertoireColor: RepertoireChapterColors.Parse(rep.Color)),
                    files, chapterColors, wanted, ct) is { } direct)
            {
                written = direct.Written;
                return direct.Result;
            }
            var (note, pgn, path) = OwnLinesMerger.Note(
                    new OwnLinesMerger.Request(rep.Name, color, moves, null, RepertoireColor: RepertoireChapterColors.Parse(rep.Color)),
                    Courses(files), own?.PgnContent, chapterColors, wanted, course: dto.Supplement)
                ?? throw new ConflictException("This move is not part of your own lines.") { Code = ApiErrorCodes.NotOwnLine };
            if (pgn != null)
            {
                await WriteNotesAsync(rep, own ?? NewOwnFile(rep.Id, files.Count), pgn, ct);
                await db.SaveChangesAsync(ct);
                written = true;
            }
            return NoteResult(note, path);
        }, ct);

        if (written) await repertoires.InvalidateContentCachesAsync(userId, repertoireId);
        return result;
    }

    private static OwnLineNoteResultDto NoteResult(MoveNote note, IReadOnlyDictionary<int, MoveNote> path) => new()
    {
        Sign = note.Sign, Evaluation = note.Evaluation, Comment = note.Comment,
        Path = path.OrderBy(n => n.Key)
            .Select(n => new OwnLineNoteAtDto { Ply = n.Key + 1, Sign = n.Value.Sign, Evaluation = n.Value.Evaluation, Comment = n.Value.Comment }).ToList(),
    };

    /// <summary>Die hochgeladene Datei für einen direkten Zug: die mit der ähnlichsten Linie, bei Gleichstand die älteste. <c>null</c> = nicht
    /// erlaubt (Kurs, gesperrt) oder keine Datei da; dann bleibt es bei der Ergänzung.</summary>
    private async Task<RepertoireFile?> DirectFileAsync(Repertoire rep, List<RepertoireFile> files, IReadOnlyList<string> moves, CancellationToken ct)
    {
        var uploaded = files.Where(f => !f.IsOwnLines).ToList();
        if (uploaded.Count == 0 || rep.OwnEditsLocked || await RepertoireCourse.IsAsync(db, rep, uploaded.Select(f => f.FileName), ct)) return null;
        return uploaded.Count == 1 ? uploaded[0] : uploaded.MaxBy(f => OwnLinesMerger.SharedWith(f.PgnContent, moves));
    }

    /// <summary>Alle Texte außer dem, was direkt in <paramref name="file"/> geschrieben wurde.</summary>
    private static IEnumerable<string> Others(List<RepertoireFile> files, RepertoireFile file, string original) =>
        files.Select(f => RepertoirePgnCleanup.WithoutHidden(ReferenceEquals(f, file) ? original : f.PgnContent));

    /// <summary>Wie <see cref="RemoveAsync"/> für direkt Geschriebenes; <c>null</c> = der Zug steht dort nicht.</summary>
    private async Task<OwnLineRemovalDto?> RemoveDirectAsync(Repertoire rep, OwnLinesMerger.Request request, List<RepertoireFile> files,
        IReadOnlyDictionary<string, char> chapterColors, bool dryRun, bool whole, CancellationToken ct)
    {
        if (rep.OwnEditsLocked) return null;
        var removed = 0;
        foreach (var file in files.Where(f => !f.IsOwnLines))
        {
            var (original, own) = DirectLines.Split(file.PgnContent);
            if (own.Length == 0) continue;
            var removal = OwnLinesMerger.Remove(request, Others(files, file, original), own, chapterColors, whole);
            removed += removal.RemovedLines;
            if (dryRun || removal.RemovedLines == 0) continue;
            Write(rep, file, DirectLines.Join(original, removal.OwnPgn));
            if (removal.RestKey is { } restKey) await CopyLineStateAsync(rep, removal.RemovedKeys, restKey, ct);
        }
        if (removed == 0) return null;
        if (!dryRun) await db.SaveChangesAsync(ct);
        return new OwnLineRemovalDto(removed, null);
    }

    /// <summary>Wie <see cref="NoteAsync"/> an einem Zug, den es nur in direkt Geschriebenem gibt; <c>null</c> = keiner. Notizen an Zügen des
    /// Originals gehen in die Ergänzungen, denn das Original bleibt wörtlich.</summary>
    private async Task<(OwnLineNoteResultDto Result, bool Written)?> NoteDirectAsync(Repertoire rep, OwnLinesMerger.Request request, List<RepertoireFile> files,
        IReadOnlyDictionary<string, char> chapterColors, MoveNote? wanted, CancellationToken ct)
    {
        if (rep.OwnEditsLocked) return null;
        foreach (var file in files.Where(f => !f.IsOwnLines))
        {
            var (original, own) = DirectLines.Split(file.PgnContent);
            if (own.Length == 0 || Others(files, file, original).Any(t => OwnLinesMerger.SharedWith(t, request.Moves) == request.Moves.Count)) continue;
            if (OwnLinesMerger.Note(request, Others(files, file, original), own, chapterColors, wanted) is not { } found) continue;
            if (found.OwnPgn != null)
            {
                Write(rep, file, DirectLines.Join(original, found.OwnPgn));
                await db.SaveChangesAsync(ct);
            }
            return (NoteResult(found.Note, found.Path), found.OwnPgn != null);
        }
        return null;
    }

    /// <summary>Neuer Text mit denselben Zügen: ein gültiger Stellungsindex zieht mit, statt das ganze Repertoire neu einzulesen;
    /// neu geschrieben werden nur die Zeichen der eigenen Linien.</summary>
    private async Task WriteNotesAsync(Repertoire rep, RepertoireFile own, string pgn, CancellationToken ct)
    {
        var index = await db.RepertoireIndexStates.FirstOrDefaultAsync(s => s.RepertoireId == rep.Id, ct);
        var fresh = RepertoirePositionIndexer.IsFresh(index, rep.UpdatedAt);
        Write(rep, own, pgn);
        if (!fresh) return;
        index!.SourceUpdatedAt = rep.UpdatedAt;
        if (index.MarksVersion == RepertoireMarkIndex.CurrentVersion && await RepertoireMarkIndex.ReplaceOwnAsync(db, rep.Id, pgn, ct)) return;
        // Der Hintergrunddienst liest sie neu. Immer schreiben: er kann die alte Datei gerade gelesen haben und sie für aktuell erklären.
        index.MarksVersion = 0;
        db.Entry(index).Property(s => s.MarksVersion).IsModified = true;
    }

    private static MoveNote NoteOf(OwnLineNoteDto dto)
    {
        string? sign = string.IsNullOrEmpty(dto.Sign) ? null : dto.Sign, evaluation = string.IsNullOrEmpty(dto.Evaluation) ? null : dto.Evaluation;
        return OwnLineNotes.IsKnown(sign, evaluation) ? new MoveNote(sign, evaluation, OwnLineNotes.Clean(dto.Comment))
            : throw new DomainValidationException("Unknown annotation symbol.");
    }

    /// <summary>
    /// Stellt die eigene Datei wie vor dem Entfernen wieder her. Die Eingabe kommt vom Client: geschrieben wird nur die
    /// eigene Datei, nach denselben Prüfungen wie beim Hochladen, nur in der Form, die der Server selbst schreibt
    /// (<see cref="OwnLineNotes.IsOwnForm"/>) und nur in ein Schreibziel.
    /// </summary>
    public async Task RestoreAsync(int userId, int repertoireId, OwnLinesUndoDto undo, CancellationToken ct = default)
    {
        await UnderLockAsync(userId, repertoireId, async found =>
        {
            var rep = Writable(found, RepertoireWriteTarget.Both, undo.Supplement);
            if (Microseconds(undo.UpdatedAt) != Microseconds(rep.UpdatedAt))
                throw new ConflictException("The repertoire has changed since.") { Code = ApiErrorCodes.ChangedSince };
            var pgn = undo.Pgn ?? string.Empty;
            CheckSize(pgn);
            if (pgn.Contains('\0') || !RepertoireService.LooksLikePgn(pgn))
                throw new DomainValidationException("File does not appear to be valid PGN content.");
            if (PgnMoveTree.VariationDepthOf(pgn) > PgnMoveTree.MaxVariationDepth)
                throw new DomainValidationException($"PGN variations are nested too deeply (maximum {PgnMoveTree.MaxVariationDepth} levels).");
            // Das kann der Server nicht selbst geschrieben haben, und das nächste Speichern oder Entfernen verlöre es still.
            if (!OwnLineNotes.IsOwnForm(pgn))
                throw new DomainValidationException("This is not the text of an own file.");

            var files = await FilesAsync(rep.Id, ct);
            Write(rep, files.FirstOrDefault(f => f.IsOwnLines) ?? NewOwnFile(rep.Id, files.Count), pgn);
            await db.SaveChangesAsync(ct);
            return true;
        }, ct);

        await repertoires.InvalidateContentCachesAsync(userId, repertoireId);
    }

    /// <summary>Führt <paramref name="action"/> unter der Zeilensperre auf das eigene Repertoire aus (<c>null</c> = keines);
    /// wirft sie, wird nichts übernommen.</summary>
    private async Task<T> UnderLockAsync<T>(int userId, int repertoireId, Func<Repertoire?, Task<T>> action, CancellationToken ct)
    {
        if (!db.Database.IsRelational())
            return await action(await db.Repertoires.FirstOrDefaultAsync(r => r.Id == repertoireId && r.UserId == userId, ct));

        return await db.Database.CreateExecutionStrategy().ExecuteAsync(async () =>
        {
            db.ChangeTracker.Clear();
            await using var tx = await db.Database.BeginTransactionAsync(ct);
            var rows = await db.Repertoires
                .FromSqlInterpolated($"SELECT * FROM Repertoires WHERE Id = {repertoireId} AND UserId = {userId} FOR UPDATE")
                .ToListAsync(ct);
            var result = await action(rows.FirstOrDefault());
            await tx.CommitAsync(ct);
            return result;
        });
    }

    /// <summary>Besitz (404), Sperre, Schreibziel — in dieser Reihenfolge. <paramref name="wanted"/> = eine dieser Farben
    /// muss Schreibziel sein; mit <paramref name="supplement"/> („Ergänzung zu diesem Repertoire“) nicht, dann darf es nur keine
    /// Vorbereitung und nicht auf die andere Farbe festgelegt sein.</summary>
    private static Repertoire Writable(Repertoire? rep, RepertoireWriteTarget wanted, bool supplement)
    {
        if (rep == null) throw new NotFoundException("Repertoire not found.");
        if (rep.OwnLinesLocked)
            throw new ConflictException("Your own changes are locked for this repertoire.") { Code = ApiErrorCodes.OwnEditsLocked };
        if (supplement)
        {
            if (PrepHistoryService.IsPreparation(rep.Name, rep.OpponentJson))
                throw new DomainValidationException("A preparation repertoire cannot be a write target.") { Code = ApiErrorCodes.WriteTargetPrep };
            if (RepertoireChapterColors.Parse(rep.Color) is { } only && (wanted & RepertoireSelection.TargetOf(only)) == 0)
                throw new ConflictException("The repertoire is set to the other color.") { Code = ApiErrorCodes.RepertoireColor };
            return rep;
        }
        if ((rep.WriteTarget & wanted) == 0)
            throw new ConflictException("This repertoire is not the write target for this colour.") { Code = ApiErrorCodes.NotWriteTarget };
        return rep;
    }

    private static List<string> Canonical(List<string>? moves) =>
        (moves is { Count: > 0 and <= MaxPlies } ? ChessableTrainedLineService.BoardCanonicalSans(moves) : null)
        ?? throw new DomainValidationException($"Moves must be 1 to {MaxPlies} legal moves from the initial position.")
            { Code = ApiErrorCodes.InvalidMoves };

    private Task<List<RepertoireFile>> FilesAsync(int repertoireId, CancellationToken ct) =>
        db.RepertoireFiles.Where(f => f.RepertoireId == repertoireId).OrderBy(f => f.Id).ToListAsync(ct);

    private async Task<(List<RepertoireFile> Files, IReadOnlyDictionary<string, char> ChapterColors)> ContentAsync(
        Repertoire rep, CancellationToken ct)
    {
        var files = await FilesAsync(rep.Id, ct);
        var colors = (await RepertoireChapterColors.OwnAsync(db, rep.UserId, ct)).GetValueOrDefault(rep.Id);
        return (files, colors ?? new Dictionary<string, char>());
    }

    private Task<bool> IsCourseAsync(int repertoireId, CancellationToken ct) =>
        db.Repertoires.Where(RepertoireCourse.Rule).AnyAsync(r => r.Id == repertoireId, ct);

    private static IEnumerable<string> Courses(List<RepertoireFile> files) =>
        files.Where(f => !f.IsOwnLines).Select(f => RepertoirePgnCleanup.WithoutHidden(f.PgnContent));

    private static int CheckSize(string pgn)
    {
        var bytes = Encoding.UTF8.GetByteCount(pgn);
        return bytes <= RepertoireService.MaxFileSize ? bytes
            : throw new DomainValidationException($"File size exceeds maximum of {RepertoireService.MaxFileSize / 1024 / 1024} MB.");
    }

    private RepertoireFile NewOwnFile(int repertoireId, int fileCount)
    {
        if (fileCount >= RepertoireService.MaxFilesPerRepertoire)
            throw new DomainValidationException($"Maximum of {RepertoireService.MaxFilesPerRepertoire} files per repertoire reached.");
        var own = new RepertoireFile { RepertoireId = repertoireId, FileName = FileName, IsOwnLines = true };
        db.RepertoireFiles.Add(own);
        return own;
    }

    /// <summary>Setzt den Text der Datei und den Stand des Repertoires (ohne zu speichern).</summary>
    private static void Write(Repertoire rep, RepertoireFile own, string pgn)
    {
        own.FileSize = CheckSize(pgn);
        own.PgnContent = pgn;

        // Auf Mikrosekunden wie die Spalte datetime(6): der Wert geht als „undo.updatedAt“ hinaus und wird verglichen.
        var now = new DateTime(Microseconds(DateTime.UtcNow) * TimeSpan.TicksPerMicrosecond, DateTimeKind.Utc);
        // Eine gültige Markierung „nichts im Cache“ sagt etwas über die Kursdateien — die ändern sich hier nicht.
        if (rep.CacheMissAt >= rep.UpdatedAt) rep.CacheMissAt = now;
        rep.UpdatedAt = now;   // ImportVersion bleibt: die Kursdateien sind nicht neu aufbereitet
    }

    private static long Microseconds(DateTime value) =>
        (value.Kind == DateTimeKind.Local ? value.ToUniversalTime() : value).Ticks / TimeSpan.TicksPerMicrosecond;

    private async Task<OwnLineResultDto> ApplyAsync(Repertoire? found, char color, SaveOwnLineDto dto, CancellationToken ct)
    {
        var rep = Writable(found, RepertoireSelection.TargetOf(color), dto.Supplement);
        var moves = Canonical(dto.Moves);

        if (dto.Notes?.Any(n => n is null || n.Ply < 1 || n.Ply > moves.Count) == true)
            throw new DomainValidationException("Notes must belong to one of the moves.");
        var notes = dto.Notes?.GroupBy(n => n.Ply).ToDictionary(g => g.Key - 1, g => NoteOf(g.Last()));

        var (files, chapterColors) = await ContentAsync(rep, ct);
        var own = files.FirstOrDefault(f => f.IsOwnLines);
        var request = new OwnLinesMerger.Request(rep.Name, color, moves, dto.Chapter, !dto.Supplement && await IsCourseAsync(rep.Id, ct),
            RepertoireChapterColors.Parse(rep.Color), notes);
        var direct = dto is { Supplement: true, Direct: true } ? await DirectFileAsync(rep, files, moves, ct) : null;
        var (original, written) = direct == null ? ("", own?.PgnContent) : DirectLines.Split(direct.PgnContent);
        var merged = OwnLinesMerger.Merge(request, direct == null ? Courses(files) : Others(files, direct, original), written, chapterColors);
        if (merged.OwnPgn is not { } pgn) return new OwnLineResultDto(merged.Outcome, merged.LineKey);
        if (direct == null && merged.Outcome == OwnLinesMerger.Unchanged)
        {
            await WriteNotesAsync(rep, own!, pgn, ct);
            await db.SaveChangesAsync(ct);
            return new OwnLineResultDto(merged.Outcome, merged.LineKey);
        }

        if (direct != null) Write(rep, direct, DirectLines.Join(original, pgn));
        else Write(rep, own ?? NewOwnFile(rep.Id, files.Count), pgn);
        if (merged.RetiredKeys.Count > 0)
            await MoveLineStateAsync(rep.Id, merged.RetiredKeys, merged.LineKey, merged.KeyInUse, rep.UpdatedAt, ct);
        await db.SaveChangesAsync(ct);
        return new OwnLineResultDto(merged.Outcome, merged.LineKey);
    }

    /// <summary>Lernstand und Flashcard-Markierungen ALLER Nutzer des Repertoires auf den neuen Schlüssel: je Nutzer zieht
    /// die Zeile der längsten ersetzten Linie um (Stufe bleibt, sofort fällig), die übrigen alten fallen weg. Steht unter dem
    /// neuen Schlüssel schon eine, gewinnt sie nur, wenn eine andere Linie ihn trägt (<paramref name="keyInUse"/>); sonst ist sie
    /// von früher, und der aktuelle Stand gilt.</summary>
    private async Task MoveLineStateAsync(int repertoireId, IReadOnlyList<string> oldKeys, string newKey, bool keyInUse, DateTime now,
        CancellationToken ct)
    {
        var order = oldKeys.ToList();
        var (cards, marks) = await LineStateAsync(repertoireId, order.Append(newKey), ct);
        foreach (var user in cards)
        {
            var old = user.Where(c => c.CardKey != newKey).OrderBy(c => order.IndexOf(c.CardKey)).ToList();
            if (old.Count == 0) continue;
            var present = user.SingleOrDefault(c => c.CardKey == newKey);
            if (present == null || !keyInUse)
            {
                if (present != null) db.RepertoireCardStates.Remove(present);
                old[0].CardKey = newKey;
                old[0].DueAt = now;
                old[0].ByPosition = false;   // die neuen Züge haben noch keinen Stand
                old.RemoveAt(0);
            }
            db.RepertoireCardStates.RemoveRange(old);
        }

        foreach (var user in marks)
        {
            var old = user.Where(m => m.LineKey != newKey).OrderBy(m => order.IndexOf(m.LineKey)).ToList();
            if (old.Count > 0 && old.Count == user.Count())
            {
                old[0].LineKey = newKey;
                old.RemoveAt(0);
            }
            db.RepertoireFlashcardMarks.RemoveRange(old);
        }
    }

    /// <summary>Gegenstück beim Verkürzen: Lernstand und Markierung ALLER Nutzer auf die Restlinie KOPIEREN — die alten Zeilen
    /// bleiben für <see cref="RestoreAsync"/> stehen. Bei mehreren entfernten Linien gilt die höchste Stufe. Fällig ist sie
    /// wie nach dem letzten Training: das Verlängern hatte sie sofort fällig gemacht, der Grund ist mit den Zügen weg.
    /// Den Schlüssel der Restlinie trägt hier keine andere Linie: was schon darunter steht, ist von früher.</summary>
    private async Task CopyLineStateAsync(Repertoire rep, IReadOnlyList<string> removedKeys, string restKey, CancellationToken ct)
    {
        var repertoireId = rep.Id;
        var (cards, marks) = await LineStateAsync(repertoireId, removedKeys.Append(restKey), ct);
        var users = cards.Select(u => u.Key).ToList();
        var intervals = await db.RepertoireSrSettings.AsNoTracking().Where(s => users.Contains(s.UserId))
            .ToDictionaryAsync(s => s.UserId, s => s.IntervalsJson, ct);
        foreach (var user in cards)
        {
            var best = user.Where(c => c.CardKey != restKey).OrderByDescending(c => c.Level).ThenByDescending(c => c.LastReviewedAt).FirstOrDefault();
            if (best == null) continue;
            var rest = user.SingleOrDefault(c => c.CardKey == restKey);
            if (rest == null)
                db.RepertoireCardStates.Add(rest = new RepertoireCardState { UserId = user.Key, RepertoireId = repertoireId, CardKey = restKey });
            (rest.ExpectedMove, rest.Level, rest.InPool, rest.Paused, rest.ByPosition) = (best.ExpectedMove, best.Level, best.InPool, best.Paused, best.ByPosition);
            (rest.Reps, rest.Lapses, rest.IntervalDays, rest.Ease) = (best.Reps, best.Lapses, best.IntervalDays, best.Ease);
            var due = RepertoireTrainingService.DueFromLastReview(best,
                RepertoireTrainingService.EffectiveHours(rep.SrIntervalsJson, intervals.GetValueOrDefault(user.Key)));
            (rest.DueAt, rest.LastReviewedAt) = (due > best.DueAt ? due.Value : best.DueAt, best.LastReviewedAt);
        }

        foreach (var user in marks.Where(u => u.All(m => m.LineKey != restKey)))
            db.RepertoireFlashcardMarks.Add(new RepertoireFlashcardMark { UserId = user.Key, RepertoireId = repertoireId, LineKey = restKey });
    }

    private async Task<(List<IGrouping<int, RepertoireCardState>> Cards, List<IGrouping<int, RepertoireFlashcardMark>> Marks)> LineStateAsync(
        int repertoireId, IEnumerable<string> lineKeys, CancellationToken ct)
    {
        var keys = lineKeys.ToList();
        var cards = await db.RepertoireCardStates.Where(c => c.RepertoireId == repertoireId && keys.Contains(c.CardKey)).ToListAsync(ct);
        var marks = await db.RepertoireFlashcardMarks.Where(m => m.RepertoireId == repertoireId && keys.Contains(m.LineKey)).ToListAsync(ct);
        return (cards.GroupBy(c => c.UserId).ToList(), marks.GroupBy(m => m.UserId).ToList());
    }
}
