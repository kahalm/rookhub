using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.Courses;

namespace RookHub.Api.Services.Accounts;

/// <summary>
/// Gast-Übernahme (1.183.0): der Lernstand in den persönlichen Kursbüchern des Gasts — Chessable-Kursbücher
/// (<c>chessable-u{gast}-{bid}.pgn</c>) und Kurse anderer Lernseiten mit Ziel Kurs (<c>&lt;quelle&gt;-u{gast}-&lt;kurs&gt;.pgn</c>) —
/// wandert in die gleichnamigen Kurse des Kontos, die die Übernahme vorher per Import angelegt/aktualisiert hat. Jede
/// Fortschrittszeile wird auf die Aufgabe des ZIEL-Kurses umgehängt (Zuordnung <see cref="CourseLineIdentity.MapRows"/>), als KOPIE: die
/// Gast-Zeilen bleiben am Gast wie der Rest der Übernahme.
/// <list type="bullet">
/// <item>Gelöste Linien (<c>CoursePuzzleResults</c>), gesehene Info-Linien, Karteikarten-Merker, Woodpecker-Lösepunkte,
/// Linien-Neustarts: je Konto und Linie eine Zeile — fehlt sie, kommt die Gast-Zeile dazu, sonst gewinnt die neuere.</item>
/// <item>Versuche (<c>CourseAttempts</c>, <c>BookPuzzleAttempts</c>): zusammengeführt, gleiche Versuche (Linie, Zeitpunkt,
/// Ergebnis, Modus) nur einmal.</item>
/// <item>Kursstand (<c>CourseProgresses</c>) und Anheften (<c>CoursePins</c>): je Kurs; vorhandener Stand des Kontos bleibt,
/// außer der Gast-Stand ist neuer.</item>
/// </list>
/// Woodpecker-Pläne/-Sammlungen kann ein Gast nicht anlegen (nur Extension-Scope) — nichts zu tun.
/// </summary>
public static class GuestCourseProgressMerger
{
    /// <summary>Paare (Gast-Kurs, Konto-Kurs) aus den Dateinamen; nur Kurse, die das Konto (nach dem Import) wirklich hat.</summary>
    internal static async Task<List<(int GuestBookId, int TargetBookId)>> BookPairsAsync(AppDbContext db, int guestId, int targetId,
        CancellationToken ct)
    {
        var guestMarker = $"-u{guestId.ToString(System.Globalization.CultureInfo.InvariantCulture)}-";
        var targetMarker = $"-u{targetId.ToString(System.Globalization.CultureInfo.InvariantCulture)}-";
        var guestBooks = await db.Books.AsNoTracking().Where(b => b.OwnerUserId == guestId && b.FileName.Contains(guestMarker))
            .Select(b => new { b.Id, b.FileName }).ToListAsync(ct);
        var pairs = new List<(int, int)>();
        foreach (var g in guestBooks)
        {
            var i = g.FileName.IndexOf(guestMarker, StringComparison.Ordinal);
            if (i <= 0) continue;
            var targetFile = g.FileName[..i] + targetMarker + g.FileName[(i + guestMarker.Length)..];
            var targetBookId = await db.Books.AsNoTracking().Where(b => b.OwnerUserId == targetId && b.FileName == targetFile)
                .Select(b => (int?)b.Id).FirstOrDefaultAsync(ct);
            if (targetBookId is int t) pairs.Add((g.Id, t));
        }
        return pairs;
    }

