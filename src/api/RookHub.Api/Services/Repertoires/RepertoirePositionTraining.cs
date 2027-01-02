using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// Lernstand je Stellung und eigenem Zug (<see cref="RepertoirePositionState"/>, Issue #7), wie der Trainer ihn liest und schreibt. Welche Linie
/// welche Stellung enthält, sagt der Stellungsindex: eine Linie spielt den Zug, wenn sie die Stellungen davor und danach hintereinander
/// enthält und der Nutzer in ihr die Farbe am Zug hat.
/// </summary>
internal sealed class RepertoirePositionTraining(AppDbContext db)
{
    public static readonly long StartHash = RepertoirePositionIndexer.HashKey(RepertoireReach.StandardStartKey);

    // ─── Lesen ──────────────────────────────────────────────────────────

    /// <summary>Die Stände zu diesem Repertoire. Ohne gültigen, vollständigen Index alle des Nutzers: der Trainer sucht sich seine heraus.</summary>
    public async Task<List<PositionStateDto>> ListAsync(int userId, int repertoireId, CancellationToken ct)
    {
        var updatedAt = await db.Repertoires.Where(r => r.Id == repertoireId).Select(r => r.UpdatedAt).FirstOrDefaultAsync(ct);
        var index = await db.RepertoireIndexStates.AsNoTracking().FirstOrDefaultAsync(s => s.RepertoireId == repertoireId, ct);
        var states = db.RepertoirePositionStates.AsNoTracking().Where(s => s.UserId == userId && s.Fen != "");
        if (RepertoirePositionIndexer.IsFresh(index, updatedAt) && !index!.Truncated)
            states = states.Where(s => db.RepertoireIndexPositions.Any(p => p.KeyHash == s.AfterHash && p.RepertoireId == repertoireId));
        return await states.Select(s => new PositionStateDto(s.Fen, s.Move, s.Level, s.DueAt)).ToListAsync(ct);
    }

    /// <summary>Eine Linie mit Lernstand und einer ihrer Stellungen.</summary>
    private sealed class LinePosition
    {
        public long KeyHash { get; init; }
        public string Move { get; init; } = string.Empty;
        public int RepertoireId { get; init; }
        public string LineKey { get; init; } = string.Empty;
        public string Chapter { get; init; } = string.Empty;
        public string? Color { get; init; }
        public string? RepertoireColor { get; init; }
        public bool White { get; init; }
        public int Level { get; init; }
        public DateTime DueAt { get; init; }
    }

    /// <summary>Linien im Training mit ihren gelernten Stellungen, je Zeile eine. Die Farbe ist noch nicht geprüft.</summary>
    /// <param name="byPosition">Nur Linien, die nach Stellungen zählen (<see cref="RepertoireCardState.ByPosition"/>).</param>
    private IQueryable<LinePosition> Lines(int userId, bool byPosition = true) =>
        from s in db.RepertoirePositionStates.AsNoTracking()
        where s.UserId == userId && s.Fen != ""
        join a in db.RepertoireIndexPositions on s.AfterHash equals a.KeyHash
        where a.Ply >= 1 && ((a.Ply == 1 && s.KeyHash == StartHash)
            || db.RepertoireIndexPositions.Any(b => b.KeyHash == s.KeyHash && b.RepertoireId == a.RepertoireId && b.GameIndex == a.GameIndex && b.Ply == a.Ply - 1))
        join l in db.RepertoireIndexLines on new { a.RepertoireId, a.GameIndex } equals new { l.RepertoireId, l.GameIndex }
        join r in db.Repertoires on l.RepertoireId equals r.Id
        where l.LineKey != null
            && db.RepertoireCardStates.Any(c => c.UserId == userId && c.RepertoireId == l.RepertoireId && c.CardKey == l.LineKey && (c.ByPosition || !byPosition) && c.InPool && !c.Paused)
        select new LinePosition
        {
            KeyHash = s.KeyHash, Move = s.Move, RepertoireId = l.RepertoireId, LineKey = l.LineKey!, Chapter = l.Chapter, Color = l.Color, RepertoireColor = r.Color,
            White = s.Fen.Contains(" w "), Level = s.Level, DueAt = s.DueAt,
        };

    /// <summary>Repertoires ohne eigene Kapitelfarben des Nutzers entscheidet die Datenbank, die übrigen <see cref="RepertoireColorFilter"/>.</summary>
    private static IQueryable<LinePosition> OwnSide(IQueryable<LinePosition> lines) => lines.Where(l =>
        (l.RepertoireColor ?? l.Color) == null || (l.RepertoireColor ?? l.Color)!.ToLower() == (l.White ? "w" : "b"));

    private async Task<(List<int> Ids, RepertoireColorFilter White, RepertoireColorFilter Black)> OwnColorsAsync(int userId, CancellationToken ct)
    {
        var white = await RepertoireColorFilter.LoadAsync(db, userId, 'w', ct);
        return (white.RepertoiresWithOwnColors, white, await RepertoireColorFilter.LoadAsync(db, userId, 'b', ct));
    }

