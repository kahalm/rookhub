using System.Text;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using Chess;

namespace RookHub.Api.Services;

/// <summary>
/// Reine, DB-freie PGN-Parsing-Engine (ChessBase-/Standard-PGN). Enthält das Spiel-Splitting,
/// die SAN→UCI-Umwandlung der Hauptvariante (via Gera.Chess), die Kommentar-Extraktion sowie das
/// Parsen der ChessBase-/Chessable-Marker (<c>[%tqu]</c> Trainingsstart, <c>[%cal]</c>/<c>[%csl]</c>
/// Board-Annotationen). Von <see cref="PgnImportService"/> genutzt und unabhängig testbar.
/// </summary>
public static partial class PgnParser
{
    // ---- regex helpers (vorkompiliert) -----------------------------------
    // NonBacktracking bei den Mustern, die fremden Text bis zu einer schließenden Klammer absuchen: im
    // Rückverfolgungs-Modus rechnen sie bei feindlicher Eingabe QUADRATISCH — jede nicht geschlossene „{"
    // bzw. „[%" sucht erneut bis zum Textende, und bei „\w+[^\]]*" / „\s+([^\]]*)" überlappen die Quantoren
    // schon für eine einzige Startstelle. 640 000 „{" kosteten so 4,5 s, 5 Mio. (LeagueHub-Deckel, anonym über
    // den Teilen-Link erreichbar) Minuten CPU je Aufruf. Der NonBacktracking-Automat ist linear (5 Mio. in
    // ~20 ms) und liefert für diese Muster dieselben Treffer und Gruppen (Codereview 2026-09-29, N3-009).
    [GeneratedRegex(@"^\s*\[\s*([A-Za-z][A-Za-z0-9_]*)\s+""(.*)""\s*\]\s*$")]
    private static partial Regex HeaderLineRegex();
    [GeneratedRegex(@"\[%\w+[^\]]*\]", RegexOptions.NonBacktracking)]            // [%tqu ...], [%cal ...], [%csl ...]
    private static partial Regex AnnotationRegex();
    [GeneratedRegex(@"\[%(cal|csl)\s+([^\]]*)\]", RegexOptions.NonBacktracking)] // farbige Pfeile / Feld-Markierungen (Chessable)
    private static partial Regex CalCslRegex();
    [GeneratedRegex(@"\[%alt\s+([^\]]*)\]", RegexOptions.NonBacktracking)]       // von Chessable geduldete Alternativzüge (softFail)
    private static partial Regex AltRegex();
    [GeneratedRegex(@"\{[^}]*\}", RegexOptions.NonBacktracking)]                 // Kommentare
    private static partial Regex CommentRegex();
    [GeneratedRegex(@"\$\d+")]                     // NAGs
    private static partial Regex NagRegex();
    [GeneratedRegex(@"\d+\.+")]                    // Zugnummern "12." / "12..."
    private static partial Regex MoveNumberRegex();
    [GeneratedRegex(@"^([a-h]?x?[a-h][18])=?([nbrqNBRQ])$")] // Umwandlung "a1Q"/"a1q"/"a1=q" → kanonisch "a1=Q"
    private static partial Regex PromotionRegex();
    [GeneratedRegex(@"\s+")]
    private static partial Regex WhitespaceRegex();
    [GeneratedRegex(@"\[%(?:alt|info)\b[^\]]*\]", RegexOptions.IgnoreCase | RegexOptions.NonBacktracking)]   // RookHub-interne Marker (dieselbe Klasse wie oben)
    private static partial Regex InternalMarkerRegex();
    [GeneratedRegex(@"\{\s*\}")]
    private static partial Regex EmptyCommentRegex();
    // Eine Partie = Header-Block (Zeilen [Tag "…"]) + Zugtext bis zum nächsten Header-Block.
    [GeneratedRegex(@"((?:^[ \t]*\[[A-Za-z0-9_]+[ \t]+""[^\n]*\][ \t]*\r?(?:\n|$))+)([\s\S]*?)(?=^[ \t]*\[[A-Za-z0-9_]+[ \t]+""|(?![\s\S]))", RegexOptions.Multiline)]
    private static partial Regex GameBlockRegex();
    [GeneratedRegex(@"^([ \t]*\[White[ \t]+"")([^\n]*?)(""\][ \t]*\r?)$", RegexOptions.Multiline)]
    private static partial Regex WhiteHeaderRegex();
    [GeneratedRegex(@"\[%info\b", RegexOptions.IgnoreCase)]
    private static partial Regex InfoMarkerRegex();
    [GeneratedRegex(@"[ \t]{2,}")]
    private static partial Regex SpaceRunRegex();

    /// <summary>Standard-Grundstellung (für synthetische Info-Linien ohne eigene Züge).</summary>
    public const string StartPositionFen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

    /// <summary>Obergrenze für gespeicherte Kommentar-Texte (Einleitung + Pro-Zug-Kommentare). Großzügig,
    /// da Chessable-Erklär-/Intro-Linien mehrere Tausend Zeichen lang sein können (früher hart bei 5000
    /// gekappt → lange Intros abgeschnitten); nur als Missbrauchs-/Sanity-Schranke, Spalte ist LONGTEXT.</summary>
    public const int MaxCommentLength = 100_000;

