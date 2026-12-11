using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Library;
using RookHub.Api.Services.Ebooks;
using RookHub.Api.Services.Library;

namespace RookHub.Api.Services.PositionSearch;

/// <summary>
/// „In welchen Büchern?" am Analysebrett (1.139.0): Bücher der E-Book-Bibliothek, in denen die Stellung als erkanntes
/// Diagramm steht (<see cref="Models.EbookDiagram"/>). Verglichen wird das BRETT; Zugrecht nur, wenn das Diagramm es sicher
/// kennt (<c>SideKnown</c>) — die Erkennung setzt sonst Weiß. Rochade/e.p. schätzt die Erkennung nur und zählen nicht.
/// Gesucht über den Index <c>IX_EbookDiagrams_Fen</c> mit dem Präfix „Brett " (LIKE), danach genau im Speicher (die
/// Spalte vergleicht ohne Groß-/Kleinschreibung). Sichtbar ist nur, was <see cref="EbookAccess.Visible"/> erlaubt
/// (Gruppenfreigaben). Begrenzt: höchstens <see cref="MaxDiagrams"/> Fundstellen, <see cref="MaxBooks"/> Bücher.
/// </summary>
public class PositionBookSearch(AppDbContext db)
{
    public const int MaxDiagrams = 5_000;
    public const int MaxBooks = 50;
    public const int DiagramsPerBook = 5;

    public async Task<PositionBooksResultDto> SearchAsync(EbookCaller caller, bool manageAll, string fen, CancellationToken ct)
    {
        var key = GuessPositionSearch.KeyOrThrow(fen);
        var parts = key.Split(' ');
        string board = parts[0], side = parts[1];
        var pattern = OpeningLines.EscapeLike(board + " ") + "%";

        var visible = EbookAccess.Visible(db, caller, manageAll).Select(b => b.Id);
        var rows = await db.EbookDiagrams.AsNoTracking()
            .Where(d => EF.Functions.Like(d.Fen, pattern, OpeningLines.LikeEscape) && visible.Contains(d.EbookId))
            .Select(d => new { d.Id, d.EbookId, d.Page, d.Y, d.Label, d.Fen, d.SideKnown })
            .Take(MaxDiagrams + 1)
            .ToListAsync(ct);
        var result = new PositionBooksResultDto { Truncated = rows.Count > MaxDiagrams };
        var hits = rows.Take(MaxDiagrams).Where(d =>
        {
            var f = d.Fen.Split(' ');
            if (!string.Equals(f[0], board, StringComparison.Ordinal)) return false;
            return !d.SideKnown || f.Length < 2 || f[1] == side;
        }).ToList();
        if (hits.Count == 0) return result;

        var byBook = hits.GroupBy(h => h.EbookId)
            .Select(g => (EbookId: g.Key, Hits: g.Count(), First: g.OrderBy(d => d.Page).ThenBy(d => d.Y).Take(DiagramsPerBook).ToList()))
            .OrderByDescending(g => g.Hits).ThenBy(g => g.EbookId)
            .ToList();
        result.TotalBooks = byBook.Count;
        result.TotalDiagrams = hits.Count;
        var top = byBook.Take(MaxBooks).ToList();
        var ids = top.Select(t => t.EbookId).ToList();
        var books = await db.Ebooks.AsNoTracking().Where(b => ids.Contains(b.Id))
            .Select(b => new { b.Id, b.Title, b.Author, b.Year })
            .ToDictionaryAsync(b => b.Id, ct);
        foreach (var t in top)
        {
            if (!books.TryGetValue(t.EbookId, out var b)) continue;
            result.Books.Add(new PositionBookDto
            {
                EbookId = b.Id, Title = b.Title, Author = b.Author, Year = b.Year, Hits = t.Hits,
                Diagrams = t.First.Select(d => new PositionBookDiagramDto { DiagramId = d.Id, Page = d.Page, Label = d.Label }).ToList(),
            });
        }
        return result;
    }
}
