using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.DTOs.Courses;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Puzzles;

namespace RookHub.Api.Services.Courses;

/// <summary>„Ab hier gelöst“ (1.114.0): eigener Lösungspunkt je Nutzer und Aufgabe, siehe <see cref="WoodpeckerSolvePoint"/>.</summary>
public partial class WoodpeckerService
{
    /// <summary>Setzt (<c>MoveCount</c>) oder löscht (<c>null</c>) den Punkt und stellt die Wertung des gerade offenen,
    /// gescheiterten Versuchs passend um. Angefasst wird nur der Versuch dieses Plans im LAUFENDEN Zyklus, dessen gemeldete
    /// Werte passen; ein von Haus aus gelöster Versuch bleibt immer gelöst.</summary>
    public async Task<WoodpeckerSolvePointResultDto> SetSolvePointAsync(int userId, int planId, int bookPuzzleId, SetWoodpeckerSolvePointDto dto,
        CancellationToken ct = default, bool isAdmin = false, int utcOffsetMinutes = 0)
    {
        var plan = await LoadAsync(userId, planId, ct);
        EnsureNotArchived(plan);
        var line = await _db.BookPuzzles.AsNoTracking().FirstOrDefaultAsync(bp => bp.Id == bookPuzzleId, ct);
        if (line?.BookId is not { } bookId || line.IsInfoOnly || plan.Books.All(b => b.BookId != bookId)
            || !await WoodpeckerLineAccess.CanPlayAsync(_db, plan, line.Id, bookId, isAdmin, ct))
            throw new NotFoundException("Puzzle not found.");
        if (dto.MoveCount is { } wanted && !IsSolvePoint(line, wanted))
            throw new DomainValidationException("This move cannot be the end of the solution.");
        // Erst nach der Wertung (Lösung bekannt): ohne Versuch im laufenden Zyklus gibt es nichts festzulegen.
        var cycle = Current(plan).Number;
        var attempt = await _db.WoodpeckerAttempts.FirstOrDefaultAsync(
            a => a.PlanId == planId && a.Cycle == cycle && a.BookPuzzleId == bookPuzzleId, ct)
            ?? throw new ConflictException("Solve this puzzle first.");

        if (!await SavePointAsync())
        {
            // Paralleler Doppel-Klick hat die Zeile angelegt: noch einmal auf dem gespeicherten Stand.
            plan = await LoadAsync(userId, planId, ct);
            attempt = await _db.WoodpeckerAttempts.FirstAsync(a => a.Id == attempt.Id, ct);
            await SavePointAsync();
        }
        return new WoodpeckerSolvePointResultDto { Plan = await BuildDtoAsync(plan, utcOffsetMinutes, ct), AttemptSolved = attempt.Solved };

        async Task<bool> SavePointAsync()
        {
            var point = await _db.WoodpeckerSolvePoints.FirstOrDefaultAsync(p => p.UserId == userId && p.BookPuzzleId == bookPuzzleId, ct);
            if (dto.MoveCount is not { } count)
            {
                if (point != null) _db.WoodpeckerSolvePoints.Remove(point);
            }
            else
            {
                if (point == null)
                    _db.WoodpeckerSolvePoints.Add(point = new WoodpeckerSolvePoint { UserId = userId, BookId = bookId, BookPuzzleId = bookPuzzleId });
                point.BookId = bookId;
                point.MoveCount = count;
                point.LineKey = LineKey(line);
                point.UpdatedAt = Now;
            }
            if (dto.Attempt is { } open && open.Cycle == cycle) Regrade(attempt, open);
            return await _db.SaveIgnoringUniqueRaceAsync(ct: ct);
        }
    }

    private static void Regrade(WoodpeckerAttempt a, WoodpeckerOpenAttemptDto open)
    {
        var regraded = a.FailedTimeSeconds != null;
        if (a.Solved && !regraded) return;
        var reported = AttemptRecording.From(false, open.TimeSeconds, open.HintsUsed, null);
        if ((a.FailedTimeSeconds ?? a.TimeSeconds) != reported.TimeSeconds || (a.FailedHintsUsed ?? a.HintsUsed) != reported.HintsUsed)
            return;   // Versuch eines anderen Geräts bzw. aus dem Kurs übernommen: dort ist nicht bekannt, wo der Fehler lag
        // Alle drei Tipps zu einem Zug = nicht gelöst, auch bis zum eigenen Punkt.
        if (open.Solved && open.SolvedHints < AttemptRecording.MaxHints)
        {
            var solved = AttemptRecording.From(true, Math.Min(open.SolvedSeconds, reported.TimeSeconds), open.SolvedHints, null);
            (a.Solved, a.TimeSeconds, a.HintsUsed) = (true, solved.TimeSeconds, solved.HintsUsed);
            (a.FailedTimeSeconds, a.FailedHintsUsed) = (reported.TimeSeconds, reported.HintsUsed);
        }
        else if (regraded)
        {
            (a.Solved, a.TimeSeconds, a.HintsUsed) = (false, reported.TimeSeconds, reported.HintsUsed);
            (a.FailedTimeSeconds, a.FailedHintsUsed) = (null, null);
        }
    }

    /// <summary>Gültiger Punkt des Nutzers zu dieser Linie; passt er nach einer Buchänderung nicht mehr, <c>null</c>.</summary>
    private async Task<int?> SolvePointAsync(int userId, BookPuzzle line, CancellationToken ct)
    {
        var p = await _db.WoodpeckerSolvePoints.AsNoTracking().Where(x => x.UserId == userId && x.BookPuzzleId == line.Id)
            .Select(x => new { x.MoveCount, x.LineKey }).FirstOrDefaultAsync(ct);
        return p != null && p.LineKey == LineKey(line) && IsSolvePoint(line, p.MoveCount) ? p.MoveCount : null;
    }

    /// <summary>Nach einem eigenen Zug des Lösers (<c>StartPly</c> &lt; 0: ab moves[0], sonst ab moves[StartPly+1]) oder
    /// am Linienende.</summary>
    internal static bool IsSolvePoint(BookPuzzle line, int moveCount)
    {
        var length = (line.Moves ?? "").Split(' ', StringSplitOptions.RemoveEmptyEntries).Length;
        var first = line.StartPly < 0 ? 0 : line.StartPly + 1;
        return moveCount > first && moveCount <= length && (moveCount == length || (moveCount - 1 - first) % 2 == 0);
    }

    private static string LineKey(BookPuzzle line) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes($"{line.StartPly}|{line.Fen}|{line.Moves}")));
}
