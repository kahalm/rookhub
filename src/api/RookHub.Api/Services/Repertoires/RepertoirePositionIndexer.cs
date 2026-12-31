using System.Buffers.Binary;
using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;
using static RookHub.Api.Services.Repertoires.RepertoireLineSource;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// Baut und pflegt den dauerhaften Stellungsindex der Repertoires (1.106.0) — die Grundlage der Suche
/// „In welchen Repertoires?" (<see cref="RepertoirePositionLookupService"/>).
///
/// <para><b>Warum dauerhaft.</b> Bis 1.105.0 baute die Suche den Index je Nutzer im Arbeitsspeicher: ALLE lesbaren
/// Repertoire-PGNs in EINER Abfrage laden, parsen, jede Linie samt Varianten nachspielen — gecacht nur 10 Minuten. Auf
/// Prod (Nutzer 5: 192 Repertoires, 214 MB PGN, Pufferpool 4 GB bei 38 GB Daten, also meist von der Platte) lief schon
/// das Laden gegen den Befehls-Timeout von 30 s: <c>MySqlException: The Command Timeout expired</c> → 500 → im Panel
/// „Search failed" (05.12.2026, 03.12.2026 sechsmal); ging es durch, dauerte die Antwort 29 s bis 5 min.</para>
///
/// <para><b>Modell.</b> Je Repertoire: eine Zeile je (Stellung, Linie) in <see cref="RepertoireIndexPosition"/>
/// (Stellung = 64-Bit-Hash von <see cref="RepertoireReach.Key"/>), Kapitel/Name je Linie in
/// <see cref="RepertoireIndexLine"/>, Stand in <see cref="RepertoireIndexState"/>. Gültig ist ein Index, wenn er
/// vollständig ist, die aktuelle <see cref="CurrentVersion"/> trägt und <c>Repertoire.UpdatedAt</c> sich seit dem Laden
/// nicht geändert hat. Neu aufgebaut wird im Hintergrund (<see cref="RepertoirePositionIndexWorker"/>), ein kleines
/// Repertoire auch gleich in der Suche.</para>
/// </summary>
public class RepertoirePositionIndexer
{
    /// <summary>Fassung der Indexregeln. Erhöhen, wenn sich Schlüssel, Hash, Walk oder gameIndex-Zählung ändern — dann
    /// baut der Hintergrunddienst jeden Index neu auf. 2 = Farbe je Linie (<see cref="RepertoireIndexLine.Color"/>),
    /// 3 = Kapitel nur aus Info-Linien übernehmen die Farbe eines einfarbigen Repertoires,
    /// 4 = diese geerbte Farbe ist als solche erkennbar,
    /// 5 = Linien der eigenen Datei (<see cref="RepertoireIndexLine.IsOwn"/>); eine übergroße Linie kürzt nur sich selbst, nicht
    /// die folgenden. Stände der Fassung 4 kennen keine eigene Datei (sie kam mit Fassung 5) und gelten weiter, wenn sie nicht
    /// gekürzt waren (<see cref="IsFresh"/>).</summary>
    public const int CurrentVersion = 5;

    /// <summary>Höchstens so viele Stellungen je Linie (Kapitel-PGN samt Varianten) — wie zuvor im Speicher-Index.</summary>
    public const int MaxPositionsPerLine = 20_000;
    /// <summary>Höchstens so viele Zeilen (Stellung × Linie) je Repertoire — Schutz gegen pathologische Dateien.</summary>
    public const int MaxPositionsPerRepertoire = 3_000_000;
    /// <summary>Längenbegrenzung der Spalten Kapitel/Linienname.</summary>
    public const int MaxNameLength = 300;

    private const int InsertBatch = 2_000;

    /// <summary>Zeilen je DELETE-Portion. Bis zum 23.12.2026 20 000: unter Last (Massenimport am 21.12.) lief eine einzige
    /// Portion in den Befehls-Timeout von 30 s. Die Zeilen eines Repertoires liegen über den ganzen Primärschlüssel
    /// verstreut (er beginnt mit dem Stellungs-Hash), jede kostet also eigene Plattenzugriffe.</summary>
    public const int DeleteBatch = 2_000;

    private readonly AppDbContext _db;
    private readonly ILogger<RepertoirePositionIndexer>? _logger;

    public RepertoirePositionIndexer(AppDbContext db, RepertoirePositionIndexQueue? queue = null, ILogger<RepertoirePositionIndexer>? logger = null)
    {
        _db = db;
        _logger = logger;
        Queue = queue ?? new RepertoirePositionIndexQueue();
    }

