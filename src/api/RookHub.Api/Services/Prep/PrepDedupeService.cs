using System.Diagnostics;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Prep;

/// <summary>
/// Vorhandene Dubletten des Bestands nach <see cref="PrepPgn.SameLongGame"/> zusammenführen — das Einlesen erkennt sie erst
/// seit dieser Regel, der Bestand ist älter. Eine Portion je Aufruf (<c>POST /api/prep/admin/dedupe</c>, Skript
/// <c>scripts/prep-dedupe.py</c>), aufsteigend nach <see cref="PrepGame.MovesHash"/>: Partien mit gleichem Hash liegen immer in
/// derselben Portion. Jede Portion ist eine Transaktion; ein abgebrochener oder wiederholter Lauf findet nur, was noch offen ist.
///
/// <para>Es bleibt die Fassung mit (mehr) FIDE-IDs, bei Gleichstand die ältere. Sie übernimmt die Quellen-Bits der anderen und
/// deren Spieler, wo sie selbst keine FIDE-ID hat. Partien und Jahre der beteiligten Spieler werden neu gezählt;
/// <see cref="PrepPlayer.MaxElo"/> bleibt. Nicht neben einem laufenden Einlesen starten.</para>
/// </summary>
public sealed class PrepDedupeService(AppDbContext db, ILogger<PrepDedupeService>? log = null)
{
    /// <summary>Zug-Hashes mit mehreren Partien je Portion.</summary>
    public const int DefaultTake = 2000, MaxTake = 10_000;
    /// <summary>Beispiele je Portion.</summary>
    public const int MaxExamples = 20;
    private const int InBatch = 1000;

    /// <summary>Eine Fassung in einem Beispiel, wie sie VOR dem Zusammenführen dasteht.</summary>
    public sealed record GameVersion(long Id, string? White, string? WhiteFideId, string? Black, string? BlackFideId, byte Sources);

    public sealed record Example(int PlayedOn, string Result, short Plies, GameVersion Kept, GameVersion Removed);

    /// <param name="Groups">Geprüfte Zug-Hashes mit mehreren Partien.</param>
    /// <param name="Moved">Seiten, die zum Spieler der anderen Fassung wandern.</param>
    /// <param name="Players">Spieler, deren Zähler neu bestimmt werden.</param>
    /// <param name="Next">Marke für die nächste Portion, <c>null</c> = fertig.</param>
    public sealed record Portion(bool DryRun, int Groups, int Removed, int Moved, int Players, IReadOnlyList<Example> Examples,
        long? Next, int Millis);

    private sealed class Row(long id, long movesHash, short plies, int playedOn, byte result, int? whiteId, int? blackId, byte sources)
    {
        public long Id { get; } = id;
        public (long, short, int, byte) Key { get; } = (movesHash, plies, playedOn, result);
        public short Plies { get; } = plies;
        public int PlayedOn { get; } = playedOn;
        public byte Result { get; } = result;
        public (int? White, int? Black, byte Sources) Stored { get; } = (whiteId, blackId, sources);
        public int? WhiteId { get; set; } = whiteId;
        public int? BlackId { get; set; } = blackId;
        public byte Sources { get; set; } = sources;
        public PrepPgn.Side? White { get; set; }
        public PrepPgn.Side? Black { get; set; }

        public int FideIds => (White?.FideId is null ? 0 : 1) + (Black?.FideId is null ? 0 : 1);
        public int Known => (White is null ? 0 : 1) + (Black is null ? 0 : 1);
        public bool Changed => (WhiteId, BlackId, Sources) != Stored;
        public GameVersion Snapshot() => new(Id, White?.Name, White?.FideId, Black?.Name, Black?.FideId, Sources);
    }

    private sealed class Plan
    {
        public List<Row> Removed { get; } = new();
        public List<Row> Kept { get; } = new();
        public List<Example> Examples { get; } = new();
        public int Moved { get; set; }

        /// <summary>Spieler, die eine Partie verlieren oder bekommen.</summary>
        public List<int?> Players() => Removed.Concat(Kept)
            .SelectMany(r => new[] { r.Stored.White, r.Stored.Black, r.WhiteId, r.BlackId })
            .Where(id => id is not null).Distinct().ToList();
    }

