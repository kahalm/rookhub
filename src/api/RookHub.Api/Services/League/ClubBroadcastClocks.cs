using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.Games;
using static RookHub.Api.Services.League.ClubPgnText;

namespace RookHub.Api.Services.League;

/// <summary>
/// Nachtrag (1.054.0, Befund 29.11.: „Die Zeiten sollten da sein“): übertragene Vereinspartien (<see cref="LeagueBroadcastImport.Source"/>)
/// bekommen die Uhren (<c>[%clk]</c>) und den Kopf (<see cref="ClubPgnText.ExtraOrder"/>) aus der Lichess-Übertragung, die beim
/// Einspielen bis 1.053.0 wegfielen (<see cref="LeagueBroadcastImport.CleanGames"/> lieferte nur die Züge). Rechnerisch rein bis
/// auf Lesen und Schreiben der Partien; die Übertragung holt der Aufrufer (<see cref="LeagueBroadcastImport.BackfillClubClocksAsync"/>).
/// <list type="bullet">
/// <item>Die Züge der Vereinspartie bleiben IMMER, wie sie sind — auch eine Korrektur von Hand (Prod-Partie 292: Zugreihenfolge
/// korrigiert). Eine Uhr kommt nur dorthin, wo derselbe Zug in derselben Stellung steht (<see cref="ClubGameClocks.Align"/>);
/// die übrigen Halbzüge mit Uhr in der Übertragung werden gemeldet (<see cref="Item.Skipped"/>).</item>
/// <item>Eine schon vorhandene Uhr bleibt (z. B. vom Formular). Titel/Mannschaft einer Seite nur, wenn die FIDE-ID der Übertragung
/// zu dieser Seite passt; eine anonymisierte Partie bekommt nur die neutralen Kopfzeilen.</item>
/// <item>Idempotent: ein zweiter Lauf schreibt dasselbe PGN und zählt die Partie nicht mehr.</item>
/// </list>
/// </summary>
internal sealed class ClubBroadcastClocks(AppDbContext db, ILogger log, GameAnalysisService? analyses)
{
    /// <summary>Eine Partie der Übertragung: Kopfzeilen und Zugtext (mit Kommentaren).</summary>
    internal sealed record SourceGame(IReadOnlyDictionary<string, string> Headers, string MoveText);

    /// <param name="Skipped">Halbzüge (1-basiert) mit Uhr in der Übertragung, die NICHT übernommen wurden (anderer Zug oder andere Stellung).</param>
    internal sealed record Item(int ClubGameId, int ClubId, string White, string Black, int Plies, int ClocksBefore, int ClocksAfter,
        bool HeadersAdded, List<int> Skipped);

    internal sealed record Report(bool DryRun, int Scanned, int Games, int ClocksAdded, int NotInBroadcast, List<int> MissingIds,
        int SkippedPlies, List<Item> Items);

    /// <summary>Die Runden-Kennung einer Partie-Adresse (<c>…/{runde}/{roundId}/{gameId}</c>), sonst <c>null</c>.</summary>
    internal static string? RoundOf(string? gameUrl) => LichessBroadcasts.IdsOf(gameUrl)?.RoundId;