    /// <summary>Prozessweiter Zustand (Singleton aus der DI; in Tests je Indexer ein eigener).</summary>
    public RepertoirePositionIndexQueue Queue { get; }

    // ─── Schlüssel ──────────────────────────────────────────────────────

    /// <summary>64-Bit-Hash eines Stellungs-Schlüssels (<see cref="RepertoireReach.Key"/>): die ersten 8 Byte von SHA-256.
    /// Stabil über Prozesse und Versionen (anders als <c>string.GetHashCode</c>), Kollisionen bei Millionen Stellungen
    /// praktisch ausgeschlossen.</summary>
    public static long HashKey(string key)
    {
        Span<byte> digest = stackalloc byte[32];
        SHA256.HashData(Encoding.UTF8.GetBytes(key), digest);
        return BinaryPrimitives.ReadInt64LittleEndian(digest);
    }

    /// <summary>Hash einer vollständigen FEN (normalisiert über <see cref="RepertoireReach.Key"/>).</summary>
    public static long HashFen(string fen) => HashKey(RepertoireReach.Key(fen));

    // ─── Aufbau (rein, ohne DB) ─────────────────────────────────────────

    public sealed record BuiltIndex(List<RepertoireIndexLine> Lines, List<RepertoireIndexPosition> Positions, bool Truncated);

    /// <summary>Index eines Repertoires aus seinen Datei-Texten (Reihenfolge File.Id). Dieselben Regeln wie der frühere
    /// Speicher-Index: Startstellung nur bei eigener <c>[FEN]</c>, je Linie der früheste Hauptlinien-Ply, <c>-1</c> =
    /// nur in einer Variante; eine unbrauchbare <c>[FEN]</c> überspringt die Linie. Die Farbe gilt je Kapitel über alle
    /// Dateien; Info-Linien und Abschnitte ohne Züge bestimmen sie nicht mit, bekommen sie aber. Ein Kapitel nur aus Info-Linien (Einleitung,
    /// Modellpartien) übernimmt die Farbe der übrigen Kapitel, wenn die sich einig sind, sonst bleibt es ohne Farbe.
    /// <para>Eine übergroße Linie (<see cref="MaxPositionsPerLine"/>, <see cref="PgnMoveTree.MaxLinePlies"/>) verliert nur ihre
    /// eigenen überzähligen Stellungen. Erst wenn das ganze Repertoire am Deckel ist (<see cref="MaxPositionsPerRepertoire"/>
    /// oder <paramref name="replayUnits"/>), fehlen auch die Stellungen der Linien danach.</para></summary>
    /// <param name="ownFile">Stelle der eigenen Datei in <paramref name="pgns"/>; <c>-1</c> = keine.</param>
    /// <param name="replayUnits">Arbeitsdeckel, siehe <see cref="ReplayBudget"/>.</param>
    /// <exception cref="OperationCanceledException">Der Token wurde während des Nachspielens ausgelöst.</exception>
    public static BuiltIndex Build(int repertoireId, IEnumerable<string> pgns, int ownFile = -1,
        int maxPerLine = MaxPositionsPerLine, int maxTotal = MaxPositionsPerRepertoire,
        long replayUnits = ReplayBudget.Default, CancellationToken ct = default)
    {
        var budget = new ReplayBudget(replayUnits, ct);
        var games = ParseRepertoire(repertoireId, string.Empty, string.Empty, shared: false, pgns);
        var tally = new RepertoireChapterColors.Tally();
        foreach (var g in games)
            if (!g.IsInfo && g.Moves.Count > 0) tally.Add(new ParsedSection(g.LineName, g.Chapter, g.StartFen, g.Moves, ChessableColor: g.ChessableColor));
        var colors = tally.Resolve(new Dictionary<string, char>());
        char? common = colors.Values.Distinct().Take(2).ToList() is [var only] ? only : null;
        var lines = new List<RepertoireIndexLine>(games.Count);
        var positions = new List<RepertoireIndexPosition>();
        var truncated = false;
        foreach (var game in games)
        {
            lines.Add(new RepertoireIndexLine
            {
                RepertoireId = repertoireId,
                GameIndex = game.GameIndex,
                Chapter = Clip(game.Chapter),
                LineName = Clip(game.LineName),
                Color = colors.TryGetValue(game.Chapter.Trim(), out var color) ? color.ToString() : common?.ToString().ToUpperInvariant(),
                IsOwn = game.FileIndex == ownFile,
                LineKey = RepertoirePositionTakeover.KeyOf(game),
            });
        }

        // Die eigene Datei zuerst: die Deckel des Repertoires bekommen so nur hochgeladene Linien zu spüren (sie selbst ist auf
        // eine Dateigröße begrenzt). Der gameIndex steht schon fest, die Namen aller Linien bleiben vollständig.
        foreach (var game in games.OrderBy(g => g.FileIndex == ownFile ? 0 : 1))
        {
            if (positions.Count >= maxTotal || budget.Exhausted) { truncated = true; break; }
            var perLine = PositionsOfLine(game, out var lineTruncated, maxPerLine, budget);
            truncated |= lineTruncated || game.Shortened || budget.Exhausted;
            foreach (var (hash, ply) in perLine)
            {
                if (positions.Count >= maxTotal) { truncated = true; break; }
                positions.Add(new RepertoireIndexPosition
                {
                    KeyHash = hash, RepertoireId = repertoireId, GameIndex = game.GameIndex, Ply = ply,
                });
            }
        }
        return new BuiltIndex(lines, positions, truncated);
    }

