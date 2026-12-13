using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Ebooks;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Ebooks;

/// <summary>Diagrammstellungen eines Buchs ändern: „Stellung korrigieren“ im Leser und die Massenkorrektur der Verwalter.</summary>
public class EbookPositionCorrector
{
    private readonly AppDbContext _db;
    private readonly EbookService _ebooks;

    public EbookPositionCorrector(AppDbContext db, EbookService ebooks)
    {
        _db = db;
        _ebooks = ebooks;
    }

    /// <summary>
    /// „Stellung korrigieren“ (0.798.0): neue FEN für ein Diagramm (nur wer das Buch verwalten darf). Die Korrektur wird IMMER
    /// in <see cref="EbookDiagramCorrection"/> mitgeschrieben (alte/neue FEN, Font, Sicherheit) — Material für die Erkennung.
    /// Das Buch gilt danach als kuratiert (kein Rescan überschreibt die Hand-Korrektur), und Stockfish prüft die Lösungen neu.
    /// Die Buchlösung wird ab der neuen Stellung neu nachgespielt; eine Engine-Lösung verfällt (die Prüfung rechnet sie neu).
    /// </summary>
    public async Task<EbookDiagramDto> CorrectDiagramPositionAsync(EbookCaller caller, bool manageAll, int id, int diagramId, string fen, CancellationToken ct = default)
    {
        if (caller.IsAnonymous || caller.UserId is not int userId) throw new ForbiddenException(EbookAccess.ManageForbiddenMessage);
        var ebook = await EbookAccess.LoadManageableAsync(_db, caller, id, manageAll, ct);
        var d = await _db.EbookDiagrams.FirstOrDefaultAsync(x => x.Id == diagramId && x.EbookId == id, ct)
            ?? throw new NotFoundException("Diagram not found.");
        var newFen = NormalizeCorrectedFen(fen);
        // Zugrecht wurde im Editor ausdrücklich gesetzt (der Editor schickt es immer mit) — jetzt bekannt.
        ApplyPositionCorrection(d, userId, newFen, sideKnown: true, reason: null);
        // Ein ungelesenes Diagramm (0.811.0) ist nach der Korrektur gelesen — ab jetzt für Nutzer sichtbar.
        if (d.FontFamily == EbookDiagramVisibility.Unread) d.FontFamily = "hand";
        ebook.DiagramsCurated = true;
        QueueSolutionCheck(ebook);
        await _db.SaveChangesAsync(ct);
        var all = await _ebooks.GetDiagramsAsync(caller, manageAll, id, ct);
        return all.Items.FirstOrDefault(x => x.Id == d.Id) ?? throw new NotFoundException("Diagram not found.");
    }

    /// <summary>Kern jeder Stellungskorrektur (Editor und Massenkorrektur): Protokollzeile in <see cref="EbookDiagramCorrection"/>,
    /// neue FEN + Zugrecht, bei neuer FEN die Lösung ab der neuen Stellung neu bestimmen. Das Einreihen des Buchs macht der Aufrufer.</summary>
    private void ApplyPositionCorrection(EbookDiagram d, int userId, string newFen, bool sideKnown, string? reason)
    {
        _db.EbookDiagramCorrections.Add(new EbookDiagramCorrection
        {
            EbookId = d.EbookId, DiagramId = d.Id, UserId = userId, Page = d.Page, OldFen = d.Fen, NewFen = newFen,
            FontFamily = d.FontFamily, Confidence = d.Confidence, Reason = reason,
        });
        d.SideKnown = sideKnown;
        if (d.Fen != newFen)
        {
            d.Fen = newFen;
            ResetSolutionForNewPosition(d, sideKnown);
        }
    }

    internal static void QueueSolutionCheck(Ebook ebook)
    {
        ebook.SolutionCheckState = EbookDiagramState.Pending;
        ebook.SolutionCheckQueuedAt = DateTime.UtcNow;
        ebook.UpdatedAt = DateTime.UtcNow;
    }

