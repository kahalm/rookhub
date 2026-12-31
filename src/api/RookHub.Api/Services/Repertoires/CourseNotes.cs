using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.Data;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// Notizen an Kurszügen (<see cref="OwnLineNotes.NoteTag"/>) für den Gesamtbaum. Sie sind keine Linien und stehen deshalb nicht im Stellungsindex;
/// gelesen wird die eigene Datei, je Stand des Repertoires einmal.
/// </summary>
internal static class CourseNotes
{
    /// <param name="Ply">Halbzüge bis nach dem Zug.</param>
    /// <param name="From">Hash der Stellung vor dem Zug.</param>
    /// <param name="Key">Stellung nach dem Zug (<see cref="RepertoireReach.Key"/>).</param>
    /// <param name="Section">Die Partie, die die Notiz trägt.</param>
    public sealed record Entry(int RepertoireId, char Color, int Ply, long From, string Uci, string Key, MoveNote Note, string Section);

    private sealed record CacheKey(int RepertoireId, DateTime UpdatedAt);

    private static readonly TimeSpan Keep = TimeSpan.FromMinutes(30);
    /// <summary>Züge, die für ein Repertoire höchstens gespielt werden.</summary>
    private const long ReplayUnits = 200_000;

    /// <param name="repertoires">Id und Stand; nur solche, deren eigene Linien der Fragende sehen darf (<see cref="RepertoireAccess.OwnLinesHidden"/>).</param>
    /// <param name="cache"><c>null</c> = jedes Mal lesen.</param>
    public static async Task<List<Entry>> LoadAsync(AppDbContext db, IMemoryCache? cache, IEnumerable<(int Id, DateTime UpdatedAt)> repertoires,
        char color, CancellationToken ct)
    {
        var found = new List<Entry>();
        var missing = new Dictionary<int, DateTime>();
        foreach (var (id, updatedAt) in repertoires)
        {
            if (cache != null && cache.TryGetValue(new CacheKey(id, updatedAt), out List<Entry>? known)) found.AddRange(known!);
            else missing[id] = updatedAt;
        }
        if (missing.Count > 0)
        {
            var ids = missing.Keys.ToList();
            const string tag = "[" + OwnLineNotes.NoteTag + " ";
            var files = (await db.RepertoireFiles.AsNoTracking()
                    .Where(f => ids.Contains(f.RepertoireId) && f.IsOwnLines && f.PgnContent.Contains(tag))
                    .Select(f => new { f.RepertoireId, f.PgnContent }).ToListAsync(ct))
                .ToLookup(f => f.RepertoireId, f => f.PgnContent);
            foreach (var (id, updatedAt) in missing)
            {
                var budget = new ReplayBudget(ReplayUnits, ct);
                var entries = files[id].SelectMany(pgn => PgnMoveTree.EventHeaderSplit.Split(pgn)).Where(OwnLineNotes.IsNoteLine)
                    .SelectMany(section => Of(id, section, budget)).ToList();
                cache?.Set(new CacheKey(id, updatedAt), entries, new MemoryCacheEntryOptions { SlidingExpiration = Keep });
                found.AddRange(entries);
            }
        }
        return found.Where(e => e.Color == color).ToList();
    }

    private static List<Entry> Of(int repertoireId, string section, ReplayBudget budget)
    {
        var entries = new List<Entry>();
        if (PgnMoveTree.ParseSections(section) is not [{ ChessableColor: { } color }, ..] || RepertoireLineSource.BoardFor(null) is not { } board) return entries;
        var (moves, notes) = OwnLineNotes.Read(OwnLineNotes.Split(section).MoveText);
        for (var ply = 0; ply < moves.Count; ply++)
        {
            if (!budget.Take(ply)) break;
            var note = notes.GetValueOrDefault(ply);
            var from = note == null ? 0 : RepertoirePositionIndexer.HashFen(board.ToFen());
            try { if (!board.Move(moves[ply])) break; }
            catch (Exception) { break; }   // Gera.Chess wirft je nach Fehler Verschiedenes
            if (note != null)
                entries.Add(new Entry(repertoireId, color, ply + 1, from, PgnParser.ToUci(board.ExecutedMoves[^1]), RepertoireReach.Key(board.ToFen()), note, section));
        }
        return entries;
    }
}
