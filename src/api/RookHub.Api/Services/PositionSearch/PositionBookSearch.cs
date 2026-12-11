using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Library;
using RookHub.Api.Services.Ebooks;
using RookHub.Api.Services.Library;

namespace RookHub.Api.Services.PositionSearch;

/// <summary>
/// „In welchen Büchern?" am Analysebrett: Bücher der E-Book-Bibliothek, in denen die Stellung vorkommt — aus zwei Quellen,
/// je Buch zusammengeführt:
/// <list type="bullet">
/// <item><b>Diagramme</b> (1.139.0, <see cref="Models.EbookDiagram"/>): verglichen wird das BRETT; Zugrecht nur, wenn das
/// Diagramm es sicher kennt (<c>SideKnown</c>) — die Erkennung setzt sonst Weiß. Rochade/e.p. schätzt die Erkennung nur und
/// zählen nicht. Gesucht über den Index <c>IX_EbookDiagrams_Fen</c> mit dem Präfix „Brett " (LIKE), danach genau im
/// Speicher (die Spalte vergleicht ohne Groß-/Kleinschreibung). Höchstens <see cref="MaxDiagrams"/> Fundstellen.</item>
/// <item><b>Buchpartien</b> (1.142.0, <see cref="Models.EbookGamePosition"/>): die Stellungen der ersten 30 Halbzüge jeder
/// Buchpartie (Fragmente ab ihrer Ausgangsstellung) unter dem Schlüssel des Rohbestands (Brett + Zugrecht + Rochade) —
/// Zugumstellungen eingeschlossen. Gezählt wird je Buch in der Datenbank (PARTIEN, nicht Fundstellen); geladen werden nur
/// die ersten <see cref="GamesPerBook"/> Partien der gezeigten Bücher, mit der Seite des nächstgelegenen Diagramms der
/// Partie als Sprungziel.</item>
/// </list>
/// Reihenfolge: Diagramme + Partien je Buch, meiste zuerst — ein Buch mit 70 Partien durch die Stellung steht vor einem mit
/// einem Diagramm. Sichtbar ist nur, was <see cref="EbookAccess.Visible"/> erlaubt (Gruppenfreigaben). Höchstens
/// <see cref="MaxBooks"/> Bücher in der Antwort.
/// </summary>
public partial class PositionBookSearch(AppDbContext db)
{
    public const int MaxDiagrams = 5_000;
    public const int MaxBooks = 50;
    public const int DiagramsPerBook = 5;
    public const int GamesPerBook = 5;
    /// <summary>Deckel der Partie-Zeilen, die für die gezeigten Bücher geladen werden (davon zählen je Buch nur die ersten).</summary>
    public const int MaxGameRows = 5_000;

    private sealed record DiagramHit(int Id, int EbookId, int Page, double Y, string? Label);
    private sealed record Tally(int EbookId, int Diagrams, int Games);

