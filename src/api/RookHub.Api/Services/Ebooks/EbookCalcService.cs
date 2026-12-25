using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Ebooks;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Accounts;

namespace RookHub.Api.Services.Ebooks;

/// <summary>
/// Eigene Kalkulation am E-Book-Diagramm (1.019.0), je Nutzer und Diagramm (<see cref="EbookDiagramCalc"/>). Nur für
/// angemeldete Nutzer und nur der eigene Stand; das Diagramm muss in einem für den Nutzer sichtbaren Buch liegen. Der
/// Leser hält eine lokale Kopie als Zwischenspeicher. Beim Speichern nennt er den Kontostand, auf dem er aufbaut
/// (<see cref="EbookCalcDto.Base"/>): ist es noch der gespeicherte, wird ersetzt, sonst werden beide zusammengeführt
/// (<see cref="EbookCalcTreeMerge"/>). Gehören beide zu verschiedenen Stellungen, weil das Diagramm berichtigt wurde, gilt der zur
/// heutigen, der andere bleibt daneben erhalten (<see cref="EbookCalcHistory"/>). Ältere Clients nennen keinen; für sie gilt der jüngere Gerätezeitpunkt (<c>At</c>).
/// </summary>
public class EbookCalcService
{
    /// <summary>Deckel des serialisierten Baums (ein Baum mit ein paar hundert Knoten braucht wenige KB).</summary>
    public const int MaxTreeLength = 64 * 1024;
    /// <summary>Deckel des Datensatzes samt Bäumen zu früheren Stellungen.</summary>
    public const int MaxStoredLength = 8 * MaxTreeLength;
    public const int MaxBulk = 50;
    /// <summary>So viele frühere Bäume darf eine Anfrage mitbringen.</summary>
    public const int MaxPrevious = 8;

    private readonly AppDbContext _db;

    public EbookCalcService(AppDbContext db) => _db = db;

    public async Task<EbookCalcDto?> GetAsync(int userId, bool manageAll, int ebookId, int diagramId, CancellationToken ct = default)
    {
        await EnsureDiagramAsync(userId, manageAll, ebookId, diagramId, ct);
        var row = await _db.EbookDiagramCalcs.AsNoTracking()
            .Where(c => c.UserId == userId && c.DiagramId == diagramId)
            .Select(c => new { c.Tree, c.ClientAt })
            .FirstOrDefaultAsync(ct);
        if (row == null) return null;
        var (tree, previous) = EbookCalcHistory.Split(row.Tree);
        if (previous.Count > 0)
        {
            // Die Stellung kann auch zu einer früheren zurückgekehrt sein: dann gehört deren Baum aufs Brett.
            var position = await PositionAsync(diagramId, ct);
            if (EbookCalcTreeMerge.Position(tree) != position && previous.FindIndex(p => EbookCalcTreeMerge.Position(p) == position) is >= 0 and var i)
                (tree, previous[i]) = (previous[i], tree);
        }
        return new EbookCalcDto { Tree = tree, At = row.ClientAt, Previous = Listed(previous) };
    }

    private static List<string>? Listed(List<string> previous) => previous.Count == 0 ? null : previous;

    /// <summary>Heutige Stellung des Diagramms, vergleichbar mit <see cref="EbookCalcTreeMerge.Position"/>.</summary>
    private async Task<string> PositionAsync(int diagramId, CancellationToken ct) =>
        EbookCalcTreeMerge.PositionOf(await _db.EbookDiagrams.Where(d => d.Id == diagramId).Select(d => d.Fen).FirstOrDefaultAsync(ct));

    /// <summary>Speichert den Stand des Geräts → der danach gültige Stand (<see cref="EbookCalcDto.Base"/>: ersetzen oder zusammenführen).</summary>
    public async Task<EbookCalcSavedDto> SetAsync(int userId, bool manageAll, int ebookId, int diagramId, EbookCalcDto dto, CancellationToken ct = default)
    {
        Validate(dto);
        await EnsureDiagramAsync(userId, manageAll, ebookId, diagramId, ct);
        return await UpsertAsync(userId, diagramId, dto, ct);
    }