    /// <summary>Kürzt einen String auf <paramref name="max"/> Zeichen (Sanity-/Spalten-Schranke).</summary>
    public static string Truncate(string s, int max) => s.Length <= max ? s : s[..max];

    // ---- PGN-Download: interne Marker entfernen ----------------------------
    /// <summary>
    /// Entfernt die RookHub-internen Kommentar-Marker <c>[%alt …]</c> (von Chessable geduldete Züge) und
    /// <c>[%info]</c> (Info-Linie) aus einem PGN, das heruntergeladen wird: ChessBase und andere Programme
    /// kennen sie nicht und zeigen sie als Text, Chessable selbst blendet die geduldeten Züge ebenfalls aus.
    /// Dadurch leer gewordene Kommentare fallen weg; <c>[%cal]</c>/<c>[%csl]</c>/<c>[%tqu]</c> bleiben.
    /// <para>NUR für Downloads — Pfade, die das PGN wieder einlesen (Repertoire-Trainer, „Kurs → Repertoire"),
    /// brauchen <c>[%alt]</c>.</para>
    /// </summary>
    public static string StripInternalMarkers(string pgn)
    {
        if (string.IsNullOrEmpty(pgn)) return pgn;
        var s = InternalMarkerRegex().Replace(pgn, "");
        s = EmptyCommentRegex().Replace(s, "");
        return SpaceRunRegex().Replace(s, " ");
    }

    /// <summary>Präfix im <c>White</c>-Header einer Info-Linie im Download.</summary>
    public const string InfoLinePrefix = "Info | ";

    /// <summary>
    /// PGN für einen Download (Kurs, Repertoire-Datei): wie <see cref="StripInternalMarkers"/>, aber eine
    /// Info-Linie (Partie mit <c>[%info]</c> im Zugtext) behält ihre Kennung — ihr <c>White</c>-Header bekommt
    /// <see cref="InfoLinePrefix"/> vorangestellt (nicht doppelt), denn der Marker selbst fällt beim Entfernen
    /// weg. Gleiche Regel wie <c>repertoireDownloadPgn</c> im Frontend.
    /// </summary>
    public static string ForDownload(string pgn)
    {
        if (string.IsNullOrEmpty(pgn)) return pgn;
        var marked = GameBlockRegex().Replace(pgn, g =>
        {
            var headers = g.Groups[1].Value;
            var moves = g.Groups[2].Value;
            if (!InfoMarkerRegex().IsMatch(moves)) return g.Value;
            return WhiteHeaderRegex().Replace(headers, h => h.Groups[2].Value.StartsWith(InfoLinePrefix, StringComparison.Ordinal)
                ? h.Value
                : h.Groups[1].Value + InfoLinePrefix + h.Groups[2].Value + h.Groups[3].Value, 1) + moves;
        });
        return StripInternalMarkers(marked);
    }

    // ---- Einzeiliges PGN (aus Chat, E-Mail, Webseite kopiert) -------------
    /// <summary>
    /// Stellt die Zeilenumbrüche eines PGN her, dessen Kopfdaten und Züge in EINER Zeile stehen (beim Kopieren aus Chat oder
    /// E-Mail üblich, laut PGN-Spezifikation gültig). <see cref="SplitGames"/> arbeitet zeilenweise und hielt so eine Zeile
    /// für einen einzigen Kopfeintrag — die Partie verschwand ohne Meldung (31.12.2026). Nur für vom Nutzer Eingefügtes;
    /// eine Zeile, die nicht mit einem Kopfeintrag samt weiterem Text beginnt, bleibt unverändert.
    /// </summary>
    public static string BreakInlineHeaders(string pgnText)
    {
        var sb = new StringBuilder(pgnText.Length + 64);
        foreach (var line in pgnText.TrimStart((char)0xFEFF).Replace("\r\n", "\n").Replace('\r', '\n').Split('\n'))
        {
            var m = LeadingTagRegex().Match(line);
            var inline = m.Success && !string.IsNullOrWhiteSpace(line[m.Length..]);
            sb.Append(inline ? TagRegex().Replace(line, t => "\n" + t.Value + "\n") : line).Append('\n');
        }
        return sb.ToString();
    }

    [GeneratedRegex(@"^\s*\[\s*[A-Za-z][A-Za-z0-9_]*\s+""[^""]*""\s*\]")]
    private static partial Regex LeadingTagRegex();

    [GeneratedRegex(@"\[\s*[A-Za-z][A-Za-z0-9_]*\s+""[^""]*""\s*\]")]
    private static partial Regex TagRegex();

    // ---- Spiel-Splitting (Header-Block + Movetext) ------------------------
    /// <summary>Zerlegt einen PGN-Text in (Header-Dictionary, Movetext)-Paare je Spiel.</summary>
    public static IEnumerable<(Dictionary<string, string> Headers, string MoveText)> SplitGames(string pgnText)
        => SplitGamesCore(pgnText).Select(g => (g.Headers, g.MoveText));

