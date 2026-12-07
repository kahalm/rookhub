using Chess;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.Engines;

namespace RookHub.Api.Services.Ebooks;

/// <summary>
/// Stockfish als finale Prüfung der Diagramm-Lösungen (0.772.0):
/// <list type="bullet">
/// <item><b>Buchlösung vorhanden:</b> der erste Zug wird bewertet. Ist er der beste oder gleichwertig gewinnend → bestätigt.
/// Sonst wird im selben Lösungsabsatz nach einem anderen Startzug derselben Nummer gesucht (der gelesene war eine
/// Nebenvariante, gemessen an Woodpecker Nr. 631 und 1076) → ersetzt; findet sich keiner → fraglich (Lösung bleibt, Leser warnt).</item>
/// <item><b>Keine Buchlösung:</b> steht die Seite am Zug entscheidend (Matt oder ≥ 2 Bauern), wird die Engine-Hauptvariante
/// die Lösung (Quelle <c>engine</c>; bis zum Matt, sonst bis zum letzten eindeutigen Löserzug, <see cref="EbookEngineLineEnd"/>)
/// — die Problemsammlungen ohne gedruckte Lösung werden so lösbar; sonst „keine Aufgabe“.</item>
/// </list>
/// </summary>
public static class EbookSolutionChecker
{
    /// <summary>Ab hier zählt eine Stellung ohne Buchlösung als Aufgabe (cp für die Seite am Zug).</summary>
    public const int DecisiveCp = 200;
    /// <summary>So viel darf der Buchzug schlechter sein als der beste, ohne „fraglich“ zu werden.</summary>
    public const int ToleranceCp = 120;
    /// <summary>Ein Buchzug, der noch so deutlich gewinnt, ist auch dann richtig, wenn ein anderer schneller gewinnt.</summary>
    public const int StillWinningCp = 400;

    /// <summary>Ist der Buchzug (Bewertung danach, aus Sicht der ziehenden Seite) gegenüber dem besten vertretbar?</summary>
    public static bool BookMoveOk(int best, int book) =>
        best - book <= ToleranceCp || book >= Math.Min(best, StillWinningCp) && book >= StillWinningCp;

    /// <summary>Kann Stockfish die Stellung bewerten? Erkannte Diagramme haben oft das falsche Zugrecht (Gegner steht im
    /// Schach) — daran stürzt Stockfish ab, und vor 0.783.1 blieb dadurch die Prüfung ALLER Bücher am ersten hängen.</summary>
    public static bool IsLegal(string fen)
    {
        try { ChessBoard.LoadFromFen(fen); }
        catch { return false; }
        return EngineBroker.WorkSanitizer.IsEngineSafe(fen);
    }

    /// <summary>Prüft EIN Diagramm und setzt Lösung/Prüfstand/Bewertung daran.</summary>
    public static async Task CheckAsync(IPositionEvaluator engine, EbookDiagram d, int moveTimeMs, CancellationToken ct)
    {
        if (!IsLegal(d.Fen)) return;   // Studien ohne König u. Ä.: die Engine kann nichts sagen
        var root = await engine.EvaluateAsync(d.Fen, null, moveTimeMs, ct);
        if (root == null) { d.SolutionCheck = d.SolutionUci == null ? EbookSolutionCheck.NoPuzzle : EbookSolutionCheck.Unchecked; return; }
        d.EngineEval = root.Score;

        if (!string.IsNullOrEmpty(d.SolutionUci))
        {
            d.SolutionSource ??= "book";
            var first = d.SolutionUci.Split(' ')[0];
            if (await FirstMoveOk(engine, d.Fen, root, first, moveTimeMs, ct)) { d.SolutionCheck = EbookSolutionCheck.Confirmed; return; }
            var alternatives = d.SolutionFixed || string.IsNullOrEmpty(d.SolutionText)
                ? []
                : EbookSolutionFinder.TryParseAll(d.Fen, true, d.SolutionText, d.SolutionPage ?? d.Page).Where(c => c.Uci[0] != first);
            foreach (var alt in alternatives)
            {
                if (!await FirstMoveOk(engine, d.Fen, root, alt.Uci[0], moveTimeMs, ct)) continue;
                d.SolutionUci = Clip(string.Join(' ', alt.Uci), 1200);
                d.SolutionSan = Clip(string.Join(' ', alt.San), 1500);
                d.SolutionCheck = EbookSolutionCheck.Replaced;
                return;
            }
            d.SolutionCheck = EbookSolutionCheck.Doubtful;
            return;
        }

        if (root.Score < DecisiveCp) { d.SolutionCheck = EbookSolutionCheck.NoPuzzle; return; }
        var deep = await engine.EvaluateAsync(d.Fen, null, moveTimeMs * 3, ct) ?? root;
        d.EngineEval = deep.Score;
        var maxPlies = deep.IsMate ? Math.Min(15, 2 * (10000 - deep.Score) - 1) : 7;
        var (uci, san) = Replay(d.Fen, deep.Pv.Take(Math.Max(1, maxPlies)));
        if (uci.Count == 0) { d.SolutionCheck = EbookSolutionCheck.NoPuzzle; return; }
        d.SolutionUci = Clip(string.Join(' ', uci), 1200);
        d.SolutionSan = Clip(string.Join(' ', san), 1500);
        d.SolutionText = null;
        d.SolutionPage = null;
        d.SolutionSource = "engine";
        d.SolutionCheck = EbookSolutionCheck.Engine;
        if (deep.IsMate) return;
        // Erst NACH dem Speichern der ganzen Linie kürzen: hängt oder stürzt Stockfish hier ab, behält das Diagramm seine Lösung.
        var keep = await EbookEngineLineEnd.PliesAsync(engine, d.Fen, uci, moveTimeMs / 4, ct);
        d.SolutionUci = Clip(string.Join(' ', uci.Take(keep)), 1200);
        d.SolutionSan = Clip(string.Join(' ', san.Take(keep)), 1500);
    }

