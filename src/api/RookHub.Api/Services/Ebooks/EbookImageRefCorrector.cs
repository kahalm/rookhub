using System.Text.Encodings.Web;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Ebooks;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Ebooks;

/// <summary>
/// Bildzuordnung vorhandener PDF-Diagramme berichtigen oder leeren (<c>ebooks.manage</c>). Der <see cref="EbookEpubRelinker"/>
/// füllt nur leere Felder; ein FALSCH zugeordnetes Bild bekommt man nur hierüber weg.
/// <para>Je Buch alles oder nichts, geprüft wird der ENDZUSTAND — so gehen Vertauschungen in einem Aufruf. Geschrieben werden
/// nur <see cref="EbookDiagram.ImageRef"/>, <see cref="EbookDiagram.EpubChapter"/> und <see cref="Ebook.UpdatedAt"/>; auch bei
/// kuratierten Büchern und von Hand korrigierten Diagrammen. Die alten Werte stehen in der Antwort und im Log.</para>
/// </summary>
public class EbookImageRefCorrector
{
    /// <summary>Alte Werte je Log-Zeile — ein Buch kann Hunderte haben.</summary>
    private const int LogChunk = 100;
    private static readonly JsonSerializerOptions LogJson = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    private readonly AppDbContext _db;
    private readonly EbookStorage _storage;
    private readonly ILogger<EbookImageRefCorrector> _logger;

    public EbookImageRefCorrector(AppDbContext db, EbookStorage storage, ILogger<EbookImageRefCorrector> logger)
    {
        _db = db;
        _storage = storage;
        _logger = logger;
    }

    public async Task<EbookBulkImageRefsResultDto> ApplyAsync(int userId, EbookBulkImageRefsDto dto, CancellationToken ct = default)
    {
        var items = dto.Items ?? new();
        if (items.Count > EbookBulkImageRefsDto.MaxItems)
            throw new DomainValidationException($"At most {EbookBulkImageRefsDto.MaxItems} items per call.");
        var reason = string.IsNullOrWhiteSpace(dto.Reason) ? "bulk" : dto.Reason.Trim();
        if (reason.Length > 40) reason = reason[..40];
        var result = new EbookBulkImageRefsResultDto { DryRun = dto.DryRun, Reason = reason };

        var ids = items.Select(i => i.DiagramId).Distinct().ToList();
        var bookOf = await _db.EbookDiagrams.Where(d => ids.Contains(d.Id)).Select(d => new { d.Id, d.EbookId }).ToDictionaryAsync(d => d.Id, d => d.EbookId, ct);
        var bookIds = bookOf.Values.Distinct().ToList();
        var books = await _db.Ebooks.Include(b => b.Files).Where(b => bookIds.Contains(b.Id)).ToDictionaryAsync(b => b.Id, ct);
        // Erst die EPUBs (Sekunden), dann die Diagramme: der Vergleich mit oldImageRef soll einen frischen Stand sehen.
        var epubs = new Dictionary<int, (HashSet<(string, int)>? Images, string? Error)>();
        foreach (var book in books.Values) epubs[book.Id] = await EbookEpubImages.ReadAsync(_storage, book, ct);
        var diagrams = await _db.EbookDiagrams.Where(d => ids.Contains(d.Id)).ToDictionaryAsync(d => d.Id, ct);

        var seen = new HashSet<int>();
        foreach (var item in items)
        {
            var r = new EbookBulkImageRefItemResultDto { DiagramId = item.DiagramId, ImageRef = item.ImageRef, EpubChapter = item.ImageRef == null ? null : item.EpubChapter };
            result.Items.Add(r);
            if (!diagrams.TryGetValue(item.DiagramId, out var d) || !epubs.TryGetValue(d.EbookId, out var epub)) { r.Status = "notfound"; continue; }
            r.EbookId = d.EbookId;
            r.OldImageRef = d.ImageRef;
            r.OldEpubChapter = d.EpubChapter;
            if (!seen.Add(d.Id)) { r.Status = "invalid"; r.Error = "Duplicate diagram id."; continue; }
            // EPUB-Diagramme (W = 0) SIND ihr Bild: Kapitel steht dort in Page, ohne Bild wären sie nirgends mehr.
            r.Error = d.W <= 0 ? "The diagram itself comes from the EPUB."
                : epub.Images == null ? epub.Error
                : item.ImageRef == null ? null : EbookEpubImages.Check(epub.Images, item.ImageRef, item.EpubChapter);
            if (r.Error != null) { r.Status = "invalid"; continue; }
            if (d.ImageRef != item.OldImageRef) { r.Status = "conflict"; r.Error = "The stored image differs from oldImageRef."; continue; }
            r.Status = d.ImageRef == r.ImageRef && d.EpubChapter == r.EpubChapter ? "unchanged" : "ok";
        }

        var changing = result.Items.Where(r => r.Status == "ok").Select(r => r.EbookId!.Value).Distinct().ToList();
        var stored = (await _db.EbookDiagrams.AsNoTracking().Where(d => changing.Contains(d.EbookId) && d.ImageRef != null)
            .Select(d => new { d.EbookId, d.Id, d.ImageRef }).ToListAsync(ct)).ToLookup(d => d.EbookId);
        foreach (var book in result.Items.Where(r => r.EbookId != null).GroupBy(r => r.EbookId!.Value))
        {
            var error = book.Any(r => r.Status is "invalid" or "conflict") ? "At least one entry of this book is invalid or in conflict."
                : changing.Contains(book.Key) ? CheckFinalState(book.ToList(), stored[book.Key].Select(d => (d.Id, d.ImageRef!)))
                : null;
            if (error != null) result.BlockedBooks.Add(new() { EbookId = book.Key, Error = error });
        }

        if (!dto.DryRun) await SaveAsync(userId, reason, result, diagrams, books, ct);
        result.Ok = result.Items.Count(r => r.Status == "ok");
        result.Unchanged = result.Items.Count(r => r.Status == "unchanged");
        result.Conflict = result.Items.Count(r => r.Status == "conflict");
        result.Invalid = result.Items.Count(r => r.Status == "invalid");
        result.NotFound = result.Items.Count(r => r.Status == "notfound");
        result.Saved = result.Items.Count(r => r.Saved);
        return result;
    }

