using Chess;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.Data;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// EINE Quelle für „alle lesbaren Repertoire-Linien eines Users, geparst" — Zugriffsregeln,
/// Brett-Walk und User-Cache. Der Parser selbst liegt seit 0.499.6 in <see cref="PgnMoveTree"/>
/// (er stand hier und in <see cref="RepertoireAnalyzeService"/> als wörtliche Kopie).
///
/// Vorher lag das als privates Innenleben in <see cref="RepertoirePositionLookupService"/>. Mit der
/// Ähnlichkeitssuche (<see cref="RepertoireSimilarityService"/>) gäbe es sonst einen ZWEITEN Parser
/// und eine zweite Cache-Ebene über denselben Daten — mit der Garantie, dass die beiden bei der
/// nächsten Parser-Korrektur auseinanderlaufen (z. B. der <c>[FEN]</c>-Header, dessen Fehlen in
/// v0.340.0 still falsche Stellungen indiziert hat, oder die gameIndex-Zählung, an der Client und
/// Server hängen).
///
/// Cache: per User, 10 min absolut / 5 min sliding; invalidiert von <see cref="RepertoireService"/>
/// (über <see cref="RepertoirePositionLookupService.Invalidate"/>) bei Upload/Delete/Update/Share.
/// </summary>
public class RepertoireLineSource
{
    private readonly AppDbContext _db;
    private readonly IMemoryCache _cache;

    public RepertoireLineSource(AppDbContext db, IMemoryCache cache)
    {
        _db = db;
        _cache = cache;
    }

    // Sicherheits-Deckel: verhindert, dass ein pathologisch großes Repertoire den Index-Aufbau/-Speicher
    // sprengt. Bei realen Repertoire-Größen nie erreicht.
    private const int MaxGamesPerUser = 20000;
    /// <summary>Obergrenze der je Linie gemeldeten Stellungen (danach hört der Walk auf).</summary>
    public const int MaxPositionsPerLine = 400;

    private static string GamesCacheKey(int userId) => $"rep:posgames:{userId}";

    /// <summary>Geparste Linien eines Users verwerfen (nach PGN-Upload/-Delete/-Update/Freigabe).</summary>
    public void Invalidate(int userId)
    {
        CacheGenerations.Invalidated(_cache, userId);
        _cache.Remove(GamesCacheKey(userId));
    }

    /// <summary>
    /// Eine Fortsetzung AN einer Stellung: der Zug, mit dem das Repertoire dort tatsächlich
    /// weitergeht — der Hauptzug ODER der erste Zug einer an dieser Stelle abzweigenden Variante.
    ///
    /// Mitgeführt werden Ausgangs- und Zielfeld (0…63, a1 = 0, Index = Reihe*8 + Linie) plus die
    /// Umwandlungsfigur, NICHT nur die SAN-Zeichenkette: <c>Nbd2</c> und <c>Nd2</c> sind derselbe
    /// Zug, nur anders disambiguiert — ein Textvergleich verfehlt solche Paare still (dieselbe
    /// Fehlerklasse, die im August den Linien-Hash getroffen hat).
    /// </summary>
    public readonly record struct LineContinuation(
        string San, int From, int To, char? Promotion, SimPieceType Piece, bool IsMainline);

    /// <summary>Eine besuchte Stellung: FEN, Ply (<c>-1</c> = nur in einer Variante) und die dort
    /// im Repertoire gespielten Fortsetzungen (leer, wenn nicht angefordert).</summary>
    public readonly record struct PositionVisit(string Fen, int Ply, IReadOnlyList<LineContinuation> Continuations);

    private static readonly IReadOnlyList<LineContinuation> NoContinuations = Array.Empty<LineContinuation>();

    /// <summary>
    /// Zeitbudget EINER Anfrage über alle Linien (Baummodus, Ähnlichkeitssuche). Beide spielen je
    /// Anfrage alle lesbaren Linien nach — gecacht ist nur das Parsen; ohne Budget rechnete ein großer
    /// Bestand zweistellige Sekunden je Anfrage (Codereview 2026-09-29, N7-001). Ist es aufgebraucht,
    /// antwortet der Dienst mit dem bisherigen Stand und <c>truncated</c>.
    /// </summary>
    public sealed class ScanBudget
    {
        private readonly System.Diagnostics.Stopwatch _clock = System.Diagnostics.Stopwatch.StartNew();
        private readonly TimeSpan _limit;

        public ScanBudget(TimeSpan limit) => _limit = limit;

        /// <summary>Wurde die Arbeit am Budget abgebrochen?</summary>
        public bool Exhausted { get; private set; }