    private static async Task<bool> FirstMoveOk(IPositionEvaluator engine, string fen, UciResult root, string move, int moveTimeMs, CancellationToken ct)
    {
        if (root.Pv.Count > 0 && root.Pv[0] == move) return true;
        // Nur ein in dieser Stellung spielbarer Zug in UCI-Schreibweise (R3-011): die Engine-Sitzung gibt auch für eine
        // ungültige Eingabe („e7e8Q“) null zurück — das darf nicht als „Matt auf dem Brett“ durchgehen.
        if (Replay(fen, [move]).Uci.Count == 0) return false;
        var after = await engine.EvaluateAsync(fen, [move], moveTimeMs, ct);
        // Kein Score nach dem (legalen) Zug = Matt/Patt auf dem Brett: Matt setzen ist immer richtig.
        if (after == null) return true;
        return BookMoveOk(root.Score, -after.Score);
    }

    /// <summary>UCI-Folge ab der Stellung nachspielen → UCI + SAN (bricht beim ersten unspielbaren Zug ab).</summary>
    internal static (List<string> Uci, List<string> San) Replay(string fen, IEnumerable<string> moves)
    {
        var uci = new List<string>(); var san = new List<string>();
        ChessBoard board;
        try { board = ChessBoard.LoadFromFen(fen); } catch { return (uci, san); }
        foreach (var m in moves)
        {
            try
            {
                // Den legalen Zug mit genau dieser UCI-Schreibweise suchen — deckt Umwandlung und Rochade ab.
                var legal = board.Moves().FirstOrDefault(mv => PgnParser.ToUci(mv) == m);
                if (legal == null || !board.Move(legal)) break;
            }
            catch { break; }
            var done = board.ExecutedMoves[^1];
            uci.Add(PgnParser.ToUci(done));
            san.Add(done.San ?? m);
        }
        return (uci, san);
    }

    private static string Clip(string s, int max) => s.Length <= max ? s : s[..max];
}

/// <summary>Hintergrunddienst der Prüfung: ein Buch je Durchlauf, eine Stockfish-Sitzung je Buch.</summary>
public class EbookSolutionCheckWorker : PeriodicWorker
{
    private readonly EbookOptions _options;

    public EbookSolutionCheckWorker(IServiceScopeFactory scopeFactory, IOptions<EbookOptions> options, ILogger<EbookSolutionCheckWorker> logger)
        : base(scopeFactory, logger) => _options = options.Value;

    protected override WorkerSchedule Schedule => WorkerSchedule.Every(TimeSpan.FromSeconds(30));
    protected override WorkerStart Start => WorkerStart.After(TimeSpan.FromMinutes(2));
    protected override bool Enabled => _options.EngineCheck;
    protected override void LogDisabled() => Logger.LogInformation("E-Book-Lösungsprüfung: per Ebooks:EngineCheck abgeschaltet");
    protected override void LogFailure(Exception ex) => Logger.LogError(ex, "E-Book-Lösungsprüfung: Durchlauf fehlgeschlagen");

    /// <summary>
    /// Die Warteschlange der Prüfung als STAPEL (0.801.0, Wunsch 15.10.2026): zuletzt eingereiht zuerst. Vorher lief sie
    /// nach Id — ein frisch erkanntes Buch wartete hinter Zehntausenden Diagrammen alter Sammlungen. Ohne Einreih-Zeit
    /// (Altbestand, per SQL eingereiht) zählt das Anlegen des Buchs.
    /// </summary>
    public static IQueryable<Ebook> NextInQueue(IQueryable<Ebook> ebooks) => ebooks
        .Where(b => b.DiagramState == EbookDiagramState.Done && b.DiagramCount > 0 && b.SolutionCheckState == EbookDiagramState.Pending)
        .OrderByDescending(b => b.SolutionCheckQueuedAt ?? b.CreatedAt).ThenByDescending(b => b.Id);

