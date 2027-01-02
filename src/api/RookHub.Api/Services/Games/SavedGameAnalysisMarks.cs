using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.Data;
using RookHub.Api.Services.Engines;

namespace RookHub.Api.Services.Games;

/// <summary>
/// Zu welchen gespeicherten Partien hat der Besitzer eine eigene Analyse (<see cref="Models.LineStudy"/>)? Verbunden sind beide nur
/// über die Kennung aus Ausgangsstellung und Zügen. Deren Zugzahl steht am Ende der Kennung: nur Partien mit gleicher Zugzahl
/// werden nachgespielt, und das Ergebnis bleibt eine Weile im Speicher, weil die Liste während einer Rechnung alle zehn Sekunden fragt.
/// </summary>
internal sealed class SavedGameAnalysisMarks(AppDbContext db, LineStudyService studies, IMemoryCache? cache)
{
    private static readonly TimeSpan KeepKey = TimeSpan.FromMinutes(10);

    internal async Task<HashSet<int>> OwnAsync(int userId, IReadOnlyCollection<(int Id, int Plies)> games, CancellationToken ct = default)
    {
        await studies.ResolveOwnWorkAsync(userId, ct);
        var keys = await db.LineStudies.AsNoTracking().Where(s => s.UserId == userId && s.HasOwnWork == true)
            .Select(s => s.GameKey).ToHashSetAsync(ct);
        var lengths = keys.Select(k => k[(k.LastIndexOf(':') + 1)..]).ToHashSet();
        var candidates = games.Where(g => lengths.Contains(g.Plies.ToString())).Select(g => g.Id).ToList();
        if (candidates.Count == 0) return [];

        var found = new Dictionary<int, string?>();
        // Die Länge des PGN gehört zum Schlüssel: eine korrigierte Partie bekommt meist sofort ihre neue Kennung.
        var sizes = await db.SavedGames.AsNoTracking().Where(g => candidates.Contains(g.Id))
            .Select(g => new { g.Id, g.Pgn.Length }).ToListAsync(ct);
        foreach (var g in sizes)
            if (cache?.TryGetValue(CacheKey(g.Id, g.Length), out string? known) == true) found[g.Id] = known;

        var missing = sizes.Where(g => !found.ContainsKey(g.Id)).Select(g => g.Id).ToList();
        if (missing.Count > 0)
            foreach (var g in await db.SavedGames.AsNoTracking().Where(g => missing.Contains(g.Id)).Select(g => new { g.Id, g.Pgn }).ToListAsync(ct))
            {
                found[g.Id] = KeyOf(g.Pgn);
                cache?.Set(CacheKey(g.Id, g.Pgn.Length), found[g.Id], new MemoryCacheEntryOptions { AbsoluteExpirationRelativeToNow = KeepKey, Size = 1 });
            }
        return found.Where(f => f.Value is { } key && keys.Contains(key)).Select(f => f.Key).ToHashSet();
    }

    private static (string, int, int) CacheKey(int id, int length) => ("saved-game-key", id, length);

    internal static string? KeyOf(string pgn)
    {
        var game = PgnParser.SplitGames(pgn).FirstOrDefault();
        if (game.MoveText is null) return null;
        var fen = game.Headers?.GetValueOrDefault("FEN") is { } f && !string.IsNullOrWhiteSpace(f) ? f.Trim() : GamePlies.StartFen();
        return PgnParser.TryExtractUciMainline(fen, game.MoveText) is { } moves ? LineStudyKey.Of(fen, moves) : null;
    }
}
