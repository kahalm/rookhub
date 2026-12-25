using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;

namespace RookHub.Api.Services.League;

/// <summary>
/// Brettpaarungen einer GESPIELTEN Begegnung samt Partie, wo es eine gibt (0.673.0, Wunsch 2026-10-05: „bei vergangenen Runden
/// oben unter dem Ergebnis auch die Paarungen direkt anzeigen, inkl. Link zu Partien, wenn vorhanden").
/// <list type="bullet">
/// <item>Paarungen aus <see cref="LeagueGame"/> (chess-results, öffentlich): Brett, Weiß/Schwarz samt Elo, Ergebnis.</item>
/// <item>Partie zuerst aus der Vereins-Datenbank DES VEREINS DER ANFRAGE (Mandanten-Schritt 2026-10-07; über einen Teilen-Link
/// der Verein des Links): Jahr der Runde, Farben passen, jede Seite über die FIDE-ID (an der Partie bzw. intern hinter der
/// anonymisierten Seite) oder über den Nachnamen — BEIDE Seiten, und das Ergebnis darf nicht widersprechen (0.905.0, gemeldet
/// 2026-11-08: die Kufstein-Open-Partie des Users gegen Neuschmied stand bei Streiter – Neuschmied, weil „Schwaz" ohne FIDE-ID
/// dahinter für JEDEN eigenen Spieler galt und nur das Jahr verglichen wurde). Eine anonymisierte Seite ohne hinterlegte FIDE-ID
/// (alte Vereinspartien) wird darum nie geraten, nur fest zugeordnet. Mehrere Treffer: die jüngste Partie.</item>
/// <item>Sonst aus den Spielerkarten (<see cref="LeaguePlayerProfile.Pgn"/>: chess-results, Übertragungen …): Datum höchstens
/// <see cref="DayTolerance"/> Tage neben dem Rundentermin, Nachname des Gegners auf der anderen Farbe.</item>
/// </list>
/// Ausgegeben wird nur das PGN der Partie, wie es in der jeweiligen Quelle steht (eine Vereinspartie also mit dem Vereinsnamen).
/// </summary>
public sealed class LeagueFixtureGames(AppDbContext db, ILogger<LeagueFixtureGames>? log = null, LeagueProfileRecentGames? recent = null)
{
    private readonly LeagueProfileRecentGames _recent = recent ?? new LeagueProfileRecentGames(db);

    public const int DayTolerance = 3;

    /// <param name="Provisional">0.739.0: die Spieler stammen aus der zugeordneten Vereinspartie, weil chess-results die Runde
    /// noch nicht hat.</param>
    /// <param name="HomeWhite">Hatte die Heimmannschaft an diesem Brett Weiß? Seit 0.912.0 an jeder Paarung (vorher nur vorläufig) —
    /// die Seite stellt Heim links, Gast rechts wie die Vereinsübersicht.</param>
    /// <param name="HasSummary">Die Vereinspartie hat eine FERTIGE Zusammenfassung mit Text (<see cref="ClubGameSummaryStatus.Done"/>;
    /// nicht angefordert/in Arbeit/gescheitert) — das ⋮-Menü der Paarung zeigt dann „Zusammenfassung“. Kein neues Recht: wer die
    /// Paarung mit <c>ClubGameId</c> bekommt, darf den Text auch lesen (angemeldet <c>league.view</c> + Verein der Partie, über den
    /// Teilen-Link die Partien SEINER Begegnung, <see cref="FixtureHasClubGameAsync"/>).</param>
    public sealed record Pairing(int Board, string? White, int? WhiteElo, string? Black, int? BlackElo, string Result,
        bool Forfeit, string? Pgn, string? Source, int? ClubGameId, bool CanEdit = false, bool Provisional = false,
        bool? HomeWhite = null, string? WhiteFide = null, string? BlackFide = null, bool HasSummary = false);

