using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Exceptions;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// Gehört eine Linie des Stellungsindex zur gewünschten Farbe? Die eigene Festlegung des ANFRAGENDEN Nutzers je Kapitel geht
/// der erkannten Farbe aus dem Index (<see cref="Models.RepertoireIndexLine.Color"/>) vor — bei einem geteilten Repertoire also
/// seine, nicht die des Besitzers. Dazwischen steht die Farbe des Repertoires, die der Besitzer für alle festlegt. Kapitel nur aus Info-Linien haben keine eigene Farbe, sie folgen den übrigen Kapiteln.
/// </summary>
internal sealed class RepertoireColorFilter
{
    private readonly char _color;
    private readonly Dictionary<int, Dictionary<string, char>> _own;
    /// <summary>Gemeinsame Farbe der Kapitel mit eigenen Linien, je Repertoire mit eigenen Festlegungen; fehlt = uneins.</summary>
    private readonly Dictionary<int, char> _common;
    /// <summary>Festgelegte Farbe des Repertoires (<see cref="Models.Repertoire.Color"/>); fehlt = automatisch.</summary>
    private readonly Dictionary<int, char> _fixed;

    private RepertoireColorFilter(char color, Dictionary<int, Dictionary<string, char>> own, Dictionary<int, char> common,
        Dictionary<int, char> repertoires)
    {
        _color = color;
        _fixed = repertoires;
        _own = own;
        _common = common;
        RepertoiresWithOwnColors = own.Keys.ToList();
    }

    /// <summary>Nur bei diesen Repertoires kommt es auf den Kapitelnamen an.</summary>
    public List<int> RepertoiresWithOwnColors { get; }

    /// <summary><c>"w"</c>/<c>"b"</c>, sonst 400 <c>invalid_color</c>.</summary>
    public static char Parse(string? color) => color is "w" or "b"
        ? color[0]
        : throw new DomainValidationException("Color must be \"w\" or \"b\".") { Code = "invalid_color" };

    public static async Task<RepertoireColorFilter> LoadAsync(AppDbContext db, int userId, char color, CancellationToken ct)
    {
        var own = new Dictionary<int, Dictionary<string, char>>();
        foreach (var (id, colors) in await RepertoireChapterColors.OwnAsync(db, userId, ct))
        {
            if (colors.Count == 0) continue;
            // Der Index kürzt lange Kapitelnamen; die Festlegung trägt den vollen.
            var byChapter = own[id] = new Dictionary<string, char>(StringComparer.Ordinal);
            foreach (var (chapter, c) in colors) byChapter[RepertoirePositionIndexer.Clip(chapter)] = c;
        }
        return new RepertoireColorFilter(color, own, await CommonAsync(db, own, ct),
            await RepertoireChapterColors.FixedAsync(RepertoireAccess.ReadableBy(db, userId), ct));
    }

    private static async Task<Dictionary<int, char>> CommonAsync(AppDbContext db, Dictionary<int, Dictionary<string, char>> own,
        CancellationToken ct)
    {
        var common = new Dictionary<int, char>();
        if (own.Count == 0) return common;
        var ids = own.Keys.ToList();
        var lines = db.RepertoireIndexLines.AsNoTracking().Where(l => ids.Contains(l.RepertoireId) && l.Color != null);
        // Binär wie in MergedTreeService: sonst fasste DISTINCT „Caro" und „caro" zusammen.
        var chapters = await (db.Database.IsRelational()
            ? lines.Select(l => new { l.RepertoireId, Chapter = EF.Functions.Collate(l.Chapter, "utf8mb4_bin"), l.Color })
            : lines.Select(l => new { l.RepertoireId, l.Chapter, l.Color })).Distinct().ToListAsync(ct);
        foreach (var rep in chapters.Where(c => !IsInherited(c.Color)).GroupBy(c => c.RepertoireId))
        {
            var colors = rep.Select(c => own[rep.Key].TryGetValue(c.Chapter, out var mine) ? mine : c.Color![0]).Distinct().ToList();
            if (colors is [var only]) common[rep.Key] = only;
        }
        return common;
    }

    private static bool IsInherited(string? detected) => string.IsNullOrEmpty(detected) || char.IsUpper(detected[0]);

    /// <param name="chapter">Kapitelname aus dem Index; zählt nur bei <see cref="RepertoiresWithOwnColors"/>.</param>
    /// <param name="detected">Erkannte Farbe; <c>null</c> = keine erkennbar, zählt für beide.</param>
    public bool Matches(int repertoireId, string chapter, string? detected)
    {
        if (_own.TryGetValue(repertoireId, out var colors))
        {
            if (colors.TryGetValue(chapter, out var own)) return own == _color;
            if (!_fixed.ContainsKey(repertoireId) && IsInherited(detected)) return !_common.TryGetValue(repertoireId, out var common) || common == _color;
        }
        if (_fixed.TryGetValue(repertoireId, out var all)) return all == _color;
        return string.IsNullOrEmpty(detected) || char.ToLowerInvariant(detected[0]) == _color;
    }
}