        /// <summary><c>true</c>, sobald das Budget aufgebraucht ist (und bleibt es dann).</summary>
        public bool Spent() => Exhausted || (Exhausted = _clock.Elapsed >= _limit);
    }

    /// <summary>Eine geparste Repertoire-Linie samt Herkunft — gemeinsame Basis von Stellungs-Index,
    /// Baummodus und Ähnlichkeitssuche, damit alle dieselben Linien/gameIndex-Zuordnungen sehen.
    /// <c>ChessableColor</c>/<c>IsInfo</c> = Merkmale für die Kapitelfarbe (<see cref="RepertoireChapterColors"/>),
    /// <c>Shortened</c> = Züge hinter <see cref="PgnMoveTree.MaxLinePlies"/> fehlen.</summary>
    public sealed record RepGame(
        int RepertoireId, string RepertoireName, string Kind, bool Shared,
        string Chapter, string LineName, int GameIndex, string? StartFen, List<PgnMove> Moves,
        char? ChessableColor = null, bool IsInfo = false, int FileIndex = 0, bool Shortened = false);

    private static MemoryCacheEntryOptions CacheOptions() => new()
    {
        AbsoluteExpirationRelativeToNow = TimeSpan.FromMinutes(10),
        SlidingExpiration = TimeSpan.FromMinutes(5),
    };

    /// <summary>Lädt + parst alle lesbaren Repertoires des Users (gecacht). Reihenfolge (Repertoire.Id,
    /// dann File.Id, die eigene Datei zuletzt) muss mit GetCombinedPgnAsync + parsePgnText übereinstimmen, damit gameIndex zwischen
    /// Server und Client dieselbe Linie meint (gameIndex ist pro Repertoire).</summary>
    public async Task<List<RepGame>> GetGamesAsync(int userId, CancellationToken ct)
    {
        var key = GamesCacheKey(userId);
        if (_cache.TryGetValue<List<RepGame>>(key, out var cached) && cached != null)
            return cached;

        var generation = CacheGenerations.Current(_cache, userId);
        var readable = RepertoireAccess.ReadableBy(_db, userId);
        var reps = await readable
            .OrderBy(r => r.Id)
            .Select(r => new
            {
                r.Id,
                r.Name,
                r.Kind,
                Owned = r.UserId == userId,
            })
            .ToListAsync(ct);
        // Eigene Abfrage: als Unterabfrage mit Bedingung auf das Repertoire wird daraus OUTER APPLY, das MariaDB nicht kennt.
        var pgns = (await _db.RepertoireFiles
                .Where(f => readable.Any(r => r.Id == f.RepertoireId)
                    && (!f.IsOwnLines || f.Repertoire.UserId == userId || !f.Repertoire.OwnLinesPrivate))
                .OrderBy(f => f.IsOwnLines).ThenBy(f => f.Id)
                .Select(f => new { f.RepertoireId, f.PgnContent })
                .ToListAsync(ct))
            .ToLookup(f => f.RepertoireId, f => f.PgnContent);

        var result = new List<RepGame>();
        int gamesSeen = 0;
        foreach (var rep in reps)
        {
            if (gamesSeen > MaxGamesPerUser) break;
            var games = ParseRepertoire(rep.Id, rep.Name, rep.Kind.ToString(), !rep.Owned, pgns[rep.Id],
                MaxGamesPerUser + 1 - gamesSeen);
            gamesSeen += games.Count;
            result.AddRange(games);
        }

        if (CacheGenerations.Current(_cache, userId) == generation) _cache.Set(key, result, CacheOptions());
        if (CacheGenerations.Current(_cache, userId) != generation) _cache.Remove(key);   // während des Ablegens verworfen
        return result;
    }

    /// <summary>
    /// Die Linien EINES Repertoires aus seinen Datei-Texten (Reihenfolge File.Id, die eigene zuletzt). Die EINE Stelle für die
    /// gameIndex-Zählung — der dauerhafte Stellungsindex (<see cref="RepertoirePositionIndexer"/>) und der
    /// User-Cache oben müssen dieselbe Linie unter demselben gameIndex sehen wie der Client-Parser.
    /// Höchstens <paramref name="maxGames"/> Linien.
    /// </summary>
    public static List<RepGame> ParseRepertoire(int repertoireId, string name, string kind, bool shared,
        IEnumerable<string> pgns, int maxGames = int.MaxValue)
    {
        var result = new List<RepGame>();
        int gameIndex = 0;
        int fileIndex = -1;
        foreach (var pgn in pgns)
        {
            fileIndex++;
            List<ParsedGame> games;
            try { games = ParseGames(RepertoirePgnCleanup.WithoutHidden(pgn)); }   // ausgeblendete Altlasten nie mitzählen
            catch { continue; } // kaputte Datei nicht alles kippen lassen
            foreach (var game in games)
            {
                if (result.Count >= maxGames) return result;
                result.Add(new RepGame(repertoireId, name, kind, shared,
                    game.Chapter, game.LineName, gameIndex, game.StartFen, game.Moves, game.ChessableColor, game.IsInfo, fileIndex, game.Shortened));
                gameIndex++;
            }
        }
        return result;
    }

