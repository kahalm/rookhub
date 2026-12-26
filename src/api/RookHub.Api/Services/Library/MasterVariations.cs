using System.Text;
using System.Text.RegularExpressions;

namespace RookHub.Api.Services.Library;

/// <summary>
/// Die Nebenvarianten einer Meisterpartie für „Anschauen“, damit man sie durchspielen kann. <see cref="PgnParser.ExtractMoveComments"/>
/// schreibt eine Variante, die auf einen Kommentar folgt, als Text in ihn hinein und lässt alle anderen weg.
///
/// <para>Eine Variante steht entweder im Kommentar oder als Variante im PGN, nie doppelt. Ist der Kommentar noch der Text der Quelle, wird
/// er ohne die Varianten neu gelesen. Eine Übersetzung enthält sie dagegen als übersetzten Text; dort bleibt es dabei.</para>
/// </summary>
public static partial class MasterVariations
{
    [GeneratedRegex(@"\[%\w+[^\]]*\]", RegexOptions.NonBacktracking)] private static partial Regex MarkerRegex();
    [GeneratedRegex(@"\$\d+")] private static partial Regex NagRegex();
    [GeneratedRegex(@"\s+")] private static partial Regex SpaceRegex();

    /// <param name="Ply">Hauptzug, den sie ersetzt (0-basiert).</param>
    /// <param name="Text">Inhalt ohne die äußere Klammer.</param>
    /// <param name="InComment">Steht bei <see cref="PgnParser.ExtractMoveComments"/> im Kommentar des Zugs.</param>
    private readonly record struct Variation(int Ply, string Text, bool InComment);

    /// <summary>Kommentare und Varianten je Halbzug, beides fertig für <see cref="PgnWriter.MoveText"/>.</summary>
    /// <param name="moveText">Zugtext der Quelle.</param>
    /// <param name="comments">Die Kommentare, die angezeigt würden.</param>
    /// <param name="language">Sprache dieser Kommentare; Kommentare in Varianten kommen in ihr, wenn die Quelle sie hat.</param>
    /// <param name="languages">Sprachen der Quelle.</param>
    public static (Dictionary<int, string> Comments, Dictionary<int, string> Variations) Unfold(
        string moveText, IReadOnlyDictionary<int, GameComment> comments, string? language, IReadOnlyList<string> languages)
    {
        var (plain, variations) = Read(moveText);
        var folded = PgnParser.ExtractMoveComments(moveText) ?? new Dictionary<int, string>();
        var texts = comments.ToDictionary(c => c.Key, c => c.Value.Text);
        var after = new Dictionary<int, StringBuilder>();
        foreach (var ply in variations.GroupBy(v => v.Ply))
        {
            var inComment = ply.Any(v => v.InComment);
            var unfolded = inComment && comments.TryGetValue(ply.Key, out var shown)
                ? WithoutVariations(shown, folded.GetValueOrDefault(ply.Key), plain.GetValueOrDefault(ply.Key), languages) : null;
            if (unfolded is not null) texts[ply.Key] = unfolded;
            foreach (var v in ply)
            {
                if (v.InComment && unfolded is null) continue;
                if (Render(v.Text, language, languages) is not { Length: > 0 } text) continue;
                if (!after.TryGetValue(ply.Key, out var sb)) after[ply.Key] = sb = new StringBuilder();
                else sb.Append(' ');
                sb.Append('(').Append(text).Append(')');
            }
        }
        return (texts, after.ToDictionary(a => a.Key, a => a.Value.ToString()));
    }

    /// <summary>Der Kommentar ohne die Varianten; <c>null</c>, wenn er nicht (mehr) der Text der Quelle ist oder sich ohne sie anders
    /// auf die Sprachen verteilt.</summary>
    private static string? WithoutVariations(GameComment shown, string? folded, string? plain, IReadOnlyList<string> languages)
    {
        if (folded is null || plain is null) return null;
        if (shown.Language.Length == 0) return shown.Text == folded ? plain : null;   // ohne Sätze: roher Text
        var before = CommentSplit.Split(folded, languages);
        var now = CommentSplit.Split(plain, languages);
        if (before.Count != now.Count || !before.TryGetValue(shown.Language, out var source) || !now.TryGetValue(shown.Language, out var text)) return null;
        return Figurines.Apply(source, shown.Language) == shown.Text ? Figurines.Apply(text, shown.Language) : null;
    }

    /// <summary>Zählt Züge wie <see cref="PgnParser.ExtractMoveComments"/>; Klammern in Kommentaren sind Text.</summary>
    private static (Dictionary<int, string> Comments, List<Variation> Variations) Read(string s)
    {
        var comments = new Dictionary<int, string>();
        var variations = new List<Variation>();
        var cur = new StringBuilder();
        int sans = 0, i = 0;
        var afterComment = false;
        void Flush()
        {
            if (cur.Length > 0 && PgnParser.IsSanMove(cur.ToString())) { sans++; afterComment = false; }
            cur.Clear();
        }
        while (i < s.Length)
        {
            if (s[i] == '{')
            {
                Flush();
                var end = s.IndexOf('}', i);
                if (end < 0) end = s.Length;
                var text = Clean(s[(i + 1)..end]);
                if (text.Length > 0)
                {
                    comments[sans - 1] = comments.TryGetValue(sans - 1, out var first) ? first + " " + text : text;
                    afterComment = true;
                }
                i = end + 1;
            }
            else if (s[i] == '(')
            {
                Flush();
                var end = ClosingParen(s, i);
                if (end < 0) break;   // Klammer nie geschlossen: der Rest ist nicht lesbar
                if (sans > 0) variations.Add(new Variation(sans - 1, s[(i + 1)..end], afterComment));
                i = end + 1;
            }
            else
            {
                if (char.IsWhiteSpace(s[i])) Flush(); else cur.Append(s[i]);
                i++;
            }
        }
        return (comments, variations);
    }

    private static int ClosingParen(string s, int open)
    {
        var depth = 0;
        for (var i = open; i < s.Length; i++)
        {
            if (s[i] == '{') { i = s.IndexOf('}', i); if (i < 0) return -1; }
            else if (s[i] == '(') depth++;
            else if (s[i] == ')' && --depth == 0) return i;
        }
        return -1;
    }

    /// <summary>Züge und Untervarianten wie in der Quelle, Kommentare in einer Sprache und mit aufgelösten Figurenzeichen.</summary>
    private static string Render(string inner, string? language, IReadOnlyList<string> languages)
    {
        var sb = new StringBuilder(inner.Length);
        for (var i = 0; i < inner.Length;)
        {
            var open = inner.IndexOf('{', i);
            sb.Append(NagRegex().Replace(inner[i..(open < 0 ? inner.Length : open)], ""));
            if (open < 0) break;
            var end = inner.IndexOf('}', open);
            var parts = CommentSplit.Split(Clean(inner[(open + 1)..end]), languages);
            if (parts.Count > 0)
            {
                var lang = language is not null && parts.ContainsKey(language) ? language : parts.Keys.First();
                sb.Append(" {").Append(Figurines.Apply(parts[lang], lang)).Append('}');
            }
            i = end + 1;
            if (i < inner.Length && inner[i] != ')') sb.Append(' ');
        }
        return SpaceRegex().Replace(sb.ToString(), " ").Trim();
    }

    private static string Clean(string comment) => SpaceRegex().Replace(MarkerRegex().Replace(comment, ""), " ").Trim();
}
