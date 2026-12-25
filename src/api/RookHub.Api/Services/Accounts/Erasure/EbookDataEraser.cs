using Microsoft.EntityFrameworkCore;

namespace RookHub.Api.Services.Accounts.Erasure;

/// <summary>Kontolöschung, Bereich E-Books: Lesestand, eigene Kalkulationen und Meldungen; die Bücher bleiben besitzerlos.</summary>
internal static class EbookDataEraser
{
    /// <summary>Lesestand und Diagramm-Meldungen löschen, Stellungskorrekturen anonymisieren, Lösungskorrekturen behalten; Besitz der Bücher lösen.</summary>
    internal static async Task ReadingAsync(UserErasureContext ctx)
    {
        var (db, userId) = (ctx.Db, ctx.UserId);
        // E-Book-Bibliothek: der Lesestand ist persönlich und geht; die BÜCHER bleiben besitzerlos stehen (nur noch
        // Verwalter pflegen sie) — ein Admin, der die 800-Bücher-Bibliothek eingelesen hat, nimmt sie beim Löschen seines
        // Kontos nicht mit, und ein für die Gruppe freigegebenes Buch verschwindet nicht aus deren Regal.
        db.EbookProgresses.RemoveRange(await db.EbookProgresses.Where(p => p.UserId == userId).ToListAsync());
        db.EbookDiagramCalcs.RemoveRange(await db.EbookDiagramCalcs.Where(c => c.UserId == userId).ToListAsync());
        db.EbookDiagramReports.RemoveRange(await db.EbookDiagramReports.Where(r => r.UserId == userId).ToListAsync());
        db.EbookMissedDiagrams.RemoveRange(await db.EbookMissedDiagrams.Where(m => m.UserId == userId).ToListAsync());
        // Korrekturen gelten für alle Leser weiter und bleiben prüf- und zurücksetzbar — nur ohne Namen (1.151.0).
        foreach (var c in await db.EbookDiagramCorrections.Where(c => c.UserId == userId || c.ReviewedByUserId == userId).ToListAsync())
        {
            if (c.UserId == userId) c.UserId = null;
            if (c.ReviewedByUserId == userId) c.ReviewedByUserId = null;
        }
        // Ebenso die Lösungskorrekturen (EbookSolutionCorrections): sie bleiben stehen, die Zeile trägt nur die Konto-Id.
        foreach (var ebook in await db.Ebooks.Where(b => b.OwnerUserId == userId).ToListAsync())
            ebook.OwnerUserId = null;
    }
}
