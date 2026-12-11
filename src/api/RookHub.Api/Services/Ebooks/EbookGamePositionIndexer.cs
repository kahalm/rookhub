using System.Diagnostics;
using System.Text;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.Library;

namespace RookHub.Api.Services.Ebooks;

/// <summary>
/// Baut den Stellungsindex der Buchpartien (<see cref="EbookGamePosition"/>, 1.142.0) — die zweite Quelle von „In welchen
/// Büchern?" neben den erkannten Diagrammen. Je Partie die Stellungen der ersten 30 Halbzüge (bei Fragmenten ab
/// <see cref="EbookGame.StartFen"/>), nachgespielt mit derselben Regel wie der Rohbestand
/// (<see cref="LibraryPositionIndexer.Build"/>), damit ein Schlüssel in beiden Indizes dasselbe heißt.
///
/// <para><b>Wer ist dran:</b> jede Partie mit <see cref="EbookGame.PositionsVersion"/> ≠ <see cref="CurrentVersion"/>.
/// Die Schreiber (<c>PUT /api/admin/ebooks/{id}/games</c>, Text-Erkennung, Opus-Läufe) legen Partien immer NEU an — neue
/// Zeilen stehen auf 0, also muss keiner von ihnen an den Index denken. Die Reste ersetzter Partien räumt die Portion je
/// betroffenem Buch weg (Zeilen des Buchs ohne Partie dahinter); bis dahin blendet die Suche sie über die Partie aus.</para>
/// </summary>
public class EbookGamePositionIndexer
{
    /// <summary>Fassung der Indexregeln. Erhöhen, wenn sich Schlüssel oder Zuschnitt ändern — dann baut der Worker alles neu.</summary>
    public const int CurrentVersion = 1;

    /// <summary>Partien je Portion.</summary>
    public const int BatchSize = 500;

    private const int InsertBatch = 2_000;

    private readonly AppDbContext _db;

    public EbookGamePositionIndexer(AppDbContext db) => _db = db;

    /// <summary>Ergebnis einer Portion; <c>Games == 0</c> heißt: nichts mehr zu tun.</summary>
    public sealed record BatchResult(int Games, int Positions, long ElapsedMs);

    /// <summary>Eine Portion indizieren: die nächsten <paramref name="batchSize"/> Partien mit veralteter Fassung.</summary>
    public async Task<BatchResult> IndexBatchAsync(int batchSize = BatchSize, CancellationToken ct = default)
    {
        var clock = Stopwatch.StartNew();
        var games = await _db.EbookGames.AsNoTracking()
            .Where(g => g.PositionsVersion != CurrentVersion)
            .OrderBy(g => g.Id)
            .Take(batchSize)
            .Select(g => new { g.Id, g.EbookId, g.Moves, g.StartFen })
            .ToListAsync(ct);
        if (games.Count == 0) return new BatchResult(0, 0, clock.ElapsedMilliseconds);

        var ids = games.Select(g => g.Id).ToList();
        var rows = new List<EbookGamePosition>();
        foreach (var g in games)
        {
            // Zugwiederholung: dieselbe Stellung kann in einer Partie zweimal stehen — der Schlüssel trägt den Halbzug.
            foreach (var e in LibraryPositionIndexer.Build(g.Moves, g.StartFen))
                rows.Add(new EbookGamePosition { KeyHash = e.KeyHash, EbookGameId = g.Id, Ply = e.Ply, EbookId = g.EbookId });
        }

        var books = games.Select(g => g.EbookId).Distinct().ToList();
        if (_db.Database.IsRelational())
        {
            await _db.EbookGamePositions.Where(p => ids.Contains(p.EbookGameId)).ExecuteDeleteAsync(ct);
            // Reste ersetzter Partien derselben Bücher (Index auf EbookId).
            await _db.EbookGamePositions
                .Where(p => books.Contains(p.EbookId) && !_db.EbookGames.Any(g => g.Id == p.EbookGameId))
                .ExecuteDeleteAsync(ct);
            await InsertRowsAsync(rows, ct);
            await _db.EbookGames.Where(g => ids.Contains(g.Id))
                .ExecuteUpdateAsync(s => s.SetProperty(g => g.PositionsVersion, CurrentVersion), ct);
        }
        else
        {
            // InMemory (Tests) kennt weder ExecuteDelete noch ExecuteUpdate.
            _db.EbookGamePositions.RemoveRange(_db.EbookGamePositions.Where(p => ids.Contains(p.EbookGameId)
                || (books.Contains(p.EbookId) && !_db.EbookGames.Any(g => g.Id == p.EbookGameId))));
            _db.EbookGamePositions.AddRange(rows);
            foreach (var g in await _db.EbookGames.Where(g => ids.Contains(g.Id)).ToListAsync(ct))
                g.PositionsVersion = CurrentVersion;
            await _db.SaveChangesAsync(ct);
        }
        _db.ChangeTracker.Clear();
        return new BatchResult(games.Count, rows.Count, clock.ElapsedMilliseconds);
    }

