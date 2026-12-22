using RookHub.Api.Data;
using RookHub.Api.Exceptions;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// Gehört eine Linie des Stellungsindex zur gewünschten Farbe? Die eigene Festlegung des ANFRAGENDEN Nutzers je Kapitel geht
/// der erkannten Farbe aus dem Index (<see cref="Models.RepertoireIndexLine.Color"/>) vor — bei einem geteilten Repertoire also
/// seine, nicht die des Besitzers.
/// </summary>
internal sealed class RepertoireColorFilter
{
    private readonly char _color;
    private readonly Dictionary<int, Dictionary<string, char>> _own;

    private RepertoireColorFilter(char color, Dictionary<int, Dictionary<string, char>> own)
    {
        _color = color;
        _own = own;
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
        return new RepertoireColorFilter(color, own);
    }

    /// <param name="chapter">Kapitelname aus dem Index; zählt nur bei <see cref="RepertoiresWithOwnColors"/>.</param>
    /// <param name="detected">Erkannte Farbe; <c>null</c> = keine erkennbar, zählt für beide.</param>
    public bool Matches(int repertoireId, string chapter, string? detected)
    {
        if (_own.TryGetValue(repertoireId, out var colors) && colors.TryGetValue(chapter, out var own)) return own == _color;
        return string.IsNullOrEmpty(detected) || detected[0] == _color;
    }
}
