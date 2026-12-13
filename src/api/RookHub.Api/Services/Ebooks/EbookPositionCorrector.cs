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
    /// „Stellung korrigieren“ (0.798.0): neue FEN für ein Diagramm. Seit 1.151.0 darf das jeder ANGEMELDETE, der das Buch lesen
    /// darf; sie gilt sofort für alle und steht bis zum Abhaken in der Prüfliste (<see cref="ListAsync"/>), außer sie stammt von
    /// jemandem, der das Buch ohnehin verwaltet. Ungelesene Diagramme bleiben Verwaltern vorbehalten. Die Korrektur wird
    /// in <see cref="EbookDiagramCorrection"/> mitgeschrieben (alte/neue FEN, Font, Sicherheit) — Material für die Erkennung.
    /// Das Buch gilt danach als kuratiert (kein Rescan überschreibt die Hand-Korrektur), und Stockfish prüft die Lösungen neu.
    /// Die Buchlösung wird ab der neuen Stellung neu nachgespielt; eine Engine-Lösung verfällt (die Prüfung rechnet sie neu).
    /// </summary>
    public async Task<EbookDiagramDto> CorrectDiagramPositionAsync(EbookCaller caller, bool manageAll, int id, int diagramId, string fen, CancellationToken ct = default)
    {
        if (caller.IsAnonymous || caller.UserId is not int userId) throw new ForbiddenException("Sign in to correct a position.");
        var ebook = await EbookAccess.Visible(_db, caller, manageAll).FirstOrDefaultAsync(b => b.Id == id, ct)
            ?? throw new NotFoundException("E-book not found.");
        var manager = EbookAccess.CanManage(ebook, caller, manageAll);
        var d = await _db.EbookDiagrams.FirstOrDefaultAsync(x => x.Id == diagramId && x.EbookId == id, ct);
        if (d == null || (!manager && !EbookDiagramVisibility.IsReadable(d))) throw new NotFoundException("Diagram not found.");
        var newFen = NormalizeCorrectedFen(fen);
        // Unverändert gespeichert: bei einem Verwalter heißt das „geprüft, stimmt“ (erledigt Meldungen), bei einem Leser nichts.
        if (!manager && d.Fen == newFen && d.SideKnown) return await ReloadAsync(caller, manageAll, id, d.Id, ct);
        // Zugrecht wurde im Editor ausdrücklich gesetzt (der Editor schickt es immer mit) — jetzt bekannt.
        ApplyPositionCorrection(d, userId, newFen, sideKnown: true, reason: null, reviewed: manager);
        // Ein ungelesenes Diagramm (0.811.0) ist nach der Korrektur gelesen — ab jetzt für Nutzer sichtbar.
        if (d.FontFamily == EbookDiagramVisibility.Unread) d.FontFamily = "hand";
        ebook.DiagramsCurated = true;
        QueueSolutionCheck(ebook);
        await _db.SaveChangesAsync(ct);
        return await ReloadAsync(caller, manageAll, id, d.Id, ct);
    }

    private async Task<EbookDiagramDto> ReloadAsync(EbookCaller caller, bool manageAll, int id, int diagramId, CancellationToken ct)
        => (await _ebooks.GetDiagramsAsync(caller, manageAll, id, ct)).Items.FirstOrDefault(x => x.Id == diagramId)
           ?? throw new NotFoundException("Diagram not found.");

    /// <summary>Kern jeder Stellungskorrektur (Editor, Massenkorrektur, Zurücksetzen): Protokollzeile in <see cref="EbookDiagramCorrection"/>,
    /// neue FEN + Zugrecht, bei neuer FEN die Lösung ab der neuen Stellung neu bestimmen. Das Einreihen des Buchs macht der Aufrufer.</summary>
    private void ApplyPositionCorrection(EbookDiagram d, int userId, string newFen, bool sideKnown, string? reason, bool reviewed)
    {
        _db.EbookDiagramCorrections.Add(new EbookDiagramCorrection
        {
            EbookId = d.EbookId, DiagramId = d.Id, UserId = userId, Page = d.Page, OldFen = d.Fen, NewFen = newFen,
            FontFamily = d.FontFamily, Confidence = d.Confidence, Reason = reason,
            OldSideKnown = d.SideKnown, ReviewedAt = reviewed ? DateTime.UtcNow : null,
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
            if (!dto.DryRun) ApplyPositionCorrection(d, userId, newFen, item.SideKnown, reason, reviewed: true);
        }
        result.RequeuedBooks = books.ToList();
        if (dto.DryRun) return result;
        if (books.Count > 0)
            foreach (var ebook in await _db.Ebooks.Where(b => books.Contains(b.Id)).ToListAsync(ct))
                QueueSolutionCheck(ebook);
        await _db.SaveChangesAsync(ct);
        return result;
    }

    // ── Prüfliste der Verwalter (1.151.0) ─────────────────────────────────────────────────────

    /// <summary>Korrekturen, neueste zuerst, seitenweise: nur offene oder (<paramref name="all"/>) alle, wahlweise ein Buch.
    /// <c>Open</c> = Zahl der offenen mit demselben Buchfilter.</summary>
    public async Task<EbookDiagramCorrectionListDto> ListAsync(bool all, int? ebookId, int page, int pageSize, CancellationToken ct = default)
    {
        (page, pageSize) = Paging.Normalize(page, pageSize);
        var scope = _db.EbookDiagramCorrections.AsNoTracking();
        if (ebookId is int bid) scope = scope.Where(c => c.EbookId == bid);
        var open = await scope.CountAsync(c => c.ReviewedAt == null, ct);
        var q = all ? scope : scope.Where(c => c.ReviewedAt == null);
        var items = await Project(q.OrderByDescending(c => c.CreatedAt).ThenByDescending(c => c.Id).Skip((page - 1) * pageSize).Take(pageSize)).ToListAsync(ct);
        await FillDiagramStateAsync(items, ct);
        return new EbookDiagramCorrectionListDto { Items = items, Total = all ? await scope.CountAsync(ct) : open, Open = open, Page = page, PageSize = pageSize };
    }

    /// <summary>Als geprüft abhaken bzw. wieder öffnen. Unbekannt → 404.</summary>
    public async Task<EbookDiagramCorrectionDto> SetReviewedAsync(int userId, int correctionId, bool reviewed, CancellationToken ct = default)
    {
        var c = await _db.EbookDiagramCorrections.FirstOrDefaultAsync(x => x.Id == correctionId, ct) ?? throw new NotFoundException("Correction not found.");
        if (reviewed != (c.ReviewedAt != null))
        {
            c.ReviewedAt = reviewed ? DateTime.UtcNow : null;
            c.ReviewedByUserId = reviewed ? userId : null;
            await _db.SaveChangesAsync(ct);
        }
        return await OneAsync(correctionId, ct);
    }

    /// <summary>
    /// „Zurücksetzen“: alte Stellung samt Zugrecht und Bekanntheit des Zugrechts wiederherstellen, die Lösung ab ihr neu bestimmen.
    /// Nur solange das Diagramm noch die Stellung dieser Korrektur zeigt, sonst 409 — eine spätere Korrektur wird nicht überfahren.
    /// Schreibt eine eigene Protokollzeile (<see cref="EbookDiagramCorrection.RevertReason"/>); die Korrektur gilt damit als geprüft.
    /// </summary>
    public async Task<EbookDiagramCorrectionDto> RevertAsync(int userId, int correctionId, CancellationToken ct = default)
    {
        var c = await _db.EbookDiagramCorrections.Include(x => x.Ebook).FirstOrDefaultAsync(x => x.Id == correctionId, ct)
            ?? throw new NotFoundException("Correction not found.");
        var d = await _db.EbookDiagrams.FirstOrDefaultAsync(x => x.Id == c.DiagramId && x.EbookId == c.EbookId, ct);
        if (d == null || !CanRevert(c.RevertedAt, c.OldFen, c.NewFen, c.OldSideKnown, d.Fen, d.SideKnown))
            throw new ConflictException("The diagram no longer shows the position of this correction.");
        // Altzeilen kennen den früheren Stand nicht: dann „unbekannt“, statt ein Zugrecht zu behaupten.
        ApplyPositionCorrection(d, userId, c.OldFen, c.OldSideKnown ?? false, EbookDiagramCorrection.RevertReason, reviewed: true);
        d.FontFamily = c.FontFamily;   // „ungelesen“ war das Diagramm vor der Korrektur — dann ist es das jetzt wieder
        c.RevertedAt = c.ReviewedAt = DateTime.UtcNow;
        c.ReviewedByUserId = userId;
        QueueSolutionCheck(c.Ebook);
        await _db.SaveChangesAsync(ct);
        return await OneAsync(correctionId, ct);
    }

    /// <summary>Zeigt das Diagramm noch die Stellung der Korrektur, und gäbe es überhaupt etwas zurückzusetzen?</summary>
    private static bool CanRevert(DateTime? revertedAt, string oldFen, string newFen, bool? oldSideKnown, string fen, bool sideKnown)
        => revertedAt == null && fen == newFen && (oldFen != newFen || (oldSideKnown is bool known && known != sideKnown));

    private async Task<EbookDiagramCorrectionDto> OneAsync(int id, CancellationToken ct)
    {
        var items = await Project(_db.EbookDiagramCorrections.AsNoTracking().Where(c => c.Id == id)).ToListAsync(ct);
        await FillDiagramStateAsync(items, ct);
        return items[0];
    }

    private IQueryable<EbookDiagramCorrectionDto> Project(IQueryable<EbookDiagramCorrection> q) => q.Select(c => new EbookDiagramCorrectionDto
    {
        Id = c.Id, EbookId = c.EbookId, EbookTitle = c.Ebook.Title, DiagramId = c.DiagramId, Page = c.Page, OldFen = c.OldFen, NewFen = c.NewFen,
        OldSideKnown = c.OldSideKnown, Reason = c.Reason, CreatedAt = c.CreatedAt, ReviewedAt = c.ReviewedAt, RevertedAt = c.RevertedAt,
        Username = _db.AppUsers.Where(u => u.Id == c.UserId).Select(u => u.Username).FirstOrDefault(),
        ReviewedBy = _db.AppUsers.Where(u => u.Id == c.ReviewedByUserId).Select(u => u.Username).FirstOrDefault(),
    });

    private async Task FillDiagramStateAsync(List<EbookDiagramCorrectionDto> items, CancellationToken ct)
    {
        var ids = items.Select(i => i.DiagramId).Distinct().ToList();
        var diagrams = await _db.EbookDiagrams.Where(d => ids.Contains(d.Id)).Select(d => new { d.Id, d.EbookId, d.Fen, d.SideKnown }).ToDictionaryAsync(d => d.Id, ct);
        foreach (var i in items)
        {
            if (!diagrams.TryGetValue(i.DiagramId, out var d) || d.EbookId != i.EbookId) continue;
            i.DiagramExists = true;
            i.CanRevert = CanRevert(i.RevertedAt, i.OldFen, i.NewFen, i.OldSideKnown, d.Fen, d.SideKnown);
        }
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