    /// <summary>
    /// Zeilen gelöschter Bücher wegräumen (das Löschen eines Buchs kennt diese Tabelle nicht; Partien fallen per Kaskade).
    /// Liest nur die verschiedenen Buch-Ids des Index (Index auf <c>EbookId</c>) — ein paar hundert Werte. Liefert die Zahl
    /// der Bücher, deren Zeilen gelöscht wurden.
    /// </summary>
    public async Task<int> PurgeDeletedBooksAsync(CancellationToken ct = default)
    {
        var gone = await _db.EbookGamePositions.AsNoTracking().Select(p => p.EbookId).Distinct()
            .Where(id => !_db.Ebooks.Any(b => b.Id == id))
            .ToListAsync(ct);
        if (gone.Count == 0) return 0;
        if (_db.Database.IsRelational())
            await _db.EbookGamePositions.Where(p => gone.Contains(p.EbookId)).ExecuteDeleteAsync(ct);
        else
        {
            _db.EbookGamePositions.RemoveRange(_db.EbookGamePositions.Where(p => gone.Contains(p.EbookId)));
            await _db.SaveChangesAsync(ct);
            _db.ChangeTracker.Clear();
        }
        return gone.Count;
    }

    /// <summary>Wie viele Buchpartien warten noch auf den Index?</summary>
    public Task<int> PendingAsync(CancellationToken ct = default)
        => _db.EbookGames.CountAsync(g => g.PositionsVersion != CurrentVersion, ct);

    private async Task InsertRowsAsync(List<EbookGamePosition> rows, CancellationToken ct)
    {
        if (rows.Count == 0) return;
        // Mehrzeilige INSERTs statt EF-Einzelzeilen (wie LibraryPositionIndexer) — nur Ganzzahlen, kein Fremdtext.
        var sql = new StringBuilder(InsertBatch * 40);
        foreach (var chunk in rows.Chunk(InsertBatch))
        {
            sql.Clear();
            sql.Append("INSERT IGNORE INTO `EbookGamePositions` (`KeyHash`, `EbookGameId`, `Ply`, `EbookId`) VALUES ");
            for (var i = 0; i < chunk.Length; i++)
            {
                var p = chunk[i];
                if (i > 0) sql.Append(',');
                sql.Append('(').Append(p.KeyHash).Append(',').Append(p.EbookGameId).Append(',').Append(p.Ply).Append(',')
                    .Append(p.EbookId).Append(')');
            }
#pragma warning disable EF1003 // nur Ganzzahlen, siehe oben
            await _db.Database.ExecuteSqlRawAsync(sql.ToString(), ct);
#pragma warning restore EF1003
        }
    }
}

/// <summary>
/// Hält den Stellungsindex der Buchpartien aktuell (1.142.0). Nach dem Deploy der Nachfüll-Lauf über alle Buchpartien, danach
/// je Takt eine Indexabfrage — und neue Partien eines Buchs (Import, Text-Erkennung, Opus-Lauf) sind spätestens nach einem
/// Takt suchbar. Der API-Start wartet nicht darauf.
/// </summary>
public sealed class EbookGamePositionIndexWorker : PeriodicWorker
{
    /// <summary>Arbeitszeit je Takt.</summary>
    public static readonly TimeSpan StepBudget = TimeSpan.FromSeconds(10);

    private readonly ILogger<EbookGamePositionIndexWorker> _logger;

    public EbookGamePositionIndexWorker(IServiceScopeFactory scopeFactory, ILogger<EbookGamePositionIndexWorker> logger)
        : base(scopeFactory, logger) => _logger = logger;

    protected override WorkerSchedule Schedule { get; } = WorkerSchedule.Every(TimeSpan.FromSeconds(30));
    /// <summary>Nach dem Start erst Migration und Aufwärmen durchlassen.</summary>
    protected override WorkerStart Start => WorkerStart.After(TimeSpan.FromSeconds(50));
    protected override void LogFailure(Exception ex) => _logger.LogError(ex, "Stellungsindex der Buchpartien: Lauf fehlgeschlagen");

    protected override Task StepAsync(IServiceProvider services, CancellationToken ct)
        => RunOnceAsync(services.GetRequiredService<EbookGamePositionIndexer>(), _logger, StepBudget, ct);

    /// <summary>Ein Takt: Portionen, bis nichts mehr ansteht oder das Budget verbraucht ist. Liefert die Zahl der Partien.</summary>
    internal static async Task<int> RunOnceAsync(EbookGamePositionIndexer indexer, ILogger logger, TimeSpan budget, CancellationToken ct)
    {
        var clock = Stopwatch.StartNew();
        int games = 0, positions = 0;
        var purged = await indexer.PurgeDeletedBooksAsync(ct);
        if (purged > 0) logger.LogInformation("Stellungsindex Buchpartien: Zeilen von {Books} gelöschten Büchern entfernt", purged);
        while (clock.Elapsed < budget)
        {
            var r = await indexer.IndexBatchAsync(EbookGamePositionIndexer.BatchSize, ct);
            if (r.Games == 0) break;
            games += r.Games;
            positions += r.Positions;
        }
        if (games > 0)
            logger.LogInformation("Stellungsindex Buchpartien: {Games} Partien indiziert ({Positions} Stellungen, {ElapsedMs} ms)",
                games, positions, clock.ElapsedMilliseconds);
        return games;
    }
}