    /// <summary>Je Stellung der Linie (samt Varianten) der beste Ply: früheste Hauptlinien-Stelle, sonst <c>-1</c>.</summary>
    internal static Dictionary<long, int> PositionsOfLine(RepGame game, out bool truncated,
        int maxPerLine = MaxPositionsPerLine, ReplayBudget? budget = null)
    {
        truncated = false;
        var perLine = new Dictionary<long, int>();
        var board = BoardFor(game.StartFen);
        if (board == null) return perLine;
        // Startstellung nur bei eigener [FEN]: dort ist sie eine echte Repertoire-Stellung. Bei Linien aus der
        // Grundstellung wäre sie reines Rauschen — jedes Repertoire würde auf sie passen.
        if (game.StartFen != null) perLine[HashFen(board.ToFen())] = 0;
        var hitCap = false;
        try
        {
            WalkPositions(board, game.Moves, startPly: 0, (fen, ply) =>
            {
                var hash = HashFen(fen);
                if (!perLine.TryGetValue(hash, out var existing))
                    perLine[hash] = ply;
                else if (existing < 0 && ply >= 0)
                    perLine[hash] = ply;                     // echten Hauptlinien-Ply gegenüber -1 bevorzugen
                else if (existing >= 0 && ply >= 0 && ply < existing)
                    perLine[hash] = ply;                     // frühesten Ply bevorzugen
                if (perLine.Count < maxPerLine) return true;
                hitCap = true;
                return false;
            }, budget);
        }
        catch (Exception ex) when (ex is not OperationCanceledException) { /* defensiv: eine einzelne Linie nie den Index kippen lassen */ }
        truncated = hitCap;
        return perLine;
    }

    /// <summary>Kürzt auf die Spaltenlänge. Wer mit <see cref="RepertoireIndexLine.Chapter"/> vergleicht, kürzt genauso.</summary>
    internal static string Clip(string? s)
    {
        s ??= string.Empty;
        return s.Length <= MaxNameLength ? s : s[..MaxNameLength];
    }

    // ─── Gültigkeit ─────────────────────────────────────────────────────

    /// <summary>Ist der Index-Stand für ein Repertoire mit diesem <c>UpdatedAt</c> gültig? Fassung 4 bleibt es, solange der Stand
    /// nicht gekürzt war: nur solche unterscheiden sich von Fassung 5, und ein Neuaufbau des ganzen Bestands liest jedes PGN neu.</summary>
    public static bool IsFresh(RepertoireIndexState? state, DateTime repertoireUpdatedAt) =>
        state is { Complete: true, Version: CurrentVersion } or { Complete: true, Version: 4, Truncated: false } && state.SourceUpdatedAt == repertoireUpdatedAt;

    // ─── Bauen und Schreiben ────────────────────────────────────────────

    /// <summary><c>Postponed</c> = der Aufbau hat das Zeitlimit des Aufrufers überschritten; geschrieben wurde nichts.</summary>
    public enum IndexOutcome { Indexed, Removed, Busy, Postponed }

    public sealed record IndexResult(IndexOutcome Outcome, int Lines, int Positions, bool Truncated, long ElapsedMs);