    /// <param name="userId">Der Angemeldete (über einen Teilen-Link <c>null</c>) — entscheidet mit <paramref name="canManage"/>,
    /// ob er eine Vereinspartie bearbeiten darf (0.675.0, dieselbe Regel wie die Vereinsliste: Verwalter oder Hochladender).</param>
    /// <param name="revealOwn">Angemeldetes Mitglied des Vereins (nie über einen Teilen-Link): in einer vorläufigen Aufstellung
    /// (<see cref="Pairing.Provisional"/>) steht für die eigene Seite der echte Spieler statt „Schwaz" (Wunsch 2026-10-10).</param>
    public async Task<List<Pairing>> ForFixtureAsync(LeagueClub club, int tnr, int round, string team, CancellationToken ct,
        int? userId = null, bool canManage = false, bool revealOwn = false)
    {
        var games = await db.LeagueGames.AsNoTracking()
            .Where(g => g.Tnr == tnr && g.Round == round && (g.HomeTeam == team || g.AwayTeam == team))
            .OrderBy(g => g.Board).ToListAsync(ct);
        if (games.Count == 0) return new();
        var byId = await ForGamesAsync(club, tnr, round, games, ct, userId, canManage, revealOwn);
        return games.Select(g => byId[g.Id]).ToList();
    }

    /// <summary>Hängt die Vereinspartie <paramref name="clubGameId"/> an einem Brett dieser Begegnung (fest zugeordnet, geraten
    /// oder vorläufig — genau die Partien, die <see cref="ForFixtureAsync"/> mit PGN ausgibt)? Grundlage für das Lesen EINER
    /// Vereinspartie über den Teilen-Link (0.838.3): sichtbar ist dort nur, was der Link ohnehin zeigt.</summary>
    public async Task<bool> FixtureHasClubGameAsync(LeagueClub club, int tnr, int round, string team, int clubGameId, CancellationToken ct) =>
        (await ForFixtureAsync(club, tnr, round, team, ct)).Any(p => p.ClubGameId == clubGameId);