    // ─── Brett-Walk ───────────────────────────────────────────────────────

    /// <summary>Brett in der Startstellung DIESER Linie. Chessable-Linien starten oft mitten in der
    /// Partie ([FEN]-Header); ohne das säuft der erste Zug ab und die Linie fehlt still (bzw. es
    /// landen FALSCHE Stellungen im Ergebnis). Ist die FEN unbrauchbar, wird die Linie übersprungen
    /// (<c>null</c>) statt aus der Grundstellung gespielt.</summary>
    public static ChessBoard? BoardFor(string? startFen)
    {
        if (string.IsNullOrWhiteSpace(startFen)) return new ChessBoard();
        try { return ChessBoard.LoadFromFen(startFen); }
        catch { return null; }
    }

    /// <summary>
    /// Spielt eine Zugliste (rekursiv über alle Varianten) durch und meldet jede erreichte Stellung
    /// an <paramref name="visit"/>: <c>(fen, ply)</c>, wobei <c>ply</c> auf der Hauptlinie die Anzahl
    /// Halbzüge ist und <c>-1</c>, wenn die Stellung nur in einer Variante vorkommt.
    /// Gibt <paramref name="visit"/> <c>false</c> zurück, werden keine weiteren Stellungen mehr
    /// gemeldet und auch keine Züge mehr gespielt — die schon gespielten nimmt jede Ebene zurück
    /// (<c>Cancel()</c>-Bilanz). Das Brett steht danach wieder auf der Ausgangsstellung.
    /// </summary>
    public static void WalkPositions(ChessBoard board, List<PgnMove> moves, int startPly, Func<string, int, bool> visit,
        ReplayBudget? budget = null)
        => WalkPositions(board, moves, startPly, v => visit(v.Fen, v.Ply), withContinuations: false, budget);

    /// <summary>
    /// Wie oben, meldet aber je Stellung zusätzlich die dort im Repertoire gespielten Fortsetzungen
    /// (<see cref="LineContinuation"/>) — Hauptzug plus die an dieser Stelle abzweigenden Varianten.
    /// <paramref name="withContinuations"/> steuert das bewusst: die Auflösung SAN → from/to kostet
    /// je Stellung einen Zuggenerator-Lauf und wird nur bezahlt, wenn die Anfrage einen Zug enthält.
    /// Ist <paramref name="budget"/> aufgebraucht, endet der Walk wie nach <c>false</c>.
    /// </summary>
    public static void WalkPositions(ChessBoard board, List<PgnMove> moves, int startPly,
        Func<PositionVisit, bool> visit, bool withContinuations, ReplayBudget? budget = null)
        => new Walker(visit, withContinuations, budget).Walk(board, moves, startPly, isMainline: true);

    /// <summary>
    /// Die Fortsetzungen an der Stellung, die das Brett GERADE zeigt: <c>moves[index]</c> (Hauptzug)
    /// plus der jeweils erste Zug der an dieser Stelle abzweigenden Varianten. Nicht auflösbare SANs
    /// (illegal, mehrdeutig, Chessable-Schreibweise <c>a8Q</c>) fallen still heraus — sie würden im
    /// Walk ohnehin die Linie beenden.
    /// </summary>
    public static IReadOnlyList<LineContinuation> ContinuationsAt(ChessBoard board, List<PgnMove> moves, int index)
    {
        if (index < 0 || index >= moves.Count) return NoContinuations;
        var list = new List<LineContinuation>(1 + moves[index].Variations.Count);
        AddContinuation(board, moves[index].San, isMainline: true, list);
        // Varianten hängen an dem Zug, VOR dem sie abzweigen — ihr erster Zug startet also in
        // genau dieser Stellung (dieselbe Zuordnung wie im Walk).
        foreach (var variation in moves[index].Variations)
            if (variation.Count > 0) AddContinuation(board, variation[0].San, isMainline: false, list);
        return list;
    }

