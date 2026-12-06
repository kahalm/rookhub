using System.Text;
using System.Text.RegularExpressions;
using Chess;

namespace RookHub.Api.Services.Ebooks;

/// <summary>Ein Stück Buchtext in Lesereihenfolge (Zeile bzw. EPUB-Absatz) — oder, mit <see cref="DiagramId"/> &gt; 0 und ohne
/// Text, die Stelle, an der ein Diagramm im Text steht.</summary>
public sealed record GameTextItem(int Page, string? Text, int DiagramId = 0);

/// <summary>Eine im Buchtext erkannte Partie: Kopf, Hauptlinie (SAN englisch) und je Halbzug die Figurenstellung.</summary>
public sealed class DetectedGame
{
    public string? White { get; set; }
    public string? Black { get; set; }
    public string? Event { get; set; }
    public string? Date { get; set; }
    public string? Result { get; set; }
    public List<string> Sans { get; } = new();
    /// <summary>Figurenstellung je Halbzug; Index 0 = Grundstellung, Index i = nach dem i-ten Halbzug.</summary>
    public List<string> Placements { get; } = new();
    public int StartPage { get; set; }
    public int EndPage { get; set; }
    /// <summary>Anmerkungen im Partietext (Varianten, Marken, fremde Zugnummern).</summary>
    public int Notes { get; set; }
    /// <summary>Diagramme, die im Text dieser Partie stehen: Diagramm-Id → gespielte Halbzüge an dieser Stelle.</summary>
    public Dictionary<int, int> Markers { get; } = new();
}

/// <summary>Zuordnung Diagramm → Partie (Index in der Partieliste) und Halbzug. <see cref="Squares"/> = abweichende Felder
/// (0 = genau die Diagrammstellung).</summary>
public sealed record GameTextLink(int DiagramId, int Game, int Ply, int Squares);

/// <summary>
/// Erkennt Partien im Fließtext eines Buchs (1.110.0, Wunsch 04.12.: ein Diagramm mitten in einer Partie soll die ganze Partie
/// zum Durchklicken öffnen). Kein Weg über Schriftarten oder Fettdruck — nur Text, Zugnummern und Regeln:
/// <list type="number">
/// <item>Partiebeginn = „1.“ (auch „1 e4“, „1.e4 e5“ als Tabellenzellen) am Zeilen-/Absatzanfang, der erste Zug geht aus der
/// Grundstellung, und darüber steht ein Kopf („Linden - Maczuski“, „R. Fischer – H. Berliner“, „E.Geller-K.Lemer, Minsk
/// 1979“) — oder die Partie endet mit einem Ergebnis.</item>
/// <item>Hauptlinie: eine Zugnummer, die genau der nächste Zug ist, setzt fort, wenn sie am Zeilenanfang steht oder direkt an
/// die Partiezüge anschließt (auch nach einer Klammer). Dieselbe Nummer mitten in Prosa („If 16 Bxd4 …“) ist eine
/// Anmerkung; Klammern sind Varianten. Ein unspielbarer Zug beendet die Hauptlinie nicht, er gilt als Anmerkung.</item>
/// <item>Ende: Ergebnis („1–0“, „½-½“, „Black resigned“), der Kopf einer neuen Partie oder lange keine Partiezüge mehr.</item>
/// </list>
/// Figurinen (♘, SP-Fonts) und deutsche Buchstaben (S L T D) werden zu englischer Notation; einfache OCR-Fehler („NfS“ =
/// Nf5, „dxes“ = dxe5) werden nur probiert, wenn der gelesene Zug nicht geht.
/// Zuordnung (<see cref="Link"/>): ein Diagramm IM Text einer Partie bekommt den Halbzug, an dem seine Stellung in der Nähe
/// seiner Textstelle genau vorkommt (sonst höchstens <see cref="MaxNearSquares"/> abweichende Felder, die nicht bloß ein Zug
/// sind — das wäre eine Variante —, Zugnummer der Diagramm-FEN als Entscheider). Ein Diagramm außerhalb jeder Partie nur bei
/// genauer Stellung einer einzigen Partie auf derselben oder der Nachbarseite (nur PDF, erst nach der Eröffnung).
/// </summary>
public static class EbookGameText
{
    /// <summary>Fassung der Erkennung — höher setzen, wenn sich das Ergebnis ändert; gespeicherte Läufe werden dann wiederholt.</summary>
    public const int Version = 1;

    /// <summary>So viele Felder darf eine Diagrammstellung von der Partiestellung abweichen (Erkennungsfehler im Diagramm).</summary>
    public const int MaxNearSquares = 2;

