using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Ebooks;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Ebooks;

/// <summary>
/// Gedruckte Buchlösungen gesammelt setzen (<c>ebooks.manage</c>) — für Scans, deren Lösungsteil <see cref="EbookSolutionFinder"/>
/// nicht lesen kann. Die Linie muss sich ganz ab der Diagrammstellung nachspielen lassen und endet, wo der Auftrag endet.
/// Quelle <c>book</c>, <see cref="EbookDiagram.SolutionFixed"/> hält die Prüfung davon ab, sie auszutauschen; der alte Wert
/// steht in <see cref="EbookSolutionCorrection"/>. Nur die geänderten Diagramme werden ungeprüft, also rechnet der Prüflauf nur sie.
/// </summary>
public static class EbookSolutionImport
{
    public static async Task<EbookBulkSolutionsResultDto> ApplyAsync(AppDbContext db, int userId, EbookBulkSolutionsDto dto, CancellationToken ct = default)
    {
        var items = dto.Items ?? new();
        if (items.Count > EbookBulkSolutionsDto.MaxItems)
            throw new DomainValidationException($"At most {EbookBulkSolutionsDto.MaxItems} items per call.");
        var reason = string.IsNullOrWhiteSpace(dto.Reason) ? "bulk" : dto.Reason.Trim();
        if (reason.Length > 40) reason = reason[..40];
        var result = new EbookBulkSolutionsResultDto { DryRun = dto.DryRun, Reason = reason };
        var ids = items.Select(i => i.DiagramId).Distinct().ToList();
        var diagrams = await db.EbookDiagrams.Where(d => ids.Contains(d.Id)).ToDictionaryAsync(d => d.Id, ct);
        var seen = new HashSet<int>();
        var books = new SortedSet<int>();
        foreach (var item in items)
        {
            var r = new EbookBulkSolutionItemResultDto { DiagramId = item.DiagramId };
            result.Items.Add(r);
            if (!diagrams.TryGetValue(item.DiagramId, out var d)) { r.Status = "notfound"; result.NotFound++; continue; }
            r.EbookId = d.EbookId;
            r.OldSan = d.SolutionSan;
            r.OldSource = d.SolutionSource;
            var text = string.IsNullOrWhiteSpace(item.Text) ? null : item.Text.Trim();
            string uci = string.Empty, san = string.Empty;
            r.Error = seen.Add(d.Id) ? Validate(d, item, text, out uci, out san) : "Duplicate diagram id.";
            if (r.Error != null) { r.Status = "invalid"; result.Invalid++; continue; }
            r.NewSan = san;
            if (d.SolutionFixed && d.SolutionSource == "book" && d.SolutionUci == uci && d.SolutionText == text && d.SolutionPage == item.Page)
            { r.Status = "unchanged"; result.Unchanged++; continue; }
            r.Status = "ok";
            result.Ok++;
            books.Add(d.EbookId);
            if (dto.DryRun) continue;
            db.EbookSolutionCorrections.Add(new EbookSolutionCorrection
            {
                EbookId = d.EbookId, DiagramId = d.Id, UserId = userId, Fen = d.Fen, Reason = reason, NewUci = uci,
                OldUci = d.SolutionUci, OldSan = d.SolutionSan, OldText = d.SolutionText, OldPage = d.SolutionPage,
                OldSource = d.SolutionSource, OldCheck = d.SolutionCheck,
            });
            SetBookLine(d, uci, san, text, item.Page);
        }
        result.RequeuedBooks = books.ToList();
        if (dto.DryRun || books.Count == 0) return result;
        foreach (var ebook in await db.Ebooks.Where(b => books.Contains(b.Id)).ToListAsync(ct))
            EbookPositionCorrector.QueueSolutionCheck(ebook);
        await db.SaveChangesAsync(ct);
        return result;
    }

    /// <summary>Gedruckte Linie eintragen: Quelle „book“, fest, ungeprüft.</summary>
    internal static void SetBookLine(EbookDiagram d, string uci, string san, string? text, int? page)
    {
        d.SolutionUci = uci;
        d.SolutionSan = san;
        d.SolutionText = text;
        d.SolutionPage = page;
        d.SolutionSource = "book";
        d.SolutionFixed = true;
        d.SolutionCheck = EbookSolutionCheck.Unchecked;
        d.EngineEval = null;
    }

    /// <summary>Fehlertext oder <c>null</c>; dann stehen Linie und SAN in <paramref name="uci"/>/<paramref name="san"/>.</summary>
    internal static string? Validate(EbookDiagram d, EbookBulkSolutionItemDto item, string? text, out string uci, out string san)
    {
        uci = san = string.Empty;
        if (!EbookDiagramVisibility.IsReadable(d)) return "The diagram has not been read.";
        if (!string.IsNullOrWhiteSpace(item.Fen) && Position(item.Fen) != Position(d.Fen)) return "The diagram shows a different position.";
        if (text?.Length > 3000) return "The text is too long.";
        if (item.Page is < 1) return "Invalid page.";
        if (!EbookSolutionChecker.IsLegal(d.Fen)) return "The diagram position is not legal.";
        var moves = (item.Uci ?? string.Empty).Split(' ', StringSplitOptions.RemoveEmptyEntries);
        if (moves.Length == 0) return "The line is empty.";
        var line = EbookSolutionChecker.Replay(d.Fen, moves);
        if (line.Uci.Count != moves.Length) return $"Move {line.Uci.Count + 1} ({moves[line.Uci.Count]}) is not playable.";
        uci = string.Join(' ', line.Uci);
        san = string.Join(' ', line.San);
        return uci.Length > 1200 || san.Length > 1500 ? "The line is too long." : null;
    }

    /// <summary>Aufstellung + Zugrecht — Rochade, e.p. und Zähler ändern das Brett nicht.</summary>
    private static string Position(string fen) => string.Join(' ', fen.Split(' ', StringSplitOptions.RemoveEmptyEntries).Take(2));
}