    /// <summary>
    /// Baut den Index EINES Repertoires neu (laden → nachspielen → alte Zeilen weg → neue Zeilen → Stand gültig).
    /// Während des Aufbaus steht der Stand auf <c>Complete = false</c>; die Suche liest solche Zeilen nicht. Ändert sich
    /// das Repertoire währenddessen, passt <c>UpdatedAt</c> danach nicht mehr zum Stand → der nächste Lauf baut neu.
    /// Gibt es das Repertoire nicht mehr, werden seine Reste entfernt.
    /// <para>Die Zeichen kommen erst, wenn die Stellungen gelten: scheitert ihr Schreiben, bleibt das Repertoire suchbar und der
    /// Hintergrunddienst trägt sie nach (<see cref="IndexMarksAsync"/>).</para>
    /// </summary>
    /// <param name="buildLimit">Höchstdauer des Nachspielens (<see cref="IndexOutcome.Postponed"/>); <c>null</c> = ohne Limit.</param>
    public async Task<IndexResult> IndexAsync(int repertoireId, CancellationToken ct, TimeSpan? buildLimit = null)
    {
        if (!Queue.TryBeginBuild(repertoireId)) return new IndexResult(IndexOutcome.Busy, 0, 0, false, 0);
        try
        {
            var clock = Stopwatch.StartNew();
            var rep = await _db.Repertoires.AsNoTracking()
                .Where(r => r.Id == repertoireId)
                .Select(r => new { r.UpdatedAt, Files = r.Files.OrderBy(f => f.IsOwnLines).ThenBy(f => f.Id).Select(f => new { f.PgnContent, f.IsOwnLines }).ToList() })
                .FirstOrDefaultAsync(ct);
            if (rep == null)
            {
                await RemoveCoreAsync(repertoireId, ct);
                return new IndexResult(IndexOutcome.Removed, 0, 0, false, clock.ElapsedMilliseconds);
            }

            BuiltIndex built;
            List<RepertoireIndexMark> marks;
            using (var limited = CancellationTokenSource.CreateLinkedTokenSource(ct))
            {
                if (buildLimit <= TimeSpan.Zero) limited.Cancel();
                else if (buildLimit is { } limit) limited.CancelAfter(limit);
                try
                {
                    built = Build(repertoireId, rep.Files.Select(f => f.PgnContent), rep.Files.FindIndex(f => f.IsOwnLines), ct: limited.Token);
                    marks = RepertoireMarkIndex.Build(repertoireId, rep.Files.Select(f => f.PgnContent), ct: limited.Token);
                }
                catch (OperationCanceledException) when (!ct.IsCancellationRequested)
                {
                    return new IndexResult(IndexOutcome.Postponed, 0, 0, false, clock.ElapsedMilliseconds);
                }
            }
            ct.ThrowIfCancellationRequested();

            var state = await _db.RepertoireIndexStates.FirstOrDefaultAsync(s => s.RepertoireId == repertoireId, ct);
            if (state == null)
            {
                state = new RepertoireIndexState { RepertoireId = repertoireId };
                _db.RepertoireIndexStates.Add(state);
            }
            state.Complete = false;
            state.MarksVersion = 0;
            state.Version = CurrentVersion;
            state.SourceUpdatedAt = rep.UpdatedAt;
            await _db.SaveChangesAsync(ct);

            await DeleteRowsAsync(repertoireId, ct);
            await InsertLinesAsync(built.Lines, ct);
            await InsertPositionsAsync(built.Positions, ct);

            state.Complete = true;
            state.Lines = built.Lines.Count;
            state.Positions = built.Positions.Count;
            state.Truncated = built.Truncated;
            state.IndexedAt = DateTime.UtcNow;
            state.BuildMs = (int)Math.Min(int.MaxValue, clock.ElapsedMilliseconds);
            _db.RepertoireIndexStates.Update(state);   // das Einfügen in Portionen leert den Tracker
            await _db.SaveChangesAsync(ct);

            try { await WriteMarksAsync(repertoireId, marks, rep.UpdatedAt, ct); }
            catch (Exception ex) when (!ct.IsCancellationRequested)
            {
                Queue.PostponeMarks(repertoireId);
                _logger?.LogError(ex, "Stellungsindex: Zeichen von Repertoire {RepertoireId} nicht geschrieben — nächster Versuch in {Minutes} min",
                    repertoireId, RepertoirePositionIndexQueue.RetryAfter.TotalMinutes);
            }
            return new IndexResult(IndexOutcome.Indexed, built.Lines.Count, built.Positions.Count, built.Truncated,
                clock.ElapsedMilliseconds);
        }
        finally
        {
            Queue.EndBuild(repertoireId);
            _db.ChangeTracker.Clear();
        }
    }