    /// <summary>
    /// Dieselbe Regel für beliebig viele Brettpaarungen EINER Runde auf einmal (0.724.0, Aufstellungen je Runde: „wenn ich die
    /// Partie hab, soll er nicht Züge eingeben lassen, sondern die Partie ausweisen") — Schlüssel ist <see cref="LeagueGame.Id"/>.
    /// Kosten je Aufruf, gleich für eine Begegnung wie für die ganze Runde: Rundentermin, Vereinspartien des Vereins (Jahr der
    /// Runde ODER zugeordnet), deren Zuordnung (<see cref="LeagueGameLinks.ResolveAsync"/>, ≤ 2 Abfragen) und die Spielerkarten
    /// NUR der Bretter, für die keine Vereinspartie gefunden wurde. Eine geratene Vereinspartie wird höchstens EINEM Brett
    /// zugeordnet (über eine ganze Runde könnten sonst zwei Bretter mit gleichen Nachnamen dieselbe Partie bekommen).
    /// </summary>
    /// <param name="profilesFor">Nur für diese Bretter in den Spielerkarten suchen (<c>null</c> = alle) — die Vereinsübersicht
    /// braucht nur die eigenen Begegnungen (1.086.2); die anderen Bretter bekommen dann keine Kartenpartie.</param>
    public async Task<Dictionary<int, Pairing>> ForGamesAsync(LeagueClub club, int tnr, int round, IReadOnlyList<LeagueGame> games,
        CancellationToken ct, int? userId = null, bool canManage = false, bool revealOwn = false, Func<LeagueGame, bool>? profilesFor = null)
    {
        var result = new Dictionary<int, Pairing>();
        if (games.Count == 0) return result;
        var date = await db.LeagueRounds.AsNoTracking().Where(r => r.Tnr == tnr && r.Round == round)
            .Select(r => r.Date).FirstOrDefaultAsync(ct);
        var year = date?.Year;
        // fest zugeordnete Partien (0.678.0) schlagen jede Raterei — und werden nie einer ANDEREN Paarung zugeraten. Die Zuordnung
        // wird über LeagueGameLinks aufgelöst (Id, sonst Schlüssel Tnr/Runde/Begegnung/Brett): eine Partie mit TOTER Id (vor 0.716.1
        // legte jedes Aktualisieren die Paarungen neu an) zählt wie eine ohne Zuordnung und darf geraten werden — vorher fiel sie
        // aus beiden Töpfen und verschwand ganz aus den Paarungen (gemeldet 2026-10-07). Archivierte Partien blendet der globale
        // Filter aus; Vereinspartien nur des Vereins der Anfrage.
        var gameIds = games.Select(g => g.Id).Distinct().ToList();
        var pool = await db.LeagueClubGames.AsNoTracking()
            .Where(c => c.ClubId == club.Id && (c.Year == year && year != null
                || c.LeagueGameId != null && gameIds.Contains(c.LeagueGameId.Value)
                || c.LeagueTnr == tnr && c.LeagueRound == round))
            // Mehrere Fassungen an einem Brett (mögliche Dublette): die mit Konto gespeicherte vor der über einen Teilen-Link, sonst die jüngste.
            .OrderBy(c => c.UploadShareHash != null && c.UploadedByUserId == null).ThenByDescending(c => c.Id).ToListAsync(ct);
        var resolved = await LeagueGameLinks.ResolveAsync(db, pool, ct, log);
        var linked = pool.Where(c => resolved.TryGetValue(c.Id, out var lg) && gameIds.Contains(lg.Id))
            .GroupBy(c => resolved[c.Id].Id).ToDictionary(x => x.Key, x => x.First());
        var clubGames = pool.Where(c => c.Year == year && year != null && !resolved.ContainsKey(c.Id)).ToList();
        var guessed = new HashSet<int>();

        var open = new List<(LeagueGame G, bool HomeWhite, (string? Name, string? Fide, int? Elo, string Team) W,
            (string? Name, string? Fide, int? Elo, string Team) B, bool Forfeit)>();
        var roster = new Dictionary<string, (int? Elo, string Team)>();
        foreach (var g in games.DistinctBy(g => g.Id))
        {
            // Laufende Runde (0.739.0, Wunsch 2026-10-10: „die laufende Aufstellung schon sehen — weiß ja die Paarungen"):
            // chess-results hat das Brett noch nicht besetzt, eine Vereinspartie ist ihm aber fest zugeordnet → Spieler aus ihr.
            if (g.HomePlayer is null && g.AwayPlayer is null && g.Forfeit == 0 && linked.TryGetValue(g.Id, out var lc))
            {
                result[g.Id] = await ProvisionalAsync(club, g, lc, revealOwn, userId, canManage, roster, ct);
                continue;
            }
            var homeWhite = g.HomeColor != "s";
            var w = homeWhite ? (g.HomePlayer, g.HomeFide, g.HomeElo, g.HomeTeam) : (g.AwayPlayer, g.AwayFide, g.AwayElo, g.AwayTeam);
            var b = homeWhite ? (g.AwayPlayer, g.AwayFide, g.AwayElo, g.AwayTeam) : (g.HomePlayer, g.HomeFide, g.HomeElo, g.HomeTeam);
            var forfeit = g.Forfeit != 0 || w.Item1 is null || b.Item1 is null;
            if (!forfeit)
            {
                var boardResult = WhiteBlackResult(g.Result, homeWhite);
                var hit = linked.GetValueOrDefault(g.Id) ?? clubGames.FirstOrDefault(c => !guessed.Contains(c.Id)
                    && Strong(club, c.White, c.WhiteFide ?? c.WhiteRealFide, w.Item1, w.Item2)
                    && Strong(club, c.Black, c.BlackFide ?? c.BlackRealFide, b.Item1, b.Item2)
                    && ResultsAgree(c.Result, boardResult));
                if (hit is not null)
                {
                    if (!linked.ContainsKey(g.Id)) guessed.Add(hit.Id);
                    var canEdit = userId is { } me && (canManage || hit.UploadedByUserId == me);
                    result[g.Id] = new Pairing(g.Board, w.Item1, w.Item3, b.Item1, b.Item3, WhiteBlackResult(g.Result, homeWhite),
                        false, hit.Pgn, "club", hit.Id, canEdit, HomeWhite: homeWhite);
                    continue;
                }
            }
            open.Add((g, homeWhite, w, b, forfeit));
        }

        // Spielerkarten nur für die Bretter ohne Vereinspartie — eine Karte trägt alle Partien eines Spielers (große PGNs); gelesen
        // über LeagueProfileRecentGames (je Karte und Stand nur die jüngeren Partien im Speicher, 1.086.2).
        bool Lookup((LeagueGame G, bool HomeWhite, (string? Name, string? Fide, int? Elo, string Team) W,
            (string? Name, string? Fide, int? Elo, string Team) B, bool Forfeit) o) => !o.Forfeit && (profilesFor?.Invoke(o.G) ?? true);
        var fides = open.Where(Lookup).SelectMany(o => new[] { o.W.Fide, o.B.Fide })
            .Where(f => !string.IsNullOrEmpty(f)).Select(f => f!).Distinct().ToList();
        var find = date is { } day && fides.Count > 0 ? await _recent.ForDateAsync(fides, day, ct) : null;
        foreach (var o in open)
        {
            var (g, homeWhite, w, b, forfeit) = o;
            string? pgn = null, source = null;
            if (find is not null && Lookup(o) && find(w.Name!, w.Fide, b.Name!, b.Fide) is { } raw)
                (pgn, source) = (raw, "profile");
            result[g.Id] = new Pairing(g.Board, w.Name, w.Elo, b.Name, b.Elo, WhiteBlackResult(g.Result, homeWhite), forfeit, pgn, source, null,
                HomeWhite: homeWhite);
        }
        return await WithSummariesAsync(result, ct);
    }