    /// <summary>Kürzere Hauptlinien gelten nicht als Partie.</summary>
    public const int MinPlies = 10;

    /// <summary>Erst ab diesem Halbzug gilt eine fast gleiche Stellung als dieselbe (vorher sind es zu oft Eröffnungsvarianten).</summary>
    public const int MinNearPly = 10;

    /// <summary>Ab diesem Halbzug darf ein Diagramm außerhalb des Partietextes über seine Seite zugeordnet werden.</summary>
    public const int MinNearbyPly = 16;

    /// <summary>Ein Diagramm gehört nur zur Partie, wenn höchstens so viele Textstücke seit dem letzten Partiezug vergangen sind.</summary>
    public const int MaxMarkerGapItems = 30;

    /// <summary>So viele Textstücke ohne Partiezug beenden eine Partie ohne Ergebnis.</summary>
    public const int MaxGapItems = 160;

    private enum Kind { Num, Dots, San, Result, Open, Close, Word, Label, Diagram }

    private sealed record Tok(Kind Kind, string Value, int Item, int Page, bool LineStart, string Ann = "");

    private static readonly Regex TokenRx = new(
        @"(?<res>(?<![\w./])(?:1\s?[-–—]\s?0|0\s?[-–—]\s?1|½\s?[-–—]\s?½|1/2\s?[-–—]\s?1/2)(?![\w/]))" +
        @"|(?<open>[(\[])|(?<close>[)\]])" +
        @"|(?<label>(?<![\p{L}\d])(?:[A-Z]\d+[a-z]?\d*|[A-Za-z]|[IVX]+|\d+)\))" +
        @"|(?<san>(?<![\p{L}\d])(?:[O0][-–][O0](?:[-–][O0])?|[KQRBNSLTD]?[a-h]?[1-8]?[x:×]?[a-h][1-8](?:=?[QRBNSLTD])?)(?![\p{L}\d]))(?<ann>[+#]*[!?]*)" +
        @"|(?<num>(?<![\p{L}\d.,])\d{1,3}(?!\d))(?<dot>\.(?![\d.]))?" +
        @"|(?<dots>\.{2,3}|…)" +
        @"|(?<word>[\p{L}][\p{L}'’\-]*)",
        RegexOptions.Compiled);

    // OCR: „S/s“ für 5, „l/I“ für 1 im Zielfeld, „cl“ für d („Bxcl4“) — nur Wörter, die so wie Züge aussehen.
    private static readonly Regex OcrMove = new(@"(?<![\p{L}\d])(?<p>[KQRBNSLTD]?[a-h]?x?)(?<f>[a-h]|cl)(?<r>[SsIl])(?<a>[+#]?[!?]*)(?![\p{L}\d])", RegexOptions.Compiled);

    private static readonly Regex Year = new(@"\b(1[5-9]\d\d|20\d\d)\b", RegexOptions.Compiled);
    private static readonly Regex Resign = new(@"\b(White|Black|Weiß|Schwarz)\s+(resigns|resigned|resign|gave up|gab auf)\b", RegexOptions.IgnoreCase | RegexOptions.Compiled);

    // ------------------------------------------------------------------ Partien finden

    /// <summary>Alle Partien des Textes in Lesereihenfolge.</summary>
    public static List<DetectedGame> Games(IReadOnlyList<GameTextItem> items)
    {
        var tokens = Tokenize(items);
        var games = new List<DetectedGame>();
        var i = 0;
        while (i < tokens.Count)
        {
            if (!IsGameStart(tokens, i, out var firstSan)) { i++; continue; }
            var header = FindHeader(items, tokens[i]);
            var (game, next) = Follow(items, tokens, i, firstSan);
            if (header != null) (game.White, game.Black, game.Event, game.Date) = header.Value;
            else if (game.Result != null && FindTrailer(items, tokens, next) is { } trailer)
                (game.White, game.Black, game.Event, game.Date) = trailer;
            // Ohne Kopf nur eine glatte Zugfolge bis zum Ergebnis — in Theorieteilen endet sonst eine Hauptvariante samt
            // Nebenlinien mit dem Ergebnis einer zitierten Partie („… 20.b5 1–0 M.Saunders-J.Foy“).
            if (game.Sans.Count >= MinPlies && (header != null || (game.Result != null && game.Notes == 0))) games.Add(game);
            i = Math.Max(next, i + 1);
        }
        return games;
    }