    /// <summary>Fällige Linien je Repertoire, soweit sie nach Stellungen zählen.</summary>
    public async Task<Dictionary<int, int>> DueLinesAsync(int userId, DateTime now, CancellationToken ct = default)
    {
        if (!await db.RepertoireCardStates.AnyAsync(c => c.UserId == userId && c.ByPosition, ct)) return [];
        var (ids, white, black) = await OwnColorsAsync(userId, ct);
        var due = Lines(userId).Where(l => l.DueAt <= now);
        var counts = await OwnSide(due.Where(l => !ids.Contains(l.RepertoireId))).Select(l => new { l.RepertoireId, l.LineKey }).Distinct()
            .GroupBy(l => l.RepertoireId).Select(g => new { g.Key, Count = g.Count() }).ToDictionaryAsync(g => g.Key, g => g.Count, ct);
        if (ids.Count == 0) return counts;
        var rest = await due.Where(l => ids.Contains(l.RepertoireId))
            .Select(l => new { l.RepertoireId, l.LineKey, l.Chapter, l.Color, l.White }).Distinct().ToListAsync(ct);
        foreach (var rep in rest.Where(l => (l.White ? white : black).Matches(l.RepertoireId, l.Chapter, l.Color)).GroupBy(l => l.RepertoireId))
            counts[rep.Key] = rep.Select(l => l.LineKey).Distinct().Count();
        return counts;
    }

    /// <summary>Niedrigste Stufe und früheste Fälligkeit je Linie dieses Repertoires.</summary>
    public async Task<Dictionary<string, (int Level, DateTime DueAt)>> LineSummaryAsync(int userId, int repertoireId, CancellationToken ct)
    {
        if (!await db.RepertoireCardStates.AnyAsync(c => c.UserId == userId && c.RepertoireId == repertoireId && c.ByPosition, ct)) return [];
        var (ids, white, black) = await OwnColorsAsync(userId, ct);
        var lines = Lines(userId).Where(l => l.RepertoireId == repertoireId);
        if (!ids.Contains(repertoireId)) lines = OwnSide(lines);
        var rows = await lines.GroupBy(l => new { l.LineKey, l.Chapter, l.Color, l.White })
            .Select(g => new { g.Key.LineKey, g.Key.Chapter, g.Key.Color, g.Key.White, Level = g.Min(l => l.Level), DueAt = g.Min(l => l.DueAt) }).ToListAsync(ct);
        return rows.Where(l => !ids.Contains(repertoireId) || (l.White ? white : black).Matches(repertoireId, l.Chapter, l.Color))
            .GroupBy(l => l.LineKey).ToDictionary(g => g.Key, g => (g.Min(l => l.Level), g.Min(l => l.DueAt)));
    }

    /// <summary>Welche gelernten Züge gehören an diesen Stellungen zum Training, und zu welchem dieser Repertoires (bei mehreren das älteste)?
    /// Pausierte Linien fehlen.</summary>
    public async Task<Dictionary<(long KeyHash, string Move), int>> InTrainingAsync(int userId, IReadOnlyCollection<long> hashes,
        IReadOnlyCollection<int> repertoires, char color, RepertoireColorFilter filter, CancellationToken ct)
    {
        var white = color == 'w';
        var lines = Lines(userId, byPosition: false)
            .Where(l => hashes.Contains(l.KeyHash) && repertoires.Contains(l.RepertoireId) && l.White == white);
        // Binär wie in MergedTreeService: sonst fasste DISTINCT Kapitel zusammen, die sich nur in Groß/klein unterscheiden.
        var rows = await (db.Database.IsRelational()
                ? lines.Select(l => new { l.KeyHash, l.Move, l.RepertoireId, Chapter = EF.Functions.Collate(l.Chapter, "utf8mb4_bin"), l.Color })
                : lines.Select(l => new { l.KeyHash, l.Move, l.RepertoireId, l.Chapter, l.Color }))
            .Distinct().ToListAsync(ct);
        return rows.Where(l => filter.Matches(l.RepertoireId, l.Chapter, l.Color)).GroupBy(l => (l.KeyHash, l.Move))
            .ToDictionary(g => g.Key, g => g.Min(l => l.RepertoireId));
    }

    /// <summary>Welche dieser Stellungen stehen in einem der Repertoires, auch nur in einer Variante, in einem Kapitel dieser Farbe?</summary>
    public async Task<HashSet<long>> KnownAsync(IReadOnlyCollection<long> hashes, IReadOnlyCollection<int> repertoires, RepertoireColorFilter filter,
        CancellationToken ct)
    {
        var lines = from p in db.RepertoireIndexPositions.AsNoTracking()
                    where hashes.Contains(p.KeyHash) && repertoires.Contains(p.RepertoireId)
                    join l in db.RepertoireIndexLines on new { p.RepertoireId, p.GameIndex } equals new { l.RepertoireId, l.GameIndex }
                    select new { p.KeyHash, l.RepertoireId, l.Chapter, l.Color };
        var rows = await (db.Database.IsRelational()
                ? lines.Select(l => new { l.KeyHash, l.RepertoireId, Chapter = EF.Functions.Collate(l.Chapter, "utf8mb4_bin"), l.Color })
                : lines).Distinct().ToListAsync(ct);
        return rows.Where(l => filter.Matches(l.RepertoireId, l.Chapter, l.Color)).Select(l => l.KeyHash).ToHashSet();
    }