    /// <summary>Trägt nur die Zeichen und die Schlüssel der Linien nach (<see cref="RepertoireMarkIndex"/>); die Stellungen bleiben unberührt und suchbar. Ändert sich das
    /// Repertoire währenddessen, bleibt die Fassung offen und der nächste Lauf beginnt neu.</summary>
    public async Task<IndexOutcome> IndexMarksAsync(int repertoireId, CancellationToken ct)
    {
        if (!Queue.TryBeginBuild(repertoireId)) return IndexOutcome.Busy;
        try
        {
            var rep = await _db.Repertoires.AsNoTracking().Where(r => r.Id == repertoireId)
                .Select(r => new { r.UpdatedAt, Pgns = r.Files.OrderBy(f => f.IsOwnLines).ThenBy(f => f.Id).Select(f => f.PgnContent).ToList() })
                .FirstOrDefaultAsync(ct);
            if (rep == null) return IndexOutcome.Postponed;   // gelöscht: der Aufräumlauf nimmt auch die Zeichen mit
            var marks = RepertoireMarkIndex.Build(repertoireId, rep.Pgns, ct: ct);
            await WriteLineKeysAsync(repertoireId, rep.Pgns, ct);
            return await WriteMarksAsync(repertoireId, marks, rep.UpdatedAt, ct) ? IndexOutcome.Indexed : IndexOutcome.Postponed;
        }
        finally
        {
            Queue.EndBuild(repertoireId);
            _db.ChangeTracker.Clear();
        }
    }

    /// <summary>Trägt die Schlüssel der Linien in einen Bestand von vor <see cref="RepertoireIndexLine.LineKey"/> nach. Passt der Index nicht
    /// mehr zum Text, baut ihn der nächste Lauf samt Schlüsseln neu.</summary>
    private async Task WriteLineKeysAsync(int repertoireId, IEnumerable<string> pgns, CancellationToken ct)
    {
        var lines = await _db.RepertoireIndexLines.Where(l => l.RepertoireId == repertoireId).ToDictionaryAsync(l => l.GameIndex, ct);
        foreach (var game in ParseRepertoire(repertoireId, string.Empty, string.Empty, shared: false, pgns))
            if (lines.TryGetValue(game.GameIndex, out var line)) line.LineKey = RepertoirePositionTakeover.KeyOf(game);
        await _db.SaveChangesAsync(ct);
        _db.ChangeTracker.Clear();
    }

    /// <summary>Ersetzt die Zeichen, auch halb geschriebene eines Abbruchs, und erklärt sie erst danach für aktuell. <c>false</c> = das
    /// Repertoire hat sich seit <paramref name="read"/> geändert, sie gelten nicht.</summary>
    private async Task<bool> WriteMarksAsync(int repertoireId, List<RepertoireIndexMark> marks, DateTime read, CancellationToken ct)
    {
        await RepertoireMarkIndex.DeleteAsync(_db, repertoireId, ct);
        await RepertoireMarkIndex.InsertAsync(_db, marks, ct);
        return await RepertoireMarkIndex.MarkCurrentAsync(_db, repertoireId, read, ct);
    }

    /// <summary>Index-Reste eines gelöschten Repertoires entfernen (Zeilen in Portionen, dann den Stand).</summary>
    public async Task<bool> RemoveAsync(int repertoireId, CancellationToken ct)
    {
        if (!Queue.TryBeginBuild(repertoireId)) return false;
        try { await RemoveCoreAsync(repertoireId, ct); return true; }
        finally
        {
            Queue.EndBuild(repertoireId);
            _db.ChangeTracker.Clear();
        }
    }

    private async Task RemoveCoreAsync(int repertoireId, CancellationToken ct)
    {
        await RepertoireMarkIndex.DeleteAsync(_db, repertoireId, ct);
        await DeleteRowsAsync(repertoireId, ct);
        var state = await _db.RepertoireIndexStates.FirstOrDefaultAsync(s => s.RepertoireId == repertoireId, ct);
        if (state != null)
        {
            _db.RepertoireIndexStates.Remove(state);
            await _db.SaveChangesAsync(ct);
        }
    }

