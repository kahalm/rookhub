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
    /// <summary>Zugfolge ohne Kopf und ohne glattes Ergebnis (Theorieteil, 1.111.0): wird nur an ein Diagramm gehängt, dessen
    /// Stellung sie GENAU erreicht.</summary>
    public bool Line { get; set; }
    /// <summary>Fragment ab Zug N (1.112.0): Ausgangsstellung als FEN (aus dem Diagramm davor, Seite am Zug laut Notation,
    /// Zugnummer N) — <c>null</c> = Partie ab der Grundstellung. <see cref="Placements"/>[0] ist dann diese Stellung.</summary>
    public string? StartFen { get; set; }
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
/// Nf5, „dxes“ = dxe5) werden nur probiert, wenn der gelesene Zug nicht geht. Seit 1.111.0 bestimmt eine Abstimmung über die
/// Zugregeln die übrigen Figurenzeichen des Buchs (<see cref="Notation"/>), und eine Zugfolge ohne Kopf zählt als „Linie“
/// (<see cref="DetectedGame.Line"/>), die nur ein Diagramm mit genau ihrer Stellung bekommt.
/// Zuordnung (<see cref="Link"/>): ein Diagramm IM Text einer Partie bekommt den Halbzug, an dem seine Stellung in der Nähe
/// seiner Textstelle genau vorkommt (sonst höchstens <see cref="MaxNearSquares"/> abweichende Felder, die nicht bloß ein Zug
/// sind — das wäre eine Variante —, Zugnummer der Diagramm-FEN als Entscheider). Ein Diagramm außerhalb jeder Partie nur bei
/// genauer Stellung einer einzigen Partie auf derselben oder der Nachbarseite (nur PDF, erst nach der Eröffnung).
/// </summary>
public static class EbookGameText
{
    /// <summary>Fassung der Erkennung — höher setzen, wenn sich das Ergebnis ändert; gespeicherte Läufe werden dann wiederholt.
    /// 2 (1.111.0): Figurenzeichen je Buch per Abstimmung, Figurinen als Bild, Linien ohne Kopf, neue Kopfformen.
    /// 3 (1.112.0): Fragmente ab Zug N, angespielt ab dem Diagramm davor.
    /// 4 (1.140.0): Fragmente dürfen mitten im Satz beginnen, wenn die Diagramm-FEN Zugnummer und Seite trägt.</summary>
    public const int Version = 4;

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

    /// <summary>Kürzere Fragmente ab Zug N gelten nicht (1.112.0).</summary>
    public const int MinFragmentPlies = 4;

    /// <summary>Ein Fragment beginnt höchstens so viele Textstücke nach seinem Diagramm (Bildunterschrift, „Black to play“,
    /// ein Absatz Erklärung).</summary>
    public const int MaxFragmentLeadItems = 10;

    private enum Kind { Num, Dots, San, Result, Open, Close, Word, Label, Diagram }

    private sealed record Tok(Kind Kind, string Value, int Item, int Page, bool LineStart, string Ann = "");

    private static readonly Regex TokenRx = new(
        @"(?<res>(?<![\w./])(?:1\s?[-–—]\s?0|0\s?[-–—]\s?1|½\s?[-–—]\s?½|1/2\s?[-–—]\s?1/2)(?![\w/]))" +
        @"|(?<open>[(\[])|(?<close>[)\]])" +
        @"|(?<label>(?<![\p{L}\d])(?:[A-Z]\d+[a-z]?\d*|[A-Za-z]|[IVX]+|\d+)\))" +
        @"|(?<san>(?<![\p{L}\d])(?:[O0][-–][O0](?:[-–][O0])?|" + PieceSym + @"?[a-h]?[1-8]?[x:×]?[a-h][1-8](?:=?(?:[QRBNSLTDФЛСК]|[\uE100-\uE1FF]))?)(?![\p{L}\d]))(?<ann>[+#]*[!?]*)" +
        @"|(?<short>(?<![\p{L}\d])[a-h][x:]?[a-h](?![\p{L}\d]))(?<sann>[+#]*[!?]*)" +
        @"|(?<num>(?<![\p{L}\d.,])\d{1,3}(?!\d))(?<dot>\.(?![\d.]))?" +
        @"|(?<dots>\.{2,3}|…)" +
        @"|(?<word>[\p{L}][\p{L}'’\-]*)",
        RegexOptions.Compiled);

    // OCR: „S/s“ für 5, „l/I“ für 1 im Zielfeld, „cl“ für d („Bxcl4“) — nur Wörter, die so wie Züge aussehen.
    private static readonly Regex OcrMove = new(@"(?<![\p{L}\d])(?<p>[KQRBNSLTD]?[a-h]?x?)(?<f>[a-h]|cl)(?<r>[SsIl])(?<a>[+#]?[!?]*)(?![\p{L}\d])", RegexOptions.Compiled);

    private static readonly Regex Year = new(@"\b(1[5-9]\d\d|20\d\d)\b", RegexOptions.Compiled);
    private static readonly Regex Resign = new(@"\b(White|Black|Weiß|Schwarz)\s+(resigns|resigned|resign|gave up|gab auf)\b", RegexOptions.IgnoreCase | RegexOptions.Compiled);

    // ------------------------------------------------------------------ Partien finden

