using System.Text;
using System.Text.RegularExpressions;

namespace RookHub.Api.Services.Chessable;

/// <summary>
/// Platzhalter und HTML aus Chessable-Kommentartext auflösen — für die rohe getReview-Antwort (<see cref="Clean"/>, dieselben
/// Regeln wie <c>CommentText.Clean</c> in piratechess; bei Änderungen BEIDE anpassen) und für schon gespeichertes PGN
/// (<see cref="CleanStoredPgn"/>, Teil von „Aktualisieren“ seit Pipeline-Version 22).
/// </summary>
public static partial class ChessableCommentText
{
    /// <summary>Platzhalter für die Klammern geprüfter [%csl]/[%cal]-Marken, solange Clean fremde eckige Klammern ersetzt
    /// (zwei Zeichen aus dem privaten Unicode-Bereich).</summary>
    private const char OpenMark = (char)0xE000, CloseMark = (char)0xE001;

    /// <summary>Bereinigt EIN rohes Textstück für einen PGN-Kommentar. <c>{}</c> und <c>[]</c> werden zu <c>()</c>: ein „}“
    /// beendete den Kommentar, und aus „[Event …]“/„[ChessableOid …]“/„[%tqu …]“ im Text dürfen weder Tags noch Kommandos
    /// werden. Nicht auf bereinigten Text anwenden — die erzeugten Marken würden dabei zu runden Klammern.</summary>
    public static string Clean(string s)
    {
        s = s.Replace(OpenMark, ' ').Replace(CloseMark, ' ');
        s = ResolveMarkers(s, OpenMark, CloseMark);
        s = BlockTagRegex().Replace(s, " ");
        s = HtmlTagRegex().Replace(s, "");
        s = s.Replace('{', '(').Replace('}', ')').Replace('[', '(').Replace(']', ')');
        s = s.Replace(OpenMark, '[').Replace(CloseMark, ']');
        return WhitespaceRegex().Replace(s, " ").Trim();
    }

    /// <summary>
    /// Löst dieselben Reste in den Kommentaren eines GESPEICHERTEN PGN auf — für Linien, die „Aktualisieren“ nicht aus dem
    /// Linien-Cache neu holen kann. Header, Züge, vorhandene <c>[%…]</c>-Marken und Kommentare ohne Reste bleiben Zeichen für
    /// Zeichen stehen, ausgeblendete Partien (<c>[RookHubHidden]</c>) ganz. Ohne Fund kommt dieselbe Instanz zurück.
    /// </summary>
    public static string CleanStoredPgn(string pgn)
    {
        if (string.IsNullOrEmpty(pgn) || !StoredResidueRegex().IsMatch(pgn)) return pgn;

        StringBuilder? sb = null;
        int copied = 0, pos = 0;
        bool lineStart = true, hidden = false;
        while (pos < pgn.Length)
        {
            if (lineStart)
            {
                lineStart = false;
                var p = pos;
                while (p < pgn.Length && pgn[p] is ' ' or '\t') p++;
                if (p < pgn.Length && pgn[p] == '[')   // Header-Zeile: eine „{“ darin beginnt keinen Kommentar
                {
                    var header = pgn.AsSpan(p);
                    if (header.StartsWith("[Event ")) hidden = false;
                    else if (header.StartsWith("[" + Repertoires.RepertoirePgnCleanup.HiddenTag + " ")) hidden = true;
                    var eol = pgn.IndexOf('\n', p);
                    if (eol < 0) break;
                    pos = eol + 1;
                    lineStart = true;
                    continue;
                }
            }

            var next = pgn.AsSpan(pos).IndexOfAny('{', '\n');
            if (next < 0) break;
            pos += next;
            if (pgn[pos] == '\n') { pos++; lineStart = true; continue; }

            var end = pgn.IndexOf('}', pos + 1);
            if (end < 0) break;   // nicht geschlossener Kommentar — Finger weg
            var body = pgn.Substring(pos + 1, end - pos - 1);
            var cleaned = hidden ? body : CleanStoredComment(body);
            if (!ReferenceEquals(cleaned, body))
            {
                sb ??= new StringBuilder(pgn.Length);
                sb.Append(pgn, copied, pos + 1 - copied).Append(cleaned);
                copied = end;
            }
            pos = end + 1;
        }
        return sb == null ? pgn : sb.Append(pgn, copied, pgn.Length - copied).ToString();
    }

    private static string CleanStoredComment(string body)
    {
        if (!StoredResidueRegex().IsMatch(body)) return body;
        var s = ResolveMarkers(body, '[', ']');
        s = BlockTagRegex().Replace(s, " ");
        s = InlineTagRegex().Replace(s, "");
        s = SpaceRunRegex().Replace(s, " ").Trim(' ', '\t');
        // Durch das Entfernen dürfen keine Teile zu einem Tag oder Kommando zusammenwachsen („[Ev@@LinkEnd@@ent "x"]“).
        var known = TagLikeRegex().Matches(body).Select(m => m.Value).ToHashSet(StringComparer.Ordinal);
        return TagLikeRegex().Matches(s).Any(m => !known.Contains(m.Value)) ? body : s;
    }

    private static string ResolveMarkers(string s, char open, char close)
    {
        s = AltDelimiterRegex().Replace(s, "@@$1@@");
        s = ResolveDrawings(s, open, close);
        s = FenTagRegex().Replace(s, "");
        // Erst die exakte Schreibweise, damit ein @ aus dem Text daneben stehen bleibt; dann alles Verstümmelte.
        s = ExactMarkerRegex().Replace(s, MarkerReplacement);
        return LooseMarkerRegex().Replace(s, MarkerReplacement);
    }