    /// <summary>Wie <see cref="SplitGames"/>, liefert aber zusätzlich den ROHTEXT jedes Spiels (Header-Block
    /// + Movetext mit den Original-Zeilenumbrüchen, führende/abschließende Leerzeilen entfernt). Dient dem
    /// Export einzelner Kapitel/Linien aus dem gespeicherten Roh-PGN: dieselben Spielgrenzen wie beim
    /// Import, der Inhalt aber unverändert (Varianten, Kommentare, Marker bleiben erhalten).</summary>
    public static IEnumerable<(Dictionary<string, string> Headers, string Raw)> SplitGameBlocks(string pgnText)
        => SplitGamesCore(pgnText).Select(g => (g.Headers, g.Raw));

    private static IEnumerable<(Dictionary<string, string> Headers, string MoveText, string Raw)> SplitGamesCore(string pgnText)
    {
        var headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        var moves = new StringBuilder();
        var raw = new StringBuilder();
        bool inMoves = false;
        bool hasContent = false;
        // Offene {…}-Kommentar-Klammertiefe über Zeilenumbrüche hinweg: eine umbruch-bedingte
        // Fortsetzungszeile eines Kommentars kann mit '[' beginnen ([%cal ...], [%tqu ...]) oder
        // sogar wie ein Header aussehen — solche Zeilen sind KOMMENTAR-INHALT, kein Tag/Header.
        int openComments = 0;

        // Ein BOM am Anfang (manche Windows-Programme schreiben es in UTF-8-Dateien) machte aus der ersten Kopfzeile Zugtext:
        // die erste Partie zerfiel in zwei, beide unlesbar.
        foreach (var rawLine in pgnText.TrimStart('\uFEFF').Replace("\r\n", "\n").Replace('\r', '\n').Split('\n'))
        {
            var m = openComments == 0 ? HeaderLineRegex().Match(rawLine) : Match.Empty;
            bool keepRaw = true;
            if (m.Success)
            {
                // Neuer Header nach Movetext ⇒ vorheriges Spiel abschließen. Ebenso bei einem
                // WIEDERHOLTEN Header-Key ohne Movetext (Header-only-Spiel, z. B. verwaiste Tags):
                // sonst würden die Header des vorherigen Spiels (etwa dessen FEN) still in das
                // nächste Spiel hineingemischt.
                if (inMoves || (hasContent && headers.ContainsKey(m.Groups[1].Value)))
                {
                    yield return (headers, moves.ToString(), raw.ToString().Trim());
                    headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                    moves = new StringBuilder();
                    raw = new StringBuilder();
                    inMoves = false;
                    hasContent = false;
                }
                headers[m.Groups[1].Value] = m.Groups[2].Value;
                hasContent = true;
            }
            else if (openComments == 0 && rawLine.TrimStart().StartsWith('['))
            {
                // Tag-artige Zeile AUSSERHALB eines Kommentars, die nicht das Header-Muster trifft —
                // ignorieren ([%…]-Annotationen stehen laut Spez nur INNERHALB von {…}-Kommentaren).
                keepRaw = false;
            }
            else if (!string.IsNullOrWhiteSpace(rawLine))
            {
                // „;"-Zeilenkommentar zeilenweise abschneiden, solange es das Zeilenende noch gibt —
                // gleiche Regel wie der Repertoire-Parser (PgnTokens.StripLineComment). Dabei die
                // Klammertiefe fortschreiben ({…} nestet in PGN nicht; '}' darf laut Spez nicht im
                // Kommentartext vorkommen) — nie unter 0 (verirrte '}' nicht verschleppen).
                var (moveLine, depth) = PgnTokens.StripLineComment(rawLine, openComments);
                openComments = depth;
                if (!string.IsNullOrWhiteSpace(moveLine))
                {
                    moves.Append(moveLine).Append(' ');
                    inMoves = true;
                    hasContent = true;
                }
            }
            if (keepRaw) raw.Append(rawLine).Append('\n');
        }
        if (hasContent)
            yield return (headers, moves.ToString(), raw.ToString().Trim());
    }

    // ---- erster (nicht-leerer) Mainline-Kommentar -------------------------
    /// <summary>Erster Mainline-Kommentar (bricht wie import_books.py beim ersten ab, auch wenn leer).</summary>
    public static string? ExtractFirstComment(string moveText)
    {
        foreach (Match m in CommentRegex().Matches(moveText))
        {
            var inner = m.Value.Trim('{', '}');
            var cleaned = WhitespaceRegex().Replace(AnnotationRegex().Replace(inner, ""), " ").Trim();
            // import_books.py bricht beim ersten Kommentar ab, auch wenn er leer wird
            return string.IsNullOrEmpty(cleaned) ? null : Truncate(cleaned, MaxCommentLength);
        }
        return null;
    }