    /// <summary>Setzt <see cref="Pairing.HasSummary"/> für alle Vereinspartien des Ergebnisses in EINER Abfrage (kein Nachfragen
    /// je Brett). Archivierte Partien stehen gar nicht im Ergebnis (globaler Filter des Pools).</summary>
    private async Task<Dictionary<int, Pairing>> WithSummariesAsync(Dictionary<int, Pairing> result, CancellationToken ct)
    {
        var ids = result.Values.Where(p => p.ClubGameId is not null).Select(p => p.ClubGameId!.Value).Distinct().ToList();
        if (ids.Count == 0) return result;
        var done = (await db.ClubGameSummaries.AsNoTracking()
            .Where(s => ids.Contains(s.ClubGameId) && s.Status == ClubGameSummaryStatus.Done && s.Markdown != null && s.Markdown != "")
            .Select(s => s.ClubGameId).ToListAsync(ct)).ToHashSet();
        if (done.Count == 0) return result;
        foreach (var (key, p) in result.ToList())
            if (p.ClubGameId is { } id && done.Contains(id)) result[key] = p with { HasSummary = true };
        return result;
    }

    /// <summary>Ein Brett aus seiner zugeordneten Vereinspartie (<see cref="Pairing.Provisional"/>): Namen und FIDE-IDs aus der
    /// Partie, die eigene Seite („Schwaz") nur mit <paramref name="revealOwn"/> als echter Spieler; Elo und Mannschaft aus der
    /// Meldeliste der Liga. Welche Farbe die Heimmannschaft hatte: die eigene Seite ist die anonymisierte, sonst entscheidet die
    /// Mannschaft der weißen FIDE-ID.</summary>
    private async Task<Pairing> ProvisionalAsync(LeagueClub club, LeagueGame g, LeagueClubGame c, bool revealOwn, int? userId,
        bool canManage, Dictionary<string, (int? Elo, string Team)> roster, CancellationToken ct)
    {
        async Task<(int? Elo, string Team)> Roster(string? fide)
        {
            if (string.IsNullOrWhiteSpace(fide)) return (null, "");
            if (roster.TryGetValue(fide, out var hit)) return hit;
            var row = await db.LeaguePlayers.AsNoTracking().Where(p => p.Tnr == g.Tnr && p.FideId == fide)
                .Select(p => new { p.EloI, p.EloN, p.Team }).FirstOrDefaultAsync(ct);
            return roster[fide] = (row?.EloI ?? row?.EloN, row?.Team ?? "");
        }
        var wOwn = c.Anonymized && c.White == club.AnonName;
        var bOwn = c.Anonymized && c.Black == club.AnonName;
        var wFide = c.WhiteFide ?? (revealOwn ? c.WhiteRealFide : null);
        var bFide = c.BlackFide ?? (revealOwn ? c.BlackRealFide : null);
        var wName = wOwn ? (revealOwn ? c.WhiteRealName ?? c.White : c.White) : c.White;
        var bName = bOwn ? (revealOwn ? c.BlackRealName ?? c.Black : c.Black) : c.Black;
        var wRoster = await Roster(c.WhiteFide ?? c.WhiteRealFide);
        var bRoster = await Roster(c.BlackFide ?? c.BlackRealFide);
        var ownIsHome = club.OwnsTeam(g.HomeTeam);
        bool homeWhite = wOwn ? ownIsHome : bOwn ? !ownIsHome
            : wRoster.Team.Length > 0 ? wRoster.Team == g.HomeTeam : bRoster.Team.Length > 0 ? bRoster.Team != g.HomeTeam : g.HomeColor != "s";
        var result = c.Result switch { "1-0" => "1 - 0", "0-1" => "0 - 1", "1/2-1/2" => "½ - ½", _ => "" };
        var canEdit = userId is { } me && (canManage || c.UploadedByUserId == me);
        return new Pairing(g.Board, wName, c.WhiteElo ?? wRoster.Elo, bName, c.BlackElo ?? bRoster.Elo, result, false, c.Pgn, "club",
            c.Id, canEdit, Provisional: true, HomeWhite: homeWhite, WhiteFide: wFide, BlackFide: bFide);
    }