    /// <summary>Die Linien eines Kurses mit dem, woran <see cref="CourseLineIdentity"/> sie erkennt, und sein Roh-PGN.</summary>
    private static async Task<(string File, List<BookPuzzle> Lines, string? Source)> CourseAsync(AppDbContext db, int bookId, CancellationToken ct)
    {
        var lines = await db.BookPuzzles.AsNoTracking().Where(p => p.BookId == bookId)
            .Select(p => new { p.Id, p.LineId, p.Round, p.Fen, p.Moves, p.StartPly, p.Title, p.Chapter, p.Comment, p.Quiz, p.ChessableOid })
            .ToListAsync(ct);
        return (await db.Books.AsNoTracking().Where(b => b.Id == bookId).Select(b => b.FileName).FirstAsync(ct),
            lines.Select(p => new BookPuzzle
            {
                Id = p.Id, LineId = p.LineId, Round = p.Round, Fen = p.Fen, Moves = p.Moves, StartPly = p.StartPly, Title = p.Title,
                Chapter = p.Chapter, Comment = p.Comment, Quiz = p.Quiz, ChessableOid = p.ChessableOid,
            }).ToList(),
            await db.BookSources.AsNoTracking().Where(b => b.Id == bookId).Select(b => b.SourcePgn).FirstOrDefaultAsync(ct));
    }

    /// <summary>Gast-Linie → Konto-Linie (<see cref="CourseLineIdentity.MapRows"/>). Was dort keine Entsprechung hat, bleibt nur am Gast.</summary>
    internal static async Task<Dictionary<int, int>> MapLinesAsync(AppDbContext db, int guestBook, int targetBook, CancellationToken ct)
    {
        var (guestFile, guest, guestSource) = await CourseAsync(db, guestBook, ct);
        var (targetFile, target, targetSource) = await CourseAsync(db, targetBook, ct);
        return CourseLineIdentity.MapRows(guestFile, guest, guestSource, targetFile, target, targetSource);
    }

    /// <summary>Kopiert den Lernstand aller Kurs-Paare; Rückgabe = übernommene bzw. aktualisierte Zeilen.</summary>
    public static async Task<int> MergeAsync(AppDbContext db, int guestId, int targetId, CancellationToken ct = default)
    {
        var n = 0;
        foreach (var (guestBook, targetBook) in await BookPairsAsync(db, guestId, targetId, ct))
        {
            var map = await MapLinesAsync(db, guestBook, targetBook, ct);
            n += await BookLevelAsync(db, guestId, targetId, guestBook, targetBook, ct);
            if (map.Count > 0) n += await LineLevelAsync(db, guestId, targetId, guestBook, targetBook, map, ct);
            await db.SaveChangesAsync(ct);
        }
        return n;
    }

    private static async Task<int> BookLevelAsync(AppDbContext db, int guestId, int targetId, int guestBook, int targetBook, CancellationToken ct)
    {
        var n = 0;
        var gp = await db.CourseProgresses.AsNoTracking().FirstOrDefaultAsync(p => p.UserId == guestId && p.BookId == guestBook, ct);
        if (gp is not null)
        {
            var tp = await db.CourseProgresses.FirstOrDefaultAsync(p => p.UserId == targetId && p.BookId == targetBook, ct);
            if (tp is null)
            {
                db.CourseProgresses.Add(new CourseProgress
                {
                    UserId = targetId, BookId = targetBook, LastMode = gp.LastMode, CreatedAt = gp.CreatedAt, UpdatedAt = gp.UpdatedAt,
                    ResetAt = gp.ResetAt, SkipInfoLines = gp.SkipInfoLines, RetryFailedAt = gp.RetryFailedAt,
                });
                n++;
            }
            else if (gp.UpdatedAt > tp.UpdatedAt)
            {
                tp.LastMode = gp.LastMode;
                tp.UpdatedAt = gp.UpdatedAt;
                tp.ResetAt = Max(tp.ResetAt, gp.ResetAt);
                tp.SkipInfoLines = gp.SkipInfoLines;
                tp.RetryFailedAt = Max(tp.RetryFailedAt, gp.RetryFailedAt);
                n++;
            }
        }
        var gpin = await db.CoursePins.AsNoTracking().FirstOrDefaultAsync(p => p.UserId == guestId && p.BookId == guestBook, ct);
        if (gpin is not null && !await db.CoursePins.AnyAsync(p => p.UserId == targetId && p.BookId == targetBook, ct))
        {
            db.CoursePins.Add(new CoursePin { UserId = targetId, BookId = targetBook, PinnedAt = gpin.PinnedAt });
            n++;
        }
        return n;
    }