    /// <summary>Alle Partien des Textes in Lesereihenfolge. <paramref name="diagramFens"/>: FEN je Diagramm-Id — nur damit
    /// werden Fragmente ab Zug N erkannt (1.112.0), die an der Stellung des Diagramms davor beginnen.</summary>
    public static List<DetectedGame> Games(IReadOnlyList<GameTextItem> items, IReadOnlyDictionary<int, string>? diagramFens = null)
    {
        var tokens = Tokenize(items);
        // Erst die Figurenzeichen des Buchs bestimmen (1.111.0): ein Durchgang, in dem jedes Figurenzeichen probeweise
        // für K/Q/R/B/N steht — geht genau eine Figur, zählt das als Stimme. Danach der eigentliche Durchgang.
        // Zwei Runden: in der zweiten gelten die Zeichen der ersten schon, die Partien laufen weiter und bringen Stimmen für
        // Figuren, deren Züge selten eindeutig sind (Turm neben Dame).
        // Figurenzeichen, die im Buch oft vorkommen: deren Figur (Vorbelegung) ist „vergeben“ — ein unbekanntes Zeichen,
        // dessen Zug mehrdeutig ist („Cf3“: Springer oder Dame?), ist dann eher die freie Figur.
        var present = tokens.Where(t => t.Kind == Kind.San).Select(t => Notation.Symbol(t.Value)).Where(x => x.Length > 0)
            .GroupBy(x => x).Where(g => g.Count() >= 3).Select(g => g.Key).ToHashSet();
        var vote = Notation.Vote(null, present);
        for (var round = 0; ; round++)
        {
            Scan(items, tokens, vote, diagramFens);
            var decided = vote.Decide();
            // Der eigentliche Durchgang immer mit fester Notation (die Abstimmung spielt auch „passende“ andere Figuren).
            if (decided.Same(vote) || round + 1 >= VoteRounds) return Scan(items, tokens, decided, diagramFens);
            vote = Notation.Vote(decided, present);
        }
    }

    /// <summary>Ein Durchgang über den Text mit fester Notation (bzw. als Abstimmung).</summary>
    private static List<DetectedGame> Scan(IReadOnlyList<GameTextItem> items, List<Tok> tokens, Notation n, IReadOnlyDictionary<int, string>? fens)
    {
        var games = new List<DetectedGame>();
        var i = 0;
        while (i < tokens.Count)
        {
            if (!IsGameStart(tokens, i, n))
            {
                // Fragment ab Zug N (1.112.0): nur, wenn ALLE Züge der Hauptlinie ab dem Diagramm gehen — sonst weiter beim
                // nächsten Zeichen (ein späteres Diagramm kann ein eigenes Fragment beginnen).
                if (fens != null && FragmentStart(tokens, i, fens, n) is { } frag)
                {
                    var fh = FindHeader(items, tokens[i], ownLine: false);
                    var (fg, fnext, ok) = Follow(items, tokens, i, n, fh != null, frag, fens);
                    if (ok && fg.Sans.Count >= MinFragmentPlies)
                    {
                        if (fh != null) (fg.White, fg.Black, fg.Event, fg.Date) = fh.Value;
                        fg.Line = fh == null;
                        if (fg.Line) fg.Result = null;
                        fg.Markers[frag.DiagramId] = 0;
                        games.Add(fg);
                        i = Math.Max(fnext, i + 1);
                        continue;
                    }
                }
                i++;
                continue;
            }
            var header = FindHeader(items, tokens[i]);
            var (game, next, _) = Follow(items, tokens, i, n, header != null, null, fens);
            if (header != null) (game.White, game.Black, game.Event, game.Date) = header.Value;
            else if (game.Result != null && FindTrailer(items, tokens, next) is { } trailer)
                (game.White, game.Black, game.Event, game.Date) = trailer;
            // Ohne Kopf eine glatte Zugfolge bis zum Ergebnis = Partie. Sonst (Theorieteil: Hauptvariante samt Nebenlinien,
            // evtl. mit dem Ergebnis einer zitierten Partie, „… 20.b5 1–0 M.Saunders-J.Foy“) nur eine „Linie“, die allein
            // ein Diagramm mit genau ihrer Stellung bekommt (1.111.0).
            if (game.Sans.Count >= MinPlies)
            {
                game.Line = header == null && !(game.Result != null && game.Notes == 0);
                if (game.Line) (game.White, game.Black, game.Event, game.Date, game.Result) = (null, null, null, null, null);
                games.Add(game);
            }
            i = Math.Max(next, i + 1);
        }
        return games;
    }

    /// <summary>„1.“ (weiß, ohne Punkte) am Zeilenanfang oder direkt nach einer Zeile Kopf, gefolgt von einem Zug, der aus der
    /// Grundstellung geht.</summary>
    private static bool IsGameStart(List<Tok> t, int i, Notation n)
    {
        if (t[i].Kind != Kind.Num || t[i].Value != "1" || !t[i].LineStart) return false;
        if (i + 1 >= t.Count || t[i + 1].Kind != Kind.San || t[i + 1].Ann == Short) return false;
        return n.Play(new ChessBoard(), t[i + 1].Value, vote: false) != null;
    }

    /// <summary>Beginn eines Fragments ab Zug N (1.112.0): Diagramm, Stellung, Zugnummer und Seite am Zug.</summary>
    private sealed record Fragment(int DiagramId, string Fen, int Num, bool Black);