    /// <summary>Name eines ANDEREN eigenen Repertoires, das diesen Zug für die Seite am Zug vorsieht; sonst <c>null</c>.</summary>
    public async Task<string?> ElsewhereAsync(int userId, int repertoireId, string fen, string after, CancellationToken ct)
    {
        long before = RepertoirePositionIndexer.HashFen(fen), next = RepertoirePositionIndexer.HashFen(after);
        var lines = await (from a in db.RepertoireIndexPositions
                           where a.KeyHash == next && a.Ply >= 1 && a.RepertoireId != repertoireId && ((a.Ply == 1 && before == StartHash)
                               || db.RepertoireIndexPositions.Any(b => b.KeyHash == before && b.RepertoireId == a.RepertoireId && b.GameIndex == a.GameIndex && b.Ply == a.Ply - 1))
                           join r in db.Repertoires on a.RepertoireId equals r.Id
                           where r.UserId == userId
                           join l in db.RepertoireIndexLines on new { a.RepertoireId, a.GameIndex } equals new { l.RepertoireId, l.GameIndex }
                           select new { r.Id, r.Name, l.Chapter, l.Color }).Distinct().OrderBy(l => l.Name).ThenBy(l => l.Id).ToListAsync(ct);
        if (lines.Count == 0) return null;
        var color = await RepertoireColorFilter.LoadAsync(db, userId, fen.Split(' ') is [_, "b", ..] ? 'b' : 'w', ct);
        return lines.FirstOrDefault(l => color.Matches(l.Id, l.Chapter, l.Color))?.Name;
    }

    // ─── Bewerten ───────────────────────────────────────────────────────

    /// <summary>
    /// Trägt das Urteil über die eigenen Züge einer Linie ein; speichern muss der Aufrufer. Falsch setzt nur diese Stellung auf Stufe 1. Richtig
    /// rückt eine fällige vor, eine nicht fällige bleibt (auch wenn die Bewertung verspätet aus der Offline-Warteschlange kommt). Danach
    /// gehört der Stand dem Trainer: die Übernahme aus den Linien fasst ihn nicht mehr an.
    /// </summary>
    /// <returns>Jede Stellung der Linie hat jetzt einen Stand.</returns>
    public async Task<bool> ApplyAsync(int userId, int repertoireId, IReadOnlyList<PositionReviewDto> reviews, double[] hours, DateTime now, CancellationToken ct)
    {
        // Eine Linie kann zweimal durch dieselbe Stellung führen: das strengste Urteil zählt.
        var byMove = reviews.GroupBy(r => (Hash: RepertoirePositionIndexer.HashFen(r.Fen), r.Move)).ToDictionary(g => g.Key, g => g.MinBy(r => Severity(r.Result))!);
        var hashes = byMove.Keys.Select(k => k.Hash).Distinct().ToList();
        var known = await db.RepertoirePositionStates.Where(s => s.UserId == userId && hashes.Contains(s.KeyHash)).ToDictionaryAsync(s => (s.KeyHash, s.Move), ct);
        var complete = byMove.Count > 0;
        foreach (var (key, review) in byMove)
        {
            var isNew = !known.TryGetValue(key, out var state);
            if (isNew && review.Result == "keep" && review.Level == 0) { complete = false; continue; }
            if (state == null)
            {
                state = new RepertoirePositionState { UserId = userId, KeyHash = key.Hash, Move = key.Move, Level = review.Level, DueAt = now, LastReviewedAt = now };
                if (review.Result == "keep" && review.DueAt is { } due) state.DueAt = due.ToUniversalTime();
                db.RepertoirePositionStates.Add(state);
            }
            (state.Fen, state.AfterHash) = (RepertoireReach.Key(review.Fen), RepertoirePositionIndexer.HashFen(review.After));
            (state.FromRepertoireId, state.FromCardKey) = (repertoireId, string.Empty);
            if (review.Result == "keep" || (review.Result != "wrong" && !isNew && state.DueAt > now)) continue;
            switch (review.Result)
            {
                case "wrong": state.Level = 1; state.Lapses++; break;
                case "hinted": state.Level = Math.Clamp(state.Level, 1, 9); break;
                default: state.Level = Math.Min(state.Level + 1, 9); state.Reps++; break;
            }
            state.DueAt = now.AddHours(RepertoireTrainingService.HoursAt(state.Level, hours));
            state.LastReviewedAt = now;
        }
        return complete;
    }

    private static int Severity(string result) => result switch { "wrong" => 0, "hinted" => 1, "correct" => 2, _ => 3 };
}