    private async Task DeleteRowsAsync(int repertoireId, CancellationToken ct)
    {
        if (_db.Database.IsRelational())
        {
            // In Portionen: ein großes Repertoire hat Hunderttausende Zeilen — ein einziges DELETE hielte lange Sperren
            // und liefe Gefahr, den Befehls-Timeout zu reißen.
            const string deleteSql = "DELETE FROM `RepertoireIndexPositions` WHERE `RepertoireId` = {0} LIMIT {1}";
            while (await _db.Database.ExecuteSqlRawAsync(deleteSql, new object[] { repertoireId, DeleteBatch }, ct) > 0) { }
            await _db.RepertoireIndexLines.Where(l => l.RepertoireId == repertoireId).ExecuteDeleteAsync(ct);
            return;
        }
        _db.RepertoireIndexPositions.RemoveRange(_db.RepertoireIndexPositions.Where(p => p.RepertoireId == repertoireId));
        _db.RepertoireIndexLines.RemoveRange(_db.RepertoireIndexLines.Where(l => l.RepertoireId == repertoireId));
        await _db.SaveChangesAsync(ct);
    }

    private async Task InsertLinesAsync(List<RepertoireIndexLine> lines, CancellationToken ct)
    {
        foreach (var chunk in lines.Chunk(InsertBatch))
        {
            _db.RepertoireIndexLines.AddRange(chunk);
            await _db.SaveChangesAsync(ct);
            _db.ChangeTracker.Clear();
        }
    }

    private async Task InsertPositionsAsync(List<RepertoireIndexPosition> positions, CancellationToken ct)
    {
        if (!_db.Database.IsRelational())
        {
            _db.RepertoireIndexPositions.AddRange(positions);
            await _db.SaveChangesAsync(ct);
            _db.ChangeTracker.Clear();
            return;
        }
        // Mehrzeilige INSERTs statt EF-Einzelzeilen (zehnmal schneller bei Hunderttausenden Zeilen). Alle Werte sind
        // Ganzzahlen aus dem eigenen Aufbau — kein Fremdtext in der SQL-Zeile. IGNORE: zwei Stellungen derselben Linie
        // mit gleichem Hash (praktisch nie) kosten keinen Abbruch.
        var sql = new StringBuilder(InsertBatch * 40);
        foreach (var chunk in positions.Chunk(InsertBatch))
        {
            sql.Clear();
            sql.Append("INSERT IGNORE INTO `RepertoireIndexPositions` (`KeyHash`, `RepertoireId`, `GameIndex`, `Ply`) VALUES ");
            for (var i = 0; i < chunk.Length; i++)
            {
                var p = chunk[i];
                if (i > 0) sql.Append(',');
                sql.Append('(').Append(p.KeyHash).Append(',').Append(p.RepertoireId).Append(',')
                   .Append(p.GameIndex).Append(',').Append(p.Ply).Append(')');
            }
#pragma warning disable EF1003 // nur Ganzzahlen aus dem eigenen Aufbau, siehe oben
            await _db.Database.ExecuteSqlRawAsync(sql.ToString(), ct);
#pragma warning restore EF1003
        }
    }

    // ─── Was ist zu tun? ────────────────────────────────────────────────

    /// <summary>Arbeitsliste des Hintergrunddienstes: veraltete oder fehlende Indizes (bevorzugte zuerst, dann noch nie
    /// indizierte, dann der Rest), Stände gelöschter Repertoires und gültige Indizes, denen nur die Zeichen fehlen.</summary>
    public async Task<(List<int> Stale, List<int> Orphans, List<int> WithoutMarks)> PendingWorkAsync(IReadOnlyCollection<int> preferred, CancellationToken ct)
    {
        var reps = await _db.Repertoires.AsNoTracking().Select(r => new { r.Id, r.UpdatedAt }).ToListAsync(ct);
        var states = await _db.RepertoireIndexStates.AsNoTracking().ToDictionaryAsync(s => s.RepertoireId, ct);
        var repIds = new HashSet<int>(reps.Select(r => r.Id));
        var waiting = preferred.ToHashSet();
        var stale = reps
            .Where(r => !IsFresh(states.GetValueOrDefault(r.Id), r.UpdatedAt))
            .OrderBy(r => waiting.Contains(r.Id) ? 0 : states.ContainsKey(r.Id) ? 2 : 1)
            .ThenBy(r => r.Id)
            .Select(r => r.Id)
            .ToList();
        var orphans = states.Keys.Where(id => !repIds.Contains(id)).ToList();
        var withoutMarks = reps
            .Where(r => states.GetValueOrDefault(r.Id) is { } s && s.MarksVersion != RepertoireMarkIndex.CurrentVersion && IsFresh(s, r.UpdatedAt))
            .Select(r => r.Id).Order().ToList();
        return (stale, orphans, withoutMarks);
    }
}
