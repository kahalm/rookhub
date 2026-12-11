using System.Diagnostics;
using System.Text;
using System.Text.RegularExpressions;
using Chess;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Library;

/// <summary>
/// Baut den Stellungsindex des Rohbestands (<see cref="LibraryGamePosition"/>, 1.136.0) — die Grundlage des
/// Stellungsfilters per FEN (<see cref="GuessPositionSearch"/>). Je Partie werden die Stellungen der gespeicherten
/// Eröffnungszeile (<see cref="LibraryGame.OpeningLine"/>, höchstens <see cref="LibraryGameReader.OpeningPlies"/>
/// Halbzüge) nachgespielt und als Hash abgelegt, mit dem Zug, der danach kam.
///
/// <para><b>Warum aus der Zeile und nicht aus dem PGN:</b> die Zeile ist schon normalisiert und kurz (≤ 200 Zeichen),
/// das PGN ist LONGTEXT mit Kommentaren — beim Nachfüllen über 130 000 Partien liest der Dienst so ein paar MB statt
/// 500 MB. Und der Baum, den der Filter zeigt, besteht aus denselben Zügen wie der Zugfolgen-Baum.</para>
///
/// <para><b>Wer ist dran:</b> jede Partie, deren <see cref="LibraryGame.PositionsVersion"/> nicht
/// <see cref="CurrentVersion"/> ist — neue Partien (0), solche mit geänderter Zeile (Schreiber setzen 0) und nach
/// einer Regeländerung alle. Auch Partien ohne Zeile bekommen die Fassung (dann ohne Zeilen), sonst stünden sie bei
/// jedem Takt wieder an.</para>
/// </summary>
public class LibraryPositionIndexer
{
    /// <summary>Fassung der Indexregeln. Erhöhen, wenn sich Schlüssel, Hash oder Zuschnitt ändern — dann baut der
    /// Hintergrunddienst den ganzen Index neu auf.</summary>
    public const int CurrentVersion = 1;

    /// <summary>So viele Partien je Portion (je Portion: ein Lesen, ein Löschen, ein bis wenige INSERTs, ein Update).</summary>
    public const int BatchSize = 500;

    private const int InsertBatch = 2_000;

    /// <summary>Was als Zugname in die SQL-Zeile darf — die Zeile stammt aus dem Bestand, aber die INSERTs werden als
    /// Text gebaut. Alles andere wird <c>NULL</c> (ein solcher Zug ist ohnehin nicht spielbar).</summary>
    private static readonly Regex SafeSan = new("^[A-Za-z0-9=-]{1,10}$", RegexOptions.CultureInvariant);

    private readonly AppDbContext _db;

    public LibraryPositionIndexer(AppDbContext db) => _db = db;

    /// <summary>Eine Stellung der Partie nach <paramref name="Ply"/> Halbzügen.</summary>
    public sealed record Entry(long KeyHash, short Ply, string? NextSan);

    /// <summary>
    /// Die Stellungen einer Eröffnungszeile (rein, ohne DB). Ein Zug, der auf dem Brett nicht geht, beendet die Zeile
    /// dort — was davor stand, bleibt gültig. Die Grundstellung selbst steht nicht im Index (dort gilt der
    /// Zugfolgen-Baum, der jede Partie mit Zeile zählt).
    ///
    /// <para>Mit <paramref name="startFen"/> (Fragment ab Zug N, z. B. Buchpartien <c>EbookGame.StartFen</c>, 1.142.0)
    /// beginnt die Zeile dort: die Ausgangsstellung selbst steht als Halbzug 0 im Index, danach höchstens
    /// <see cref="LibraryGameReader.OpeningPlies"/> Halbzüge ab dort. Unbrauchbare Ausgangsstellung = keine Zeilen.</para>
    /// </summary>
    public static List<Entry> Build(string? openingLine, string? startFen = null)
    {
        var result = new List<Entry>();
        var tokens = (openingLine ?? "").Split(' ', StringSplitOptions.RemoveEmptyEntries);
        ChessBoard board;
        if (string.IsNullOrWhiteSpace(startFen))
        {
            if (tokens.Length == 0) return result;
            board = new ChessBoard();
        }
        else
        {
            var startKey = GuessPositionKey.Of(startFen);
            if (startKey == null) return result;
            try { board = ChessBoard.LoadFromFen(FenListParser.NormalizeFen(startFen.Trim())!); }
            catch { return result; }
            var first = tokens.Length > 0 && SafeSan.IsMatch(tokens[0]) ? tokens[0] : null;
            result.Add(new Entry(GuessPositionKey.HashKey(startKey), 0, first));
        }
        for (var i = 0; i < tokens.Length && i < LibraryGameReader.OpeningPlies; i++)
        {
            try { if (!board.Move(tokens[i])) break; }
            catch { break; }
            var key = GuessPositionKey.Of(board.ToFen());
            if (key == null) break;
            var next = i + 1 < tokens.Length ? tokens[i + 1] : null;
            if (next != null && !SafeSan.IsMatch(next)) next = null;
            result.Add(new Entry(GuessPositionKey.HashKey(key), (short)(i + 1), next));
        }
        return result;
    }

