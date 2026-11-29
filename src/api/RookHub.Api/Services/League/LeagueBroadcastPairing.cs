using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.Models;

namespace RookHub.Api.Services.League;

/// <summary>
/// Brettpaarung einer ÜBERTRAGENEN Vereinspartie über die Runde der Übertragung (1.048.0). Anlass Prod 28.11.2026, Bundesliga
/// Runde 4: von sechs übertragenen Partien hingen nur vier an einem Brett — 287 (Hagner–Wagner) trug in der Übertragung den
/// Tag 10.11. statt 28.11. (die Suche über FIDE-ID + Rundentermin ±3 Tage fand nichts), 288 (Borrmann–de Francesco) kam, als die
/// Bretter der Runde noch leer waren, und die vorläufige Zuordnung schätzte Brett 4 statt 6 (Farbe + Meldereihenfolge: Schwaz hatte
/// an 2, 4 und 6 Schwarz), und 291 (Pechac–Deglmann) fand danach kein freies Brett mit Schwarz mehr (2 und 4 belegt, 6 von einer
/// falsch zugeordneten anonymen Partie). Die Übertragung sagt es aber selbst: <c>Round "4.6"</c> = Runde 4, Brett 6.
/// <list type="bullet">
/// <item><b>Besetzte Bretter</b>: in der Runde der Übertragung (nur die Rundenzahl, der Tag zählt nicht) ein Brett einer EIGENEN
/// Begegnung, an dem BEIDE Spieler mit ihrer FIDE-ID in ihren Farben sitzen — genau eines in den Ligen der Saison.</item>
/// <item><b>Leere Bretter</b> (Aufstellung noch nicht bei chess-results): das Brett aus der Übertragung, wenn dort der Verein die Farbe
/// des eigenen Spielers hat und der Gegner in der Meldeliste der GEGNERISCHEN Mannschaft steht — genau eines.</item>
/// </list>
/// Sonst nichts (dann gilt wie bisher <see cref="LeaguePairingFinder"/>). Ein Brett aus der Übertragung schlägt die Schätzung der
/// vorläufigen Zuordnung.
/// </summary>
public static class LeagueBroadcastPairing
{
    /// <summary>„4.6" → (4, 6), „4" → (4, null); sonst <c>null</c>.</summary>
    public static (int Round, int? Board)? ParseRound(string? sourceRound)
    {
        if (string.IsNullOrWhiteSpace(sourceRound)) return null;
        var parts = sourceRound.Trim().Split('.');
        if (parts.Length is < 1 or > 2 || !int.TryParse(parts[0], out var r) || r <= 0) return null;
        if (parts.Length == 1) return (r, null);
        return int.TryParse(parts[1], out var b) && b > 0 ? (r, b) : null;
    }

