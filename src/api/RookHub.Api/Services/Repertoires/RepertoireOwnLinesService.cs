using System.Text;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Chessable;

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
        OwnLineResultDto result;
        if (!db.Database.IsRelational())
        {
            var rep = await db.Repertoires.FirstOrDefaultAsync(r => r.Id == repertoireId && r.UserId == userId, ct);
            result = await ApplyAsync(rep, color, dto, ct);
        }
        else
        {
            result = await db.Database.CreateExecutionStrategy().ExecuteAsync(async () =>
            {
                db.ChangeTracker.Clear();
                await using var tx = await db.Database.BeginTransactionAsync(ct);
                var rows = await db.Repertoires
                    .FromSqlInterpolated($"SELECT * FROM Repertoires WHERE Id = {repertoireId} AND UserId = {userId} FOR UPDATE")
                    .ToListAsync(ct);
                var saved = await ApplyAsync(rows.FirstOrDefault(), color, dto, ct);
                await tx.CommitAsync(ct);
                return saved;
            });
        }

        // Erst nach dem Commit: sonst könnte eine Suche den alten Stand gleich wieder in den Cache legen. Der
        // Stellungsindex erkennt die Änderung an UpdatedAt und baut wie nach einem Hochladen neu.
        if (result.Result != OwnLinesMerger.Unchanged)
            await repertoires.InvalidateContentCachesAsync(userId, repertoireId);
        return result;
    }

    private async Task<OwnLineResultDto> ApplyAsync(Repertoire? rep, char color, SaveOwnLineDto dto, CancellationToken ct)
    {
        if (rep == null) throw new NotFoundException("Repertoire not found.");
        if (rep.OwnEditsLocked)
            throw new ConflictException("Your own changes are locked for this repertoire.") { Code = ApiErrorCodes.OwnEditsLocked };
        var wanted = color == 'w' ? RepertoireWriteTarget.White : RepertoireWriteTarget.Black;
        if ((rep.WriteTarget & wanted) == 0)
            throw new ConflictException("This repertoire is not the write target for this colour.") { Code = ApiErrorCodes.NotWriteTarget };
        var moves = (dto.Moves is { Count: > 0 and <= MaxPlies } ? ChessableTrainedLineService.BoardCanonicalSans(dto.Moves) : null)
            ?? throw new DomainValidationException($"Moves must be 1 to {MaxPlies} legal moves from the initial position.")
                { Code = ApiErrorCodes.InvalidMoves };

        var files = await db.RepertoireFiles.Where(f => f.RepertoireId == rep.Id).OrderBy(f => f.Id).ToListAsync(ct);
        var own = files.FirstOrDefault(f => f.IsOwnLines);
        var chapterColors = (await RepertoireChapterColors.OwnAsync(db, rep.UserId, ct)).GetValueOrDefault(rep.Id)
            ?? new Dictionary<string, char>();
        var merged = OwnLinesMerger.Merge(new OwnLinesMerger.Request(rep.Name, color, moves, dto.Chapter),
            files.Where(f => !f.IsOwnLines).Select(f => RepertoirePgnCleanup.WithoutHidden(f.PgnContent)),
            own?.PgnContent, chapterColors);
        if (merged.OwnPgn is not { } pgn) return new OwnLineResultDto(merged.Outcome, merged.LineKey);

        var bytes = Encoding.UTF8.GetByteCount(pgn);
        if (bytes > RepertoireService.MaxFileSize)
            throw new DomainValidationException($"File size exceeds maximum of {RepertoireService.MaxFileSize / 1024 / 1024} MB.");
        if (own == null)
        {
            if (files.Count >= RepertoireService.MaxFilesPerRepertoire)
                throw new DomainValidationException($"Maximum of {RepertoireService.MaxFilesPerRepertoire} files per repertoire reached.");
            own = new RepertoireFile { RepertoireId = rep.Id, FileName = FileName, IsOwnLines = true };
            db.RepertoireFiles.Add(own);
        }
        own.PgnContent = pgn;
        own.FileSize = bytes;

        var now = DateTime.UtcNow;
        // Eine gültige Markierung „nichts im Cache“ sagt etwas über die Kursdateien — die ändern sich hier nicht.
        if (rep.CacheMissAt >= rep.UpdatedAt) rep.CacheMissAt = now;
        rep.UpdatedAt = now;   // ImportVersion bleibt: die Kursdateien sind nicht neu aufbereitet

        if (merged.RetiredKeys.Count > 0)
            await MoveLineStateAsync(rep.Id, merged.RetiredKeys, merged.LineKey, now, ct);
        await db.SaveChangesAsync(ct);
        return new OwnLineResultDto(merged.Outcome, merged.LineKey);
    }

    /// <summary>Lernstand und Flashcard-Markierungen ALLER Nutzer des Repertoires auf den neuen Schlüssel: je Nutzer zieht
    /// die Zeile der längsten ersetzten Linie um (Stufe bleibt, sofort fällig), eine vorhandene unter dem neuen Schlüssel
    /// gewinnt, die übrigen alten fallen weg.</summary>
    private async Task MoveLineStateAsync(int repertoireId, IReadOnlyList<string> oldKeys, string newKey, DateTime now,
        CancellationToken ct)
    {
        var order = oldKeys.ToList();
        var keys = order.Append(newKey).ToList();

        var cards = await db.RepertoireCardStates
            .Where(c => c.RepertoireId == repertoireId && keys.Contains(c.CardKey)).ToListAsync(ct);
        foreach (var user in cards.GroupBy(c => c.UserId))
        {
            var old = user.Where(c => c.CardKey != newKey).OrderBy(c => order.IndexOf(c.CardKey)).ToList();
            if (old.Count > 0 && old.Count == user.Count())
            {
                old[0].CardKey = newKey;
                old[0].DueAt = now;
                old.RemoveAt(0);
            }
            db.RepertoireCardStates.RemoveRange(old);
        }

        var marks = await db.RepertoireFlashcardMarks
            .Where(m => m.RepertoireId == repertoireId && keys.Contains(m.LineKey)).ToListAsync(ct);
        foreach (var user in marks.GroupBy(m => m.UserId))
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
}
