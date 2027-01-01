using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using RookHub.Api.Services.Games;

namespace RookHub.Api.Services.League;

/// <summary>
/// Saisonbericht einer eigenen Mannschaft in einer Liga (1.048.0, Wunsch 2026-11-29: „Halbzeit-Bericht + Trainingsmaterial aus
/// eigenen Fehlern, intern, als Seite in LeagueHub" — Anlass Schwaz in der 1. Bundesliga nach Runde 5; im März mit denselben Mitteln
/// wieder, also generisch je Verein + Liga + Mannschaft). ALLES Zählbare rechnet der Dienst selbst aus den Daten:
/// <list type="bullet">
/// <item><b>Tabelle</b> nach Runde N (Mannschaftspunkte 2/1/0, dann Brettpunkte) aus <see cref="LeagueMatch"/>; fehlt dort ein
/// Ergebnis, aus den Brettern (<see cref="LeagueGame"/>), bei der eigenen Begegnung zuletzt aus den Vereinspartien (dann
/// <c>provisional</c>). N = letzte Runde mit einem Ergebnis der eigenen Mannschaft (<c>upTo</c> begrenzt).</item>
/// <item><b>Bretter</b>: je Runde die eigene Begegnung mit Spieler, Farbe, Ergebnis und Vereinspartie — zugeordnet über
/// <see cref="LeagueClubGame.LeagueGameId"/>; widerspricht die Zuordnung den Spielern am Brett, oder fehlt sie, wird die Partie über
/// beide FIDE-IDs gesucht (<see cref="LeagueBroadcastPairing.BothSeated"/>) und die Lücke als <see cref="Gap"/> gemeldet (Prod 28.11.:
/// 287/291 ohne Brett, 288/283 am falschen).</item>
/// <item><b>Bilanz je Spieler</b>: Punkte/Partien, Weiß/Schwarz, Bretter, Gegner-Schnitt, Elo-Leistung (FIDE-Tabelle dp),
/// Erwartung (FIDE-Formel, Differenz auf 400 gekappt), Genauigkeit aus den Analysen.</item>
/// <item><b>Schlüsselmomente, Aufgaben, Eröffnungen</b>: <see cref="LeagueSeasonReportAnalysis"/> aus den Engine-Analysen
/// (<see cref="GameMistakes.Find"/> — dieselben Fehlerklassen wie die Partieseite).</item>
/// <item><b>Ausblick</b>: <see cref="LeagueSeasonReportOutlook"/> aus der Prognose-Ansicht und den Spielerkarten.</item>
/// </list>
/// Texte (beide Fassungen) kommen getrennt hinzu (<see cref="LeagueSeasonReportTexts"/>) — ohne sie ist der Bericht vollständig.
/// </summary>
public sealed class LeagueSeasonReport(AppDbContext db, LeagueSeasonReportTexts texts, IMasterBookSource? book = null,
    IServiceScopeFactory? scopes = null, ILogger<LeagueSeasonReport>? log = null)
{
    /// <summary>So lange wartet ein Aufruf auf Eröffnungsnamen, die noch nicht im Speicher des Explorers liegen (1.086.2, vorher 4 s:
    /// Prod 01.12.2026 brauchte der Bericht der Landesliga 7,4 s, dann 4,9 s, dann 1,5 s — der lokale Explorer schafft kalt nur ~12
    /// Stellungen/s und teilt sich seine Plätze mit den Hintergrunddiensten). Was fehlt, holt <see cref="WarmInBackground"/> nach.</summary>
    public static readonly TimeSpan ExplorerBudget = TimeSpan.FromMilliseconds(500);
    /// <summary>Zeit für das Nachholen im Hintergrund.</summary>
    internal static readonly TimeSpan WarmBudget = TimeSpan.FromSeconds(60);
    /// <summary>Höchstens EIN Nachholen zugleich (mehrere Aufrufe desselben Berichts fragen sonst dieselben Stellungen).</summary>
    private static readonly SemaphoreSlim Warming = new(1, 1);

    // ── Antwort ───────────────────────────────────────────────────────────────────────────────

    public sealed record Option(int Tnr, string Name, string Season, int Level, List<string> Teams, int Rounds, int Played);
    public sealed record Options(List<Option> Leagues, int? DefaultTnr, string? DefaultTeam);

    public sealed record Standing(int Rank, string Team, int Played, int Won, int Drawn, int Lost, int MatchPoints, double BoardPoints,
        bool Own, bool Provisional);

    /// <param name="OwnScore">Punkte des eigenen Spielers (1 / 0.5 / 0), <c>null</c> = noch kein Ergebnis.</param>
    /// <param name="ResultSource"><c>official</c> (chess-results), <c>game</c> (aus der Vereinspartie, vorläufig) oder <c>none</c>.</param>
    /// <param name="Link"><c>ok</c>, <c>found</c> (über die FIDE-IDs gefunden, nicht zugeordnet), <c>none</c> (keine Partie).</param>
    public sealed record Board(int Number, string? OwnPlayer, string? OwnFide, int? OwnElo, string? OppPlayer, string? OppFide, int? OppElo,
        bool OwnWhite, double? OwnScore, string ResultSource, bool Forfeit, int? ClubGameId, string Link, string? Summary,
        bool HasAnalysis, double? Accuracy, string? Pgn, int Plies);

    public sealed record Match(int Round, string? Date, string Opponent, bool Home, double? OwnPoints, double? OppPoints, bool Provisional,
        List<Board> Boards);

    public sealed record ColorScore(int Games, double Points);
    public sealed record PlayerGame(int Round, int Board, string? Opponent, int? OppElo, bool White, double? Score, int? ClubGameId);

    public sealed record Player(string Key, string Name, string? Fide, int? Elo, int Games, double Points, double? Percent, int? AvgOpp,
        int? Performance, double? Expected, double? Diff, ColorScore White, ColorScore Black, List<int> Boards, double? Accuracy,
        int Forfeits, List<PlayerGame> List);

    /// <summary>Etwas, das im Datenbestand nicht stimmt (Partie fehlt, falsch oder gar nicht zugeordnet) — sichtbar statt still.</summary>
    public sealed record Gap(string Kind, int? Round, int? Board, int? ClubGameId, string Text);

    public sealed record Report(int Tnr, string League, string Season, string Team, string Club, int Rounds, int Played, int? UpTo,
        List<Standing> Standings, bool StandingsComplete, List<Match> Matches, List<Player> Players,
        List<LeagueSeasonReportAnalysis.Moment> Moments, List<LeagueSeasonReportAnalysis.PlayerTasks> Tasks,
        List<LeagueSeasonReportAnalysis.Opening> Openings, List<LeagueSeasonReportOutlook.Fixture> Outlook, List<Gap> Gaps,
        LeagueSeasonReportTexts.Both Texts, DateTime Generated);

    // ── Auswahl ───────────────────────────────────────────────────────────────────────────────

    /// <summary>Ligen der Region des Vereins mit eigener Mannschaft, jüngste Saison zuerst, darin nach Stufe. Vorgabe = die
    /// höchste Liga der jüngsten Saison mit gespielten Runden (sonst die erste).</summary>
    public async Task<Options> OptionsAsync(LeagueClub club, CancellationToken ct = default)
    {
        var prefix = LeagueNames.Clean(club.TeamPrefix);
        var key = prefix.Split(' ', StringSplitOptions.RemoveEmptyEntries).LastOrDefault() ?? prefix;
        if (key.Length == 0) return new Options(new(), null, null);
        var ts = await db.LeagueTournaments.AsNoTracking().InRegion(club.Region).Where(t => t.Stage == "Liga" && !t.Aborted)
            .Select(t => new { t.Tnr, t.Name, t.League, t.Grp, t.Season, t.Level, t.Rounds }).ToListAsync(ct);
        var tnrs = ts.Select(t => t.Tnr).ToList();
        var fixtures = new List<(int Tnr, int Round, string Home, string Away, bool Played)>();
        foreach (var chunk in tnrs.Chunk(500))
            fixtures.AddRange((await db.LeagueMatches.AsNoTracking()
                    .Where(m => chunk.Contains(m.Tnr) && (m.Home.Contains(key) || m.Away.Contains(key)))
                    .Select(m => new { m.Tnr, m.Round, m.Home, m.Away, Played = m.HomePts != null }).ToListAsync(ct))
                .Select(m => (m.Tnr, m.Round, m.Home, m.Away, m.Played)));
        var list = new List<Option>();
        foreach (var t in ts)
        {
            var own = fixtures.Where(f => f.Tnr == t.Tnr).SelectMany(f => new[] { (f.Home, f), (f.Away, f) })
                .Where(x => club.OwnsTeam(x.Item1)).ToList();
            if (own.Count == 0) continue;
            var teams = own.Select(x => x.Item1).Distinct().OrderBy(x => x, StringComparer.Ordinal).ToList();
            var played = own.Where(x => x.f.Played).Select(x => x.f.Round).DefaultIfEmpty(0).Max();
            var name = string.IsNullOrEmpty(t.Grp) ? t.League : $"{t.League} {t.Grp}";
            list.Add(new Option(t.Tnr, string.IsNullOrEmpty(name) ? t.Name : name, t.Season, t.Level, teams,
                t.Rounds ?? own.Select(x => x.f.Round).DefaultIfEmpty(0).Max(), played));
        }
        list = list.OrderByDescending(o => o.Season, StringComparer.Ordinal).ThenBy(o => o.Level).ThenBy(o => o.Name).ToList();
        var latest = list.FirstOrDefault()?.Season;
        var pick = list.Where(o => o.Season == latest).OrderByDescending(o => o.Played > 0).ThenBy(o => o.Level).FirstOrDefault();
        return new Options(list, pick?.Tnr, pick?.Teams.FirstOrDefault());
    }

    // ── Bericht ───────────────────────────────────────────────────────────────────────────────

    private sealed record Light(int Id, string White, string Black, string? WhiteFide, string? BlackFide, int? LeagueGameId,
        int? LeagueTnr, int? LeagueRound, int? LeagueBoard, string Result, int Plies, int? Year, string? Source);

    /// <summary>Der Bericht; <c>null</c> = Liga unbekannt oder ohne Mannschaft des Vereins (bzw. <paramref name="team"/> keine eigene).</summary>
    public async Task<Report?> BuildAsync(LeagueClub club, int tnr, string? team, int? upTo, CancellationToken ct = default,
        DateTime? now = null)
    {
        var t = await db.LeagueTournaments.AsNoTracking().FirstOrDefaultAsync(x => x.Tnr == tnr, ct);
        if (t is null) return null;
        var matches = await db.LeagueMatches.AsNoTracking().Where(m => m.Tnr == tnr).ToListAsync(ct);
        var boards = await db.LeagueGames.AsNoTracking().Where(g => g.Tnr == tnr).ToListAsync(ct);
        var ownTeams = matches.SelectMany(m => new[] { m.Home, m.Away }).Concat(boards.SelectMany(b => new[] { b.HomeTeam, b.AwayTeam }))
            .Where(club.OwnsTeam).Distinct().OrderBy(x => x, StringComparer.Ordinal).ToList();
        if (ownTeams.Count == 0) return null;
        if (team is not null && !ownTeams.Contains(team)) return null;
        team ??= ownTeams[0];
        var roundDates = await db.LeagueRounds.AsNoTracking().Where(r => r.Tnr == tnr && r.Date != null)
            .ToDictionaryAsync(r => r.Round, r => r.Date!.Value, ct);

        // Vereinspartien: an der Liga ODER (ohne Zuordnung) aus der Saison — die Spalten ohne PGN, das kommt nur für die gewählten
        var years = SeasonYears(t.Season);
        var lights = await ClubGameReader.GamesOf(db, club).AsNoTracking()
            .Where(c => c.LeagueTnr == tnr || c.LeagueTnr == null && c.Year != null && years.Contains(c.Year.Value))
            .Select(c => new Light(c.Id, c.White, c.Black, c.WhiteFide ?? c.WhiteRealFide, c.BlackFide ?? c.BlackRealFide, c.LeagueGameId,
                c.LeagueTnr, c.LeagueRound, c.LeagueBoard, c.Result, c.Plies, c.Year, c.Source)).ToListAsync(ct);

        var gaps = new List<Gap>();
        var used = new Dictionary<LeagueGame, (Light Game, string Link)>(ReferenceEqualityComparer.Instance);
        var ownFixtures = matches.Where(m => m.Home == team || m.Away == team).OrderBy(m => m.Round).ToList();
        var ownBoards = boards.Where(b => b.HomeTeam == team || b.AwayTeam == team).OrderBy(b => b.Round).ThenBy(b => b.Board).ToList();
        var linkedHere = new HashSet<int>();
        foreach (var b in ownBoards)
        {
            var homeWhite = b.HomeColor != "s";
            var (wf, bf) = homeWhite ? (b.HomeFide, b.AwayFide) : (b.AwayFide, b.HomeFide);
            var linked = lights.Where(c => c.LeagueGameId == b.Id || c.LeagueTnr == tnr && c.LeagueRound == b.Round && c.LeagueBoard == b.Board
                    && c.LeagueGameId == null).ToList();
            Light? hit = null;
            foreach (var c in linked)
            {
                linkedHere.Add(c.Id);
                if (!LeagueGameLinks.IsOpen(b) && LeagueBroadcastPairing.Contradicts(b, Blank(c.WhiteFide), Blank(c.BlackFide)))
                    gaps.Add(new Gap("mismatch", b.Round, b.Board, c.Id,
                        $"Partie {c.Id} ({c.White} – {c.Black}) hängt an Runde {b.Round}, Brett {b.Board} – dort spielten {b.HomePlayer ?? "?"} – {b.AwayPlayer ?? "?"}."));
                else hit ??= c;
            }
            var link = "ok";
            if (hit is null && !LeagueGameLinks.IsOpen(b))
            {
                hit = lights.Where(c => c.LeagueGameId != b.Id && Blank(c.WhiteFide) == wf && Blank(c.BlackFide) == bf && wf != null && bf != null)
                    .OrderByDescending(c => c.Source != null).ThenByDescending(c => c.Id).FirstOrDefault();
                if (hit is not null)
                {
                    link = "found";
                    gaps.Add(new Gap("unlinked", b.Round, b.Board, hit.Id, hit.LeagueGameId is null && hit.LeagueTnr is null
                        ? $"Partie {hit.Id} ({hit.White} – {hit.Black}) ist Runde {b.Round}, Brett {b.Board}, aber keinem Brett zugeordnet."
                        : $"Partie {hit.Id} ({hit.White} – {hit.Black}) ist Runde {b.Round}, Brett {b.Board}, hängt aber an Runde {hit.LeagueRound}, Brett {hit.LeagueBoard}."));
                }
                else if (!string.IsNullOrWhiteSpace(b.Result) && b.Forfeit == 0)
                    gaps.Add(new Gap("missing", b.Round, b.Board, null,
                        $"Runde {b.Round}, Brett {b.Board} ({b.HomePlayer ?? "?"} – {b.AwayPlayer ?? "?"}): keine Partie in der Vereins-Datenbank."));
            }
            if (hit is not null) used[b] = (hit, link);
        }
        foreach (var c in lights.Where(c => c.LeagueTnr == tnr && !linkedHere.Contains(c.Id)))
            gaps.Add(new Gap("orphan", c.LeagueRound, c.LeagueBoard, c.Id,
                $"Partie {c.Id} ({c.White} – {c.Black}) hängt an Runde {c.LeagueRound}, Brett {c.LeagueBoard}, das es in der Liga nicht (mehr) gibt."));

        // PGN, Analysen, Zusammenfassungen der gewählten Partien
        var ids = used.Values.Select(u => u.Game.Id).Distinct().ToList();
        var pgns = await db.LeagueClubGames.AsNoTracking().Where(c => ids.Contains(c.Id)).ToDictionaryAsync(c => c.Id, c => c.Pgn, ct);
        var summaries = await db.ClubGameSummaries.AsNoTracking().Where(s => ids.Contains(s.ClubGameId))
            .OrderBy(s => s.Lang == SummaryLanguages.Default ? 0 : 1)   // je Partie zuerst die deutsche Fassung (1.150.0)
            .Select(s => new { s.ClubGameId, s.Status, Has = s.Markdown != null && s.Markdown != "" }).ToListAsync(ct);
        var analyses = (await db.GameAnalyses.AsNoTracking()
                .Where(a => a.LeagueClubGameId != null && ids.Contains(a.LeagueClubGameId.Value) && a.Origin == GameAnalysisOrigin.Club && a.EngineId == null)
                .Select(a => new { Game = a.LeagueClubGameId!.Value, a.Id, a.PlyCount, a.Status, a.AccuracyWhite, a.AccuracyBlack, a.MasterBookPlies })
                .ToListAsync(ct))
            .GroupBy(a => a.Game).ToDictionary(g => g.Key, g => g.OrderByDescending(a => a.Id).First());
        var analysisIds = analyses.Values.Select(a => a.Id).ToList();
        var positions = (await db.GameAnalysisPositions.AsNoTracking().Where(p => analysisIds.Contains(p.GameAnalysisId)).ToListAsync(ct))
            .GroupBy(p => p.GameAnalysisId).ToDictionary(g => g.Key, g => g.OrderBy(p => p.Ply).ToList());

        string SummaryOf(int id)
        {
            var s = summaries.FirstOrDefault(x => x.ClubGameId == id);
            if (s is null) return "none";
            return s.Status switch
            {
                ClubGameSummaryStatus.Done when s.Has => "done",
                ClubGameSummaryStatus.Requested => "requested",
                ClubGameSummaryStatus.Running => "running",
                ClubGameSummaryStatus.Failed => "failed",
                _ => "none",
            };
        }

        // Bretter und Begegnungen
        var matchList = new List<Match>();
        foreach (var m in ownFixtures)
        {
            var home = m.Home == team;
            var mb = ownBoards.Where(b => b.Round == m.Round && b.MatchNo == (m.MatchNo ?? b.MatchNo)).OrderBy(b => b.Board).ToList();
            var list = new List<Board>();
            var oppBoards = 0.0;                                                 // nur gültig, wenn jedes Brett ein Ergebnis hat
            foreach (var b in mb)
            {
                var homeWhite = b.HomeColor != "s";
                var ownWhite = home == homeWhite;
                used.TryGetValue(b, out var u);
                var g = u.Game;
                double? score = null;
                var source = "none";
                if (!string.IsNullOrWhiteSpace(b.Result) && (home ? b.HomeScore : b.AwayScore) is { } s) { score = s; source = "official"; }
                else if (g is not null && ScoreOf(g.Result, ownWhite) is { } gs) { score = gs; source = "game"; }
                // Beidseitig kampflos („- -“) gibt keiner Seite etwas: die Gegenseite zählt mit ihrem eigenen Ergebnis.
                if (score is { } mine) oppBoards += source == "official" && (home ? b.AwayScore : b.HomeScore) is { } os ? os : 1 - mine;
                var a = g is null ? null : analyses.GetValueOrDefault(g.Id);
                list.Add(new Board(b.Board, home ? b.HomePlayer : b.AwayPlayer, home ? b.HomeFide : b.AwayFide, home ? b.HomeElo : b.AwayElo,
                    home ? b.AwayPlayer : b.HomePlayer, home ? b.AwayFide : b.HomeFide, home ? b.AwayElo : b.HomeElo, ownWhite, score, source,
                    b.Forfeit != 0, g?.Id, g is null ? "none" : u.Link, g is null ? null : SummaryOf(g.Id),
                    a is not null && a.Status == GameAnalysisStatus.Done, a is null ? null : ownWhite ? a.AccuracyWhite : a.AccuracyBlack,
                    g is null ? null : pgns.GetValueOrDefault(g.Id), g?.Plies ?? 0));
            }
            double? own = home ? m.HomePts : m.AwayPts, opp = home ? m.AwayPts : m.HomePts;
            var provisional = false;
            if (own is null && list.Count > 0 && list.All(x => x.OwnScore is not null))
            {
                own = list.Sum(x => x.OwnScore!.Value);
                opp = oppBoards;
                provisional = list.Any(x => x.ResultSource == "game");
            }
            matchList.Add(new Match(m.Round, roundDates.TryGetValue(m.Round, out var d) ? d.ToString("yyyy-MM-dd") : null,
                home ? m.Away : m.Home, home, own, opp, provisional, list));
        }
        var played = matchList.Where(x => x.OwnPoints is not null).Select(x => x.Round).DefaultIfEmpty(0).Max();
        if (upTo is > 0 && upTo < played) played = upTo.Value;

        var (standings, complete) = Standings(matches, boards, matchList, team, played);
        var counted = matchList.Where(x => x.Round <= played).ToList();
        var players = Players(counted);

        // Analysen je Partie für Momente/Aufgaben/Eröffnungen
        var inputs = new List<LeagueSeasonReportAnalysis.GameInput>();
        foreach (var m in counted)
            foreach (var b in m.Boards.Where(b => b.ClubGameId is not null))
            {
                var a = analyses.GetValueOrDefault(b.ClubGameId!.Value);
                inputs.Add(new LeagueSeasonReportAnalysis.GameInput(b.ClubGameId!.Value, m.Round, b.Number, m.Opponent, b.OwnPlayer ?? "?",
                    b.OwnFide, b.OppPlayer, b.OwnWhite, b.OwnScore, a is null ? null : positions.GetValueOrDefault(a.Id),
                    a?.PlyCount ?? b.Plies, a is null ? null : GameMasterBook.Parse(a.MasterBookPlies), b.Pgn));
            }
        var stored = await texts.BothAsync(club.Id, tnr, team, ct);
        var moments = LeagueSeasonReportAnalysis.Moments(inputs, stored.Internal?.Moments ?? stored.Public?.Moments);
        var tasks = LeagueSeasonReportAnalysis.Tasks(inputs);
        var openings = scopes is null
            ? await LeagueSeasonReportAnalysis.OpeningsAsync(inputs, book, ct)
            : await LeagueSeasonReportAnalysis.OpeningsAsync(inputs, book, ct, ExplorerBudget, WarmInBackground);
        var outlook = await LeagueSeasonReportOutlook.BuildAsync(db, tnr, team, played, matchList, standings, ct);

        return new Report(tnr, string.IsNullOrEmpty(t.Grp) ? t.League : $"{t.League} {t.Grp}", t.Season, team, club.Name,
            t.Rounds ?? ownFixtures.Select(f => f.Round).DefaultIfEmpty(0).Max(), played, upTo, standings, complete, matchList, players,
            moments, tasks, openings, outlook, gaps, stored, now ?? DateTime.UtcNow);
    }

    /// <summary>Die Stellungen, die der Aufruf nicht abwarten wollte, in einem eigenen Scope nachholen — sie landen im Speicher des
    /// Explorers (Arbeitsspeicher + Datenbank), der nächste Aufruf liest sie von dort. Läuft schon ein Nachholen, entfällt dieses.</summary>
    private void WarmInBackground(IReadOnlyList<(string Key, string Fen)> positions)
    {
        if (scopes is null || !Warming.Wait(0)) return;
        _ = Task.Run(async () =>
        {
            try
            {
                using var scope = scopes.CreateScope();
                if (scope.ServiceProvider.GetService<IMasterBookSource>() is { } source)
                    await source.StatsAsync(positions, GameMasterBook.Masters, WarmBudget, CancellationToken.None);
            }
            catch (Exception ex)
            {
                log?.LogWarning(ex, "Saisonbericht: Eröffnungsnamen im Hintergrund nicht geholt");
            }
            finally { Warming.Release(); }
        });
    }

    private static string? Blank(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();

    /// <summary>„2026/27" → {2026, 2027}.</summary>
    internal static List<int> SeasonYears(string season) =>
        int.TryParse(season.Split('/')[0], out var y) ? new List<int> { y, y + 1 } : new List<int>();

    /// <summary>Punkte der eigenen Seite aus dem PGN-Ergebnis.</summary>
    internal static double? ScoreOf(string? result, bool ownWhite) => result switch
    {
        "1-0" => ownWhite ? 1 : 0,
        "0-1" => ownWhite ? 0 : 1,
        "1/2-1/2" => 0.5,
        _ => null,
    };

    // ── Tabelle ───────────────────────────────────────────────────────────────────────────────

    /// <summary>Tabelle nach Runde <paramref name="upTo"/>: Mannschaftspunkte (Sieg 2, Remis 1), dann Brettpunkte, dann Name.
    /// <c>complete</c> = jede Begegnung bis dahin hatte ein Ergebnis; ein Freilos
    /// zählt nicht als Begegnung, die spielfreie Mannschaft steht trotzdem in der Tabelle.</summary>
    internal static (List<Standing> Table, bool Complete) Standings(List<LeagueMatch> matches, List<LeagueGame> boards, List<Match> own,
        string team, int upTo)
    {
        var rows = new Dictionary<string, (int P, int W, int D, int L, double Bp, bool Prov)>(StringComparer.Ordinal);
        foreach (var name in matches.SelectMany(m => new[] { m.Home, m.Away }).Where(n => !LeagueStandingsView.IsBye(n)).Distinct())
            rows[name] = (0, 0, 0, 0, 0, false);
        var complete = true;
        foreach (var m in matches.Where(m => m.Round <= upTo && !LeagueStandingsView.IsBye(m.Home) && !LeagueStandingsView.IsBye(m.Away)))
        {
            double? h = m.HomePts, a = m.AwayPts;
            var prov = false;
            if (h is null || a is null)
            {
                var mb = boards.Where(b => b.Round == m.Round && b.HomeTeam == m.Home && b.AwayTeam == m.Away).ToList();
                if (mb.Count > 0 && mb.All(b => b.HomeScore is not null && b.AwayScore is not null))
                    (h, a) = (mb.Sum(b => b.HomeScore!.Value), mb.Sum(b => b.AwayScore!.Value));
                else if ((m.Home == team || m.Away == team) && own.FirstOrDefault(o => o.Round == m.Round) is { OwnPoints: { } op, OppPoints: { } pp } o)
                {
                    (h, a) = m.Home == team ? (op, pp) : (pp, op);
                    prov = o.Provisional;
                }
            }
            if (h is null || a is null) { complete = false; continue; }
            void Add(string name, double mine, double theirs)
            {
                var r = rows.GetValueOrDefault(name);
                rows[name] = (r.P + 1, r.W + (mine > theirs ? 1 : 0), r.D + (mine == theirs ? 1 : 0), r.L + (mine < theirs ? 1 : 0),
                    r.Bp + mine, r.Prov || prov);
            }
            Add(m.Home, h.Value, a.Value);
            Add(m.Away, a.Value, h.Value);
        }
        var ordered = rows.Select(kv => (Team: kv.Key, kv.Value.P, kv.Value.W, kv.Value.D, kv.Value.L, Mp: 2 * kv.Value.W + kv.Value.D,
                kv.Value.Bp, kv.Value.Prov))
            .OrderByDescending(r => r.Mp).ThenByDescending(r => r.Bp).ThenBy(r => r.Team, StringComparer.Ordinal).ToList();
        var table = new List<Standing>();
        for (var i = 0; i < ordered.Count; i++)
        {
            var r = ordered[i];
            // gleiche Mannschafts- und Brettpunkte = gleicher Platz
            var rank = i > 0 && ordered[i - 1].Mp == r.Mp && ordered[i - 1].Bp == r.Bp ? table[i - 1].Rank : i + 1;
            table.Add(new Standing(rank, r.Team, r.P, r.W, r.D, r.L, r.Mp, r.Bp, r.Team == team, r.Prov));
        }
        return (table, complete);
    }

    // ── Spieler ───────────────────────────────────────────────────────────────────────────────

    /// <summary>FIDE-Tabelle 8.1.2: Prozent (0,50 … 1,00) → dp.</summary>
    private static readonly int[] Dp =
    [
        0, 7, 14, 21, 29, 36, 43, 50, 57, 65, 72, 80, 87, 95, 102, 110, 117, 125, 133, 141, 149, 158, 166, 175, 184, 193, 202, 211,
        220, 230, 240, 251, 262, 273, 284, 296, 309, 322, 336, 351, 366, 383, 401, 422, 444, 470, 501, 538, 589, 677, 800,
    ];

    /// <summary>dp der FIDE-Tabelle zum Ergebnisanteil <paramref name="p"/> (auf zwei Stellen gerundet).</summary>
    public static int DpOf(double p)
    {
        var hundred = (int)Math.Round(Math.Clamp(p, 0, 1) * 100, MidpointRounding.AwayFromZero);
        return hundred >= 50 ? Dp[hundred - 50] : -Dp[50 - hundred];
    }

    /// <summary>Erwartete Punkte nach FIDE (Differenz auf ±400 gekappt).</summary>
    public static double ExpectedOf(int own, int opp)
    {
        var d = Math.Clamp(own - opp, -400, 400);
        return 1 / (1 + Math.Pow(10, -d / 400.0));
    }

    internal static List<Player> Players(List<Match> matches)
    {
        var by = new Dictionary<string, List<(Match M, Board B)>>(StringComparer.Ordinal);
        foreach (var m in matches)
            foreach (var b in m.Boards.Where(b => !string.IsNullOrWhiteSpace(b.OwnPlayer)))
            {
                var key = b.OwnFide ?? LeagueNames.NameKey(b.OwnPlayer!);
                (by.TryGetValue(key, out var l) ? l : by[key] = new()).Add((m, b));
            }
        var result = new List<Player>();
        foreach (var (key, list) in by)
        {
            var rated = list.Where(x => x.B.OwnScore is not null && !x.B.Forfeit).ToList();
            var points = rated.Sum(x => x.B.OwnScore!.Value);
            var elo = list.Select(x => x.B.OwnElo).LastOrDefault(e => e is > 0);
            var opps = rated.Where(x => x.B.OppElo is > 0).ToList();
            int? avg = opps.Count == 0 ? null : (int)Math.Round(opps.Average(x => x.B.OppElo!.Value));
            int? perf = null;
            double? expected = null;
            if (opps.Count > 0)
            {
                perf = avg + DpOf(opps.Sum(x => x.B.OwnScore!.Value) / opps.Count);
                if (elo is > 0) expected = Math.Round(opps.Sum(x => ExpectedOf(elo.Value, x.B.OppElo!.Value)), 2);
            }
            var accs = rated.Where(x => x.B.Accuracy is not null).Select(x => x.B.Accuracy!.Value).ToList();
            ColorScore Of(bool white) { var c = rated.Where(x => x.B.OwnWhite == white).ToList(); return new(c.Count, c.Sum(x => x.B.OwnScore!.Value)); }
            result.Add(new Player(key, list[^1].B.OwnPlayer!, list[0].B.OwnFide, elo, rated.Count, points,
                rated.Count == 0 ? null : Math.Round(100 * points / rated.Count, 1), avg, perf, expected,
                expected is null ? null : Math.Round(opps.Sum(x => x.B.OwnScore!.Value) - expected.Value, 2),
                Of(true), Of(false), list.Select(x => x.B.Number).Distinct().OrderBy(n => n).ToList(),
                accs.Count == 0 ? null : Math.Round(accs.Average(), 1), list.Count(x => x.B.Forfeit),
                list.Select(x => new PlayerGame(x.M.Round, x.B.Number, x.B.OppPlayer, x.B.OppElo, x.B.OwnWhite, x.B.OwnScore, x.B.ClubGameId)).ToList()));
        }
        // Bretter aufsteigend nach dem häufigsten Brett, dann Name
        return result.OrderBy(p => p.Boards.Count == 0 ? 99 : p.Boards.Min()).ThenBy(p => p.Name, StringComparer.Ordinal).ToList();
    }
}
