using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Ebooks;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Puzzles;

namespace RookHub.Api.Services.Ebooks;

/// <summary>
/// Gespeicherte Stockfish-Linien ohne Matt hinten kürzen (<c>ebooks.manage</c>, Bestandslauf zu <see cref="EbookEngineLineEnd"/>):
/// wo die Linie endet, rechnet der Aufrufer vorher. Hier wird NUR gekürzt — Bewertung, Prüfstand und Quelle bleiben, das Buch
/// wird nicht zur Prüfung eingereiht. Der alte Wert steht in <see cref="EbookSolutionCorrection"/> (<see cref="Reason"/>) und
/// lässt sich mit <see cref="RestoreAsync"/> zurückholen.
/// </summary>
public static class EbookSolutionShorten
{
    public const string Reason = "shorten";

    public static async Task<EbookShortenSolutionsResultDto> ApplyAsync(AppDbContext db, int userId, EbookShortenSolutionsDto dto, CancellationToken ct = default)
    {
        var items = dto.Items ?? new();
        var ids = Ids(items.Select(i => i.DiagramId));
        var diagrams = await db.EbookDiagrams.Where(d => ids.Contains(d.Id)).ToDictionaryAsync(d => d.Id, ct);
        var result = new EbookShortenSolutionsResultDto { DryRun = dto.DryRun };
        var seen = new HashSet<int>();
        var changed = new List<EbookDiagram>();
        foreach (var item in items)
        {
            if (!diagrams.TryGetValue(item.DiagramId, out var d)) { Add(result, item.DiagramId, "notfound"); continue; }
            if (!seen.Add(d.Id)) { Add(result, d.Id, "invalid", error: "Duplicate diagram id."); continue; }
            var old = Split(item.Uci);
            if (item.Plies < 1 || item.Plies % 2 == 0 || item.Plies >= old.Length)
            { Add(result, d.Id, "invalid", error: "The line must get shorter and end on a solver move."); continue; }
            var uci = string.Join(' ', old.Take(item.Plies));
            if (d.SolutionSource != "engine" || d.SolutionFixed) { Add(result, d.Id, "invalid", error: "Not a Stockfish line."); continue; }
            if (d.SolutionUci == uci) { Add(result, d.Id, "unchanged", d.SolutionSan); continue; }
            var sans = Split(d.SolutionSan);
            var error = d.SolutionUci != item.Uci ? "The stored line is a different one."
                : sans.Length != old.Length ? "SAN and UCI do not match."
                : !BookSolverLine.ForReader(d.Fen, d.SolutionUci, null).Solvable ? "The line does not fit the position."
                : BookSolverLine.Of(d.Fen, d.SolutionUci, null) != null ? "The line ends in mate."   // ohne Bewertung nur bei Matt eine Aufgabe
                : null;
            if (error != null) { Add(result, d.Id, "invalid", error: error); continue; }
            var san = string.Join(' ', sans.Take(item.Plies));
            Add(result, d.Id, "ok", san);
            if (dto.DryRun) continue;
            db.EbookSolutionCorrections.Add(new EbookSolutionCorrection
            {
                EbookId = d.EbookId, DiagramId = d.Id, UserId = userId, Fen = d.Fen, Reason = Reason, NewUci = uci,
                OldUci = d.SolutionUci, OldSan = d.SolutionSan, OldText = d.SolutionText, OldPage = d.SolutionPage,
                OldSource = d.SolutionSource, OldCheck = d.SolutionCheck,
            });
            d.SolutionUci = uci;
            d.SolutionSan = san;
            changed.Add(d);
        }
        await SaveAsync(db, changed, ct);
        return result;
    }

    /// <summary>Jüngste Kürzung je Diagramm zurücknehmen — nur, solange Stellung und gekürzte Linie noch dieselben sind.</summary>
    public static async Task<EbookShortenSolutionsResultDto> RestoreAsync(AppDbContext db, EbookRestoreSolutionsDto dto, CancellationToken ct = default)
    {
        var ids = Ids(dto.DiagramIds ?? new());
        var diagrams = await db.EbookDiagrams.Where(d => ids.Contains(d.Id)).ToDictionaryAsync(d => d.Id, ct);
        var books = diagrams.Values.Select(d => d.EbookId).Distinct().ToList();   // der Index des Protokolls beginnt mit dem Buch
        var logs = (await db.EbookSolutionCorrections.Where(c => books.Contains(c.EbookId) && ids.Contains(c.DiagramId) && c.Reason == Reason).ToListAsync(ct))
            .GroupBy(c => c.DiagramId).ToDictionary(g => g.Key, g => g.MaxBy(c => c.Id)!);
        var result = new EbookShortenSolutionsResultDto { DryRun = dto.DryRun };
        var changed = new List<EbookDiagram>();
        foreach (var id in ids)
        {
            if (!diagrams.TryGetValue(id, out var d) || !logs.TryGetValue(id, out var log)) { Add(result, id, "notfound"); continue; }
            if (d.Fen != log.Fen || d.SolutionUci != log.NewUci || d.SolutionSource != "engine" || d.SolutionFixed)
            { Add(result, id, "invalid", error: "The solution has changed since."); continue; }
            Add(result, id, "ok", log.OldSan);
            if (dto.DryRun) continue;
            d.SolutionUci = log.OldUci;
            d.SolutionSan = log.OldSan;
            db.EbookSolutionCorrections.Remove(log);
            changed.Add(d);
        }
        await SaveAsync(db, changed, ct);
        return result;
    }

    internal static async Task SaveAsync(AppDbContext db, List<EbookDiagram> changed, CancellationToken ct)
    {
        if (changed.Count == 0) return;
        await BookExercises.RefreshSignaturesAsync(db, changed, ct);
        await db.SaveChangesAsync(ct);
    }

    internal static List<int> Ids(IEnumerable<int> ids)
    {
        var list = ids.ToList();
        return list.Count <= EbookShortenSolutionsDto.MaxItems ? list.Distinct().ToList()
            : throw new DomainValidationException($"At most {EbookShortenSolutionsDto.MaxItems} items per call.");
    }

    internal static string[] Split(string? line) => (line ?? string.Empty).Split(' ', StringSplitOptions.RemoveEmptyEntries);

    internal static void Add(EbookShortenSolutionsResultDto r, int id, string status, string? san = null, string? error = null)
    {
        r.Items.Add(new EbookShortenSolutionItemResultDto { DiagramId = id, Status = status, NewSan = san, Error = error });
        switch (status)
        {
            case "ok": r.Ok++; break;
            case "invalid": r.Invalid++; break;
            case "notfound": r.NotFound++; break;
            default: r.Unchanged++; break;
        }
    }
}