    /// <summary>„1.“ (weiß, ohne Punkte) am Zeilenanfang oder direkt nach einer Zeile Kopf, gefolgt von einem Zug, der aus der
    /// Grundstellung geht.</summary>
    private static bool IsGameStart(List<Tok> t, int i, out int sanIndex)
    {
        sanIndex = -1;
        if (t[i].Kind != Kind.Num || t[i].Value != "1" || !t[i].LineStart) return false;
        if (i + 1 >= t.Count || t[i + 1].Kind != Kind.San) return false;
        if (!TryMove(new ChessBoard(), t[i + 1].Value)) return false;
        sanIndex = i + 1;
        return true;
    }

    private static (DetectedGame Game, int Next) Follow(IReadOnlyList<GameTextItem> items, List<Tok> t, int start, int firstSan)
    {
        var g = new DetectedGame { StartPage = t[start].Page, EndPage = t[start].Page };
        var board = new ChessBoard();
        g.Placements.Add(Placement(board));
        var expNum = 1; var expBlack = false;
        var main = true; var depth = 0; var prose = 0;
        // Eingeschobene Variante ohne Klammer („10.Bxg7 Rg8?! 10…Kf7!? 11.Bxh8? …“): bis eine passende Nummer am Zeilenanfang
        // oder direkt nach einer Klammer kommt, setzt keine Nummer die Hauptlinie fort.
        var inline = false; var afterClose = false;
        var lastMainItem = t[start].Item;
        var i = start;
        for (; i < t.Count; i++)
        {
            var k = t[i];
            if (k.Item - lastMainItem > MaxGapItems) break;
            switch (k.Kind)
            {
                case Kind.Diagram:
                    // Nur nahe an den Partiezügen: steht das Brett erst nach langer Prosa/Theorie, gehört es nicht mehr zur Partie.
                    if (k.Item - lastMainItem <= MaxMarkerGapItems) g.Markers.TryAdd(int.Parse(k.Value), g.Sans.Count);
                    continue;
                case Kind.Open: depth++; g.Notes++; continue;
                case Kind.Close: depth = Math.Max(0, depth - 1); if (depth == 0) afterClose = true; continue;
                // „B1c2)“ ist eine Variantenmarke — in einer offenen Klammer („… July 1867)“) aber deren Ende.
                case Kind.Label when depth > 0: depth--; if (depth == 0) afterClose = true; continue;
            }
            if (depth > 0) continue;
            var closed = afterClose;
            afterClose = false;
            switch (k.Kind)
            {
                case Kind.Result:
                    // Nur direkt hinter der Hauptlinie: ein Ergebnis hinter einer Anmerkung gehört zur zitierten Partie.
                    if (g.Sans.Count > 0 && main && prose <= 1) { g.Result = NormalizeResult(k.Value); return (g, i + 1); }
                    continue;
                case Kind.Label:
                    prose++;
                    g.Notes++;
                    continue;
                case Kind.Word:
                    if (main && g.Sans.Count > 0 && prose <= 3 && Resign.Match(items[k.Item].Text ?? "") is { Success: true } rm)
                    {
                        var white = rm.Groups[1].Value.StartsWith('W');
                        g.Result = white ? "0-1" : "1-0";
                        return (g, i + 1);
                    }
                    prose++;
                    continue;
                case Kind.Dots:
                    continue;
                case Kind.Num:
                {
                    var j = i + 1;
                    var black = false;
                    if (j < t.Count && t[j].Kind == Kind.Dots) { black = true; j++; }
                    if (j >= t.Count || t[j].Kind != Kind.San) { continue; }   // Seitenzahl o. Ä.
                    var n = int.Parse(k.Value);
                    // Eine neue Partie (Kopf darüber) beendet diese.
                    if (i > start && n == 1 && !black && k.LineStart && FindHeader(items, k) != null && TryMove(new ChessBoard(), t[j].Value))
                        return (g, i);
                    var expected = n == expNum && black == expBlack;
                    if (!expected) { inline = true; main = false; g.Notes++; }
                    else
                    {
                        main = k.LineStart || closed || (prose == 0 && !inline);
                        if (main) { inline = false; prose = 0; }
                    }
                    i = j - 1;   // die Punkte überspringen, der Zug kommt als Nächstes
                    continue;
                }
                case Kind.San:
                {
                    if (!main) continue;
                    // Ein Zug mitten in Prosa („… for him to play c3 for quite a while“) ist Text, kein Partiezug — weiter geht
                    // es erst mit der nächsten passenden Zugnummer.
                    if (prose > 0) { main = false; continue; }
                    var san = PlayRepaired(board, k.Value);
                    if (san == null) { main = false; continue; }
                    g.Sans.Add(san);
                    g.Placements.Add(Placement(board));
                    g.EndPage = k.Page;
                    lastMainItem = k.Item;
                    prose = 0;
                    if (expBlack) expNum++;
                    expBlack = !expBlack;
                    continue;
                }
            }
        }
        return (g, i);
    }

