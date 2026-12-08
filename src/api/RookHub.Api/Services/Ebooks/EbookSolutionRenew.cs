using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Ebooks;
using RookHub.Api.Models;
using RookHub.Api.Services.Puzzles;

namespace RookHub.Api.Services.Ebooks;

/// <summary>
/// Stockfish-Linien (mit und ohne Matt), die nicht (mehr) zur Stellung passen, ersetzen oder entfernen (<c>ebooks.manage</c>). Sie entstanden,
/// als Bretter per SQL neu gelesen wurden und die alte Lösung stehen blieb. Gerechnet wird vorher außerhalb der API (wie
/// <see cref="EbookSolutionChecker"/>); das Ergebnis je Stellung:
/// zulässig + neue Linie → <c>Engine</c>; zulässig ohne klaren Vorteil → <c>NoPuzzle</c>; unzulässig → Linie weg, <c>Unchecked</c>.
/// Die Stellung bleibt immer, das Buch wird nicht eingereiht. Der alte Wert steht in <see cref="EbookSolutionCorrection"/>.
/// </summary>
public static class EbookSolutionRenew
{
    public const string Reason = "renew";

    public static async Task<EbookShortenSolutionsResultDto> ApplyAsync(AppDbContext db, int userId, EbookRenewSolutionsDto dto, CancellationToken ct = default)
    {
        var items = dto.Items ?? new();
        var ids = EbookSolutionShorten.Ids(items.Select(i => i.DiagramId));
        var diagrams = await db.EbookDiagrams.Where(d => ids.Contains(d.Id)).ToDictionaryAsync(d => d.Id, ct);
        var result = new EbookShortenSolutionsResultDto { DryRun = dto.DryRun };
        var seen = new HashSet<int>();
        var changed = new List<EbookDiagram>();
        foreach (var item in items)
        {
            void Add(string status, string? san = null, string? error = null) => EbookSolutionShorten.Add(result, item.DiagramId, status, san, error);
            if (!diagrams.TryGetValue(item.DiagramId, out var d)) { Add("notfound"); continue; }
            if (!seen.Add(d.Id)) { Add("invalid", error: "Duplicate diagram id."); continue; }
            var moves = EbookSolutionShorten.Split(item.NewUci);
            var uci = moves.Length == 0 ? null : string.Join(' ', moves);
            if (d.Fen != item.Fen) { Add("invalid", error: "The stored position is a different one."); continue; }
            var legal = EbookSolutionChecker.IsLegal(d.Fen);
            var check = uci != null ? EbookSolutionCheck.Engine : legal ? EbookSolutionCheck.NoPuzzle : EbookSolutionCheck.Unchecked;
            var source = uci != null ? "engine" : null;
            if (!d.SolutionFixed && d.SolutionUci == uci && d.SolutionSource == source && d.SolutionCheck == check && d.EngineEval == item.EngineEval)
            { Add("unchanged", d.SolutionSan); continue; }
            var error = d.SolutionSource != "engine" || d.SolutionFixed ? "Not a Stockfish line."
                : string.IsNullOrEmpty(d.SolutionUci) || d.SolutionUci != item.Uci ? "The stored line is a different one."
                : Fits(d.Fen, d.SolutionUci, legal) ? "The stored line fits the position."
                : NewValueError(legal, moves, item.EngineEval);
            if (error != null) { Add("invalid", error: error); continue; }
            var (played, sans) = EbookSolutionChecker.Replay(d.Fen, moves);
            if (played.Count != moves.Length) { Add("invalid", error: "The new line does not fit the position."); continue; }
            var san = uci == null ? null : string.Join(' ', sans);
            Add("ok", san);
            if (dto.DryRun) continue;
            db.EbookSolutionCorrections.Add(new EbookSolutionCorrection
            {
                EbookId = d.EbookId, DiagramId = d.Id, UserId = userId, Fen = d.Fen, Reason = Reason, NewUci = uci ?? string.Empty,
                OldUci = d.SolutionUci, OldSan = d.SolutionSan, OldText = d.SolutionText, OldPage = d.SolutionPage,
                OldSource = d.SolutionSource, OldCheck = d.SolutionCheck, OldEngineEval = d.EngineEval,
            });
            (d.SolutionUci, d.SolutionSan, d.SolutionText, d.SolutionPage) = (uci, san, null, null);
            (d.SolutionSource, d.SolutionCheck, d.EngineEval) = (source, check, item.EngineEval);
            changed.Add(d);
        }
        await EbookSolutionShorten.SaveAsync(db, changed, ct);
        return result;
    }