    // ---- erster NICHT-leerer Kommentar (über alle Kommentare hinweg) ------
    /// <summary>Wie <see cref="ExtractFirstComment"/>, bricht aber NICHT beim ersten (evtl. leeren)
    /// Kommentar ab, sondern liefert den ersten Kommentar mit echtem Text. Nur für Info-Linien:
    /// Chessable-Kapitel-Intros haben als ersten Kommentar bloß den leeren <c>{[%info]}</c>-Marker,
    /// der Erklärtext folgt erst im Zug-Kommentar nach dem NULL-Zug <c>1. --</c>.</summary>
    public static string? FirstNonEmptyComment(string moveText)
    {
        foreach (Match m in CommentRegex().Matches(moveText))
        {
            var inner = m.Value.Trim('{', '}');
            var cleaned = WhitespaceRegex().Replace(AnnotationRegex().Replace(inner, ""), " ").Trim();
            if (!string.IsNullOrEmpty(cleaned)) return Truncate(cleaned, MaxCommentLength);
        }
        return null;
    }

    // ---- Pro-Zug-Kommentare der Hauptlinie --------------------------------
    /// <summary>
    /// Sammelt alle Hauptlinien-Kommentare je Halbzug. Schlüssel = 0-basierter Halbzug-Index, NACH
    /// dessen Zug der Kommentar in der PGN steht; <c>-1</c> = Kommentar vor dem ersten Zug (Einleitung).
    /// Die Zählung läuft identisch zu <see cref="FindTquMoveIndex"/> / <see cref="TryExtractUciMainline"/>
    /// (nur Tiefe 0, Varianten <c>(…)</c> werden ignoriert), sodass die Schlüssel exakt zu den UCI-Zügen
    /// passen. <c>[%…]</c>-Annotationen werden entfernt, Whitespace normalisiert, leere Kommentare
    /// verworfen, mehrere Kommentare am selben Zug mit Leerzeichen verbunden. <c>null</c> = keine.
    /// </summary>
    /// <param name="foldAllVariations">Kurs-/Buch-Import: JEDE Hauptlinien-Variante in den Kommentar ihres
    /// Zugs falten, nicht nur eine, die direkt auf einen Kommentar folgt. Ohne das gingen Varianten verloren,
    /// deren Zug selbst keinen Kommentar hat (Chessable: „3. e5 (3.Nc3 …) (3.exd5 …)"). Die Züge bleiben mit
    /// ihren Zugnummern im Text stehen; das Frontend macht sie klickbar und verankert sie über die Nummer an
    /// der passenden Hauptlinien-Stellung. Aus für Meisterpartien (Rate-/Kommentar-Sessions).</param>
    public static Dictionary<int, string>? ExtractMoveComments(string moveText, bool foldAllVariations = false)
    {
        var map = new Dictionary<int, StringBuilder>();
        // Je Zug EIN Puffer bis MaxCommentLength: ein neuer Text je Kommentar kostete bei vielen Kommentaren am selben Zug
        // jedes Mal eine volle Kopie.
        void Attach(int key, string text)
        {
            if (!map.TryGetValue(key, out var sb)) map[key] = sb = new StringBuilder();
            else if (sb.Length < MaxCommentLength) sb.Append(' ');
            sb.Append(text, 0, Math.Min(text.Length, MaxCommentLength - sb.Length));
        }
        int depth = 0;       // Variantentiefe
        int sanCount = 0;    // gezählte Hauptlinien-Züge
        int i = 0, n = moveText.Length;
        var cur = new StringBuilder();

        // Ein Hauptlinien-Kommentar, der (auf Chessable-Art) mit einem Verweis auf eine Fortsetzung
        // endet („…the continuation would have been", „better was …"), wird im PGN unmittelbar von
        // einer Variante fortgesetzt. Ohne Faltung endet der gespeicherte Kommentar mitten im Satz.
        // Daher: folgt einer NICHT-leeren Hauptlinien-Kommentar direkt eine Variante, hängen wir deren
        // kompakt gerenderten Inhalt (Züge + Zug-Kommentare) an den Kommentar an.
        bool commentTrailing = false;   // letzter depth-0-Token war ein nicht-leerer Kommentar
        int lastCommentKey = -1;

        void Flush()
        {
            if (cur.Length == 0) return;
            if (IsSanMove(cur.ToString())) { sanCount++; commentTrailing = false; }
            cur.Clear();
        }

        while (i < n)
        {
            char c = moveText[i];
            if (c == '{')
            {
                Flush();
                int j = moveText.IndexOf('}', i + 1);
                if (j < 0) j = n;
                if (depth == 0)
                {
                    var inner = moveText.Substring(i + 1, Math.Min(j, n) - (i + 1));
                    var cleaned = WhitespaceRegex().Replace(AnnotationRegex().Replace(inner, ""), " ").Trim();
                    if (cleaned.Length > 0)
                    {
                        int key = sanCount - 1; // Kommentar gehört zum zuletzt gezählten Zug (-1 = Einleitung)
                        Attach(key, cleaned);
                        commentTrailing = true;
                        lastCommentKey = key;
                    }
                }
                i = (j < n) ? j + 1 : n;
            }
            else if (c == '(' && depth == 0 && commentTrailing)
            {
                // Fortsetzungs-Variante direkt nach einem Kommentar → in den Kommentar falten.
                int end = MatchParen(moveText, i);
                var rendered = RenderVariation(moveText.Substring(i + 1, end - (i + 1)));
                if (rendered.Length > 0) Attach(lastCommentKey, rendered);
                i = end + 1; // ganze Variante konsumiert; commentTrailing bleibt (Folge-Varianten falten mit)
            }
            else if (c == '(' && depth == 0 && foldAllVariations)
            {
                // Variante OHNE vorausgehenden Kommentar: gehört zum zuletzt gezählten Zug (sie ist eine
                // Alternative zu ihm). Danach verhält sie sich wie ein Kommentar — weitere Varianten und ein
                // direkt folgender Kommentar hängen sich in PGN-Reihenfolge an denselben Schlüssel.
                Flush();
                int end = MatchParen(moveText, i);
                var rendered = RenderVariation(moveText.Substring(i + 1, end - (i + 1)));
                if (rendered.Length > 0)
                {
                    int key = sanCount - 1;
                    Attach(key, rendered);
                    commentTrailing = true;
                    lastCommentKey = key;
                }
                i = end + 1;
            }
            else if (c == '(') { Flush(); depth++; i++; }
            else if (c == ')') { Flush(); if (depth > 0) depth--; i++; }
            else if (char.IsWhiteSpace(c)) { Flush(); i++; }
            else { if (depth == 0) cur.Append(c); i++; }
        }
        Flush();
        return map.Count == 0 ? null : map.ToDictionary(kv => kv.Key, kv => kv.Value.ToString());
    }