    /// <summary>
    /// Massenkorrektur von Diagrammstellungen (1.041.0, <c>ebooks.manage</c>; z. B. 180° gedreht gespeicherte Bretter): je
    /// Eintrag dieselbe Korrektur wie im Editor (<see cref="ApplyPositionCorrection"/>, protokolliert mit <c>Reason</c>), aber
    /// das Zugrecht kommt aus dem Auftrag, das Buch wird NICHT kuratiert, und jedes Buch wird nur einmal neu eingereiht.
    /// Je Eintrag <c>ok</c> / <c>invalid</c> (FEN ungültig, doppelte Id) / <c>notfound</c> / <c>unchanged</c> (gleiche FEN und
    /// gleiches Zugrecht — dann auch keine Protokollzeile). <c>dryRun</c> rechnet nur.
    /// </summary>
    public async Task<EbookBulkPositionsResultDto> BulkCorrectDiagramPositionsAsync(int userId, EbookBulkPositionsDto dto, CancellationToken ct = default)
    {
        var items = dto.Items ?? new();
        if (items.Count > EbookBulkPositionsDto.MaxItems)
            throw new DomainValidationException($"At most {EbookBulkPositionsDto.MaxItems} items per call.");
        var reason = string.IsNullOrWhiteSpace(dto.Reason) ? "bulk" : Clip(dto.Reason.Trim(), 40);
        var result = new EbookBulkPositionsResultDto { DryRun = dto.DryRun, Reason = reason };
        var ids = items.Select(i => i.DiagramId).Distinct().ToList();
        var diagrams = await _db.EbookDiagrams.Where(d => ids.Contains(d.Id)).ToDictionaryAsync(d => d.Id, ct);
        var seen = new HashSet<int>();
        var books = new SortedSet<int>();
        foreach (var item in items)
        {
            var r = new EbookBulkPositionItemResultDto { DiagramId = item.DiagramId };
            result.Items.Add(r);
            if (!diagrams.TryGetValue(item.DiagramId, out var d)) { r.Status = "notfound"; result.NotFound++; continue; }
            r.EbookId = d.EbookId;
            r.OldFen = d.Fen;
            if (!seen.Add(d.Id)) { r.Status = "invalid"; r.Error = "Duplicate diagram id."; result.Invalid++; continue; }
            string newFen;
            try { newFen = NormalizeCorrectedFen(item.Fen); }
            catch (DomainValidationException e) { r.Status = "invalid"; r.Error = e.Message; result.Invalid++; continue; }
            r.NewFen = newFen;
            if (d.Fen == newFen && d.SideKnown == item.SideKnown) { r.Status = "unchanged"; result.Unchanged++; continue; }
            r.Status = "ok";
            result.Ok++;
            if (d.Fen != newFen) books.Add(d.EbookId);
            if (!dto.DryRun) ApplyPositionCorrection(d, userId, newFen, item.SideKnown, reason);
        }
        result.RequeuedBooks = books.ToList();
        if (dto.DryRun) return result;
        if (books.Count > 0)
            foreach (var ebook in await _db.Ebooks.Where(b => books.Contains(b.Id)).ToListAsync(ct))
                QueueSolutionCheck(ebook);
        await _db.SaveChangesAsync(ct);
        return result;
    }

    /// <summary>FEN prüfen und vervollständigen: 8 Reihen à 8 Felder, genau ein weißer und ein schwarzer König, Zugrecht w/b;
    /// Rochade/e.p./Zähler ergänzt bzw. übernommen. Ungültig → 400.</summary>
    internal static string NormalizeCorrectedFen(string? fen)
    {
        var parts = (fen ?? string.Empty).Trim().Split(' ', StringSplitOptions.RemoveEmptyEntries);
        if (parts.Length == 0) throw new DomainValidationException("The FEN is empty.");
        var ranks = parts[0].Split('/');
        if (ranks.Length != 8) throw new DomainValidationException("The FEN needs 8 ranks.");
        int whiteKings = 0, blackKings = 0;
        foreach (var rank in ranks)
        {
            var squares = 0;
            foreach (var ch in rank)
            {
                if (ch is >= '1' and <= '8') squares += ch - '0';
                else if ("KQRBNPkqrbnp".Contains(ch))
                {
                    squares++;
                    if (ch == 'K') whiteKings++;
                    if (ch == 'k') blackKings++;
                }
                else throw new DomainValidationException($"Invalid character '{ch}' in the FEN.");
            }
            if (squares != 8) throw new DomainValidationException("Every rank needs exactly 8 squares.");
        }
        if (whiteKings != 1 || blackKings != 1) throw new DomainValidationException("The position needs exactly one king of each colour.");
        var side = parts.Length > 1 ? parts[1] : "w";
        if (side is not ("w" or "b")) throw new DomainValidationException("The side to move must be w or b.");
        var castling = parts.Length > 2 && System.Text.RegularExpressions.Regex.IsMatch(parts[2], "^(-|[KQkq]{1,4})$") ? parts[2] : "-";
        var ep = parts.Length > 3 && System.Text.RegularExpressions.Regex.IsMatch(parts[3], "^(-|[a-h][36])$") ? parts[3] : "-";
        var half = parts.Length > 4 && int.TryParse(parts[4], out var h) && h >= 0 ? h : 0;
        var full = parts.Length > 5 && int.TryParse(parts[5], out var f) && f >= 1 ? f : 1;
        var result = $"{parts[0]} {side} {castling} {ep} {half} {full}";
        if (result.Length > 100) throw new DomainValidationException("The FEN is too long.");
        return result;
    }

    /// <summary>Neue Stellung: Buchlösung ab ihr neu nachspielen (nicht spielbar → keine Linie, Text bleibt), Engine-Lösung
    /// verwerfen; Prüfung und Bewertung zurück auf „ungeprüft“.</summary>
    internal static void ResetSolutionForNewPosition(EbookDiagram d, bool sideKnown = true)
    {
        if (d.SolutionSource == "engine" || string.IsNullOrEmpty(d.SolutionText))
        {
            d.SolutionUci = null;
            d.SolutionSan = null;
            if (d.SolutionSource == "engine") { d.SolutionSource = null; d.SolutionText = null; d.SolutionPage = null; }
        }
        else
        {
            var found = EbookSolutionFinder.TryParse(d.Fen, sideKnown, d.SolutionText, d.SolutionPage ?? d.Page);
            d.SolutionUci = found == null ? null : Clip(string.Join(' ', found.Uci), 1200);
            d.SolutionSan = found == null ? null : Clip(string.Join(' ', found.San), 1500);
            d.SolutionSource = "book";
        }
        d.SolutionCheck = EbookSolutionCheck.Unchecked;
        d.SolutionFixed = false;   // ab der neuen Stellung neu gelesen — ab jetzt eine Buchlösung wie jede andere
        d.EngineEval = null;
    }

    private static string Clip(string s, int max) => s.Length <= max ? s : s[..max];
}