    /// <summary>Zeigt nach dem Aufruf ein Bild auf zwei Diagramme des Buchs? Die beteiligten Einträge werden <c>invalid</c>.</summary>
    private static string? CheckFinalState(List<EbookBulkImageRefItemResultDto> items, IEnumerable<(int Id, string ImageRef)> stored)
    {
        var final = stored.ToDictionary(d => d.Id, d => (string?)d.ImageRef);
        foreach (var r in items) final[r.DiagramId] = r.ImageRef;
        var twice = final.Where(f => f.Value != null).GroupBy(f => f.Value!, StringComparer.Ordinal).Where(g => g.Count() > 1)
            .ToDictionary(g => g.Key, g => string.Join(", ", g.Select(f => f.Key).Order()), StringComparer.Ordinal);
        if (twice.Count == 0) return null;
        foreach (var r in items)
        {
            if (r.ImageRef == null || !twice.TryGetValue(r.ImageRef, out var ids)) continue;
            r.Status = "invalid";
            r.Error = $"The image would belong to several diagrams: {ids}.";
        }
        var first = twice.First();
        return $"The image {first.Key} would belong to several diagrams: {first.Value}.";
    }

    private async Task SaveAsync(int userId, string reason, EbookBulkImageRefsResultDto result, Dictionary<int, EbookDiagram> diagrams,
        Dictionary<int, Ebook> books, CancellationToken ct)
    {
        var blocked = result.BlockedBooks.Select(b => b.EbookId).ToHashSet();
        var write = result.Items.Where(r => r.Status == "ok" && !blocked.Contains(r.EbookId!.Value)).ToList();
        if (write.Count == 0) return;
        foreach (var r in write)
        {
            var d = diagrams[r.DiagramId];
            d.ImageRef = r.ImageRef;
            d.EpubChapter = r.EpubChapter;
            books[d.EbookId].UpdatedAt = DateTime.UtcNow;
        }
        await _db.SaveChangesAsync(ct);
        foreach (var r in write) r.Saved = true;
        foreach (var book in write.GroupBy(r => r.EbookId!.Value))
            foreach (var part in book.Chunk(LogChunk))
                _logger.LogInformation("E-Book {EbookId}: {Count} Bildzuordnungen geändert ({Reason}, Nutzer {UserId}), alte Werte [Diagramm, Bild, Kapitel]: {OldValues}",
                    book.Key, part.Length, reason, userId,
                    JsonSerializer.Serialize(part.Select(r => new object?[] { r.DiagramId, r.OldImageRef, r.OldEpubChapter }), LogJson));
    }
}
