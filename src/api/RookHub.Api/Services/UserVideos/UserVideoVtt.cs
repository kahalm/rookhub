using System.Text;
using System.Text.RegularExpressions;

namespace RookHub.Api.Services.UserVideos;

/// <summary>WebVTT → lesbarer Klartext (Absätze zu etwa acht Zeilen), wie die Server-Skripte der Video-Sicherung.</summary>
public static partial class UserVideoVtt
{
    private const char Bom = (char)0xFEFF;

    [GeneratedRegex(@"^\d{1,2}:\d{2}(:\d{2})?[.,]\d{3}\s+-->")]
    private static partial Regex Cue();

    [GeneratedRegex("<[^>]+>")]
    private static partial Regex Tag();

    public static bool LooksLikeVtt(string text) => text.TrimStart(Bom, ' ', '\r', '\n').StartsWith("WEBVTT", StringComparison.Ordinal);

    public static string ToText(string vtt)
    {
        var lines = new List<string>();
        foreach (var raw in vtt.Replace("\r", "").Split('\n'))
        {
            var s = raw.Trim().TrimStart(Bom);
            if (s.Length == 0 || s.StartsWith("WEBVTT", StringComparison.Ordinal) || s.StartsWith("NOTE", StringComparison.Ordinal)
                || s.StartsWith("STYLE", StringComparison.Ordinal) || Cue().IsMatch(s) || s.All(char.IsAsciiDigit))
                continue;
            s = Tag().Replace(s, "").Replace("&amp;", "&").Replace("&lt;", "<").Replace("&gt;", ">").Replace("&nbsp;", " ").Trim();
            if (s.Length > 0 && (lines.Count == 0 || lines[^1] != s)) lines.Add(s);
        }
        var sb = new StringBuilder();
        var cur = new List<string>();
        foreach (var s in lines)
        {
            cur.Add(s);
            if (cur.Count >= 8 && (s.EndsWith('.') || s.EndsWith('?') || s.EndsWith('!')))
            {
                if (sb.Length > 0) sb.Append("\n\n");
                sb.Append(string.Join(' ', cur));
                cur.Clear();
            }
        }
        if (cur.Count > 0)
        {
            if (sb.Length > 0) sb.Append("\n\n");
            sb.Append(string.Join(' ', cur));
        }
        return sb.ToString();
    }
}