    public async Task<Portion> RunAsync(long? after, int take, bool dryRun, CancellationToken ct)
    {
        var sw = Stopwatch.StartNew();
        if (db.Database.IsRelational()) db.Database.SetCommandTimeout(600);
        var games = db.PrepGames.AsNoTracking();
        if (after is { } a) games = games.Where(g => g.MovesHash > a);
        var hashes = await games.GroupBy(g => g.MovesHash).Where(x => x.Count() > 1).Select(x => x.Key)
            .OrderBy(h => h).Take(take).ToListAsync(ct);

        Plan plan = new();
        if (dryRun) plan = await PlanAsync(hashes, ct);
        else if (!db.Database.IsRelational()) plan = await ApplyAsync(hashes, ct);
        else
            await db.Database.CreateExecutionStrategy().ExecuteAsync(async () =>
            {
                await using var tx = await db.Database.BeginTransactionAsync(ct);
                plan = await ApplyAsync(hashes, ct);
                await tx.CommitAsync(ct);
            });

        var portion = new Portion(dryRun, hashes.Count, plan.Removed.Count, plan.Moved, plan.Players().Count, plan.Examples,
            hashes.Count == take ? hashes[^1] : null, (int)sw.ElapsedMilliseconds);
        log?.LogInformation("Prep-Dubletten{DryRun} ab {After}: {Groups} Zugfolgen geprüft, {Removed} Partien zusammengeführt, {Moved} Seiten gewandert in {Millis} ms",
            dryRun ? " (Probelauf)" : "", after, portion.Groups, portion.Removed, portion.Moved, portion.Millis);
        return portion;
    }

    // ── Entscheiden ────────────────────────────────────────────────────────────────────────────────────────────────

    private async Task<Plan> PlanAsync(List<long> hashes, CancellationToken ct)
    {
        var rows = new List<Row>();
        foreach (var part in hashes.Chunk(InBatch))
        {
            var chunk = part.ToList();
            var found = await db.PrepGames.AsNoTracking()
                .Where(g => chunk.Contains(g.MovesHash) && g.Plies >= PrepPgn.LongGamePlies && g.PlayedOn != null && g.PlayedOn % 100 != 0)
                .Select(g => new { g.Id, g.MovesHash, g.Plies, g.PlayedOn, g.Result, g.WhiteId, g.BlackId, g.Sources }).ToListAsync(ct);
            rows.AddRange(found.Select(g => new Row(g.Id, g.MovesHash, g.Plies, g.PlayedOn!.Value, g.Result, g.WhiteId, g.BlackId, g.Sources)));
        }
        var groups = rows.GroupBy(r => r.Key).Where(g => g.Count() > 1).Select(g => g.ToList()).ToList();

        var players = new Dictionary<int, (string Name, string? Fide)>();
        foreach (var part in groups.SelectMany(g => g).SelectMany(r => new[] { r.WhiteId, r.BlackId }).OfType<int>().Distinct().Chunk(InBatch))
        {
            var chunk = part.ToList();
            foreach (var p in await db.PrepPlayers.AsNoTracking().Where(p => chunk.Contains(p.Id))
                         .Select(p => new { p.Id, p.Name, p.FideId }).ToListAsync(ct))
                players[p.Id] = (p.Name, p.FideId);
        }

        var plan = new Plan();
        foreach (var group in groups)
        {
            foreach (var r in group)
            {
                r.White = PrepImportService.StoredSide(r.WhiteId, players);
                r.Black = PrepImportService.StoredSide(r.BlackId, players);
            }
            Merge(group, plan);
        }
        return plan;
    }