    private static DateTime? Max(DateTime? a, DateTime? b) => a is null ? b : b is null ? a : (a > b ? a : b);

    private static async Task<int> LineLevelAsync(AppDbContext db, int guestId, int targetId, int guestBook, int targetBook,
        Dictionary<int, int> map, CancellationToken ct)
    {
        var n = 0;

        // Gelöste Linien: je Konto und Linie eine Zeile; die neuere Lösung gewinnt.
        var ownResults = await db.CoursePuzzleResults.Where(r => r.UserId == targetId && r.BookId == targetBook)
            .ToDictionaryAsync(r => r.BookPuzzleId, ct);
        foreach (var r in await db.CoursePuzzleResults.AsNoTracking().Where(r => r.UserId == guestId && r.BookId == guestBook).ToListAsync(ct))
        {
            if (!map.TryGetValue(r.BookPuzzleId, out var to)) continue;
            if (!ownResults.TryGetValue(to, out var own))
            {
                ownResults[to] = own = new CoursePuzzleResult { UserId = targetId, BookId = targetBook, BookPuzzleId = to, SolvedAt = r.SolvedAt, TimeSeconds = r.TimeSeconds };
                db.CoursePuzzleResults.Add(own);
                n++;
            }
            else if (r.SolvedAt > own.SolvedAt) { own.SolvedAt = r.SolvedAt; own.TimeSeconds = r.TimeSeconds; n++; }
        }

        var ownInfo = (await db.CourseInfoViews.Where(v => v.UserId == targetId && v.BookId == targetBook).ToListAsync(ct))
            .ToDictionary(v => v.BookPuzzleId);
        foreach (var v in await db.CourseInfoViews.AsNoTracking().Where(v => v.UserId == guestId && v.BookId == guestBook).ToListAsync(ct))
        {
            if (!map.TryGetValue(v.BookPuzzleId, out var to)) continue;
            if (!ownInfo.TryGetValue(to, out var own))
            {
                ownInfo[to] = new CourseInfoView { UserId = targetId, BookId = targetBook, BookPuzzleId = to, SeenAt = v.SeenAt };
                db.CourseInfoViews.Add(ownInfo[to]);
                n++;
            }
            else if (v.SeenAt > own.SeenAt) { own.SeenAt = v.SeenAt; n++; }
        }

        var ownMarks = (await db.CourseFlashcardMarks.Where(m => m.UserId == targetId && m.BookId == targetBook).Select(m => m.BookPuzzleId)
            .ToListAsync(ct)).ToHashSet();
        foreach (var m in await db.CourseFlashcardMarks.AsNoTracking().Where(m => m.UserId == guestId && m.BookId == guestBook).ToListAsync(ct))
        {
            if (!map.TryGetValue(m.BookPuzzleId, out var to) || !ownMarks.Add(to)) continue;
            db.CourseFlashcardMarks.Add(new CourseFlashcardMark { UserId = targetId, BookId = targetBook, BookPuzzleId = to, CreatedAt = m.CreatedAt });
            n++;
        }

        var ownPoints = (await db.WoodpeckerSolvePoints.Where(p => p.UserId == targetId && p.BookId == targetBook).ToListAsync(ct))
            .ToDictionary(p => p.BookPuzzleId);
        foreach (var p in await db.WoodpeckerSolvePoints.AsNoTracking().Where(p => p.UserId == guestId && p.BookId == guestBook).ToListAsync(ct))
        {
            if (!map.TryGetValue(p.BookPuzzleId, out var to)) continue;
            if (!ownPoints.TryGetValue(to, out var own))
            {
                ownPoints[to] = new WoodpeckerSolvePoint { UserId = targetId, BookId = targetBook, BookPuzzleId = to, MoveCount = p.MoveCount, LineKey = p.LineKey, UpdatedAt = p.UpdatedAt };
                db.WoodpeckerSolvePoints.Add(ownPoints[to]);
                n++;
            }
            else if (p.UpdatedAt > own.UpdatedAt) { own.MoveCount = p.MoveCount; own.LineKey = p.LineKey; own.UpdatedAt = p.UpdatedAt; n++; }
        }

        // Linien-Neustarts: je Linie der jüngste zählt.
        var ownResets = (await db.CourseLineResets.Where(x => x.UserId == targetId && x.BookId == targetBook).ToListAsync(ct))
            .GroupBy(x => x.BookPuzzleId).ToDictionary(g => g.Key, g => g.Max(x => x.ResetAt));
        foreach (var x in await db.CourseLineResets.AsNoTracking().Where(x => x.UserId == guestId && x.BookId == guestBook).ToListAsync(ct))
        {
            if (!map.TryGetValue(x.BookPuzzleId, out var to)) continue;
            if (ownResets.TryGetValue(to, out var at) && at >= x.ResetAt) continue;
            db.CourseLineResets.Add(new CourseLineReset { UserId = targetId, BookId = targetBook, BookPuzzleId = to, ResetAt = x.ResetAt });
            ownResets[to] = x.ResetAt;
            n++;
        }

        // Versuche: zusammenführen ohne Doppel (Linie, Zeitpunkt, Ergebnis, Modus).
        var ownAttempts = (await db.CourseAttempts.AsNoTracking().Where(a => a.UserId == targetId && a.BookId == targetBook)
            .Select(a => new { a.BookPuzzleId, a.AttemptedAt, a.Solved, a.Mode }).ToListAsync(ct))
            .Select(a => (a.BookPuzzleId, a.AttemptedAt, a.Solved, a.Mode)).ToHashSet();
        foreach (var a in await db.CourseAttempts.AsNoTracking().Where(a => a.UserId == guestId && a.BookId == guestBook).ToListAsync(ct))
        {
            if (!map.TryGetValue(a.BookPuzzleId, out var to) || !ownAttempts.Add((to, a.AttemptedAt, a.Solved, a.Mode))) continue;
            db.CourseAttempts.Add(new CourseAttempt
            {
                UserId = targetId, BookId = targetBook, BookPuzzleId = to, Solved = a.Solved, TimeSeconds = a.TimeSeconds,
                AttemptedAt = a.AttemptedAt, HintsUsed = a.HintsUsed, Mode = a.Mode,
            });
            n++;
        }

        var guestPuzzleIds = map.Keys.ToList();
        var targetPuzzleIds = map.Values.Distinct().ToList();
        var ownBpa = (await db.BookPuzzleAttempts.AsNoTracking().Where(a => a.UserId == targetId && targetPuzzleIds.Contains(a.BookPuzzleId))
            .Select(a => new { a.BookPuzzleId, a.AttemptedAt, a.Solved, a.Mode }).ToListAsync(ct))
            .Select(a => (a.BookPuzzleId, a.AttemptedAt, a.Solved, a.Mode)).ToHashSet();
        foreach (var a in await db.BookPuzzleAttempts.AsNoTracking().Where(a => a.UserId == guestId && guestPuzzleIds.Contains(a.BookPuzzleId)).ToListAsync(ct))
        {
            var to = map[a.BookPuzzleId];
            if (!ownBpa.Add((to, a.AttemptedAt, a.Solved, a.Mode))) continue;
            db.BookPuzzleAttempts.Add(new BookPuzzleAttempt
            {
                BookPuzzleId = to, UserId = targetId, Solved = a.Solved, TimeSeconds = a.TimeSeconds, AttemptedAt = a.AttemptedAt,
                HintsUsed = a.HintsUsed, Mode = a.Mode,
            });
            n++;
        }
        return n;
    }
}