    // ------------------------------------------------------------------ Kopf

    private static readonly Regex Spaced = new(@"^(?<w>.+?)\s+(?:[-–—]|vs\.?|v\.)\s+(?<b>.+)$", RegexOptions.Compiled);
    private static readonly Regex Tight = new(@"^(?<w>[\p{Lu}][\p{L}.'’ ]*?[\p{Ll}.])[-–—](?<b>[\p{Lu}].+)$", RegexOptions.Compiled);
    private static readonly Regex Rated = new(@"^(?<w>[\p{Lu}][\p{L}.'’ \-]+?)\s*\(\d{3,4}\)\s*[-–—]?\s*(?<b>[\p{Lu}][\p{L}.'’\-]+(?:\s[\p{Lu}][\p{L}.'’\-]+)?)\s*\(\d{3,4}\)(?<rest>.*)$", RegexOptions.Compiled);
    private static readonly Regex CbPlayer = new(@"^\s*(?<n>[\p{Lu}][\p{L}'’\-. ]*,\s?[\p{L}'’\-. ]*[\p{L}.])\s*(?:\d{4})?\s*$", RegexOptions.Compiled);
    /// <summary>„Nachname,Vorname“: kurz, höchstens vier Wörter, Nachname groß.</summary>
    private static bool CbName(string n) => n.Length <= 40 && n.Split([' ', ','], StringSplitOptions.RemoveEmptyEntries).Length <= 4
        && !n.Split([' ', ','], StringSplitOptions.RemoveEmptyEntries).Any(w => CommonWords.Contains(w.Trim('.')));

    private static readonly HashSet<string> Particles = new(StringComparer.OrdinalIgnoreCase) { "von", "van", "de", "der", "den", "da", "di", "du", "la", "le", "ter", "zu" };

    /// <summary>Der Kopf vor einem Partiebeginn: bis zu 12 Textstücke zurück (und der Text vor „1.“ in derselben Zeile), bis
    /// zu Zügen oder einem Ergebnis der vorigen Partie.</summary>
    private static (string? White, string? Black, string? Event, string? Date)? FindHeader(IReadOnlyList<GameTextItem> items, Tok one)
    {
        var lines = new List<string>();
        var own = items[one.Item].Text ?? "";
        var at = own.IndexOf("1", StringComparison.Ordinal);
        if (at > 0) lines.Add(own[..at]);
        for (var k = one.Item - 1; k >= 0 && k >= one.Item - 12; k--)
        {
            var text = items[k].Text;
            if (text == null) continue;   // Diagramm
            var norm = EbookSolutionFinder.Normalize(text);
            if (MoveCount(norm) >= 3) break;
            lines.Add(norm);
        }
        // ChessBase-Kopf über zwei Zeilen („Sipila,Vilka 2435“ / „Nyback,Tomi 2561“ / „TCh-FIN 2023-24 (7.1) 13.01.2024“).
        for (var k = 0; k + 1 < lines.Count; k++)
        {
            var bm = CbPlayer.Match(lines[k]);
            var wm = CbPlayer.Match(lines[k + 1]);
            if (!bm.Success || !wm.Success || !CbName(bm.Groups["n"].Value) || !CbName(wm.Groups["n"].Value)) continue;
            var ev = k > 0 && lines[k - 1].Length <= 80 && MoveCount(lines[k - 1]) == 0 ? lines[k - 1].Trim() : null;
            var date = ev != null && Year.Match(ev) is { Success: true } y ? y.Value : null;
            return (Trim(wm.Groups["n"].Value), Trim(bm.Groups["n"].Value), string.IsNullOrWhiteSpace(ev) ? null : Clip(ev, 200), date);
        }
        // lines[0] = nächstgelegene Zeile; der Kopf steht meist ein, zwei Zeilen darüber, das Turnier darunter.
        for (var k = 0; k < lines.Count; k++)
        {
            var names = Names(lines[k]);
            if (names == null) continue;
            var (w, b, rest) = names.Value;
            var ev = rest;
            if (string.IsNullOrWhiteSpace(ev) && k > 0 && lines[k - 1].Length <= 80 && MoveCount(lines[k - 1]) == 0) ev = lines[k - 1];
            ev = ev?.Trim(' ', ',', ';', '.');
            var date = Year.Match(ev ?? "") is { Success: true } y ? y.Value : null;
            return (w, b, string.IsNullOrWhiteSpace(ev) ? null : Clip(ev, 200), date);
        }
        return null;
    }