    /// <summary>Jüngste Ersetzung je Diagramm zurücknehmen (samt Bewertung und Prüfstand) — nur, solange Stellung und Linie noch dieselben sind.</summary>
    public static async Task<EbookShortenSolutionsResultDto> RestoreAsync(AppDbContext db, EbookRestoreSolutionsDto dto, CancellationToken ct = default)
    {
        var ids = EbookSolutionShorten.Ids(dto.DiagramIds ?? new());
        var diagrams = await db.EbookDiagrams.Where(d => ids.Contains(d.Id)).ToDictionaryAsync(d => d.Id, ct);
        var books = diagrams.Values.Select(d => d.EbookId).Distinct().ToList();   // der Index des Protokolls beginnt mit dem Buch
        var logs = (await db.EbookSolutionCorrections.Where(c => books.Contains(c.EbookId) && ids.Contains(c.DiagramId) && c.Reason == Reason).ToListAsync(ct))
            .GroupBy(c => c.DiagramId).ToDictionary(g => g.Key, g => g.MaxBy(c => c.Id)!);
        var result = new EbookShortenSolutionsResultDto { DryRun = dto.DryRun };
        var changed = new List<EbookDiagram>();
        foreach (var id in ids)
        {
            if (!diagrams.TryGetValue(id, out var d) || !logs.TryGetValue(id, out var log)) { EbookSolutionShorten.Add(result, id, "notfound"); continue; }
            if (d.Fen != log.Fen || (d.SolutionUci ?? string.Empty) != log.NewUci || d.SolutionSource is not (null or "engine") || d.SolutionFixed)
            { EbookSolutionShorten.Add(result, id, "invalid", error: "The solution has changed since."); continue; }
            EbookSolutionShorten.Add(result, id, "ok", log.OldSan);
            if (dto.DryRun) continue;
            (d.SolutionUci, d.SolutionSan, d.SolutionText, d.SolutionPage) = (log.OldUci, log.OldSan, log.OldText, log.OldPage);
            (d.SolutionSource, d.SolutionCheck, d.EngineEval) = (log.OldSource, log.OldCheck, log.OldEngineEval);
            db.EbookSolutionCorrections.Remove(log);
            changed.Add(d);
        }
        await EbookSolutionShorten.SaveAsync(db, changed, ct);
        return result;
    }

    /// <summary>
    /// Zulässige Stellung: streng nach den Regeln nachspielen. Unzulässige (z. B. zwei Könige): was der Leser noch abspielen kann, bleibt.
    /// Linien, die auf dem Brett mit Matt enden, sind doppelt geschützt: sie gelten schon als passend, wenn EINE der beiden
    /// unabhängigen Zugprüfungen (Gera.Chess oder <see cref="BookSolverLine"/>) das Matt erreicht.
    /// </summary>
    internal static bool Fits(string fen, string uci, bool legal)
    {
        var line = EbookSolutionShorten.Split(uci);
        if (BookSolverLine.Of(fen, uci, null) != null) return true;   // ohne Bewertung nur bei Matt eine Aufgabe
        return legal ? EbookSolutionChecker.Replay(fen, line).Uci.Count == line.Length : BookSolverLine.ForReader(fen, uci, null).Solvable;
    }

    private static string? NewValueError(bool legal, string[] moves, int? eval) =>
        !legal ? moves.Length > 0 || eval != null ? "The position is not legal: the line can only be removed." : null
        : eval is not int cp || Math.Abs(cp) > 10_000 ? "The evaluation is missing or out of range."
        : moves.Length == 0 ? cp >= EbookSolutionChecker.DecisiveCp ? "A winning position needs a line." : null
        : moves.Length % 2 == 0 || moves.Length > 15 ? "The new line must end on a solver move (at most 15 plies)."
        : null;
}
