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
/// deren Spieler, wo sie selbst keinen oder keine FIDE-ID hat, dazu Elo, Turnier, Runde und ECO, wo sie ihr fehlen. Partien und Jahre der beteiligten Spieler werden neu gezählt;
/// <see cref="PrepPlayer.MaxElo"/> steigt höchstens (nachgetragene Elo). Nicht neben einem laufenden Einlesen starten.</para>
/// </summary>
public sealed class PrepDedupeService(AppDbContext db, ILogger<PrepDedupeService>? log = null)
{
    /// <summary>Zug-Hashes mit mehreren Partien je Portion.</summary>
    public const int DefaultTake = 2000, MaxTake = 10_000;
    /// <summary>Beispiele je Portion.</summary>
    public const int MaxExamples = 20;
    private const int InBatch = 1000;

    /// <summary>Eine Fassung eines Paars, wie sie VOR diesem Zusammenführen dasteht — mit den Ids genug, um es zurückzuholen: Züge,
    /// Datum und Ergebnis sind in beiden Fassungen gleich.</summary>
    public sealed record GameVersion(long Id, string? White, string? WhiteFideId, string? Black, string? BlackFideId, byte Sources,
        short? WhiteElo, short? BlackElo, string? Event, string? Site, string? Round, string? Eco, int? WhiteId, int? BlackId, int? EventId);

    public sealed record MergedPair(int PlayedOn, string Result, short Plies, GameVersion Kept, GameVersion Removed);

    /// <param name="Groups">Geprüfte Zug-Hashes mit mehreren Partien.</param>
    /// <param name="Moved">Seiten, die zum Spieler der anderen Fassung wandern.</param>
    /// <param name="Players">Spieler, deren Zähler neu bestimmt werden.</param>
    /// <param name="Pairs">Alle Paare der Portion, in der Reihenfolge des Zusammenführens.</param>
    /// <param name="Next">Marke für die nächste Portion, <c>null</c> = fertig.</param>
    public sealed record Portion(bool DryRun, int Groups, int Removed, int Moved, int Players, IReadOnlyList<MergedPair> Pairs,
        long? Next, int Millis)
    {
        public IEnumerable<MergedPair> Examples => Pairs.Take(MaxExamples);
    }

    /// <summary>Was das Zusammenführen an einer Zeile ändern kann.</summary>
    private sealed record Fields(int? WhiteId, int? BlackId, byte Sources, short? WhiteElo, short? BlackElo, int? EventId, string? Round, string? Eco);

    private sealed class Row(long id, long movesHash, short plies, int playedOn, byte result, Fields stored)
    {
        public long Id { get; } = id;
        public (long, short, int, byte) Key { get; } = (movesHash, plies, playedOn, result);
        public short Plies { get; } = plies;
        public int PlayedOn { get; } = playedOn;
        public byte Result { get; } = result;
        public Fields Stored { get; } = stored;
        public Fields Now { get; set; } = stored;
        public PrepPgn.Side? White { get; set; }
        public PrepPgn.Side? Black { get; set; }

        public int FideIds => (White?.FideId is null ? 0 : 1) + (Black?.FideId is null ? 0 : 1);
        public int Known => (White is null ? 0 : 1) + (Black is null ? 0 : 1);
        public bool Changed => Now != Stored;
        public GameVersion Snapshot(IReadOnlyDictionary<int, (string Name, string? Site)> events)
        {
            var e = Now.EventId is { } i && events.TryGetValue(i, out var found) ? found : default;
            return new(Id, White?.Name, White?.FideId, Black?.Name, Black?.FideId, Now.Sources, Now.WhiteElo, Now.BlackElo,
                string.IsNullOrEmpty(e.Name) ? null : e.Name, e.Site, Now.Round, Now.Eco, Now.WhiteId, Now.BlackId, Now.EventId);
        }
    }

    private sealed class Plan
    {
        public List<Row> Removed { get; } = new();
        public List<Row> Kept { get; } = new();
        public List<MergedPair> Pairs { get; } = new();
        public Dictionary<int, (string Name, string? Site)> Events { get; } = new();
        public int Moved { get; set; }

        /// <summary>Spieler, die eine Partie verlieren oder bekommen.</summary>
        public List<int?> Players() => Removed.Concat(Kept)
            .SelectMany(r => new[] { r.Stored.WhiteId, r.Stored.BlackId, r.Now.WhiteId, r.Now.BlackId })
            .Where(id => id is not null).Distinct().ToList();

        /// <summary>Höchste nachgetragene Elo je Spieler.</summary>
        public Dictionary<int, short> FilledElos() => Kept
            .SelectMany(r => new (int? Id, short? Old, short? New)[] { (r.Now.WhiteId, r.Stored.WhiteElo, r.Now.WhiteElo), (r.Now.BlackId, r.Stored.BlackElo, r.Now.BlackElo) })
            .Where(x => x is { Id: not null, Old: null, New: not null })
            .GroupBy(x => x.Id!.Value).ToDictionary(g => g.Key, g => g.Max(x => x.New!.Value));
    }