    private static void AddContinuation(ChessBoard board, string san, bool isMainline, List<LineContinuation> into)
    {
        Move? parsed;
        try { parsed = board.TryParseFromSan(san, out var m) ? m : null; }
        catch { parsed = null; }
        if (parsed == null) return;
        var type = SimPieceTypeOf(parsed.Piece?.Type.AsChar);
        if (type == null) return;
        into.Add(new LineContinuation(
            San: san,
            From: SquareIndex(parsed.OriginalPosition),
            To: SquareIndex(parsed.NewPosition),
            Promotion: parsed.Promotion == null ? null : char.ToLowerInvariant(parsed.Promotion.Type.AsChar),
            Piece: type.Value,
            IsMainline: isMainline));
    }

    /// <summary>Feldindex wie in <see cref="PositionSimilarity"/>: Reihe*8 + Linie (a1 = 0, h8 = 63).</summary>
    private static int SquareIndex(Position p) => p.Y * 8 + p.X;

    private static SimPieceType? SimPieceTypeOf(char? fenChar) => char.ToLowerInvariant(fenChar ?? ' ') switch
    {
        'p' => SimPieceType.Pawn,
        'n' => SimPieceType.Knight,
        'b' => SimPieceType.Bishop,
        'r' => SimPieceType.Rook,
        'q' => SimPieceType.Queen,
        'k' => SimPieceType.King,
        _ => null,
    };

    private sealed class Walker
    {
        private readonly Func<PositionVisit, bool> _visit;
        private readonly bool _withContinuations;
        private readonly ReplayBudget? _budget;
        private bool _collecting = true;

        public Walker(Func<PositionVisit, bool> visit, bool withContinuations, ReplayBudget? budget)
        {
            _visit = visit;
            _withContinuations = withContinuations;
            _budget = budget;
        }

        public void Walk(ChessBoard board, List<PgnMove> moves, int startPly, bool isMainline)
        {
            int movesMade = 0;
            int ply = startPly;
            for (int i = 0; i < moves.Count; i++)
            {
                // Nichts mehr zu melden → auch nichts mehr spielen. Früher lief der Walk bis zum Ende
                // jeder Variante weiter und spielte eine riesige Linie nach dem Deckel komplett nach
                // (Codereview 2026-09-29, N7-001); zurückgenommen wird unten trotzdem alles.
                if (!_collecting) break;
                var move = moves[i];
                // Varianten zweigen VOR diesem Zug ab (ply -1 = nur in Variante).
                foreach (var variation in move.Variations)
                {
                    if (!_collecting) break;
                    Walk(board, variation, ply, isMainline: false);
                }
                if (_budget is not null && !_budget.Take(ply)) _collecting = false;
                if (!_collecting) break;

                bool ok;
                try { ok = board.Move(move.San); }
                catch { ok = false; }
                if (!ok) break;
                movesMade++;
                ply++;
                var continuations = _withContinuations ? ContinuationsAt(board, moves, i + 1) : NoContinuations;
                _collecting = _visit(new PositionVisit(board.ToFen(), isMainline ? ply : -1, continuations));
            }
            for (int i = 0; i < movesMade; i++) board.Cancel();
        }
    }

    // ─── PGN → Linien ─────────────────────────────────────────

    /// <summary>Eine Partie in der Lesart dieses Dienstes: Kapitel = <c>[Black]</c>,
    /// Linienname = <c>[White]</c> (so schreibt piratechess die Chessable-Kurse).</summary>
    private sealed record ParsedGame(string Chapter, string LineName, string? StartFen, List<PgnMove> Moves,
        char? ChessableColor, bool IsInfo, bool Shortened);

    /// <summary>Alle Abschnitte des PGN — auch die ZUG-LOSEN (könnten Kapitel-Intros sein). Sie
    /// tragen keine Positionen bei und würden nie matchen; wir nehmen sie nur mit, damit der
    /// <c>gameIndex</c> mit dem Client-Parser übereinstimmt.</summary>
    private static List<ParsedGame> ParseGames(string text)
        => PgnMoveTree.EventHeaderSplit.Split(text)
            .Where(raw => !OwnLineNotes.IsNoteLine(raw))   // stehen zuletzt, der gameIndex davor bleibt
            .SelectMany(raw =>
            {
                var info = RepertoireChapterColors.IsInfo(raw);
                return PgnMoveTree.ParseSections(raw)
                    .Select(s => new ParsedGame(s.Black ?? "", s.White ?? "", s.StartFen, s.Moves, s.ChessableColor, info, s.Shortened));
            })
            .ToList();
}