    /// <summary>Spieler hinter dem Ergebnis („1–0 G.Hälsig-F.Huybrecht, corr 1980.“).</summary>
    private static (string? White, string? Black, string? Event, string? Date)? FindTrailer(IReadOnlyList<GameTextItem> items, List<Tok> t, int next)
    {
        if (next <= 0 || next - 1 >= t.Count) return null;
        var res = t[next - 1];
        var text = EbookSolutionFinder.Normalize(items[res.Item].Text ?? "");
        var m = TokenRx.Matches(text).FirstOrDefault(x => x.Groups["res"].Success);
        if (m == null) return null;
        var after = text[(m.Index + m.Length)..].Trim();
        if (after.Length == 0 && res.Item + 1 < items.Count) after = EbookSolutionFinder.Normalize(items[res.Item + 1].Text ?? "").Trim();
        var cut = after.IndexOf(". ", StringComparison.Ordinal);
        if (cut > 0) after = after[..cut];
        var names = Names(after.TrimEnd('.', ')'));
        if (names == null) return null;
        var ev = names.Value.Tail?.Trim(' ', ',', ';', '.');
        return (names.Value.White, names.Value.Black, string.IsNullOrWhiteSpace(ev) ? null : Clip(ev, 200), Year.Match(ev ?? "") is { Success: true } y ? y.Value : null);
    }

    /// <summary>Weiß – Schwarz aus einer Kopfzeile; der Rest (Turnier, Ort, Jahr) getrennt. <c>null</c>, wenn die Zeile keine
    /// zwei Namen trägt.</summary>
    internal static (string White, string Black, string? Tail)? Names(string line)
    {
        var s = Regex.Replace(line, @"\((?!\d{3,4}\))[^)]*\)", " ");   // „(North London)“, nicht „(2524)“
        s = Regex.Replace(s, @"^\s*(?:Game|Partie|Spiel)\s+(?:\d+|[A-Z][a-z]+)\s*[:.\-–]?\s*", "", RegexOptions.IgnoreCase);
        s = Regex.Replace(s, @"\s+", " ").Trim().TrimEnd('.');
        if (s.Length < 5 || s.Length > 120 || MoveCount(s) > 0) return null;
        string w, rest;
        var m = Rated.Match(s);
        if (m.Success) return Plausible(m.Groups["w"].Value, m.Groups["b"].Value) ? (Trim(m.Groups["w"].Value), Trim(m.Groups["b"].Value), m.Groups["rest"].Value) : null;
        m = Spaced.Match(s);
        if (!m.Success) m = Tight.Match(s);
        if (!m.Success) return null;
        w = m.Groups["w"].Value;
        rest = m.Groups["b"].Value;
        // Schwarz: bis zum Komma; ohne Komma nur der Name (Initialen + Nachname), der Rest ist Ort/Turnier.
        string b;
        var comma = rest.IndexOfAny([',', ';']);
        if (comma > 0 && rest[..comma].Split(' ', StringSplitOptions.RemoveEmptyEntries).Length > 3) comma = -1;
        if (comma > 0) { b = rest[..comma]; rest = rest[(comma + 1)..]; }
        else
        {
            var words = rest.Split(' ', StringSplitOptions.RemoveEmptyEntries);
            var take = 1;
            while (take < words.Length && (words[take - 1].EndsWith('.') || Particles.Contains(words[take - 1]) || Particles.Contains(words[take]))) take++;
            if (take < words.Length && Particles.Contains(words[take - 1])) take++;
            b = string.Join(' ', words.Take(Math.Min(take, words.Length)));
            rest = string.Join(' ', words.Skip(take));
        }
        // Hinter den Namen kommt Ort/Turnier (groß, Ziffer) oder nichts — kein Satz („Marshall-Capablanca it is 4…d5)“).
        var tail = (rest ?? "").TrimStart(' ', ',', ';', '(');
        if (tail.Length > 0 && comma < 0 && char.IsLower(tail[0]) && !tail.StartsWith("corr", StringComparison.OrdinalIgnoreCase)) return null;
        // „Caro-Kann Defense“, „Nimzo-Indian Defence“, „Semi-Slav“: Eröffnungsname, keine Spieler.
        var restWords = (rest ?? "").Split([' ', ','], StringSplitOptions.RemoveEmptyEntries);
        if (restWords.Length > 0 && CommonWords.Contains(restWords[0])) return null;
        if (OpeningNames.Contains(Regex.Replace(w.Trim() + "-" + b.Trim(), @"\s+", ""))) return null;
        b = Regex.Replace(b, @"\s*\(\d{3,4}\)\s*$", "");
        w = Regex.Replace(w, @"\s*\(\d{3,4}\)\s*$", "");
        return Plausible(w, b) ? (Trim(w), Trim(b), rest) : null;
    }