    /// <summary>Platzhalter-Namen von Chessable — ausgeschrieben, weil sie verschieden aufgebaut sind (LinkStart, aber StartBracket).</summary>
    private const string MarkerNames = "StartBracket|EndBracket|StartSquare|EndSquare|LinkStart|LinkEnd|SANStart|SANEnd|HeaderStart|HeaderEnd|"
        + "StartBlockQuote|EndBlockQuote|StartFEN|EndFEN|StartCAL|EndCAL";

    /// <summary>Feldmarkierungen/Pfeile: <c>@@StartSquare@@%csl Gc4,Gd4@@EndSquare@@</c> (Chessable schreibt auch <c>%c@l</c>) und
    /// <c>@@StartCAL@@%cal Ge1b4@@EndCAL@@</c> → <c>[%csl …]</c>/<c>[%cal …]</c>, mit <paramref name="open"/>/<paramref name="close"/>
    /// als Klammern. Übernommen werden nur Einträge aus Farbe G/R/B/Y und gültigen Feldern, neu zusammengesetzt; ohne
    /// gültigen Eintrag (auch <c>%mdl</c>, <c>%emt</c> …) entfällt die Marke. So kann daraus nie ein Tag oder anderes Kommando werden.</summary>
    private static string ResolveDrawings(string comment, char open, char close)
        => DrawingRegex().Replace(comment, m =>
        {
            if (m.Groups["cmd"].Value.ToLowerInvariant() is not ("csl" or "cal" or "c@l")) return "";
            var squares = new List<string>();
            var arrows = new List<string>();
            foreach (var raw in m.Groups["args"].Value.Split(','))
            {
                var e = DrawingEntryRegex().Match(raw.Trim());
                if (!e.Success) continue;
                var entry = e.Groups[1].Value.ToUpperInvariant() + e.Groups[2].Value.ToLowerInvariant();
                (e.Groups[2].Length == 2 ? squares : arrows).Add(entry);
            }
            return (arrows.Count > 0 ? $"{open}%cal {string.Join(",", arrows)}{close}" : "")
                 + (squares.Count > 0 ? $"{open}%csl {string.Join(",", squares)}{close}" : "");
        });

    /// <summary>Ersatz für einen übrig gebliebenen oder verstümmelten Platzhalter („LinkEnd@@@@“, „@@StartBracket@“).</summary>
    private static string MarkerReplacement(Match m) => m.Groups["name"].Value.ToLowerInvariant() switch
    {
        "startbracket" or "startsquare" => "(",
        "endbracket" or "endsquare" => ")",
        "startblockquote" or "endblockquote" or "headerstart" or "headerend" => " ",
        _ => "",
    };

    /// <summary>Zweite Schreibweise der Platzhalter: <c>îîStartBracketîî</c>.</summary>
    [GeneratedRegex("îî(" + MarkerNames + ")îî", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex AltDelimiterRegex();

    [GeneratedRegex(@"@@Start(?<kind>Square|CAL)@@\s*%(?<cmd>[a-z@]{1,8}?)(?:\s(?<args>(?:(?!@@).)*))?@@End\k<kind>@@", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.Singleline)]
    private static partial Regex DrawingRegex();

    [GeneratedRegex(@"\A([GRBY])((?:[a-h][1-8]){1,2})\z", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex DrawingEntryRegex();

    /// <summary>Name nur zusammen mit mindestens einem @ bzw. îî davor oder dahinter — als bloßes Wort bleibt er stehen.</summary>
    [GeneratedRegex("(?:@{1,8}|(?:îî){1,4})(?<name>" + MarkerNames + ")(?:@{1,8}|(?:îî){1,4})?|(?<name>" + MarkerNames + ")(?:@{1,8}|(?:îî){1,4})",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex LooseMarkerRegex();

    [GeneratedRegex("@@(?<name>" + MarkerNames + ")@@", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex ExactMarkerRegex();

    [GeneratedRegex(@"@@StartFEN@@(?:(?!@@).)+@@EndFEN@@", RegexOptions.Singleline)]
    private static partial Regex FenTagRegex();

    // Die drei Tag-Muster ohne Rückverfolgung: sonst sucht jedes „<“ ohne „>“ erneut bis zum Ende des Kommentars.
    [GeneratedRegex(@"<\s*/?\s*(br|p|div|li|ul|ol|blockquote|h[1-6]|tr|td|table|hr)\b[^>]*>", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.NonBacktracking)]
    private static partial Regex BlockTagRegex();

    [GeneratedRegex("<[^>]*>", RegexOptions.NonBacktracking)]
    private static partial Regex HtmlTagRegex();

    [GeneratedRegex(@"</?(?:strong|bold|em|b|i|u|span)(?:\s[^>]*)?>", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.NonBacktracking)]
    private static partial Regex InlineTagRegex();

    [GeneratedRegex(@"\s+")]
    private static partial Regex WhitespaceRegex();

    [GeneratedRegex(@"[ \t]{2,}")]
    private static partial Regex SpaceRunRegex();

    /// <summary>Was ein gespeicherter Kommentar tragen muss, um angefasst zu werden: ein Platzhalter-Name mit @ bzw. î daneben oder
    /// eines der HTML-Tags, die Chessable schreibt.</summary>
    [GeneratedRegex("[@î](?:" + MarkerNames + ")|(?:" + MarkerNames + ")(?:@|îî)|</?(?:strong|bold|br)\\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex StoredResidueRegex();

    /// <summary>„[Name "“ oder „[%xyz“ — außer den geprüft erzeugten Zeichnungs-Marken.</summary>
    [GeneratedRegex(@"\[\s*(?:[A-Za-z]\w*\s+""|%(?!c[as]l\s)\w*)")]
    private static partial Regex TagLikeRegex();
}