    /// <summary>Ergebnis einer Portion.</summary>
    public sealed record BatchResult(int Games, int Positions, long ElapsedMs);

    /// <summary>Eine Portion indizieren: die nächsten <paramref name="batchSize"/> Partien mit veralteter Fassung.
    /// <c>Games == 0</c> heißt: nichts mehr zu tun.</summary>
    public async Task<BatchResult> IndexBatchAsync(int batchSize = BatchSize, CancellationToken ct = default)
    {
        var clock = Stopwatch.StartNew();
        var games = await _db.LibraryGames.AsNoTracking()
            .Where(g => g.PositionsVersion != CurrentVersion)
            .OrderBy(g => g.Id)
            .Take(batchSize)
            .Select(g => new { g.Id, g.OpeningLine })
            .ToListAsync(ct);
        if (games.Count == 0) return new BatchResult(0, 0, clock.ElapsedMilliseconds);

        var ids = games.Select(g => g.Id).ToList();
        var rows = new List<LibraryGamePosition>(games.Count * LibraryGameReader.OpeningPlies);
        foreach (var g in games)
            foreach (var e in Build(g.OpeningLine))
                rows.Add(new LibraryGamePosition { KeyHash = e.KeyHash, LibraryGameId = g.Id, Ply = e.Ply, NextSan = e.NextSan });

        await DeleteRowsAsync(ids, ct);
        await InsertRowsAsync(rows, ct);
        if (_db.Database.IsRelational())
            await _db.LibraryGames.Where(g => ids.Contains(g.Id))
                .ExecuteUpdateAsync(s => s.SetProperty(g => g.PositionsVersion, CurrentVersion), ct);
        else
        {
            // InMemory (Tests) kennt kein ExecuteUpdate.
            foreach (var g in await _db.LibraryGames.Where(g => ids.Contains(g.Id)).ToListAsync(ct))
                g.PositionsVersion = CurrentVersion;
            await _db.SaveChangesAsync(ct);
        }
        _db.ChangeTracker.Clear();
        return new BatchResult(games.Count, rows.Count, clock.ElapsedMilliseconds);
    }

    /// <summary>Wie viele Partien warten noch auf den Index? (Index auf <see cref="LibraryGame.PositionsVersion"/>.)</summary>
    public Task<int> PendingAsync(CancellationToken ct = default)
        => _db.LibraryGames.CountAsync(g => g.PositionsVersion != CurrentVersion, ct);

    private async Task DeleteRowsAsync(List<int> ids, CancellationToken ct)
    {
        if (!_db.Database.IsRelational())
        {
            _db.LibraryGamePositions.RemoveRange(_db.LibraryGamePositions.Where(p => ids.Contains(p.LibraryGameId)));
            await _db.SaveChangesAsync(ct);
            _db.ChangeTracker.Clear();
            return;
        }
        await _db.LibraryGamePositions.Where(p => ids.Contains(p.LibraryGameId)).ExecuteDeleteAsync(ct);
    }