    /// <summary>Index der zu <paramref name="open"/> (einem '(') gehörenden schließenden ')'; bei
    /// unbalanciertem PGN das Textende.</summary>
    private static int MatchParen(string s, int open)
    {
        int d = 0;
        for (int k = open; k < s.Length; k++)
        {
            if (s[k] == '(') d++;
            else if (s[k] == ')') { d--; if (d == 0) return k; }
        }
        return s.Length - 1;
    }

    /// <summary>Rendert den Inhalt einer Varianten-Fortsetzung kompakt als Fließtext: Züge bleiben stehen,
    /// Kommentar-Klammern <c>{…}</c> werden entfernt (Text inline), <c>[%…]</c>-Marker und NAGs raus,
    /// Whitespace kollabiert.</summary>
    private static string RenderVariation(string inner)
    {
        var noAnn = AnnotationRegex().Replace(inner, "");
        var noNag = NagRegex().Replace(noAnn, "");
        var noBraces = noNag.Replace("{", " ").Replace("}", " ").Replace("(", " ").Replace(")", " ");
        return WhitespaceRegex().Replace(noBraces, " ").Trim();
    }

    /// <summary>Eine Board-Annotation aus <c>[%cal]</c>/<c>[%csl]</c>: Pfeil (o→d) bzw. Feld-Markierung
    /// (nur o). <c>b</c> = chessground-Brush (green/red/blue/yellow). Kompakte JSON-Feldnamen o/d/b.</summary>
    public record MoveShape(
        [property: JsonPropertyName("o")] string O,
        [property: JsonPropertyName("d")] string? D,
        [property: JsonPropertyName("b")] string B);

    private static readonly Dictionary<char, string> BrushByColor = new()
    { ['G'] = "green", ['R'] = "red", ['B'] = "blue", ['Y'] = "yellow" };

