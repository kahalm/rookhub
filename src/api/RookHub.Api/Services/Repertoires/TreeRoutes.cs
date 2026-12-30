using Chess;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Repertoires;
using static RookHub.Api.Services.Repertoires.RepertoireLineSource;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// Wege von der Grundstellung zu der gesuchten Stellung, gesammelt beim Durchlauf des Baummodus. Der Gesamtbaum führt seinen
/// Weg als Zugfolge und gilt je Farbe; mit einer Stellung allein käme man dort nicht an. Je Kapitel zählt der kürzeste Weg.
/// </summary>
internal sealed class TreeRoutes
{
    private static readonly string StartKey = RepertoireReach.Key(new ChessBoard().ToFen());
    private readonly Dictionary<(int RepertoireId, string Chapter), List<string>> _shortest = new();

    /// <summary>Mitschrift für eine Linie; <c>null</c>, wenn sie nicht in der Grundstellung beginnt.</summary>
    public Walk? For(RepGame game, ChessBoard board) =>
        string.IsNullOrWhiteSpace(game.StartFen) || RepertoireReach.Key(board.ToFen()) == StartKey
            ? new Walk(this, (game.RepertoireId, game.Chapter.Trim())) : null;

    /// <summary>Je Farbe der kürzeste Weg. Die Farbe eines Kapitels ist die des Trainers; ist keine erkennbar, zählt es für beide.</summary>
    public async Task<List<PositionTreePathDto>> ByColorAsync(AppDbContext db, int userId, List<RepGame> games, CancellationToken ct)
    {
        if (_shortest.Count == 0) return [];
        var own = await RepertoireChapterColors.OwnAsync(db, userId, ct);
        var settled = await RepertoireChapterColors.FixedAsync(RepertoireAccess.ReadableBy(db, userId), ct);
        var found = _shortest.Keys.Select(k => k.RepertoireId).ToHashSet();
        var colors = games.Where(g => found.Contains(g.RepertoireId) && !g.IsInfo && g.Moves.Count > 0).GroupBy(g => g.RepertoireId)
            .ToDictionary(g => g.Key, g => RepertoireChapterColors.Of(
                g.Select(x => new ParsedSection(x.LineName, x.Chapter, x.StartFen, x.Moves, ChessableColor: x.ChessableColor)),
                own.GetValueOrDefault(g.Key) ?? new(StringComparer.Ordinal), settled.TryGetValue(g.Key, out var all) ? all : null));

        var result = new List<PositionTreePathDto>();
        foreach (var color in "wb")
        {
            var best = _shortest.Where(r => ColorOf(r.Key) is not { } c || c == color).Select(r => r.Value).MinBy(m => m.Count);
            if (best != null) result.Add(new PositionTreePathDto { Color = color.ToString(), Moves = best });
        }
        return result;

        char? ColorOf((int RepertoireId, string Chapter) key) =>
            colors.TryGetValue(key.RepertoireId, out var chapters) && chapters.TryGetValue(key.Chapter, out var color) ? color : null;
    }

    /// <summary>Die Züge bis zur Stelle, an der der Durchlauf gerade steht.</summary>
    internal sealed class Walk(TreeRoutes routes, (int RepertoireId, string Chapter) key)
    {
        private readonly List<string> _moves = [];

        public void Push(string san) => _moves.Add(san);
        public void Pop() => _moves.RemoveAt(_moves.Count - 1);

        public void Found()
        {
            if (!routes._shortest.TryGetValue(key, out var known) || known.Count > _moves.Count) routes._shortest[key] = [.. _moves];
        }
    }
}