    /// <param name="to">Nur Hashes bis hier (einschließlich): <c>next</c> eines Probelaufs. So trifft der echte Lauf dieselben
    /// Paare, die der Aufrufer schon aufgeschrieben hat, auch wenn er nach einer verlorenen Antwort wiederholt wird.</param>
    public async Task<Portion> RunAsync(long? after, int take, bool dryRun, CancellationToken ct, long? to = null)
    {
        var sw = Stopwatch.StartNew();
        if (db.Database.IsRelational()) db.Database.SetCommandTimeout(600);
        var games = db.PrepGames.AsNoTracking();
        if (after is { } a) games = games.Where(g => g.MovesHash > a);
        if (to is { } t) games = games.Where(g => g.MovesHash <= t);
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

        var portion = new Portion(dryRun, hashes.Count, plan.Removed.Count, plan.Moved, plan.Players().Count, plan.Pairs,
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
                .Select(g => new { g.Id, g.MovesHash, g.Plies, g.PlayedOn, g.Result, g.WhiteId, g.BlackId, g.Sources, g.WhiteElo, g.BlackElo, g.EventId, g.Round, g.Eco }).ToListAsync(ct);
            rows.AddRange(found.Select(g => new Row(g.Id, g.MovesHash, g.Plies, g.PlayedOn!.Value, g.Result,
                new Fields(g.WhiteId, g.BlackId, g.Sources, g.WhiteElo, g.BlackElo, g.EventId, g.Round, g.Eco))));
        }
        var groups = rows.GroupBy(r => r.Key).Where(g => g.Count() > 1).Select(g => g.ToList()).ToList();

        var players = new Dictionary<int, (string Name, string? Fide)>();
        foreach (var part in groups.SelectMany(g => g).SelectMany(r => new[] { r.Now.WhiteId, r.Now.BlackId }).OfType<int>().Distinct().Chunk(InBatch))
        {
            var chunk = part.ToList();
            foreach (var p in await db.PrepPlayers.AsNoTracking().Where(p => chunk.Contains(p.Id))
                         .Select(p => new { p.Id, p.Name, p.FideId }).ToListAsync(ct))
                players[p.Id] = (p.Name, p.FideId);
        }

        var plan = new Plan();
        foreach (var part in groups.SelectMany(g => g).Select(r => r.Now.EventId).OfType<int>().Distinct().Chunk(InBatch))
        {
            var chunk = part.ToList();
            foreach (var e in await db.PrepEvents.AsNoTracking().Where(e => chunk.Contains(e.Id)).Select(e => new { e.Id, e.Name, e.Site }).ToListAsync(ct))
                plan.Events[e.Id] = (e.Name, e.Site);
        }
        foreach (var group in groups)
        {
            foreach (var r in group)
            {
                r.White = PrepImportService.StoredSide(r.Now.WhiteId, players);
                r.Black = PrepImportService.StoredSide(r.Now.BlackId, players);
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
            plan.Pairs.Add(new MergedPair(kept.PlayedOn, PrepResult.Text(kept.Result), kept.Plies, kept.Snapshot(plan.Events), removed.Snapshot(plan.Events)));
            var (k, r) = (kept.Now, removed.Now);
            kept.Now = k with
            {
                Sources = (byte)(k.Sources | r.Sources), WhiteElo = k.WhiteElo ?? r.WhiteElo, BlackElo = k.BlackElo ?? r.BlackElo,
                EventId = k.EventId ?? r.EventId, Round = k.Round ?? r.Round, Eco = k.Eco ?? r.Eco,
            };
            if (PrepPgn.Better(removed.White, kept.White)) { kept.White = removed.White; kept.Now = kept.Now with { WhiteId = r.WhiteId }; plan.Moved++; }
            if (PrepPgn.Better(removed.Black, kept.Black)) { kept.Black = removed.Black; kept.Now = kept.Now with { BlackId = r.BlackId }; plan.Moved++; }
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
            var g = new PrepGame { Id = r.Id };
            Set(g, r.Stored);
            db.PrepGames.Attach(g);
            Set(g, r.Now);
        }
        db.PrepGames.RemoveRange(plan.Removed.Select(r => new PrepGame { Id = r.Id }));
        await db.SaveChangesAsync(ct);
        db.ChangeTracker.Clear();

        var elos = plan.FilledElos();
        foreach (var part in plan.Players().Chunk(InBatch)) await RecountAsync(part.ToList(), elos, ct);
        db.ChangeTracker.Clear();
        return plan;
    }

    private static void Set(PrepGame g, Fields f)
    {
        (g.WhiteId, g.BlackId, g.Sources) = (f.WhiteId, f.BlackId, f.Sources);
        (g.WhiteElo, g.BlackElo, g.EventId, g.Round, g.Eco) = (f.WhiteElo, f.BlackElo, f.EventId, f.Round, f.Eco);
    }

    /// <summary>Partien und Jahre aus dem Bestand — nur über die Indizes (Spieler, Datum), ohne die Zeilen zu lesen.</summary>
    private async Task RecountAsync(List<int?> ids, Dictionary<int, short> elos, CancellationToken ct)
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
            if (elos.TryGetValue(p.Id, out var elo) && !(p.MaxElo >= elo)) p.MaxElo = elo;
        }
        await db.SaveChangesAsync(ct);
    }
}