    /// <summary>Führt eine Gruppe (gleiche Züge, gleicher Tag, gleiches Ergebnis) zusammen, bis kein Paar mehr passt: bekommt die
    /// bleibende Fassung einen Spieler mit FIDE-ID, kann sie danach zu einer weiteren passen oder nicht mehr passen.</summary>
    private static void Merge(List<Row> group, Plan plan)
    {
        var open = group.OrderByDescending(r => r.FideIds).ThenByDescending(r => r.Known).ThenBy(r => r.Id).ToList();
        while (Pair(open) is var (kept, removed))
        {
            if (plan.Examples.Count < MaxExamples)
                plan.Examples.Add(new Example(kept.PlayedOn, PrepResult.Text(kept.Result), kept.Plies, kept.Snapshot(), removed.Snapshot()));
            kept.Sources |= removed.Sources;
            if (Better(removed.White, kept.White)) { (kept.White, kept.WhiteId) = (removed.White, removed.WhiteId); plan.Moved++; }
            if (Better(removed.Black, kept.Black)) { (kept.Black, kept.BlackId) = (removed.Black, removed.BlackId); plan.Moved++; }
            open.Remove(removed);
            plan.Removed.Add(removed);
        }
        plan.Kept.AddRange(open.Where(r => r.Changed));
    }

    private static (Row Kept, Row Removed)? Pair(List<Row> open)
    {
        for (var i = 0; i < open.Count; i++)
            for (var j = i + 1; j < open.Count; j++)
                if (PrepPgn.SameLongGame(open[i].Plies, (open[i].PlayedOn, open[i].Result, open[i].White, open[i].Black),
                        (open[j].PlayedOn, open[j].Result, open[j].White, open[j].Black)))
                    return (open[i], open[j]);
        return null;
    }

    private static bool Better(PrepPgn.Side? other, PrepPgn.Side? own) =>
        other is not null && (own is null || (own.FideId is null && other.FideId is not null));

    // ── Schreiben ──────────────────────────────────────────────────────────────────────────────────────────────────

    /// <summary>Wiederholbar (Execution-Strategy): entscheidet jedes Mal neu und beginnt mit leerem Tracker.</summary>
    private async Task<Plan> ApplyAsync(List<long> hashes, CancellationToken ct)
    {
        db.ChangeTracker.Clear();
        var plan = await PlanAsync(hashes, ct);
        if (plan.Removed.Count == 0) return plan;

        // Stellvertreter statt geladener Zeilen: die Züge (der größte Teil einer Zeile) braucht hier niemand.
        foreach (var r in plan.Kept)
        {
            var g = db.PrepGames.Attach(new PrepGame { Id = r.Id, WhiteId = r.Stored.White, BlackId = r.Stored.Black, Sources = r.Stored.Sources }).Entity;
            (g.WhiteId, g.BlackId, g.Sources) = (r.WhiteId, r.BlackId, r.Sources);
        }
        db.PrepGames.RemoveRange(plan.Removed.Select(r => new PrepGame { Id = r.Id }));
        await db.SaveChangesAsync(ct);
        db.ChangeTracker.Clear();

        foreach (var part in plan.Players().Chunk(InBatch)) await RecountAsync(part.ToList(), ct);
        db.ChangeTracker.Clear();
        return plan;
    }

    /// <summary>Partien und Jahre aus dem Bestand — nur über die Indizes (Spieler, Datum), ohne die Zeilen zu lesen.</summary>
    private async Task RecountAsync(List<int?> ids, CancellationToken ct)
    {
        var white = await db.PrepGames.Where(g => ids.Contains(g.WhiteId)).GroupBy(g => g.WhiteId)
            .Select(x => new { x.Key, Games = x.Count(), First = x.Min(g => g.PlayedOn), Last = x.Max(g => g.PlayedOn) }).ToListAsync(ct);
        var black = await db.PrepGames.Where(g => ids.Contains(g.BlackId)).GroupBy(g => g.BlackId)
            .Select(x => new { x.Key, Games = x.Count(), First = x.Min(g => g.PlayedOn), Last = x.Max(g => g.PlayedOn) }).ToListAsync(ct);
        var counted = white.Concat(black).ToLookup(x => x.Key);
        foreach (var p in await db.PrepPlayers.Where(p => ids.Contains(p.Id)).ToListAsync(ct))
        {
            p.Games = counted[p.Id].Sum(x => x.Games);
            p.FirstYear = (short?)(counted[p.Id].Min(x => x.First) / 10000);
            p.LastYear = (short?)(counted[p.Id].Max(x => x.Last) / 10000);
        }
        await db.SaveChangesAsync(ct);
    }
}
