using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.Data;

namespace RookHub.Api.Services.League;

/// <summary>
/// Die Partie eines Bretts aus den Spielerkarten (<see cref="LeagueFixtureGames.FromProfiles"/>: Datum höchstens
/// <see cref="LeagueFixtureGames.DayTolerance"/> Tage neben dem Rundentermin, Nachnamen beider Farben) — ohne je Aufruf das ganze
/// gespeicherte PGN zu lesen und zu zerlegen (1.086.2, gemeldet 2026-12-01: <c>/verein/uebersicht</c> von Schwaz 7–12 s auf Prod).
/// <para>Warum: Eine Karte trägt ALLE Partien eines Spielers (Prod 01.12.2026: 2 478 Karten, 855 MB PGN, die größte 11 MB — die
/// Großmeister der 1. Bundesliga). Die Vereinsübersicht stellte jede Runde jeder eigenen Liga auf und las dafür je Runde die Karten
/// aller Bretter ohne Vereinspartie: allein die 1. Bundesliga sind 478 MB PGN je Seitenaufruf, jedes Mal ganz zerlegt.</para>
/// <para>Wie: Je Karte und Stand (<see cref="Models.LeaguePlayerProfile.UpdatedAt"/> — jedes Schreiben der Karte setzt ihn neu,
/// dieselbe Regel wie der Karten-Cache in <see cref="LeagueProfileStore"/>) bleiben nur die Partien ab dem 1. Januar des Vorjahres
/// im Speicher (<see cref="Recent.From"/>): Tag, beide Nachnamen und der Text, in der Reihenfolge der Karte — damit ist der
/// erste Treffer derselbe wie beim Durchgehen der ganzen Karte. Ein Rundentermin, dessen Fenster vor <see cref="Recent.From"/>
/// beginnt (alte Saisons), nimmt den alten Weg über das volle PGN. Ob eine Karte noch aktuell ist, sagt eine schmale Abfrage
/// (FIDE-ID + Zeitpunkt), das PGN wird nur für fehlende oder veraltete Karten gelesen.</para>
/// </summary>
public sealed class LeagueProfileRecentGames(AppDbContext db, IMemoryCache? cache = null, Func<DateTime>? now = null)
{
    /// <summary>DI-Schlüssel des eigenen Caches (Größe = gemerkte Partien).</summary>
    public const string CacheServiceKey = "league-profile-recent";
    /// <summary>Größengrenze in Partien — grob 1,5 KB je Partie, also höchstens rund 40 MB.</summary>
    public const long CacheSizeLimit = 25_000;
    internal static readonly TimeSpan CacheIdle = TimeSpan.FromMinutes(30);

    internal sealed record Entry(int Day, string WhiteLast, string BlackLast, string Raw);
    /// <param name="From">Ab diesem Tag sind ALLE Partien der Karte enthalten (ältere fehlen).</param>
    internal sealed record Recent(DateOnly From, List<Entry> Games);
    private sealed record Key(string Fide, DateTime UpdatedAt);

    /// <summary>Ohne Cache (Tests, Schreibwege): nur für die Lebensdauer dieser Instanz gemerkt — der Schlüssel trägt den Stand.</summary>
    private readonly Dictionary<Key, Recent> _local = new();
    private readonly Func<DateTime> _now = now ?? (() => DateTime.UtcNow);

    /// <summary>Ab wann eine neu gelesene Karte vollständig gemerkt wird: 1. Januar des Vorjahres.</summary>
    internal DateOnly Cutoff() => new(_now().Year - 1, 1, 1);