    /// <summary>
    /// „43.Kf2“ bzw. „43…Kf2“ (N &gt; 1) am Zeilenanfang (mitten im Satz nur mit passender Zugnummer in der FEN) kurz hinter einem Diagramm, ohne Zug dazwischen: das Fragment beginnt an dessen Stellung.
    /// Wer am Zug ist, sagt die Notation; Zugnummer und Seite der Diagramm-FEN müssen dazu passen, wenn sie eine Nummer trägt.
    /// Geht der erste Zug in der Stellung UND in der gedrehten (Diagramm aus Sicht von Schwarz), ist es unklar → kein Fragment.
    /// </summary>
    private static Fragment? FragmentStart(List<Tok> t, int i, IReadOnlyDictionary<int, string> fens, Notation n)
    {
        var k = t[i];
        if (k.Kind != Kind.Num || !int.TryParse(k.Value, out var num) || num < 2) return null;
        var j = i + 1;
        var black = false;
        if (j < t.Count && t[j].Kind == Kind.Dots) { black = true; j++; }
        if (j >= t.Count || t[j].Kind != Kind.San || t[j].Ann == Short) return null;
        // Hinter einer Marke („A) 32...b5?“) eine Variante — keine Partiefortsetzung.
        if (i > 0 && t[i - 1].Kind == Kind.Label && t[i - 1].Item == k.Item) return null;
        var diagram = -1;
        var depth = 0;
        for (var b = i - 1; b >= 0 && k.Item - t[b].Item <= MaxFragmentLeadItems; b--)
        {
            if (t[b].Kind == Kind.Diagram) { diagram = int.Parse(t[b].Value); break; }
            // Dazwischen schon Züge: die Stellung ist eine andere. Wörter, die nur wie OCR-Züge oder Kurzschreibweisen aussehen
            // („has“, „be“), zählen nicht.
            if (t[b].Kind == Kind.Result || t[b].Kind == Kind.San && t[b].Ann is not ("ocr" or Short)) return null;
            if (t[b].Kind == Kind.Open) depth++;
            else if (t[b].Kind == Kind.Close) depth--;
        }
        if (diagram < 0 || !fens.TryGetValue(diagram, out var fen)) return null;
        var parts = (fen ?? "").Trim().Split(' ');
        var fm = parts.Length >= 6 && int.TryParse(parts[5], out var f) ? f : 0;
        if (fm > 1 && (fm != num || FenFields.WhiteToMove(fen!) == black)) return null;
        // Mitten im Satz (1.140.0, #846 „… finds an interesting idea: 17.Qc1! The point is …“) nur, wenn die Diagramm-FEN
        // selbst genau diese Zugnummer und Seite trägt, die Zahl nicht in einer Klammer steht und hinter ihr bis zum nächsten
        // Diagramm kein Absatz mit derselben Nummer beginnt (der wäre die Partiefortsetzung, die Prosa davor eine Variante).
        // Ohne Nummer in der FEN („Now 5 Rxh3? g2 … is winning for Black“) bleibt es eine Anmerkung.
        if (!k.LineStart)
        {
            if (fm <= 1 || depth > 0) return null;
            for (var a = j + 1; a < t.Count && t[a].Kind != Kind.Diagram && t[a].Item - k.Item <= MaxFragmentLeadItems; a++)
                if (t[a].Kind == Kind.Num && t[a].LineStart && t[a].Value == k.Value
                    && (a + 1 < t.Count && t[a + 1].Kind == Kind.Dots) == black) return null;
        }
        var expanded = Expand(Placement(fen!));
        if (expanded == null) return null;
        Fragment? hit = null;
        foreach (var e in new[] { expanded, Flip(expanded) }.Distinct())
        {
            var start = StartFen(e, black, num);
            if (start == null || TryLoad(start) is not { } board || n.Play(board, t[j].Value, vote: false) == null) continue;
            if (hit != null) return null;
            hit = new Fragment(diagram, start, num, black);
        }
        return hit;
    }

    /// <summary>FEN aus 64 Feldern: Seite laut Notation, Rochaderechte nur, wo König und Turm noch stehen, kein En passant.</summary>
    private static string? StartFen(string expanded, bool black, int num)
    {
        var sb = new StringBuilder();
        for (var r = 0; r < 8; r++)
        {
            if (r > 0) sb.Append('/');
            var empty = 0;
            for (var f = 0; f < 8; f++)
            {
                var c = expanded[r * 8 + f];
                if (c == '.') { empty++; continue; }
                if (empty > 0) { sb.Append(empty); empty = 0; }
                sb.Append(c);
            }
            if (empty > 0) sb.Append(empty);
        }
        char At(string sq) => expanded[(8 - (sq[1] - '0')) * 8 + (sq[0] - 'a')];
        var castle = (At("e1") == 'K' && At("h1") == 'R' ? "K" : "") + (At("e1") == 'K' && At("a1") == 'R' ? "Q" : "")
            + (At("e8") == 'k' && At("h8") == 'r' ? "k" : "") + (At("e8") == 'k' && At("a8") == 'r' ? "q" : "");
        if (expanded.Count(c => c == 'K') != 1 || expanded.Count(c => c == 'k') != 1) return null;
        return $"{sb} {(black ? 'b' : 'w')} {(castle.Length == 0 ? "-" : castle)} - 0 {num}";
    }

    private static ChessBoard? TryLoad(string fen)
    {
        try { return ChessBoard.LoadFromFen(fen); } catch { return null; }
    }