    private static bool Plausible(string w, string b)
    {
        static bool Name(string n)
        {
            n = n.Trim();
            if (n.Length < 2 || n.Length > 40 || n.Any(char.IsDigit)) return false;
            var words = n.Split(' ', StringSplitOptions.RemoveEmptyEntries);
            if (words.Length > 4) return false;
            if (!char.IsUpper(words[0][0])) return false;
            // Jedes Wort groß (oder Namenspartikel) und kein häufiges Satzwort.
            return words.All(x => char.IsUpper(x[0]) || Particles.Contains(x)) && !words.Any(x => CommonWords.Contains(x.Trim('.', ',')));
        }
        return Name(w) && Name(b);
    }

    private static readonly HashSet<string> OpeningNames = new(StringComparer.OrdinalIgnoreCase)
    {
        "Caro-Kann", "Nimzo-Indian", "Semi-Slav", "Bogo-Indian", "Queen's-Indian", "King's-Indian", "Ruy-Lopez", "Two-Knights", "Four-Knights",
        "Three-Knights", "Max-Lange", "Fried-Liver", "Schliemann-Jaenisch", "Nimzo-Larsen", "Sveshnikov-Pelikan", "Richter-Rauzer",
    };

    private static readonly HashSet<string> CommonWords = new(StringComparer.OrdinalIgnoreCase)
    {
        "The", "This", "That", "White", "Black", "Chapter", "Kapitel", "Part", "Teil", "Exercise", "Exercises", "Solution", "Solutions",
        "Index", "Contents", "Introduction", "Weiß", "Schwarz", "And", "Und", "With", "Mit", "Move", "Moves", "Line", "Variation",
        "Gambit", "Main", "Defence", "Defense", "Attack", "Opening", "Accepted", "Declined", "System", "Games", "Variante", "Verteidigung",
        "Angriff", "Eröffnung", "Abspiel", "Hauptvariante", "Theory", "Theorie", "Ending", "Endgame", "Endspiel", "Section", "Game",
        "Indian", "Slav", "Sicilian", "French", "English", "Dutch", "Gambit", "Countergambit",
    };

    private static string Trim(string s) => Regex.Replace(s, @"\s+", " ").Trim(' ', ',', ';', ':');

    private static int MoveCount(string s) =>
        TokenRx.Matches(s).Count(m => m.Groups["san"].Success && m.Value.Length >= 2 && !Regex.IsMatch(m.Value, @"^[a-h][1-8]$") || m.Groups["num"].Success && m.Groups["dot"].Success);

    // ------------------------------------------------------------------ Zuordnung

    /// <summary>
    /// Diagramme den erkannten Partien zuordnen. <paramref name="diagrams"/>: Id, Seite (wie im Text) und FEN.
    /// </summary>
    /// <param name="nearbyPages">Diagramme ohne Textstelle in einer Partie über die Seite zuordnen (PDF: Seite genau; im EPUB
    /// ist die „Seite“ ein ganzes Kapitel — dort nur über die Textstelle).</param>
    public static List<GameTextLink> Link(IReadOnlyList<DetectedGame> games, IReadOnlyList<(int Id, int Page, string Fen)> diagrams, bool nearbyPages = true)
    {
        var result = new List<GameTextLink>();
        var byId = diagrams.ToDictionary(d => d.Id);
        var done = new HashSet<int>();
        for (var gi = 0; gi < games.Count; gi++)
        {
            var g = games[gi];
            foreach (var (id, at) in g.Markers)
            {
                if (!byId.TryGetValue(id, out var d) || done.Contains(id)) continue;
                if (Match(g, d.Fen, at) is { } hit) { result.Add(new GameTextLink(id, gi, hit.Ply, hit.Squares)); done.Add(id); }
            }
        }
        // Diagramme ohne Textstelle in einer Partie: nur genaue Stellung nach der Eröffnung (ab Halbzug
        // MinNearbyPly — frühe Stellungen teilen sich Partien und Theorie), nur eine Partie auf derselben/der Nachbarseite.
        foreach (var d in nearbyPages ? diagrams : [])
        {
            if (done.Contains(d.Id)) continue;
            var target = Expand(Placement(d.Fen));
            if (target == null || target == StartExpanded) continue;
            var flipped = Flip(target);
            var hits = new List<(int Game, int Ply)>();
            for (var gi = 0; gi < games.Count; gi++)
            {
                var g = games[gi];
                if (d.Page < g.StartPage - 1 || d.Page > g.EndPage + 1) continue;
                for (var p = MinNearbyPly; p < g.Placements.Count; p++)
                {
                    var e = Expand(g.Placements[p])!;
                    if (e == target || e == flipped) { hits.Add((gi, p)); break; }
                }
            }
            if (hits.Count == 1) { result.Add(new GameTextLink(d.Id, hits[0].Game, hits[0].Ply, 0)); done.Add(d.Id); }
        }
        return result;
    }