    /// <summary>
    /// Was ein Prüflauf anfasst (0.811.1, Wunsch 20.10.2026): nur lesbare Diagramme mit <see cref="EbookSolutionCheck.Unchecked"/>.
    /// Geprüfte (bestätigt/fraglich/ersetzt/Engine/keine Aufgabe) bleiben samt Lösung und <c>EngineEval</c> unverändert —
    /// vorher rechnete jedes Einreihen das ganze Buch neu und Lösungen wechselten. Ungeprüft sind: neue Diagramme (Erkennung,
    /// Ergänzen, Ersetzen-Neulauf), korrigierte (<c>ResetSolutionForNewPosition</c>) und per SQL zurückgesetzte. Eine
    /// Vollprüfung = alle Diagramme des Buchs auf <c>SolutionCheck = 0</c> setzen und einreihen (docs/api/ebooks.md).
    /// </summary>
    public static IQueryable<EbookDiagram> ToCheck(IQueryable<EbookDiagram> diagrams) =>
        diagrams.Readable().Where(d => d.SolutionCheck == EbookSolutionCheck.Unchecked);

    protected override async Task StepAsync(IServiceProvider services, CancellationToken ct)
    {
        var db = services.GetRequiredService<AppDbContext>();
        var ebook = await NextInQueue(db.Ebooks).FirstOrDefaultAsync(ct);
        if (ebook == null) return;
        var path = StockfishPath.Resolve(_options.StockfishPath);
        await CheckBookAsync(db, ebook, async c => await UciEngineSession.StartAsync(path, Logger, c), _options.EngineMoveTimeMs, Logger, ct);
        await EbookProcessing.NotifyIfReadyAsync(services, ebook, ct);
    }

    /// <summary>
    /// Ein Buch prüfen: nur die ungeprüften Diagramme (<see cref="ToCheck"/>); danach <c>SolutionCheckState = Done</c>
    /// (Engine startet nicht → <c>Failed</c>). Stehen nur unprüfbare Stellungen an (kein König, Gegner im Schach …), startet
    /// keine Engine — sie bleiben ungeprüft und kosten beim nächsten Einreihen nur die Legalitätsprüfung.
    /// </summary>
    internal static async Task CheckBookAsync(AppDbContext db, Ebook ebook, Func<CancellationToken, Task<IPositionEvaluator?>> startEngine,
        int moveTimeMs, ILogger logger, CancellationToken ct)
    {
        var diagrams = (await ToCheck(db.EbookDiagrams.Where(d => d.EbookId == ebook.Id)).OrderBy(d => d.Page).ThenBy(d => d.Y).ToListAsync(ct))
            .Where(d => EbookSolutionChecker.IsLegal(d.Fen)).ToList();
        if (diagrams.Count > 0)
        {
            var engine = await startEngine(ct);
            if (engine == null)
            {
                ebook.SolutionCheckState = EbookDiagramState.Failed;
                await db.SaveChangesAsync(ct);
                return;
            }
            var n = 0;
            try
            {
                foreach (var d in diagrams)
                {
                    ct.ThrowIfCancellationRequested();
                    try { await EbookSolutionChecker.CheckAsync(engine, d, moveTimeMs, ct); }
                    catch (Exception ex) when (ex is IOException || ex is OperationCanceledException && !ct.IsCancellationRequested)
                    {
                        // Zeitüberschreitung zählt wie ein Absturz (R3-011): sonst lief die Ausnahme bis zum PeriodicWorker
                        // durch, das Buch blieb Pending und stand als Stapel-Oberstes alle 30 s wieder vorn.
                        // Stockfish ist an dieser Stellung abgestürzt: Diagramm auslassen, Engine neu starten, weiter —
                        // sonst scheitert das Buch bei jedem Durchlauf an derselben Stelle und blockiert alle dahinter.
                        logger.LogWarning(ex, "E-Book {EbookId}: Stockfish an Diagramm {DiagramId} abgestürzt ({Fen})", ebook.Id, d.Id, d.Fen);
                        await engine.DisposeAsync();
                        engine = await startEngine(ct) ?? throw new IOException("Stockfish startet nach Absturz nicht neu");
                    }
                    if (++n % 25 == 0) await db.SaveChangesAsync(ct);
                }
            }
            finally { await engine.DisposeAsync(); }
        }
        ebook.SolutionCheckState = EbookDiagramState.Done;
        await db.SaveChangesAsync(ct);
        // Statistik über das ganze Buch (auch die übersprungenen, schon geprüften Diagramme).
        var counts = await db.EbookDiagrams.Where(d => d.EbookId == ebook.Id).Readable()
            .GroupBy(d => d.SolutionCheck).Select(g => new { g.Key, Count = g.Count() }).ToDictionaryAsync(x => x.Key, x => x.Count, ct);
        int C(EbookSolutionCheck k) => counts.GetValueOrDefault(k);
        logger.LogInformation("E-Book {EbookId}: Lösungen geprüft ({Checked} neu geprüft) — {Confirmed} bestätigt, {Replaced} ersetzt, {Doubtful} fraglich, {Engine} von Stockfish, {Unchecked} ungeprüft",
            ebook.Id, diagrams.Count, C(EbookSolutionCheck.Confirmed), C(EbookSolutionCheck.Replaced), C(EbookSolutionCheck.Doubtful),
            C(EbookSolutionCheck.Engine), C(EbookSolutionCheck.Unchecked));
    }
}