    private static string? Blank(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();

    /// <summary>Sitzen BEIDE Spieler der Partie (FIDE-ID) in ihren Farben an diesem besetzten Brett?</summary>
    public static bool BothSeated(LeagueGame g, string? whiteFide, string? blackFide)
    {
        if (whiteFide is null || blackFide is null || LeagueGameLinks.IsOpen(g)) return false;
        var homeWhite = g.HomeColor != "s";
        var (w, b) = homeWhite ? (g.HomeFide, g.AwayFide) : (g.AwayFide, g.HomeFide);
        return w == whiteFide && b == blackFide;
    }

    /// <summary>Die Brettpaarungen für die übertragenen Partien <paramref name="games"/> (nur solche mit <see cref="LeagueClubGame.SourceRound"/>;
    /// ungespeicherte gehen auch). Fehlt eine Partie im Ergebnis, ist sie so nicht eindeutig bestimmbar.</summary>
    public static async Task<Dictionary<LeagueClubGame, LeagueGame>> PickAsync(AppDbContext db, LeagueClub club,
        IReadOnlyList<LeagueClubGame> games, CancellationToken ct, int? onlyTnr = null)
    {
        var result = new Dictionary<LeagueClubGame, LeagueGame>(ReferenceEqualityComparer.Instance);
        var wanted = games.Select(g => (Game: g, Round: ParseRound(g.SourceRound), Year: g.PlayedOn?.Year ?? g.Year))
            .Where(x => x.Round is not null && x.Year is not null).ToList();
        if (wanted.Count == 0) return result;
        var tournaments = await db.LeagueTournaments.AsNoTracking()
            .Where(t => onlyTnr == null || t.Tnr == onlyTnr).Select(t => new { t.Tnr, t.Season, t.Source }).ToListAsync(ct);
        var rounds = wanted.Select(x => x.Round!.Value.Round).Distinct().ToList();
        foreach (var group in wanted.GroupBy(x => x.Year!.Value))
        {
            var tnrs = tournaments.Where(t => LeaguePairingFinder.InSeason(t.Season, group.Key)).Select(t => t.Tnr).ToList();
            if (tnrs.Count == 0) continue;
            var boards = (await db.LeagueGames.AsNoTracking()
                    .Where(g => tnrs.Contains(g.Tnr) && rounds.Contains(g.Round) && g.Forfeit == 0).ToListAsync(ct))
                .Where(g => club.OwnsTeam(g.HomeTeam) || club.OwnsTeam(g.AwayTeam)).ToList();
            if (boards.Count == 0) continue;
            var boardTnrs = boards.Select(b => b.Tnr).Distinct().ToList();
            var roster = (await db.LeaguePlayers.AsNoTracking().Where(p => boardTnrs.Contains(p.Tnr) && p.FideId != null)
                    .Select(p => new { p.Tnr, p.Team, p.FideId }).ToListAsync(ct))
                .Select(p => (p.Tnr, p.Team, p.FideId!)).ToHashSet();
            var sources = tournaments.ToDictionary(t => t.Tnr, t => t.Source);
            foreach (var (g, round, _) in group)
            {
                var (r, board) = round!.Value;
                var (wf, bf) = (Blank(g.WhiteFide ?? g.WhiteRealFide), Blank(g.BlackFide ?? g.BlackRealFide));
                var seated = boards.Where(x => x.Round == r && BothSeated(x, wf, bf)).ToList();
                if (seated.Count == 1) { result[g] = seated[0]; continue; }
                if (seated.Count > 1 || board is null) continue;
                var open = boards.Where(x => x.Round == r && x.Board == board && LeagueGameLinks.IsOpen(x)).Where(x =>
                {
                    var homeOwn = club.OwnsTeam(x.HomeTeam);
                    var opp = homeOwn ? x.AwayTeam : x.HomeTeam;
                    var homeWhite = string.IsNullOrEmpty(x.HomeColor)
                        ? LeaguePairingFinder.HomeWhiteByRule(sources.GetValueOrDefault(x.Tnr), x.Board) : x.HomeColor != "s";
                    var ownWhite = homeOwn == homeWhite;
                    var oppFide = ownWhite ? bf : wf;
                    return oppFide is not null && roster.Contains((x.Tnr, opp, oppFide));
                }).ToList();
                if (open.Count == 1) result[g] = open[0];
            }
        }
        return result;
    }

    public sealed record RecheckResult(int Moved, int Released, int Linked);

    /// <summary>
    /// Nach dem Ersetzen einer Liga (aus <see cref="LeagueGameLinks.RelinkAsync"/>): (1) FESTE Zuordnungen der Liga, deren Brett jetzt
    /// andere Spieler zeigt — jede bekannte FIDE-ID der Partie widerspricht der des Bretts in ihrer Farbe (mindestens ein Vergleich, kein
    /// Treffer) —, auf das Brett derselben Begegnung umhängen, an dem sie sitzen, sonst lösen (Prod 28.11.: 288 hing an Brett 4, dort
    /// saßen Deglmann–Pechac; die anonyme 283 an Brett 6, dort saßen De Francesco–Borrmann). (2) Übertragene Partien ohne Zuordnung
    /// über die Runde der Übertragung neu suchen (<see cref="PickAsync"/>, nur besetzte Bretter dieser Liga). Speichert selbst.
    /// </summary>
    public static async Task<RecheckResult> RecheckAsync(AppDbContext db, int? tnr, CancellationToken ct, ILogger? log = null)
    {
        log ??= NullLogger.Instance;
        int moved = 0, released = 0, linked = 0;
        var rows = await db.LeagueClubGames.IgnoreQueryFilters()
            .Where(c => !c.LeaguePairingProvisional && c.ArchivedAt == null && c.LeagueTnr != null && c.LeagueRound != null
                        && c.LeagueMatchNo != null && c.LeagueBoard != null)
            .Where(c => tnr == null || c.LeagueTnr == tnr).ToListAsync(ct);
        if (rows.Count > 0)
        {
            var tnrs = rows.Select(c => c.LeagueTnr!.Value).Distinct().ToList();
            var rounds = rows.Select(c => c.LeagueRound!.Value).Distinct().ToList();
            var boards = await db.LeagueGames.AsNoTracking().Where(g => tnrs.Contains(g.Tnr) && rounds.Contains(g.Round)).ToListAsync(ct);
            foreach (var c in rows)
            {
                var key = LeagueGameLinks.KeyOf(c)!.Value;
                var match = boards.Where(g => g.Tnr == key.Tnr && g.Round == key.Round && g.MatchNo == key.MatchNo).OrderBy(g => g.Board).ToList();
                var at = match.FirstOrDefault(g => g.Board == key.Board);
                if (at is null || LeagueGameLinks.IsOpen(at)) continue;
                var (wf, bf) = (Blank(c.WhiteFide ?? c.WhiteRealFide), Blank(c.BlackFide ?? c.BlackRealFide));
                if (!Contradicts(at, wf, bf)) continue;
                if (match.FirstOrDefault(g => g.Board != key.Board && LeagueProvisionalPairing.Fits(g, wf, bf)) is { } other)
                {
                    LeagueGameLinks.Set(c, other);
                    moved++;
                    log.LogWarning("LeagueHub: Ligapaarung der Vereinspartie {Id} passte nicht mehr zur Aufstellung — umgehängt (Liga {Tnr}, "
                        + "Runde {Round}, Begegnung {MatchNo}): Brett {From} → {To}", c.Id, key.Tnr, key.Round, key.MatchNo, key.Board, other.Board);
                }
                else
                {
                    LeagueGameLinks.Set(c, null);
                    released++;
                    log.LogWarning("LeagueHub: Ligapaarung der Vereinspartie {Id} widerspricht der Aufstellung (Liga {Tnr}, Runde {Round}, "
                        + "Begegnung {MatchNo}, Brett {Board}), die Spieler sitzen an keinem Brett der Begegnung — Zuordnung gelöst",
                        c.Id, key.Tnr, key.Round, key.MatchNo, key.Board);
                }
            }
        }
        // (2) übertragene Partien ohne Zuordnung — je Verein, nur gegen besetzte Bretter (BothSeated) dieser Liga
        var loose = await db.LeagueClubGames
            .Where(c => c.Source == LeagueBroadcastImport.Source && c.LeagueGameId == null && c.LeagueTnr == null && c.SourceRound != null)
            .ToListAsync(ct);
        if (loose.Count > 0)
        {
            var clubIds = loose.Select(c => c.ClubId).Distinct().ToList();
            var clubs = await db.LeagueClubs.AsNoTracking().Where(c => clubIds.Contains(c.Id)).ToListAsync(ct);
            foreach (var club in clubs)
            {
                var mine = loose.Where(c => c.ClubId == club.Id).ToList();
                var picks = await PickAsync(db, club, mine, ct, tnr);
                foreach (var (c, g) in picks)
                {
                    if (LeagueGameLinks.IsOpen(g)) continue;   // nur feste Bretter — leere vergibt der Import selbst
                    LeagueGameLinks.Set(c, g);
                    linked++;
                    log.LogInformation("LeagueHub: übertragene Vereinspartie {Id} über die Runde der Übertragung ({SourceRound}) zugeordnet — "
                        + "Liga {Tnr}, Runde {Round}, Brett {Board}", c.Id, c.SourceRound, g.Tnr, g.Round, g.Board);
                }
            }
        }
        if (moved + released + linked > 0) await db.SaveChangesAsync(ct);
        return new RecheckResult(moved, released, linked);
    }

    /// <summary>Widerspricht das besetzte Brett der Partie? Jede FIDE-ID, die auf BEIDEN Seiten bekannt ist, passt in ihrer Farbe nicht —
    /// und es gab mindestens einen solchen Vergleich. Ein Treffer auf einer Seite (Farben vertauscht? Name falsch?) lässt die Zuordnung
    /// stehen.</summary>
    public static bool Contradicts(LeagueGame g, string? whiteFide, string? blackFide)
    {
        var homeWhite = g.HomeColor != "s";
        var (w, b) = homeWhite ? (g.HomeFide, g.AwayFide) : (g.AwayFide, g.HomeFide);
        var compared = 0;
        foreach (var (mine, there) in new[] { (whiteFide, w), (blackFide, b) })
        {
            if (mine is null || string.IsNullOrEmpty(there)) continue;
            if (mine == there) return false;
            compared++;
        }
        return compared > 0;
    }
}