    /// <summary>Halbzug in <paramref name="g"/>, dessen Stellung zum Diagramm passt — zuerst nahe der Textstelle <paramref name="at"/>.</summary>
    private static (int Ply, int Squares)? Match(DetectedGame g, string fen, int at)
    {
        var target = Expand(Placement(fen));
        if (target == null) return null;
        var flipped = Flip(target);
        var expanded = g.Placements.Select(p => Expand(p)!).ToList();
        int Diff(int p) => Math.Min(Distance(expanded[p], target), Distance(expanded[p], flipped));
        var lo = Math.Max(0, at - 3); var hi = Math.Min(expanded.Count - 1, at + 2);
        var window = Enumerable.Range(lo, Math.Max(0, hi - lo + 1)).OrderBy(p => Math.Abs(p - at)).ThenByDescending(p => p).ToList();
        foreach (var p in window) if (Diff(p) == 0) return (p, 0);
        // Erkennungsfehler im Diagramm: wenige Felder anders — die Zugnummer der Diagramm-FEN entscheidet mit.
        var fullmove = int.TryParse(fen.Split(' ').ElementAtOrDefault(5), out var fm) && fm > 1 ? fm : 0;
        var near = window.Where(p => p >= MinNearPly).Select(p => (p, d: Diff(p))).Where(x => x.d <= MaxNearSquares && !MoveApart(expanded[x.p], target, flipped))
            .OrderBy(x => x.d).ThenBy(x => fullmove > 0 && x.p / 2 + 1 == fullmove ? 0 : 1).ThenBy(x => Math.Abs(x.p - at))
            .FirstOrDefault(x => true, (p: -1, d: 99));
        return near.p >= 0 ? (near.p, near.d) : null;
    }

    /// <summary>Unterscheiden sich zwei Stellungen genau um einen Zug (eine Figur von a nach b, ggf. mit Schlagen)? Dann zeigt
    /// das Diagramm eine ANDERE Stellung (Variante), keinen Lesefehler.</summary>
    private static bool MoveApart(string game, string target, string flipped)
    {
        static bool One(string a, string b)
        {
            var diff = new List<int>();
            for (var k = 0; k < 64; k++) if (a[k] != b[k]) { diff.Add(k); if (diff.Count > 2) return false; }
            if (diff.Count != 2) return false;
            var (x, y) = (diff[0], diff[1]);
            // In a steht die Figur auf x, in b auf y (x leer) — oder umgekehrt.
            return (b[x] == '.' && a[y] != a[x] && b[y] == a[x]) || (a[x] == '.' && b[y] != b[x] && a[y] == b[x])
                || (b[y] == '.' && a[x] != a[y] && b[x] == a[y]) || (a[y] == '.' && b[x] != b[y] && a[x] == b[y]);
        }
        return One(game, target) || One(game, flipped);
    }

    // ------------------------------------------------------------------ Hilfen

    private static List<Tok> Tokenize(IReadOnlyList<GameTextItem> items)
    {
        var result = new List<Tok>();
        for (var it = 0; it < items.Count; it++)
        {
            var item = items[it];
            if (item.Text == null)
            {
                if (item.DiagramId > 0) result.Add(new Tok(Kind.Diagram, item.DiagramId.ToString(), it, item.Page, false));
                continue;
            }
            var text = EbookSolutionFinder.Normalize(item.Text);
            var first = true;
            foreach (Match m in TokenRx.Matches(text))
            {
                Tok? tok =
                    m.Groups["res"].Success ? new Tok(Kind.Result, m.Value, it, item.Page, first) :
                    m.Groups["open"].Success ? new Tok(Kind.Open, m.Value, it, item.Page, first) :
                    m.Groups["close"].Success ? new Tok(Kind.Close, m.Value, it, item.Page, first) :
                    m.Groups["label"].Success ? new Tok(Kind.Label, m.Value, it, item.Page, first) :
                    m.Groups["san"].Success ? new Tok(Kind.San, m.Groups["san"].Value, it, item.Page, first, m.Groups["ann"].Value) :
                    m.Groups["num"].Success ? new Tok(Kind.Num, m.Groups["num"].Value, it, item.Page, first) :
                    m.Groups["dots"].Success ? new Tok(Kind.Dots, m.Value, it, item.Page, first) :
                    m.Groups["word"].Success ? WordOrOcr(m.Value, it, item.Page, first) : null;
                if (tok == null) continue;
                result.Add(tok);
                first = false;
            }
        }
        return result;
    }