    /// <summary>Mehrere Stände auf einmal (Abmelden, Start): unbekannte/unsichtbare Diagramme und ungültige Einträge fehlen in der
    /// Antwort, die übrigen stehen mit ihrem jetzt gültigen Stand darin.</summary>
    public async Task<List<EbookCalcBulkResultDto>> SetManyAsync(int userId, bool manageAll, IReadOnlyList<EbookCalcBulkItemDto> items, CancellationToken ct = default)
    {
        if (items.Count > MaxBulk) throw new DomainValidationException($"At most {MaxBulk} entries per request.") { Code = "ebook_calc_invalid" };
        var ids = items.Select(i => i.DiagramId).Distinct().ToList();
        var visibleBooks = EbookAccess.Visible(_db, userId, manageAll).Select(b => b.Id);
        var visible = await _db.EbookDiagrams.Where(d => ids.Contains(d.Id) && visibleBooks.Contains(d.EbookId))
            .Select(d => d.Id).ToListAsync(ct);
        var result = new List<EbookCalcBulkResultDto>();
        foreach (var item in items)
        {
            if (!visible.Contains(item.DiagramId) || !IsValid(item)) continue;
            var saved = await UpsertAsync(userId, item.DiagramId, item, ct);
            result.Add(new EbookCalcBulkResultDto
            {
                DiagramId = item.DiagramId, At = saved.At, Merged = saved.Merged, Rejected = saved.Rejected, Tree = saved.Merged ? saved.Tree : null,
                Previous = saved.Previous,
            });
        }
        return result;
    }

    /// <summary>Lesen, entscheiden, bedingt schreiben: hat inzwischen ein anderes Gerät geschrieben, beginnt es mit dessen Stand von vorn.</summary>
    private async Task<EbookCalcSavedDto> UpsertAsync(int userId, int diagramId, EbookCalcDto dto, CancellationToken ct)
    {
        var at = Math.Min(dto.At, DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() + 86_400_000);   // falsch gestellte Uhr nagelt nichts fest
        for (var round = 0; round < 5; round++)
        {
            var stored = await _db.EbookDiagramCalcs.AsNoTracking().Where(c => c.UserId == userId && c.DiagramId == diagramId)
                .Select(c => new { c.Tree, c.ClientAt }).FirstOrDefaultAsync(ct);
            var (now, previous) = stored == null ? (null, new List<string>()) : EbookCalcHistory.Split(stored.Tree);
            var before = stored == null ? null : EbookCalcHistory.Join(now!, previous);
            var tree = EbookCalcHistory.Split(dto.Tree).Tree;
            EbookCalcSavedDto Current(bool rejected) => new() { Tree = now ?? tree, At = stored?.ClientAt ?? at, Rejected = rejected, Previous = Listed(previous) };

            if (stored != null)
            {
                if (dto.Base == null && at < stored.ClientAt) return Current(rejected: false);
                var (mine, theirs) = (EbookCalcTreeMerge.Position(tree), EbookCalcTreeMerge.Position(now));
                if (mine != null && mine == theirs)
                {
                    if (dto.Base is { } known && known != stored.ClientAt && now != tree) tree = EbookCalcTreeMerge.Merge(now, tree)!;
                }
                else if (theirs != null)
                {
                    // Ein unlesbarer Stand ersetzt keinen lesbaren.
                    if (mine == null) return Current(rejected: true);
                    // Verschiedene Ausgangsstellungen: das Diagramm wurde berichtigt. Es gilt der Baum zur heutigen Stellung, der andere bleibt daneben.
                    var fits = await PositionAsync(diagramId, ct);
                    var stays = theirs == fits && mine != fits;
                    EbookCalcHistory.Add(previous, stays ? tree : now!);
                    if (stays) tree = now!;
                }
                else if (mine == null && dto.Base is { } seen && seen != stored.ClientAt) return Current(rejected: true);   // beide unlesbar
            }
            if (EbookCalcTreeMerge.Position(tree) is { } position)
            {
                foreach (var p in dto.Previous ?? []) EbookCalcHistory.Add(previous, p);
                // Zurück zu einer früheren Stellung: ihr Baum gilt wieder.
                if (previous.FindIndex(p => EbookCalcTreeMerge.Position(p) == position) is >= 0 and var again)
                {
                    tree = EbookCalcTreeMerge.Merge(previous[again], tree)!;
                    previous.RemoveAt(again);
                }
            }
            var text = EbookCalcHistory.Join(tree, previous);
            if (text == before) return new EbookCalcSavedDto { Tree = tree, At = stored!.ClientAt, Merged = tree != dto.Tree, Previous = Listed(previous) };   // nichts Neues
            if (tree.Length > MaxTreeLength || text.Length > MaxStoredLength)
            {
                previous = stored == null ? [] : EbookCalcHistory.Split(stored.Tree).Previous;
                return Current(rejected: true);
            }
            // Je Schreibvorgang ein eigener Stand, unabhängig von den Uhren der Geräte (ältere Clients: ihr Zeitpunkt).
            var next = stored == null || dto.Base == null ? at : Math.Max(at, stored.ClientAt + 1);
            if (stored == null ? await InsertAsync(new EbookDiagramCalc { UserId = userId, DiagramId = diagramId, Tree = text, ClientAt = next }, ct)
                : await ReplaceAsync(userId, diagramId, stored.ClientAt, text, next, ct))
                return new EbookCalcSavedDto { Tree = tree, At = next, Merged = tree != dto.Tree, Previous = Listed(previous) };
        }
        throw new ConflictException("The calculation is being changed by another device.");
    }