    /// <summary>Eine Abfrage für viele Bretter EINES Rundentermins: lädt die Karten <paramref name="fides"/> und gibt die Suche
    /// je Brett zurück (Weiß, FIDE Weiß, Schwarz, FIDE Schwarz → Partie oder <c>null</c>) — Ergebnis wie
    /// <see cref="LeagueFixtureGames.FromProfiles"/> über die vollen Karten.</summary>
    public async Task<Func<string, string?, string, string?, string?>> ForDateAsync(IReadOnlyCollection<string> fides, DateOnly date,
        CancellationToken ct)
    {
        var first = date.AddDays(-LeagueFixtureGames.DayTolerance);
        if (fides.Count == 0) return (_, _, _, _) => null;
        if (first < Cutoff())
        {
            // Alte Saison: der bisherige Weg über das volle PGN.
            var full = await db.LeaguePlayerProfiles.AsNoTracking().Where(p => fides.Contains(p.FideId))
                .ToDictionaryAsync(p => p.FideId, p => p.Pgn, ct);
            return (w, wf, b, bf) => LeagueFixtureGames.FromProfiles(full, date, w, wf, b, bf);
        }
        var heads = await db.LeaguePlayerProfiles.AsNoTracking().Where(p => fides.Contains(p.FideId))
            .Select(p => new { p.FideId, p.UpdatedAt }).ToListAsync(ct);
        var byFide = new Dictionary<string, Recent>(StringComparer.Ordinal);
        var missing = new List<Key>();
        foreach (var h in heads)
        {
            var key = new Key(h.FideId, h.UpdatedAt);
            if (TryGet(key, out var hit) && hit.From <= first) byFide[h.FideId] = hit;
            else missing.Add(key);
        }
        if (missing.Count > 0)
        {
            var ids = missing.Select(k => k.Fide).ToList();
            var stamps = missing.ToDictionary(k => k.Fide, k => k.UpdatedAt, StringComparer.Ordinal);
            var from = Cutoff();
            await foreach (var row in db.LeaguePlayerProfiles.AsNoTracking().Where(p => ids.Contains(p.FideId))
                               .Select(p => new { p.FideId, p.Pgn, p.UpdatedAt }).AsAsyncEnumerable().WithCancellation(ct))
            {
                var recent = Build(row.Pgn, from);
                byFide[row.FideId] = recent;
                // Nur merken, wenn die Karte zwischen den beiden Abfragen nicht neu geschrieben wurde.
                if (stamps.TryGetValue(row.FideId, out var stamp) && stamp == row.UpdatedAt) Put(new Key(row.FideId, row.UpdatedAt), recent);
            }
        }
        var day = date.DayNumber;
        return (white, whiteFide, black, blackFide) =>
        {
            var wl = LeagueProfileBuilder.LastName(white);
            var bl = LeagueProfileBuilder.LastName(black);
            foreach (var fide in new[] { whiteFide, blackFide })
            {
                if (fide is null || !byFide.TryGetValue(fide, out var recent)) continue;
                foreach (var g in recent.Games)
                    if (Math.Abs(g.Day - day) <= LeagueFixtureGames.DayTolerance && g.WhiteLast == wl && g.BlackLast == bl)
                        return g.Raw;
            }
            return null;
        };
    }

    /// <summary>Die Partien der Karte ab <paramref name="from"/> in ihrer Reihenfolge — zerlegt wie
    /// <see cref="LeagueFixtureGames.FromProfiles"/> (<see cref="LeagueProfileBuilder.Parse"/>, Datum über
    /// <see cref="LeagueAnalysisQueue.DateOf"/>).</summary>
    internal static Recent Build(string? pgn, DateOnly from)
    {
        var games = new List<Entry>();
        foreach (var game in LeagueProfileBuilder.Parse(pgn, "profile"))
        {
            var h = game.Headers;
            if (LeagueAnalysisQueue.DateOf(h.GetValueOrDefault("Date")) is not { } gd || gd < from) continue;
            games.Add(new Entry(gd.DayNumber, LeagueProfileBuilder.LastName(h.GetValueOrDefault("White")),
                LeagueProfileBuilder.LastName(h.GetValueOrDefault("Black")), game.Raw));
        }
        return new Recent(from, games);
    }

    private bool TryGet(Key key, out Recent recent)
    {
        if (cache is not null) return cache.TryGetValue(key, out recent!) && recent is not null;
        return _local.TryGetValue(key, out recent!);
    }

    private void Put(Key key, Recent recent)
    {
        if (cache is null) { _local[key] = recent; return; }
        cache.Set(key, recent, new MemoryCacheEntryOptions { Size = Math.Max(1, recent.Games.Count), SlidingExpiration = CacheIdle });
    }
}