    /// <summary>Ein Wort, das wie ein OCR-verlesener Zug aussieht („NfS“, „dxes“), wird zum Zug-Kandidaten mit Ersatzschreibweise.</summary>
    private static Tok WordOrOcr(string word, int item, int page, bool first)
    {
        var m = OcrMove.Match(word);
        if (m.Success && m.Length == word.Length && (m.Groups["p"].Value.Length > 0 || char.IsUpper(m.Groups["r"].Value[0])))
        {
            var file = m.Groups["f"].Value == "cl" ? "d" : m.Groups["f"].Value;
            var rank = m.Groups["r"].Value is "S" or "s" ? "5" : "1";
            var candidate = m.Groups["p"].Value + file + rank;
            if (Regex.IsMatch(candidate, @"^[KQRBNSLTD]?[a-h]?x?[a-h][1-8]$")) return new Tok(Kind.San, candidate, item, page, first, "ocr");
        }
        return new Tok(Kind.Word, word, item, page, first);
    }


    /// <summary>Notation → englische SAN für Gera.Chess (S L T D → N B R Q, 0-0 → O-O, „:“/„×“ → x). <c>null</c> bei Unsinn.</summary>
    internal static string? San(string raw)
    {
        if (string.IsNullOrEmpty(raw)) return null;
        var s = raw.Replace('0', 'O').Replace('–', '-').Replace(':', 'x').Replace('×', 'x');
        if (s.StartsWith("O-O")) return s;
        var sb = new StringBuilder(s.Length + 1);
        for (var k = 0; k < s.Length; k++)
        {
            var c = s[k];
            sb.Append(c switch { 'S' => 'N', 'L' => 'B', 'T' => 'R', 'D' => 'Q', _ => c });
        }
        var san = sb.ToString();
        // Umwandlung ohne „=“ („e8Q“) → „e8=Q“.
        san = Regex.Replace(san, @"([a-h][18])([QRBN])$", "$1=$2");
        return san;
    }

    private static bool TryMove(ChessBoard board, string raw)
    {
        var san = San(raw);
        if (san == null) return false;
        try { return board.Move(san); } catch { return false; }
    }

    /// <summary>Zug spielen (auf dem Brett); zurück kommt die SAN, wie sie gespeichert wird, oder <c>null</c>.</summary>
    private static string? PlayRepaired(ChessBoard board, string raw)
    {
        if (!TryMove(board, raw)) return null;
        var last = board.ExecutedMoves.LastOrDefault();
        return last?.San ?? San(raw);
    }

    private static string NormalizeResult(string r)
    {
        var s = Regex.Replace(r, @"\s", "").Replace('–', '-').Replace('—', '-');
        return s.StartsWith('½') || s.StartsWith("1/2") ? "1/2-1/2" : s;
    }

    internal static string Placement(ChessBoard b) => b.ToFen().Split(' ')[0];

    internal static string Placement(string fen) => (fen ?? "").Trim().Split(' ')[0];

    private static readonly string StartExpanded = Expand("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR")!;

    /// <summary>Figurenstellung → 64 Zeichen (leeres Feld „.“); <c>null</c> bei kaputter Stellung.</summary>
    internal static string? Expand(string placement)
    {
        var rows = placement.Split('/');
        if (rows.Length != 8) return null;
        var sb = new StringBuilder(64);
        foreach (var row in rows)
        {
            var len = 0;
            foreach (var c in row)
            {
                if (c is >= '1' and <= '8') { sb.Append('.', c - '0'); len += c - '0'; }
                else { sb.Append(c); len++; }
            }
            if (len != 8) return null;
        }
        return sb.ToString();
    }

    /// <summary>Um 180° gedreht (Diagramm aus Sicht von Schwarz gesetzt).</summary>
    private static string Flip(string expanded) { var a = expanded.ToCharArray(); Array.Reverse(a); return new string(a); }

    private static int Distance(string a, string b)
    {
        var d = 0;
        for (var k = 0; k < 64; k++) if (a[k] != b[k]) d++;
        return d;
    }

    private static string Clip(string s, int max) => s.Length <= max ? s : s[..max];
}