    public async Task<PositionBooksResultDto> SearchAsync(EbookCaller caller, bool manageAll, string fen, CancellationToken ct)
    {
        var key = GuessPositionSearch.KeyOrThrow(fen);
        var visible = EbookAccess.Visible(db, caller, manageAll).Select(b => b.Id);
        var result = new PositionBooksResultDto();

        var diagrams = await DiagramHitsAsync(key, visible, result, ct);
        var hash = GuessPositionKey.HashKey(key);
        var gameCounts = await LivePositions(hash, visible)
            .GroupBy(p => p.EbookId)
            .Select(g => new { EbookId = g.Key, Games = g.Select(p => p.EbookGameId).Distinct().Count() })
            .ToListAsync(ct);
        result.GamesIndexPending = await db.EbookGames.CountAsync(g => g.PositionsVersion != EbookGamePositionIndexer.CurrentVersion, ct);

        var diagramCounts = diagrams.GroupBy(d => d.EbookId).ToDictionary(g => g.Key, g => g.Count());
        var gamesByBook = gameCounts.ToDictionary(g => g.EbookId, g => g.Games);
        var tallies = diagramCounts.Keys.Union(gamesByBook.Keys)
            .Select(id => new Tally(id, diagramCounts.GetValueOrDefault(id), gamesByBook.GetValueOrDefault(id)))
            .OrderByDescending(t => t.Diagrams + t.Games).ThenByDescending(t => t.Games).ThenBy(t => t.EbookId)
            .ToList();
        result.TotalBooks = tallies.Count;
        result.TotalDiagrams = diagrams.Count;
        result.TotalGames = gameCounts.Sum(g => g.Games);
        if (tallies.Count == 0) return result;

        var top = tallies.Take(MaxBooks).ToList();
        var ids = top.Select(t => t.EbookId).ToList();
        var books = await db.Ebooks.AsNoTracking().Where(b => ids.Contains(b.Id))
            .Select(b => new { b.Id, b.Title, b.Author, b.Year })
            .ToDictionaryAsync(b => b.Id, ct);
        var games = await FirstGamesAsync(hash, top.Where(t => t.Games > 0).Select(t => t.EbookId).ToList(), ct);
        var diagramsByBook = diagrams.ToLookup(d => d.EbookId);
        foreach (var t in top)
        {
            if (!books.TryGetValue(t.EbookId, out var b)) continue;
            result.Books.Add(new PositionBookDto
            {
                EbookId = b.Id, Title = b.Title, Author = b.Author, Year = b.Year, Hits = t.Diagrams, GameHits = t.Games,
                Diagrams = diagramsByBook[t.EbookId].OrderBy(d => d.Page).ThenBy(d => d.Y).Take(DiagramsPerBook)
                    .Select(d => new PositionBookDiagramDto { DiagramId = d.Id, Page = d.Page, Label = d.Label }).ToList(),
                Games = games.GetValueOrDefault(t.EbookId) ?? new(),
            });
        }
        return result;
    }

    /// <summary>Diagramme mit dem Brett (und, wo sicher bekannt, dem Zugrecht) in sichtbaren Büchern.</summary>
    private async Task<List<DiagramHit>> DiagramHitsAsync(string key, IQueryable<int> visible, PositionBooksResultDto result,
        CancellationToken ct)
    {
        var parts = key.Split(' ');
        string board = parts[0], side = parts[1];
        var pattern = OpeningLines.EscapeLike(board + " ") + "%";
        var rows = await db.EbookDiagrams.AsNoTracking()
            .Where(d => EF.Functions.Like(d.Fen, pattern, OpeningLines.LikeEscape) && visible.Contains(d.EbookId))
            .Select(d => new { d.Id, d.EbookId, d.Page, d.Y, d.Label, d.Fen, d.SideKnown })
            .Take(MaxDiagrams + 1)
            .ToListAsync(ct);
        result.Truncated = rows.Count > MaxDiagrams;
        return rows.Take(MaxDiagrams).Where(d =>
        {
            var f = d.Fen.Split(' ');
            if (!string.Equals(f[0], board, StringComparison.Ordinal)) return false;
            return !d.SideKnown || f.Length < 2 || f[1] == side;
        }).Select(d => new DiagramHit(d.Id, d.EbookId, d.Page, d.Y, d.Label)).ToList();
    }

    /// <summary>Index-Zeilen der Stellung in sichtbaren Büchern, nur von Partien, die es noch gibt (Reste ersetzter Partien
    /// räumt der Worker erst beim nächsten Takt weg).</summary>
    private IQueryable<Models.EbookGamePosition> LivePositions(long hash, IQueryable<int> visible)
        => db.EbookGamePositions.AsNoTracking()
            .Where(p => p.KeyHash == hash && visible.Contains(p.EbookId) && db.EbookGames.Any(g => g.Id == p.EbookGameId));