    private async Task InsertRowsAsync(List<LibraryGamePosition> rows, CancellationToken ct)
    {
        if (rows.Count == 0) return;
        if (!_db.Database.IsRelational())
        {
            // Zugwiederholung: dieselbe Stellung kann zweimal stehen — der Schlüssel trägt den Halbzug, also kein Konflikt.
            _db.LibraryGamePositions.AddRange(rows);
            await _db.SaveChangesAsync(ct);
            _db.ChangeTracker.Clear();
            return;
        }
        // Mehrzeilige INSERTs statt EF-Einzelzeilen (wie RepertoirePositionIndexer). In der Zeile stehen nur Ganzzahlen
        // und Zugnamen, die SafeSan durchgelassen hat (Buchstaben, Ziffern, „=", „-") — kein Fremdtext.
        var sql = new StringBuilder(InsertBatch * 48);
        foreach (var chunk in rows.Chunk(InsertBatch))
        {
            sql.Clear();
            sql.Append("INSERT IGNORE INTO `LibraryGamePositions` (`KeyHash`, `LibraryGameId`, `Ply`, `NextSan`) VALUES ");
            for (var i = 0; i < chunk.Length; i++)
            {
                var p = chunk[i];
                if (i > 0) sql.Append(',');
                sql.Append('(').Append(p.KeyHash).Append(',').Append(p.LibraryGameId).Append(',').Append(p.Ply).Append(',');
                if (p.NextSan == null) sql.Append("NULL");
                else sql.Append('\'').Append(p.NextSan).Append('\'');
                sql.Append(')');
            }
#pragma warning disable EF1003 // nur Ganzzahlen und geprüfte Zugnamen, siehe oben
            await _db.Database.ExecuteSqlRawAsync(sql.ToString(), ct);
#pragma warning restore EF1003
        }
    }
}

/// <summary>
/// Hält den Stellungsindex des Rohbestands aktuell (1.136.0). Beim ersten Start nach dem Deploy ist das der Nachfüll-Lauf
/// über den ganzen Bestand (~130 000 Partien) — im Hintergrund, in Portionen, je Takt höchstens <see cref="StepBudget"/>;
/// der API-Start wartet nicht darauf. Danach kostet ein Takt eine Indexabfrage (nichts zu tun).
/// </summary>
public sealed class LibraryPositionIndexWorker : PeriodicWorker
{
    /// <summary>Arbeitszeit je Takt.</summary>
    public static readonly TimeSpan StepBudget = TimeSpan.FromSeconds(15);

    private readonly ILogger<LibraryPositionIndexWorker> _logger;

    public LibraryPositionIndexWorker(IServiceScopeFactory scopeFactory, ILogger<LibraryPositionIndexWorker> logger)
        : base(scopeFactory, logger) => _logger = logger;

    /// <summary>Alle 20 s nachsehen — neue Partien kommen in Sammlungen über das Einlese-Werkzeug, nicht im Sekundentakt.</summary>
    protected override WorkerSchedule Schedule { get; } = WorkerSchedule.Every(TimeSpan.FromSeconds(20));
    /// <summary>Nach dem Start erst Migration und Aufwärmen durchlassen.</summary>
    protected override WorkerStart Start => WorkerStart.After(TimeSpan.FromSeconds(45));
    protected override void LogFailure(Exception ex) => _logger.LogError(ex, "Stellungsindex des Rohbestands: Lauf fehlgeschlagen");

    protected override Task StepAsync(IServiceProvider services, CancellationToken ct)
        => RunOnceAsync(services.GetRequiredService<LibraryPositionIndexer>(), _logger, StepBudget, ct);

    /// <summary>Ein Takt: Portionen, bis nichts mehr ansteht oder das Budget verbraucht ist. Liefert die Zahl der Partien.</summary>
    internal static async Task<int> RunOnceAsync(LibraryPositionIndexer indexer, ILogger logger, TimeSpan budget,
        CancellationToken ct)
    {
        var clock = Stopwatch.StartNew();
        int games = 0, positions = 0;
        while (clock.Elapsed < budget)
        {
            var r = await indexer.IndexBatchAsync(LibraryPositionIndexer.BatchSize, ct);
            if (r.Games == 0) break;
            games += r.Games;
            positions += r.Positions;
        }
        if (games > 0)
            logger.LogInformation("Stellungsindex Rohbestand: {Games} Partien indiziert ({Positions} Stellungen, {ElapsedMs} ms)",
                games, positions, clock.ElapsedMilliseconds);
        return games;
    }
}