    /// <summary>Hauptlinie ab <paramref name="start"/> verfolgen. <paramref name="frag"/>: Fragment ab Zug N — dann zählt
    /// jeder unspielbare Zug der Hauptlinie als Fehler (<c>Ok = false</c>, das Fragment wird verworfen), und ein Diagramm mit
    /// fremder Stellung, hinter dem eine fremde Zugnummer kommt, beendet es (der Lauf sucht direkt hinter dem letzten
    /// Partiezug weiter — dort kann das nächste Fragment oder eine neue Partie beginnen).</summary>
    private static (DetectedGame Game, int Next, bool Ok) Follow(IReadOnlyList<GameTextItem> items, List<Tok> t, int start, Notation n, bool headed,
        Fragment? frag, IReadOnlyDictionary<int, string>? fens)
    {
        var g = new DetectedGame { StartPage = t[start].Page, EndPage = t[start].Page, StartFen = frag?.Fen };
        var board = frag != null ? ChessBoard.LoadFromFen(frag.Fen) : new ChessBoard();
        g.Placements.Add(Placement(board));
        var expNum = frag?.Num ?? 1; var expBlack = frag?.Black ?? false;
        var foreignDiagram = -1;   // Fragment: Token eines Diagramms seit dem letzten Partiezug, das NICHT die Stellung zeigt
        var lastMainTok = start;   // Fragment: hier (danach) sucht der Lauf weiter, wenn es endet — nichts dazwischen geht verloren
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
                    if (frag != null && foreignDiagram < 0 && (fens == null || !fens.TryGetValue(int.Parse(k.Value), out var df) || !SamePosition(df, g.Placements[^1])))
                        foreignDiagram = i;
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
                    if (g.Sans.Count > 0 && main && prose <= 1) { g.Result = NormalizeResult(k.Value); return (g, i + 1, true); }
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
                        return (g, i + 1, true);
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
                    if (j >= t.Count || t[j].Kind != Kind.San)
                    {
                        // Fragment: die erwartete Nummer (Zeilenanfang oder direkt hinter dem letzten Zug), dahinter ein unlesbarer Zug („7.к d3“) — was danach mit
                        // derselben Nummer kommt, ist eine Variante („7.e5 This runs into …“). Hier endet das Fragment.
                        if (frag != null && main && (k.LineStart || prose == 0) && j < t.Count && t[j].Kind == Kind.Word && t[j].Item == k.Item
                            && int.Parse(k.Value) == expNum && black == expBlack && g.Sans.Count > 0)
                            return (g, i, true);
                        continue;   // Seitenzahl o. Ä.
                    }
                    var num = int.Parse(k.Value);
                    // Eine neue Partie (Kopf darüber) beendet diese; eine Linie ohne Kopf und ein Fragment ab Zug N enden an jedem
                    // neuen „1.“ am Zeilenanfang.
                    if (i > start && num == 1 && !black && k.LineStart && (!headed || frag != null || FindHeader(items, k) != null) && n.Play(new ChessBoard(), t[j].Value, vote: false) != null)
                        return (g, i, true);
                    var expected = num == expNum && black == expBlack;
                    // Fragment: fremdes Diagramm, dann eine fremde Zugnummer — das nächste Fragment beginnt am Diagramm.
                    if (!expected && foreignDiagram >= 0)
                    {
                        foreach (var d in g.Markers.Where(m => m.Value == g.Sans.Count).Select(m => m.Key).ToList())
                            if (fens == null || !fens.TryGetValue(d, out var mf) || !SamePosition(mf, g.Placements[^1])) g.Markers.Remove(d);
                        return (g, lastMainTok + 1, true);
                    }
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
                    // Kurzschreibweise „cd“ (Bauer c schlägt auf d) nur zwischen Zügen — vor einem Wort ist es Text („de“, „be“).
                    if (k.Ann == Short && (i + 1 >= t.Count || (t[i + 1].Kind == Kind.Word && t[i + 1].Item == k.Item))) { prose++; continue; }
                    if (!main) continue;
                    // Ein Zug mitten in Prosa („… for him to play c3 for quite a while“) ist Text, kein Partiezug — weiter geht
                    // es erst mit der nächsten passenden Zugnummer.
                    if (prose > 0) { main = false; continue; }
                    var san = n.Play(board, k.Value, vote: true);
                    // Fragment: nur, wenn alle Züge gehen — ein unspielbarer Zug heißt meist „falsche Stellung“.
                    if (san == null && frag != null) return (g, i, false);
                    if (san == null) { main = false; continue; }
                    g.Sans.Add(san);
                    g.Placements.Add(Placement(board));
                    g.EndPage = k.Page;
                    lastMainItem = k.Item;
                    lastMainTok = i;
                    foreignDiagram = -1;
                    prose = 0;
                    if (expBlack) expNum++;
                    expBlack = !expBlack;
                    continue;
                }
            }
        }
        return (g, frag != null ? Math.Min(i, lastMainTok + 1) : i, true);
    }

    /// <summary>Zeigt die Diagramm-FEN genau diese Figurenstellung (auch um 180° gedreht)?</summary>
    private static bool SamePosition(string fen, string placement)
    {
        var a = Expand(Placement(fen));
        var b = Expand(placement);
        return a != null && b != null && (a == b || Flip(a) == b);
    }

    // ------------------------------------------------------------------ Kopf

    private static readonly Regex Spaced = new(@"^(?<w>.+?)\s+(?:[-–—]|vs\.?|v\.)\s+(?<b>.+)$", RegexOptions.Compiled);
    private static readonly Regex Tight = new(@"^(?<w>[\p{Lu}][\p{L}.'’ ]*?[\p{Ll}.])[-–—](?<b>[\p{Lu}].+)$", RegexOptions.Compiled);
    private static readonly Regex Rated = new(@"^(?<w>[\p{Lu}][\p{L}.'’ \-]+?)\s*\(\d{3,4}\)\s*[-–—]?\s*(?<b>[\p{Lu}][\p{L}.'’\-]+(?:\s[\p{Lu}][\p{L}.'’\-]+)?)\s*\(\d{3,4}\)(?<rest>.*)$", RegexOptions.Compiled);
    /// <summary>„Manuel Bosboom 2384“ / „Barry Brink 2323“: Name und Wertung je Zeile (New in Chess, 1.111.0).</summary>
    private static readonly Regex PlainPlayer = new(@"^\s*(?<n>\p{Lu}[\p{L}'’\-.]*(?:\s\p{Lu}[\p{L}'’\-.]*){1,3})\s*(?:[12]\d{3})?\s*$", RegexOptions.Compiled);
    private static readonly Regex RatedPlayer = new(@"^\s*(?<n>[\p{Lu}][\p{L}'’\-.]*(?:\s[\p{L}'’\-.]+){0,3})\s+(?<r>[12]\d{3})\s*$", RegexOptions.Compiled);
    /// <summary>„white Max Euwe, black Miguel Najdorf“, „Weiß: Tal – Schwarz: Botwinnik“.</summary>
    private static readonly Regex Labelled = new(@"^\s*(?:white|weiß|weiss)\s*:?\s*(?<w>[^,;–—]+?)\s*[,;–—]\s*(?:black|schwarz)\s*:?\s*(?<b>[^,;]+?)\s*(?:[,;](?<rest>.*))?$", RegexOptions.Compiled | RegexOptions.IgnoreCase);
    private static readonly Regex CbPlayer = new(@"^\s*(?<n>[\p{Lu}][\p{L}'’\-. ]*,\s?[\p{L}'’\-. ]*[\p{L}.])\s*(?:\d{4})?\s*$", RegexOptions.Compiled);
    /// <summary>„Nachname,Vorname“: kurz, höchstens vier Wörter, Nachname groß.</summary>
    private static bool CbName(string n) => n.Length <= 40 && n.Split([' ', ','], StringSplitOptions.RemoveEmptyEntries).Length <= 4
        && !n.Split([' ', ','], StringSplitOptions.RemoveEmptyEntries).Any(w => CommonWords.Contains(w.Trim('.')));

    private static readonly HashSet<string> Particles = new(StringComparer.OrdinalIgnoreCase) { "von", "van", "de", "der", "den", "da", "di", "du", "la", "le", "ter", "zu" };

    /// <summary>Der Kopf vor einem Partiebeginn: bis zu 12 Textstücke zurück (und der Text vor „1.“ in derselben Zeile), bis
    /// zu Zügen oder einem Ergebnis der vorigen Partie.</summary>
    private static (string? White, string? Black, string? Event, string? Date)? FindHeader(IReadOnlyList<GameTextItem> items, Tok one, bool ownLine = true)
    {
        var lines = new List<string>();
        var own = items[one.Item].Text ?? "";
        var at = own.IndexOf("1", StringComparison.Ordinal);
        if (ownLine && at > 0) lines.Add(own[..at]);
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
        // „Manuel Bosboom 2384“ über „Barry Brink 2323“ (Weiß oben), das Turnier darunter.
        for (var k = 0; k + 1 < lines.Count; k++)
        {
            var bm = RatedPlayer.Match(lines[k]);
            var wm = RatedPlayer.Match(lines[k + 1]);
            if (!bm.Success || !wm.Success || !Plausible(wm.Groups["n"].Value, bm.Groups["n"].Value)) continue;
            var ev = k > 0 && lines[k - 1].Length <= 80 && MoveCount(lines[k - 1]) == 0 && !RatedPlayer.IsMatch(lines[k - 1]) ? lines[k - 1].Trim() : null;
            var date = ev != null && Year.Match(ev) is { Success: true } y ? y.Value : null;
            return (Trim(wm.Groups["n"].Value), Trim(bm.Groups["n"].Value), string.IsNullOrWhiteSpace(ev) ? null : Clip(ev, 200), date);
        }
        // Dasselbe ohne Elo, aber nur direkt über einer Turnierzeile mit Jahr („Stephan Loos“ / „Hans-Jürgen Bade“ /
        // „Porz 1992 (6)“) — sonst läse „Names“ den Bindestrich in „Hans-Jürgen“ als „Weiß – Schwarz“.
        if (lines.Count >= 3 && lines[0].Length <= 80 && Year.IsMatch(lines[0]) && MoveCount(lines[0]) == 0
            && PlainPlayer.Match(lines[1]) is { Success: true } pb && PlainPlayer.Match(lines[2]) is { Success: true } pw
            && Plausible(pw.Groups["n"].Value, pb.Groups["n"].Value)
            && !EventWords.Overlaps(pw.Groups["n"].Value.Split(' ')) && !EventWords.Overlaps(pb.Groups["n"].Value.Split(' ')))
            return (Trim(pw.Groups["n"].Value), Trim(pb.Groups["n"].Value), Clip(lines[0].Trim(), 200), Year.Match(lines[0]).Value);
        foreach (var line in lines.Take(4))
        {
            var lm = Labelled.Match(line);
            if (!lm.Success || !Plausible(lm.Groups["w"].Value, lm.Groups["b"].Value)) continue;
            var ev = lm.Groups["rest"].Value.Trim(' ', ',', ';', '.');
            if (ev.Length == 0 && lines.IndexOf(line) is var li && li > 0 && lines[li - 1].Length <= 80 && MoveCount(lines[li - 1]) == 0) ev = lines[li - 1].Trim();
            var date = Year.Match(ev) is { Success: true } y ? y.Value : null;
            return (Trim(lm.Groups["w"].Value), Trim(lm.Groups["b"].Value), ev.Length == 0 ? null : Clip(ev, 200), date);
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
        s = Regex.Replace(s, @"\[[^\]]*\]", " ");   // „[ Argentina ]“
        s = Regex.Replace(s, @"^\s*(?:Game|Partie|Spiel)\s+(?:\d+|[A-Z][a-z]+)\s*[:.\-–]?\s*", "", RegexOptions.IgnoreCase);
        s = Regex.Replace(s, @"^\s*\d{1,3}\s*[.:)]?\s+(?=\p{Lu})", "");   // Partienummer „5 Fischer - Rossetto“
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
            // „Fischer – Mac Hack“, „Tal – Van der Wiel“: ohne Ort/Jahr dahinter ist der ganze Rest der Name (höchstens drei
            // großgeschriebene Wörter, kein Turnierwort).
            if (words.Length is >= 2 and <= 3 && !rest.Any(char.IsDigit)
                && words.All(x => char.IsUpper(x[0]) || Particles.Contains(x)) && !words.Any(x => EventWords.Contains(x.Trim('.')) || CommonWords.Contains(x.Trim('.'))))
                take = words.Length;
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
            if (!char.IsUpper(words[0][0]) && !(words.Length > 1 && Particles.Contains(words[0]))) return false;   // „van der Wiel“
            // Jedes Wort groß (oder Namenspartikel) und kein häufiges Satzwort.
            return words.All(x => char.IsUpper(x[0]) || Particles.Contains(x)) && !words.Any(x => CommonWords.Contains(x.Trim('.', ',')));
        }
        // „Baden-Baden“, „Khanty-Mansiysk“, „Нью-Йорк“: Orte mit Bindestrich sind keine Paarung.
        return Name(w) && Name(b) && !string.Equals(w.Trim(), b.Trim(), StringComparison.OrdinalIgnoreCase)
            && !HyphenPlaces.Contains($"{w.Trim()}-{b.Trim()}");
    }

    /// <summary>Wörter, mit denen hinter den Spielern das Turnier beginnt.</summary>
    private static readonly HashSet<string> HyphenPlaces = new(StringComparer.OrdinalIgnoreCase)
    {
        "Khanty-Mansiysk", "Ханты-Мансийск", "Нью-Йорк", "New-York", "Tel-Aviv", "Тель-Авив", "Alma-Ata", "Алма-Ата",
        "Herceg-Novi", "Херцег-Нови", "Saint-Louis", "Saint-Petersburg", "Sankt-Peterburg", "Санкт-Петербург", "Los-Angeles",
        "Лос-Анджелес", "Ust-Kamenogorsk", "Усть-Каменогорск", "Bad-Wiessee", "Saint-John", "Saint-Vincent", "Port-Erin",
        "Mar-del-Plata", "Rio-de-Janeiro", "Wijk-aan-Zee", "Biel-Bienne", "Garmisch-Partenkirchen", "Sant-Feliu",
        "Монте-Карло", "Monte-Carlo", "Буэнос-Айрес", "Buenos-Aires", "Пальма-де-Майорка", "Palma-de-Mallorca",
    };

    private static readonly HashSet<string> EventWords = new(StringComparer.OrdinalIgnoreCase)
    {
        "Olympiad", "Olympiade", "Ch", "Chp", "Championship", "Meisterschaft", "Open", "Memorial", "Match", "Wettkampf", "Corr", "Fernschach",
        "Simul", "Simultan", "Blitz", "Rapid", "Cup", "Wch", "Tournament", "Turnier", "Zonal", "Interzonal", "Candidates", "League", "Liga",
        "Bundesliga", "Team", "Online", "Internet", "Exhibition", "Club", "Masters",
    };

    private static readonly HashSet<string> OpeningNames =new(StringComparer.OrdinalIgnoreCase)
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
        TokenRx.Matches(s).Count(m => m.Groups["san"].Success && m.Value.Length >= 2 && !Regex.IsMatch(m.Value, @"^[a-h][1-8]$")
            && "KQRBNSLTDO0abcdefgh".Contains(m.Value[0]) || m.Groups["num"].Success && m.Groups["dot"].Success);

    private static readonly Regex CyrillicMove = new(@"(?<![\p{L}\d])(?:Кр|[КФЛСKQRBN])?[a-hасеЬ]?[1-8]?[x:]?[a-hасеЬ][1-8]?(?![\p{L}\d])", RegexOptions.Compiled);

    /// <summary>Kyrillische Doppelgänger in Zügen („с4“, „Ьа“, „К:е4“ — russische Bücher, OCR) → lateinische Linien.</summary>
    private static string Latinize(string text)
    {
        if (!text.Any(c => c is 'а' or 'с' or 'е' or 'Ь')) return text;
        return CyrillicMove.Replace(text, m =>
        {
            if (!m.Value.Any(c => c is 'а' or 'с' or 'е' or 'Ь')) return m.Value;
            var v = m.Value.Replace('а', 'a').Replace('с', 'c').Replace('е', 'e').Replace('Ь', 'b');
            // Nur, was danach wie ein Zug aussieht: Zielfeld oder Kurzschreibweise zweier Nachbarlinien.
            var body = v.StartsWith("Кр") ? v[2..] : v.Length > 0 && char.IsUpper(v[0]) ? v[1..] : v;
            return Regex.IsMatch(body, "^[a-h]?[1-8]?[x:]?[a-h][1-8]$") || Regex.IsMatch(v, "^[a-h][x:]?[a-h]$") && Math.Abs(v[0] - v[^1]) == 1 ? v : m.Value;
        });
    }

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
        void Markers(bool fragments)
        {
            for (var gi = 0; gi < games.Count; gi++)
            {
                var g = games[gi];
                if ((g.StartFen != null) != fragments) continue;
                foreach (var (id, at) in g.Markers)
                {
                    if (!byId.TryGetValue(id, out var d) || done.Contains(id)) continue;
                    // Eine Linie ohne Kopf nur bei genau der Diagrammstellung.
                    if (Match(g, d.Fen, at) is { } hit && (!g.Line && g.StartFen == null || hit.Squares == 0)) { result.Add(new GameTextLink(id, gi, hit.Ply, hit.Squares)); done.Add(id); }
                }
            }
        }
        Markers(fragments: false);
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
                if (g.Line || g.StartFen != null || d.Page < g.StartPage - 1 || d.Page > g.EndPage + 1) continue;
                for (var p = MinNearbyPly; p < g.Placements.Count; p++)
                {
                    var e = Expand(g.Placements[p])!;
                    if (e == target || e == flipped) { hits.Add((gi, p)); break; }
                }
            }
            if (hits.Count == 1) { result.Add(new GameTextLink(d.Id, hits[0].Game, hits[0].Ply, 0)); done.Add(d.Id); }
        }
        // Fragmente ab Zug N zuletzt (1.140.0): steht dieselbe Stellung genau in einer ganzen Partie der Nachbarseite, bekommt
        // das Diagramm die ganze Partie, nicht den Ausschnitt.
        Markers(fragments: true);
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
            var text = Latinize(EbookSolutionFinder.Normalize(item.Text));
            var first = true;
            foreach (Match m in TokenRx.Matches(text))
            {
                Tok? tok =
                    m.Groups["res"].Success ? new Tok(Kind.Result, m.Value, it, item.Page, first) :
                    m.Groups["open"].Success ? new Tok(Kind.Open, m.Value, it, item.Page, first) :
                    m.Groups["close"].Success ? new Tok(Kind.Close, m.Value, it, item.Page, first) :
                    m.Groups["label"].Success ? new Tok(Kind.Label, m.Value, it, item.Page, first) :
                    m.Groups["san"].Success ? new Tok(Kind.San, m.Groups["san"].Value, it, item.Page, first, m.Groups["ann"].Value) :
                    m.Groups["short"].Success ? new Tok(Kind.San, m.Groups["short"].Value, it, item.Page, first, Short) :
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


    /// <summary>Abstimmungsrunden über die Figurenzeichen eines Buchs (<see cref="Notation"/>).</summary>
    private const int VoteRounds = 3;

    /// <summary>Kennzeichen einer Bauern-Kurzschreibweise („cd“, „ef“) im Token.</summary>
    private const string Short = "short";

    /// <summary>Figurenzeichen am Zuganfang: ein Großbuchstabe (lateinisch/kyrillisch, außer O = Rochade), „Кр“/„Kp“ (russisch König)
    /// oder ein Platzhalter für eine Figurine als Bild im EPUB (<see cref="FigurineImageBase"/>).</summary>
    private const string PieceSym = @"(?:Кр|Kp|[A-NP-ZА-ЯЁ\uE100-\uE1FF])";

    /// <summary>Erster Platzhalter für Figurinen-Bilder im EPUB-Text (<see cref="EbookGameStreams"/>): je Bilddatei ein Zeichen ab hier.</summary>
    public const char FigurineImageBase = '\uE100';

    private static readonly Regex MoveBody = new(@"^(?<ff>[a-h])?(?<fr>[1-8])?[x:×]?(?<to>[a-h][1-8])(?:=?(?<pr>.))?$", RegexOptions.Compiled);

    /// <summary>Figurenzeichen → K Q R B N. Vorbelegt mit Englisch, Deutsch (S L T D) und Russisch (Кр Ф Л С К); was ein Buch sonst
    /// benutzt (Französisch R/D/T/F/C, Spanisch/Italienisch R/D/T/A/C, Niederländisch K/D/T/L/P, Figurinen-Schriften mit
    /// Buchstaben wie W/J/A, Figurinen als Bild), entscheidet eine Abstimmung über die Zugregeln (<see cref="Decide"/>).</summary>
    private sealed class Notation
    {
        private static readonly Dictionary<string, char> Defaults = new()
        {
            ["K"] = 'K', ["Q"] = 'Q', ["R"] = 'R', ["B"] = 'B', ["N"] = 'N', ["S"] = 'N', ["L"] = 'B', ["T"] = 'R', ["D"] = 'Q',
            ["Кр"] = 'K', ["Kp"] = 'K', ["Ф"] = 'Q', ["Л"] = 'R', ["С"] = 'B', ["К"] = 'N',
        };

        /// <summary>Mindestens so viele eindeutige Stimmen, und dieser Anteil, damit ein Zeichen eine Figur bekommt.</summary>
        private const int MinVotes = 3;
        private const double MinShare = 0.8;

        private readonly Dictionary<string, char> _pieces;
        private readonly Dictionary<string, Dictionary<char, int>>? _votes;
        private readonly HashSet<string> _present;

        private Notation(Dictionary<string, char> pieces, bool vote, HashSet<string>? present = null)
        {
            _pieces = pieces;
            _votes = vote ? new() : null;
            _present = present ?? [];
        }

        /// <summary>Abstimmung mit dieser Vorbelegung (<c>null</c> = Englisch + Deutsch + Russisch): jede Figur probeweise.
        /// <paramref name="present"/>: die im Buch oft benutzten Figurenzeichen.</summary>
        public static Notation Vote(Notation? start, HashSet<string> present) =>
            new(new Dictionary<string, char>(start?._pieces ?? Defaults), vote: true, present);

        /// <summary>Figurenzeichen am Anfang eines Zugs („Кр“, „N“, Platzhalter) oder „“ (Bauer, Rochade).</summary>
        public static string Symbol(string raw) =>
            Regex.IsMatch(raw, "^[O0][-–]") ? "" : raw.StartsWith("Кр") || raw.StartsWith("Kp") ? raw[..2] : raw.Length > 0 && !char.IsLower(raw[0]) ? raw[..1] : "";

        /// <summary>Ergebnis der Abstimmung: Zeichen mit klarer Mehrheit bekommen ihre Figur, sonst gilt die Vorbelegung.</summary>
        /// <summary>Figur dieses Zeichens: Vorbelegung bzw. bisher führende Stimme.</summary>
        private char? Leader(string sym) =>
            _pieces.TryGetValue(sym, out var known) ? known
            : _votes != null && _votes.TryGetValue(sym, out var v) && v.Count > 0 ? v.MaxBy(x => x.Value).Key : null;

        /// <summary>Hat die Abstimmung gegenüber der Vorbelegung etwas geändert?</summary>
        public bool Same(Notation other) => _pieces.Count == other._pieces.Count && _pieces.All(kv => other._pieces.TryGetValue(kv.Key, out var v) && v == kv.Value);

        public Notation Decide()
        {
            var map = new Dictionary<string, char>(_pieces);
            foreach (var (sym, v) in _votes ?? [])
            {
                var total = v.Values.Sum();
                var (piece, count) = v.MaxBy(x => x.Value);
                if (count >= MinVotes && count >= MinShare * total) map[sym] = piece;
            }
            return new Notation(map, vote: false);
        }

        /// <summary>Zug spielen; zurück kommt die SAN (wie gespeichert) oder <c>null</c>. <paramref name="vote"/>: in der Abstimmung
        /// darf das Figurenzeichen jede Figur sein.</summary>
        public string? Play(ChessBoard board, string raw, bool vote)
        {
            if (string.IsNullOrEmpty(raw)) return null;
            var s = raw.Replace('–', '-').Replace(':', 'x').Replace('×', 'x');
            if (Regex.IsMatch(s, "^[O0]-[O0](-[O0])?$")) return Exec(board, s.Replace('0', 'O'));
            var sym = Symbol(s);
            var body = s[sym.Length..];
            if (Regex.IsMatch(body, "^[a-h]x?[a-h]$")) return sym.Length == 0 ? ShortCapture(board, body) : null;
            if (sym.Length == 0) return Exec(board, Promotion(body)) ?? (Disambiguated(body) ? Unique(board, 'P', body) : null);
            // Schneller Weg: das Zeichen ist bekannt und der Zug geht so — auch in der Abstimmung keine Stimme nötig (ein
            // französisches „R“ = König fällt dort auf, wo „R“ als Turm NICHT geht).
            // Er zählt in der Abstimmung als Stimme für die bisherige Figur: sonst kippten Folgefehler einer Zeile (falsch
            // geratene Figur, Textsprung) ein bekanntes Zeichen („N“ → Dame in einem englischen Buch).
            if (_pieces.TryGetValue(sym, out var known0) && Exec(board, known0 + Promotion(body)) is { } fast)
            {
                if (_votes != null && vote)
                {
                    if (!_votes.TryGetValue(sym, out var kv)) _votes[sym] = kv = new();
                    kv[known0] = kv.GetValueOrDefault(known0) + 1;
                }
                return fast;
            }
            if (_votes != null && vote)
            {
                // Abstimmung: welche Figur kann das sein? Eindeutig → Stimme; sonst die Vorbelegung, wenn sie geht.
                var legal = Legal(board);
                var fits = "KQRBN".Select(p => (p, m: Find(legal, p, body))).Where(x => x.m != null).ToList();
                if (fits.Count == 1)
                {
                    if (!_votes.TryGetValue(sym, out var v)) _votes[sym] = v = new();
                    v[fits[0].p] = v.GetValueOrDefault(fits[0].p) + 1;
                    return Exec(board, fits[0].m!.San!);
                }
                // Mehrdeutig („Nf3“ oder „Qf3“ nach 1.e4 c5): die Vorbelegung bzw. die bisher führende Stimme dieses Zeichens.
                // Sonst die einzige Figur, die kein anderes oft benutztes Zeichen schon trägt (Französisch „Cf3“: D = Dame → Springer).
                // Zählt als Stimme — sonst bekäme ein Zeichen, dessen Züge nie eindeutig sind, nie eine Figur.
                var claimed = _present.Where(p => p != sym).Select(Leader).OfType<char>().ToHashSet();
                var free = fits.Where(x => !claimed.Contains(x.p)).ToList();
                if (!_pieces.ContainsKey(sym) && free.Count == 1)
                {
                    if (!_votes.TryGetValue(sym, out var fv)) _votes[sym] = fv = new();
                    fv[free[0].p] = fv.GetValueOrDefault(free[0].p) + 1;
                    return Exec(board, free[0].m!.San!);
                }
                // Noch gar nichts bekannt (Spanisch „Cf3“ gleich im 2. Zug): vorläufig die häufigste Figur, OHNE Stimme — die
                // eindeutigen Züge danach entscheiden; der letzte Durchgang läuft ohnehin mit der festen Zuordnung.
                var guess = Leader(sym) ?? (_pieces.ContainsKey(sym) ? null : "NBRQK".Select(p => (char?)p).FirstOrDefault(p => fits.Any(x => x.p == p)));
                return guess != null && fits.FirstOrDefault(x => x.p == guess).m is { } g ? Exec(board, g.San!) : null;
            }
            if (!_pieces.TryGetValue(sym, out var piece)) return null;
            // Repariert fehlendes „x“ und überzählige Startfeld-Angaben; kostet nur bei einem Fehlschlag (= Zeilenende).
            return Unique(board, piece, body);
        }

        /// <summary>Angabe zum Startfeld („bd2“, „1e2“) — dann lohnt die Suche nach dem einen passenden Zug.</summary>
        private static bool Disambiguated(string body) => Regex.IsMatch(body, "^[a-h1-8][x:×]?[a-h][1-8]|^[a-h][1-8][x:×]?[a-h][1-8]");

        /// <summary>Umwandlung in englische Figur („e8D“, „e8=S“ → „e8=Q“/„e8=N“).</summary>
        private string Promotion(string body)
        {
            var m = Regex.Match(body, @"^(.*[a-h][18])=?(.)$");
            if (!m.Success || char.IsDigit(m.Groups[2].Value[0]) || m.Groups[2].Value[0] is '+' or '#') return body;
            return _pieces.TryGetValue(m.Groups[2].Value, out var p) && p != 'K' ? $"{m.Groups[1].Value}={p}" : body;
        }

        private static string? Exec(ChessBoard board, string san)
        {
            try { return board.Move(san) ? board.ExecutedMoves.LastOrDefault()?.San ?? san : null; } catch { return null; }
        }

        /// <summary>Der eine legale Zug dieser Figur (P = Bauer) auf das Zielfeld, passend zu den Angaben zum Startfeld —
        /// verzeiht überflüssige Angaben („Nbd2“ bei nur einem Springer) und fehlendes „x“.</summary>
        private string? Unique(ChessBoard board, char piece, string body) =>
            Find(Legal(board), piece, body) is { } mv ? Exec(board, mv.San!) : null;

        private static Move[] Legal(ChessBoard board)
        {
            try { return board.Moves(generateSan: true); } catch { return []; }
        }

        private Move? Find(Move[] legal, char piece, string body)
        {
            var m = MoveBody.Match(body);
            if (!m.Success) return null;
            var to = m.Groups["to"].Value;
            var ff = m.Groups["ff"].Success ? m.Groups["ff"].Value[0] : '\0';
            var fr = m.Groups["fr"].Success ? m.Groups["fr"].Value[0] : '\0';
            char? promo = m.Groups["pr"].Success && _pieces.TryGetValue(m.Groups["pr"].Value, out var pp) ? pp : null;
            Move? hit = null;
            foreach (var mv in legal)
            {
                if (char.ToUpperInvariant(mv.Piece.ToFenChar()) != piece || mv.NewPosition.ToString() != to) continue;
                var from = mv.OriginalPosition.ToString();
                if (ff != '\0' && from[0] != ff || fr != '\0' && from[1] != fr) continue;
                if (mv.IsPromotion && (promo ?? 'Q') != char.ToUpperInvariant(mv.Promotion?.ToFenChar() ?? 'Q')) continue;
                if (hit != null) return null;   // mehrdeutig
                hit = mv;
            }
            return hit;
        }

        /// <summary>„cd“: der eine Bauer der c-Linie, der auf der d-Linie schlägt.</summary>
        private static string? ShortCapture(ChessBoard board, string body)
        {
            var (a, b) = (body[0], body[^1]);
            if (Math.Abs(a - b) != 1) return null;
            Move? hit = null;
            foreach (var mv in Legal(board))
            {
                if (char.ToUpperInvariant(mv.Piece.ToFenChar()) != 'P' || mv.CapturedPiece == null && !mv.IsEnPassant) continue;
                if (mv.OriginalPosition.ToString()[0] != a || mv.NewPosition.ToString()[0] != b) continue;
                if (hit != null) return null;
                hit = mv;
            }
            return hit == null ? null : Exec(board, hit.San!);
        }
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