    internal async Task<Report> RunAsync(Func<IReadOnlyList<string>, CancellationToken, Task<IReadOnlyDictionary<string, SourceGame>>> fetch,
        bool dryRun, int? onlyId, CancellationToken ct)
    {
        var q = db.LeagueClubGames.Where(g => g.ArchivedAt == null && g.Source == LeagueBroadcastImport.Source && g.SourceUrl != null);
        if (onlyId is { } only) q = q.Where(g => g.Id == only);
        var games = await q.OrderBy(g => g.Id).ToListAsync(ct);
        var rounds = games.Select(g => RoundOf(g.SourceUrl)).Where(r => r != null).Select(r => r!).Distinct(StringComparer.Ordinal).ToList();
        var source = rounds.Count == 0 ? new Dictionary<string, SourceGame>() : await fetch(rounds, ct);
        var items = new List<Item>();
        var missing = new List<int>();
        foreach (var g in games)
        {
            if (!source.TryGetValue(g.SourceUrl!, out var src)) { missing.Add(g.Id); continue; }
            var (pgn, item) = Merge(g, src);
            if (pgn == g.Pgn) continue;
            items.Add(item);
            if (dryRun) continue;
            g.Pgn = pgn;
            await db.SaveChangesAsync(ct);
            if (analyses != null) await analyses.SyncClubGameAsync(g, ct);
        }
        var report = new Report(dryRun, games.Count, items.Count, items.Sum(i => i.ClocksAfter - i.ClocksBefore), missing.Count, missing,
            items.Sum(i => i.Skipped.Count), items);
        log.LogInformation("Vereins-Datenbank: Uhren aus der Übertragung {Mode} — {Games} von {Scanned} Partien, {Clocks} Uhren, "
            + "{Skipped} Halbzüge übersprungen (andere Zugfolge), {Missing} nicht in der Übertragung",
            dryRun ? "(Probelauf)" : "nachgetragen", report.Games, report.Scanned, report.ClocksAdded, report.SkippedPlies, report.NotInBroadcast);
        return report;
    }

    /// <summary>Das neue PGN der Vereinspartie mit den Uhren und dem Kopf der Übertragung (rein). Gleich dem alten = nichts zu tun.</summary>
    internal static (string Pgn, Item Item) Merge(LeagueClubGame g, SourceGame src)
    {
        var moveText = PgnParser.SplitGames(g.Pgn).FirstOrDefault().MoveText ?? string.Empty;
        var sans = PgnParser.ExtractMainlineSans(moveText);
        var old = PgnClock.Aligned(moveText, sans.Count) ?? new List<int?>();
        var (srcSans, srcClocks, _) = Tournaments.Live.LiveGameParser.Scan(src.MoveText);
        var aligned = ClubGameClocks.Align(srcSans, srcClocks, sans);
        var merged = new List<int?>(sans.Count);
        var skipped = new List<int>();
        for (var i = 0; i < sans.Count; i++)
        {
            var have = i < old.Count ? old[i] : null;
            merged.Add(have ?? aligned[i]);
            if (have == null && aligned[i] == null && i < srcClocks.Count && srcClocks[i] != null) skipped.Add(i + 1);
        }
        var kept = ExtraHeaders(g, null);
        var head = new Dictionary<string, string>(kept, StringComparer.Ordinal);
        string? H(string k) => src.Headers.FirstOrDefault(kv => string.Equals(kv.Key, k, StringComparison.OrdinalIgnoreCase)).Value?.Trim();
        // Eine Seite der Übertragung gehört nur dann zu dieser Seite der Vereinspartie, wenn die FIDE-ID passt (ohne FIDE-ID: der Name).
        bool Same(string side, string? fide, string name) =>
            H(side + "FideId") is { Length: > 0 } f ? f == fide : LeagueNames.NameKey(H(side) ?? "") == LeagueNames.NameKey(name);
        var white = Same("White", g.WhiteFide, g.White);
        var black = Same("Black", g.BlackFide, g.Black);
        foreach (var k in ExtraOrder)
        {
            if (H(k) is not { Length: > 0 } v || v == "?") continue;
            if (k.StartsWith("White", StringComparison.Ordinal) && !white) continue;
            if (k.StartsWith("Black", StringComparison.Ordinal) && !black) continue;
            if (k == "GameURL" && !(white && black)) continue;
            head.TryAdd(k, v);
        }
        var pgn = PgnOf(g, sans, merged, head);
        var item = new Item(g.Id, g.ClubId, g.White, g.Black, sans.Count, old.Count(c => c != null), merged.Count(c => c != null),
            ExtraHeaders(new LeagueClubGame { Pgn = pgn, White = g.White, Black = g.Black, Anonymized = g.Anonymized }, null).Count > kept.Count,
            skipped);
        return (pgn, item);
    }
}