    /// <summary>Parst die <c>[%cal …]</c>-Pfeile und <c>[%csl …]</c>-Feld-Markierungen eines Kommentars
    /// (kommagetrennte Tokens „Farbe+Feld[+Feld]", z. B. <c>Gd8g8</c> = grüner Pfeil d8→g8, <c>Rg8</c> =
    /// rotes Feld g8).</summary>
    private static List<MoveShape> ParseShapes(string inner)
    {
        var list = new List<MoveShape>();
        foreach (Match m in CalCslRegex().Matches(inner))
        {
            bool arrow = m.Groups[1].Value.Equals("cal", StringComparison.OrdinalIgnoreCase);
            foreach (var tok in m.Groups[2].Value.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
            {
                if (tok.Length < 3) continue;
                var brush = BrushByColor.TryGetValue(char.ToUpperInvariant(tok[0]), out var b) ? b : "green";
                var coords = tok[1..];
                if (arrow && coords.Length >= 4) list.Add(new MoveShape(coords[..2], coords.Substring(2, 2), brush));
                else if (!arrow && coords.Length >= 2) list.Add(new MoveShape(coords[..2], null, brush));
            }
        }
        return list;
    }

    /// <summary>Sammelt je Halbzug die Board-Annotationen (Pfeile/Feld-Markierungen) — Schlüssel-Konvention
    /// identisch zu <see cref="ExtractMoveComments"/> (<c>-1</c> = vor dem ersten Zug). <c>null</c> = keine.</summary>
    public static Dictionary<int, List<MoveShape>>? ExtractMoveShapes(string moveText)
    {
        var map = new Dictionary<int, List<MoveShape>>();
        int depth = 0, sanCount = 0, i = 0, n = moveText.Length;
        var cur = new StringBuilder();
        void Flush() { if (cur.Length == 0) return; if (IsSanMove(cur.ToString())) sanCount++; cur.Clear(); }
        while (i < n)
        {
            char c = moveText[i];
            if (c == '{')
            {
                Flush();
                int j = moveText.IndexOf('}', i + 1);
                if (j < 0) j = n;
                if (depth == 0)
                {
                    var shapes = ParseShapes(moveText.Substring(i + 1, Math.Min(j, n) - (i + 1)));
                    if (shapes.Count > 0)
                    {
                        int key = sanCount - 1;
                        if (map.TryGetValue(key, out var existing)) existing.AddRange(shapes);
                        else map[key] = shapes;
                    }
                }
                i = (j < n) ? j + 1 : n;
            }
            else if (c == '(') { Flush(); depth++; i++; }
            else if (c == ')') { Flush(); if (depth > 0) depth--; i++; }
            else if (char.IsWhiteSpace(c)) { Flush(); i++; }
            else { if (depth == 0) cur.Append(c); i++; }
        }
        Flush();
        return map.Count == 0 ? null : map;
    }

    // ---- Hauptvariante als UCI --------------------------------------------
    /// <summary>Extrahiert die Hauptvariante als UCI-Zugliste (Kommentare/Varianten/NAGs/Zugnummern/
    /// Ergebnis entfernt, SAN→UCI via Gera.Chess). <c>null</c> bei ungültiger FEN / nicht spielbarem SAN.</summary>
    /// <param name="maxPlies">So viele Halbzüge werden höchstens nachgespielt, der Rest fällt weg (auch ungeprüft). Ein Zug kostet
    /// umso mehr, je länger die Partie schon ist; wer lange Partien ABWEISEN statt kürzen will, zählt vorher mit
    /// <see cref="ExtractMainlineSans"/>.</param>
    public static List<string>? TryExtractUciMainline(string fen, string moveText, int maxPlies = PgnMoveTree.MaxLinePlies)
    {
        var sanMoves = ExtractMainlineSans(moveText);
        if (sanMoves.Count == 0) return null;

        try
        {
            var board = ChessBoard.LoadFromFen(fen);
            foreach (var san in sanMoves.Take(maxPlies))
            {
                if (!board.Move(san)) return null;
            }
            var uci = new List<string>(board.ExecutedMoves.Count);
            foreach (var mv in board.ExecutedMoves)
                uci.Add(ToUci(mv));
            return uci;
        }
        catch
        {
            return null; // ungültige FEN oder nicht spielbarer SAN ⇒ Eintrag überspringen
        }
    }

    /// <summary>
    /// Fallback-Zugauflösung NUR für <b>illegale</b> Diagramm-FENs (Chessable-Muster-/Info-Seiten ohne
    /// König o. Ä.), die Gera.Chess ablehnt. Für lade-bare (legale) FENs bewusst <c>null</c> — dort ist
    /// der strikte <see cref="TryExtractUciMainline"/> zuständig (scheitert er dort, wird NICHT geraten).
    /// Ergebnis dient nur dem Durchklicken der Info-Linie (siehe <see cref="PermissiveSan"/>).
    /// </summary>
    public static List<string>? TryExtractUciMainlinePermissive(string fen, string moveText)
    {
        try { ChessBoard.LoadFromFen(fen); return null; }   // legale FEN → nicht hier auflösen
        catch { /* illegale FEN → weiter unten permissiv auflösen */ }
        var sanMoves = ExtractMainlineSans(moveText);
        if (sanMoves.Count == 0) return null;
        return PermissiveSan.TryResolve(fen, sanMoves);
    }

    /// <summary>Zug → Standard-UCI (Rochade als Koenigszug <c>e1g1</c>, Umwandlung <c>e7e8q</c>).
    /// Oeffentlich, damit <see cref="GamePlies"/> dieselbe Schreibweise benutzt statt sie zu kopieren —
    /// die beiden MUESSEN zeichengleich sein, sonst findet die Partie-Analyse ihre eigenen Zuege nicht.</summary>
    public static string ToUci(Move m)
    {
        var u = m.OriginalPosition.ToString() + m.NewPosition.ToString();
        var ss = m.Parameter?.ShortStr;
        if (!string.IsNullOrEmpty(ss) && ss.StartsWith('=') && ss.Length >= 2)
            u += char.ToLowerInvariant(ss[1]);
        return u;
    }

    /// <summary>SAN einzeln von Zug-Dekorationen bereinigen (0-0→O-O, Suffixe !?+# weg,
    /// Umwandlung → kanonisch "=Q"). Leer/Ergebnis → "".</summary>
    internal static string CleanSan(string token)
    {
        var t = token.Trim();
        if (t.Length == 0 || PgnTokens.IsResultToken(t) || IsDotsOnly(t)) return "";
        t = t.Replace("0-0-0", "O-O-O").Replace("0-0", "O-O").TrimEnd('!', '?', '+', '#');
        // Chessable/piratechess schreiben Umwandlungen ohne "=" (bzw. mit kleinem Figurbuchstaben),
        // z. B. "a1Q+"/"exd8n" → nach dem Suffix-Strip "a1Q"/"exd8n". Gera.Chess akzeptiert SAN aber
        // NUR in der Form "a1=Q" (großer Figurbuchstabe, mit "="); sonst wirft board.Move → die ganze
        // Linie fällt in den zug-losen Info-Zweig (Puzzle wird still zu einer statischen Info-Seite).
        var pm = PromotionRegex().Match(t);
        if (pm.Success) t = pm.Groups[1].Value + "=" + char.ToUpperInvariant(pm.Groups[2].Value[0]);
        return PgnTokens.IsResultToken(t) ? "" : t;
    }

    /// <summary>Hauptvariante als gereinigte SAN-Liste (Kommentare/Varianten/NAGs/Zugnummern/Ergebnis raus).</summary>
    internal static List<string> ExtractMainlineSans(string moveText)
    {
        var s = CommentRegex().Replace(moveText, " ");
        s = PgnTokens.RemoveVariations(s);
        s = NagRegex().Replace(s, " ");
        s = MoveNumberRegex().Replace(s, " ");

        var sanMoves = new List<string>();
        foreach (var tok in s.Split(' ', StringSplitOptions.RemoveEmptyEntries))
        {
            var t = CleanSan(tok);
            if (t.Length > 0) sanMoves.Add(t);
        }
        return sanMoves;
    }

    // ---- Geduldete Alternativzüge ([%alt]) --------------------------------
    /// <summary>
    /// Sammelt je Halbzug die von Chessable geduldeten Alternativzüge (softFail → <c>[%alt …]</c>) und
    /// setzt sie SAN→UCI um. Anknüpfpunkt ist die Stellung VOR dem Hauptzug dieses Halbzugs (die Alternative
    /// ersetzt IHN). Schlüssel-Konvention identisch zu <see cref="ExtractMoveComments"/> (0-basierter Halbzug
    /// der Hauptlinie = Index in der UCI-Zugliste von <see cref="TryExtractUciMainline"/>). <c>null</c> = keine.
    /// </summary>
    public static Dictionary<int, List<string>>? ExtractAltMoves(string fen, string moveText)
    {
        // 1) [%alt …]-SANs je Halbzug einsammeln (gleicher Scanner-Aufbau wie ExtractMoveShapes).
        var altSanByPly = new Dictionary<int, List<string>>();
        {
            int depth = 0, sanCount = 0, i = 0, n = moveText.Length;
            var cur = new StringBuilder();
            void Flush() { if (cur.Length == 0) return; if (IsSanMove(cur.ToString())) sanCount++; cur.Clear(); }
            while (i < n)
            {
                char c = moveText[i];
                if (c == '{')
                {
                    Flush();
                    int j = moveText.IndexOf('}', i + 1);
                    if (j < 0) j = n;
                    if (depth == 0)
                    {
                        var inner = moveText.Substring(i + 1, Math.Min(j, n) - (i + 1));
                        foreach (Match m in AltRegex().Matches(inner))
                        {
                            int key = sanCount - 1;             // Alt gehört zum zuletzt gezählten Zug
                            if (key < 0) continue;
                            var sans = m.Groups[1].Value.Split(' ', StringSplitOptions.RemoveEmptyEntries);
                            if (sans.Length == 0) continue;
                            if (!altSanByPly.TryGetValue(key, out var l)) { l = []; altSanByPly[key] = l; }
                            l.AddRange(sans);
                        }
                    }
                    i = (j < n) ? j + 1 : n;
                }
                else if (c == '(') { Flush(); depth++; i++; }
                else if (c == ')') { Flush(); if (depth > 0) depth--; i++; }
                else if (char.IsWhiteSpace(c)) { Flush(); i++; }
                else { if (depth == 0) cur.Append(c); i++; }
            }
            Flush();
        }
        if (altSanByPly.Count == 0) return null;

        // 2) SAN→UCI: Hauptlinie bis VOR den Zielhalbzug nachspielen, dann die Alt-SAN aus dieser Stellung.
        //    EIN Brett, das mit den (aufsteigenden) Keys INKREMENTELL weiterspielt; eine Alternative wird
        //    gespielt und sofort mit Cancel() zurückgenommen. Vorher wurde je Key und je Alt-SAN die
        //    Hauptlinie ab der FEN neu gespielt — bei einem [%alt] an jedem Halbzug quadratisch viele Züge
        //    je Linie, vor jeder Längenprüfung des Kurs-Uploads (Codereview 2026-09-29, N3-003).
        var mainSans = ExtractMainlineSans(moveText);
        if (mainSans.Count == 0) return null;

        ChessBoard board;
        try { board = ChessBoard.LoadFromFen(fen); }
        catch { return null; }                                  // ungültige FEN ⇒ keine Alternative auflösbar

        var result = new Dictionary<int, List<string>>();
        int played = 0;                                         // Hauptlinien-Halbzüge auf dem Brett
        foreach (var (key, sans) in altSanByPly.OrderBy(kv => kv.Key))
        {
            if (key >= mainSans.Count) continue;
            bool ok = true;
            while (played < key)
            {
                try { ok = board.Move(mainSans[played]); }
                catch { ok = false; }
                if (!ok) break;
                played++;
            }
            if (!ok) break;                                     // Hauptlinie nicht spielbar → dieser und alle späteren Keys entfallen
            var ucis = new List<string>();
            foreach (var rawSan in sans)
            {
                var altSan = CleanSan(rawSan);
                if (altSan.Length == 0) continue;
                try
                {
                    if (!board.Move(altSan)) continue;          // ein abgelehnter Zug lässt das Brett unverändert
                    var mv = board.ExecutedMoves[^1];
                    board.Cancel();                             // Stellung VOR dem Hauptzug wiederherstellen
                    var u = ToUci(mv);
                    if (!ucis.Contains(u)) ucis.Add(u);
                }
                catch { /* nicht spielbarer Alt-SAN ⇒ diesen Zug überspringen */ }
            }
            if (ucis.Count > 0) result[key] = ucis;
        }
        return result.Count == 0 ? null : result;
    }

    // ---- Trainingsstart ([%tqu]) finden -----------------------------------
    /// <summary>
    /// Liefert den 0-basierten Index des Hauptlinien-Zugs, an dessen Folgekommentar das erste
    /// ChessBase-[%tqu] hängt (= Setup-Zug der Trainingsstellung). Sonderfälle:
    /// <list type="bullet">
    /// <item><c>null</c> = kein [%tqu] in der Hauptlinie (klassisches Verhalten).</item>
    /// <item><c>-1</c> = [%tqu] steht vor dem ersten Zug (Wurzel) → FEN ist bereits die
    /// Trainingsstellung, gelöst wird ab moves[0] ohne Setup-Zug.</item>
    /// </list>
    /// Varianten (…) und Kommentar-Inhalte werden übersprungen, sodass der Index exakt zur
    /// SAN-/UCI-Hauptliniensequenz von <see cref="TryExtractUciMainline"/> passt.
    /// </summary>
    public static int? FindTquMoveIndex(string moveText)
    {
        int depth = 0;       // Variantentiefe
        int sanCount = 0;    // gezählte Hauptlinien-Züge
        int i = 0, n = moveText.Length;
        var cur = new StringBuilder();

        void Flush()
        {
            if (cur.Length == 0) return;
            if (IsSanMove(cur.ToString())) sanCount++;
            cur.Clear();
        }

        while (i < n)
        {
            char c = moveText[i];
            if (c == '{')
            {
                Flush();
                int j = moveText.IndexOf('}', i + 1);
                if (j < 0) j = n;
                if (depth == 0)
                {
                    var content = moveText.Substring(i + 1, Math.Min(j, n) - (i + 1));
                    if (content.Contains("[%tqu", StringComparison.OrdinalIgnoreCase))
                        return sanCount - 1; // Kommentar gehört zum zuletzt gezählten Zug (-1 = Wurzel)
                }
                i = (j < n) ? j + 1 : n;
            }
            else if (c == '(') { Flush(); depth++; i++; }
            else if (c == ')') { Flush(); if (depth > 0) depth--; i++; }
            else if (char.IsWhiteSpace(c)) { Flush(); i++; }
            else { if (depth == 0) cur.Append(c); i++; }
        }
        Flush();
        return null;
    }

    /// <summary>Ist die FEN die Standard-Grundstellung (nur Brettfeld verglichen, ohne Zähler)?</summary>
    public static bool IsStartPosition(string fen)
        => fen.Split(' ', 2)[0] == "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR";

    /// <summary>Ist das Token ein SAN-Zug (kein Zugnummern-, NAG- oder Ergebnis-Token)?</summary>
    internal static bool IsSanMove(string token)
    {
        var t = MoveNumberRegex().Replace(token.Trim(), ""); // führende "12." / "12..." entfernen
        if (t.Length == 0 || t.StartsWith('$') || IsDotsOnly(t)) return false; // leer, NAG oder Zugnummern-Rest
        t = t.Replace("0-0-0", "O-O-O").Replace("0-0", "O-O").TrimEnd('!', '?', '+', '#');
        if (t.Length == 0 || PgnTokens.IsResultToken(t)) return false;
        return true;
    }

    /// <summary>
    /// Ein Token nur aus Punkten („...", „..", „…") ist der Rest einer Zugnummer, kein Zug. chess.js schreibt eine
    /// Partie, die mit Schwarz am Zug beginnt, als „4. ... Bc5" — die Nummer fällt über <see cref="MoveNumberRegex"/>
    /// weg, die drei Punkte standen danach als eigener „Zug" da: der Import meldete die Partie als illegal, und die
    /// Kommentar-/Marker-Zähler (<see cref="IsSanMove"/>) liefen einen Halbzug vor. Gilt für <see cref="CleanSan"/>
    /// UND <see cref="IsSanMove"/>, damit SAN-Liste und Kommentar-Schlüssel dieselben Halbzüge zählen.
    /// </summary>
    private static bool IsDotsOnly(string t)
    {
        foreach (var ch in t)
            if (ch != '.' && ch != '…') return false;
        return t.Length > 0;
    }
}
