using System.Text.RegularExpressions;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// „Direkt hinein“: eigene Züge als eigene Partien in einer hochgeladenen Datei, erkennbar an <see cref="Tag"/>. Alles andere darin
/// bleibt wörtlich; geschrieben, verlängert und entfernt werden nur gekennzeichnete Partien, nach denselben Regeln wie in der
/// Datei der Ergänzungen (<see cref="OwnLinesMerger"/>).
/// </summary>
public static class DirectLines
{
    /// <summary>Anderer Wert als <see cref="RepertoireService.OwnLineTag"/>: die Oberfläche unterscheidet daran Ergänzung und direkt Geschriebenes.</summary>
    public const string Tag = "[RookHubOwn \"direct\"]";

    private static readonly Regex GameStart = new(@"^\[Event\s[^\n]*", RegexOptions.Compiled);

    /// <summary>Für alle außer dem Besitzer und für Dateien zum Mitnehmen: die Partien ohne Kennzeichen.</summary>
    public static string WithoutTag(string pgn) => pgn.Replace(Tag + "\n", "", StringComparison.Ordinal);

    /// <returns>Der Text ohne die gekennzeichneten Partien, und diese für sich (leer = keine).</returns>
    public static (string Original, string Own) Split(string pgn)
    {
        if (!pgn.Contains(Tag, StringComparison.Ordinal)) return (pgn, string.Empty);
        var own = PgnMoveTree.EventHeaderSplit.Split(pgn).ToLookup(g => g.Contains(Tag, StringComparison.Ordinal));
        return (string.Concat(own[false]), string.Concat(own[true]));
    }

    /// <summary>Die eigenen Partien hinter dem Original, jede gekennzeichnet.</summary>
    public static string Join(string original, string own)
    {
        if (string.IsNullOrWhiteSpace(own)) return original;
        var games = PgnMoveTree.EventHeaderSplit.Split(own).Where(g => !string.IsNullOrWhiteSpace(g))
            .Select(g => g.Contains(Tag, StringComparison.Ordinal) ? g : GameStart.Replace(g, m => m.Value.TrimEnd('\r') + "\n" + Tag, 1));
        var gap = original.Length == 0 || original.EndsWith("\n\n", StringComparison.Ordinal) ? "" : original.EndsWith('\n') ? "\n" : "\n\n";
        return original + gap + string.Concat(games);
    }
}