    /// <summary>Je Buch die ersten <see cref="GamesPerBook"/> Partien durch die Stellung (Buchreihenfolge = Id), mit Kopf und
    /// Fundstelle. <paramref name="bookIds"/> sind schon sichtbar geprüft.</summary>
    private async Task<Dictionary<int, List<PositionBookGameDto>>> FirstGamesAsync(long hash, List<int> bookIds, CancellationToken ct)
    {
        var result = new Dictionary<int, List<PositionBookGameDto>>();
        if (bookIds.Count == 0) return result;
        var rows = await Rows(hash, bookIds, MaxGameRows).ToListAsync(ct);
        if (rows.Count >= MaxGameRows)
        {
            // Am Deckel: Bücher mit hohen Ids kamen evtl. nicht mehr dran — die einzeln (je höchstens ein paar Zeilen).
            var seen = rows.Select(r => r.EbookId).ToHashSet();
            foreach (var id in bookIds.Where(id => !seen.Contains(id)))
                rows.AddRange(await Rows(hash, [id], GamesPerBook * 4).ToListAsync(ct));
        }
        var ids = rows.Select(r => r.EbookGameId).Distinct().ToList();
        var heads = await db.EbookGames.AsNoTracking().Where(g => ids.Contains(g.Id))
            .Select(g => new { g.Id, g.White, g.Black, g.Event, g.Date })
            .ToDictionaryAsync(g => g.Id, ct);
        // Nur Partien, die es noch gibt, je Buch die ersten — erst dann nach Fundstellen fragen.
        var chosen = rows.Where(r => heads.ContainsKey(r.EbookGameId))
            .GroupBy(r => r.EbookGameId).Select(g => g.First())
            .GroupBy(r => r.EbookId)
            .SelectMany(g => g.Take(GamesPerBook))
            .ToList();
        var chosenIds = chosen.Select(c => c.EbookGameId).ToList();
        var spots = (await db.EbookDiagrams.AsNoTracking().Readable()
                .Where(d => d.GameId != null && chosenIds.Contains(d.GameId!.Value))
                .Select(d => new { GameId = d.GameId!.Value, d.Id, d.Page, d.GamePly })
                .ToListAsync(ct))
            .ToLookup(d => d.GameId);
        foreach (var c in chosen)
        {
            var h = heads[c.EbookGameId];
            // Sprungziel: das letzte Diagramm der Partie bis zur Stellung, sonst das erste danach.
            var at = spots[c.EbookGameId].Where(d => (d.GamePly ?? 0) <= c.Ply).MaxBy(d => d.GamePly ?? 0)
                     ?? spots[c.EbookGameId].MinBy(d => d.GamePly ?? 0);
            if (!result.TryGetValue(c.EbookId, out var list)) result[c.EbookId] = list = new();
            list.Add(new PositionBookGameDto
            {
                GameId = c.EbookGameId, White = h.White, Black = h.Black, Event = h.Event, Year = YearOf(h.Date), Ply = c.Ply,
                Page = at?.Page, DiagramId = at?.Id,
            });
        }
        return result;
    }

    private sealed record GameRow(int EbookId, int EbookGameId, short Ply);

    private IQueryable<GameRow> Rows(long hash, List<int> bookIds, int take)
        => db.EbookGamePositions.AsNoTracking()
            .Where(p => p.KeyHash == hash && bookIds.Contains(p.EbookId))
            .OrderBy(p => p.EbookGameId).ThenBy(p => p.Ply)
            .Select(p => new GameRow(p.EbookId, p.EbookGameId, p.Ply))
            .Take(take);

    [GeneratedRegex(@"\b(1[0-9]{3}|20[0-9]{2})\b")]
    private static partial Regex YearPattern();

    /// <summary>Das Jahr aus einem Datum wie in der Quelle („1960.02.03“, „1960“, „?“).</summary>
    internal static int? YearOf(string? date)
        => date != null && YearPattern().Match(date) is { Success: true } m ? int.Parse(m.Value) : null;
}