    /// <summary>
    /// Das Ergebnis aus Sicht Weiß – Schwarz. chess-results schreibt es in der Brettpaarung aus Sicht HEIM – GAST
    /// („1 - 0" = der Heimspieler gewinnt); hat der Heimspieler Schwarz, ist es zu drehen (gemeldet 2026-10-06: Runde 1 der
    /// 1. Klasse zeigte „Ranner – Haselsberger 0 – 1", gewonnen hatte Ranner mit Weiß).
    /// </summary>
    public static string WhiteBlackResult(string result, bool homeWhite)
    {
        if (homeWhite) return result;
        var parts = result.Split(" - ");
        return parts.Length == 2 ? $"{parts[1]} - {parts[0]}" : result;
    }

    /// <summary>Passt eine Seite der Vereinspartie zum Spieler am Brett? Über die FIDE-ID (bei der anonymisierten Seite die
    /// intern hinterlegte), sonst über den Nachnamen — der Vereinsname (<see cref="LeagueClub.AnonName"/>) allein passt nie.</summary>
    internal static bool Strong(LeagueClub club, string name, string? fide, string? player, string? playerFide) =>
        !string.IsNullOrEmpty(fide) && !string.IsNullOrEmpty(playerFide)
            ? fide == playerFide
            : player is not null && name.Trim() != club.AnonName
              && LeagueProfileBuilder.LastName(name) == LeagueProfileBuilder.LastName(player);

    /// <summary>Widerspricht das Ergebnis der Vereinspartie („1-0", „1/2-1/2" …) dem des Bretts aus Sicht Weiß („1 - 0", „½ - ½")?
    /// Unbekannt auf einer Seite („*", leer, kampflos) widerspricht nicht.</summary>
    internal static bool ResultsAgree(string? clubResult, string boardResult)
    {
        static string? Norm(string? r) => r?.Replace(" ", "").Replace("½", "1/2") switch
        {
            "1-0" => "1-0", "0-1" => "0-1", "1/2-1/2" => "1/2-1/2", _ => null,
        };
        var (a, b) = (Norm(clubResult), Norm(boardResult));
        return a is null || b is null || a == b;
    }

    /// <summary>Die Partie aus der Karte eines der beiden Spieler: Datum nahe am Rundentermin, Gegner auf der anderen Farbe.</summary>
    internal static string? FromProfiles(IReadOnlyDictionary<string, string> profiles, DateOnly date,
        string white, string? whiteFide, string black, string? blackFide)
    {
        foreach (var fide in new[] { whiteFide, blackFide })
        {
            if (fide is null || !profiles.TryGetValue(fide, out var pgn)) continue;
            foreach (var game in LeagueProfileBuilder.Parse(pgn, "profile"))
            {
                var h = game.Headers;
                if (LeagueAnalysisQueue.DateOf(h.GetValueOrDefault("Date")) is not { } gd
                    || Math.Abs(gd.DayNumber - date.DayNumber) > DayTolerance) continue;
                if (LeagueProfileBuilder.LastName(h.GetValueOrDefault("White")) == LeagueProfileBuilder.LastName(white)
                    && LeagueProfileBuilder.LastName(h.GetValueOrDefault("Black")) == LeagueProfileBuilder.LastName(black))
                    return game.Raw;
            }
        }
        return null;
    }
}