    private async Task<bool> InsertAsync(EbookDiagramCalc row, CancellationToken ct)
    {
        _db.EbookDiagramCalcs.Add(row);
        try
        {
            await _db.SaveChangesAsync(ct);
            return true;
        }
        catch (DbUpdateException ex) when (AuthService.IsUniqueViolation(ex)) { return false; }
        finally { _db.Entry(row).State = EntityState.Detached; }
    }

    /// <summary>Schreibt nur, solange noch der gelesene Stand gespeichert ist.</summary>
    private async Task<bool> ReplaceAsync(int userId, int diagramId, long seen, string tree, long at, CancellationToken ct)
    {
        var rows = _db.EbookDiagramCalcs.Where(c => c.UserId == userId && c.DiagramId == diagramId && c.ClientAt == seen);
        var now = DateTime.UtcNow;
        if (_db.Database.IsRelational())
            return await rows.ExecuteUpdateAsync(s => s.SetProperty(c => c.Tree, tree).SetProperty(c => c.ClientAt, at).SetProperty(c => c.UpdatedAt, now), ct) == 1;
        if (await rows.FirstOrDefaultAsync(ct) is not { } row) return false;   // InMemory (Tests)
        (row.Tree, row.ClientAt, row.UpdatedAt) = (tree, at, now);
        await _db.SaveChangesAsync(ct);
        _db.Entry(row).State = EntityState.Detached;
        return true;
    }

    private async Task EnsureDiagramAsync(int userId, bool manageAll, int ebookId, int diagramId, CancellationToken ct)
    {
        var visible = EbookAccess.Visible(_db, userId, manageAll).Where(b => b.Id == ebookId).Select(b => b.Id);
        if (!await _db.EbookDiagrams.AnyAsync(d => d.Id == diagramId && d.EbookId == ebookId && visible.Contains(d.EbookId), ct))
            throw new NotFoundException("Diagram not found.");
    }

    private static bool IsValid(EbookCalcDto dto)
        => dto.Tree is { Length: > 0 and <= MaxTreeLength } && dto.At > 0
           && (dto.Previous == null || (dto.Previous.Count <= MaxPrevious && dto.Previous.TrueForAll(p => p is { Length: > 0 and <= MaxTreeLength })));

    private static void Validate(EbookCalcDto dto)
    {
        if (!IsValid(dto)) throw new DomainValidationException("Invalid calculation (empty, too large or without timestamp).") { Code = "ebook_calc_invalid" };
    }
}
