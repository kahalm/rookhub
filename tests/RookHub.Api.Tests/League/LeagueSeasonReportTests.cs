using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.League;

namespace RookHub.Api.Tests.League;

/// <summary>
/// Saisonbericht (1.048.0): Tabelle, Bretter samt Lücken, Bilanz je Spieler (FIDE-dp), Momente/Aufgaben aus der Analyse, Ausblick und
/// Texte. Nachgebaut nach Schwaz in der 1. Bundesliga 2026/27 (Prod 29.11.: Hagner–Wagner ohne Brett, Borrmann–de Francesco am Brett
/// von Deglmann–Pechac). Feste Ids im 99xxxx-Bereich, jeder Test mit eigener Datenbank.
/// </summary>
public class LeagueSeasonReportTests : IDisposable
{
    private const int ClubId = 990201, Tnr = 990210;
    private const string Own = "Schachklub Schwaz", A = "SK Austria Wien", B = "Pinggau-Friedberg", C = "SV Gamlitz";
    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
    private static readonly LeagueClub Schwaz = new() { Id = ClubId, Name = "SK Schwaz", TeamPrefix = "Schwaz", AnonName = "Schwaz", Region = LeagueRegions.Tirol };

    public void Dispose() => _db.Dispose();

    private LeagueSeasonReport Service() => new(_db, new LeagueSeasonReportTexts(_db));

    // 1.e4 c5 2.Sf3 d6 — Schwarz (eigener Spieler) patzt mit 2…d6 (−5,00 statt 0,00)
    private static readonly string[] Fens =
    {
        "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
        "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1",
        "rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR w KQkq c6 0 2",
        "rnbqkbnr/pp1ppppp/8/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2",
        "rnbqkbnr/pp2pppp/3p4/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 3",
    };
    private static readonly string[] Ucis = ["e2e4", "c7c5", "g1f3", "d7d6"];
    private static readonly string[] Sans = ["e4", "c5", "Nf3", "d6"];
    private const string Pgn1 = "[White \"Costa, Leonardo\"]\n[Black \"Schmider, Niklas\"]\n[Result \"1-0\"]\n\n1. e4 c5 2. Nf3 d6 1-0";

    private static List<GameAnalysisPosition> Blunder() => new[]
    {
        """[{"uci":"e2e4","cp":0}]""", """[{"uci":"c7c5","cp":0}]""", """[{"uci":"g1f3","cp":0}]""",
        """[{"uci":"b8c6","cp":0},{"uci":"e7e6","cp":-10},{"uci":"a7a6","cp":-90},{"uci":"d7d6","cp":-500}]""",
    }.Select((c, i) => new GameAnalysisPosition { Ply = i, Fen = Fens[i], GameMoveUci = Ucis[i], GameMoveSan = Sans[i], CandidatesJson = c, Depth = 20 })
        .ToList();

    private static LeagueGame Board(int id, int round, string home, string away, int board, string? hp, string? hf, int? he, string? ap, string? af,
        int? ae, string result, double? hs, double? @as) =>
        new() { Id = id, Tnr = Tnr, Round = round, MatchNo = 1, Board = board, HomeTeam = home, AwayTeam = away, HomePlayer = hp, HomeFide = hf,
            HomeElo = he, AwayPlayer = ap, AwayFide = af, AwayElo = ae, HomeColor = board % 2 == 1 ? "w" : "s", Result = result, HomeScore = hs,
            AwayScore = @as };

    /// <summary>Drei Runden, zwei Bretter: R1 gegen Austria (gespielt), R2 bei Pinggau (bei chess-results noch ohne Ergebnis), R3 gegen
    /// Gamlitz (offen) — dazu die Vereinspartien: 990301 an R1 B2 (richtig, analysiert), 990302 (fremde anonyme Partie) an R1 B1,
    /// 990303 ohne Brett, aber mit beiden FIDE-IDs von R2 B1, 990304 an R2 B2.</summary>
    private async Task SeedAsync()
    {
        _db.LeagueClubs.Add(Schwaz);
        _db.LeagueTournaments.Add(new LeagueTournament { Tnr = Tnr, Name = "1. Bundesliga 2026/27", Season = "2026/27", Level = 1, League = "1. Bundesliga",
            Stage = "Liga", Rounds = 3 });
        _db.LeagueRounds.AddRange(new LeagueRound { Tnr = Tnr, Round = 1, Date = new DateOnly(2026, 11, 25) },
            new LeagueRound { Tnr = Tnr, Round = 2, Date = new DateOnly(2026, 11, 26) }, new LeagueRound { Tnr = Tnr, Round = 3, Date = new DateOnly(2027, 3, 10) });
        _db.LeagueMatches.AddRange(
            new LeagueMatch { Tnr = Tnr, Round = 1, MatchNo = 1, Home = Own, Away = A, HomePts = 0.5, AwayPts = 1.5 },
            new LeagueMatch { Tnr = Tnr, Round = 1, MatchNo = 2, Home = B, Away = C, HomePts = 1, AwayPts = 1 },
            new LeagueMatch { Tnr = Tnr, Round = 2, MatchNo = 1, Home = B, Away = Own },                     // chess-results noch ohne Ergebnis
            new LeagueMatch { Tnr = Tnr, Round = 2, MatchNo = 2, Home = A, Away = C, HomePts = 2, AwayPts = 0 },
            new LeagueMatch { Tnr = Tnr, Round = 3, MatchNo = 1, Home = Own, Away = C },
            new LeagueMatch { Tnr = Tnr, Round = 3, MatchNo = 2, Home = A, Away = B });
        _db.LeagueGames.AddRange(
            Board(990401, 1, Own, A, 1, "Hagner, Bennet", "990501", 2462, "Wagner, Dennis", "990601", 2577, "½ - ½", 0.5, 0.5),
            Board(990402, 1, Own, A, 2, "Schmider, Niklas", "990502", 2398, "Costa, Leonardo", "990602", 2557, "0 - 1", 0, 1),
            // R2 bei Pinggau: noch ohne Ergebnis bei chess-results, die Spieler stehen schon
            Board(990411, 2, B, Own, 1, "Aditya, Mittal", "990603", 2616, "Hagner, Bennet", "990501", 2462, "", null, null),
            Board(990412, 2, B, Own, 2, "Vaibhav, Suri", "990604", 2569, "Schmider, Niklas", "990502", 2398, "", null, null),
            Board(990421, 3, Own, C, 1, null, null, null, null, null, null, "", null, null),
            Board(990422, 3, Own, C, 2, null, null, null, null, null, null, "", null, null));
        _db.LeagueClubGames.AddRange(
            new LeagueClubGame { Id = 990301, ClubId = ClubId, Year = 2026, White = "Costa, Leonardo", WhiteFide = "990602", Black = "Schmider, Niklas",
                BlackFide = "990502", Result = "1-0", Plies = 4, Pgn = Pgn1, LeagueGameId = 990402, LeagueTnr = Tnr, LeagueRound = 1, LeagueMatchNo = 1, LeagueBoard = 2 },
            // anonymer Upload aus einer anderen Liga, falsch an R1 B1 gehängt
            new LeagueClubGame { Id = 990302, ClubId = ClubId, Year = 2026, White = "Pilz, Dieter", WhiteFide = "990699", Black = "Schwaz",
                Result = "1/2-1/2", Plies = 10, Pgn = "1. e4 e5 1/2-1/2", Anonymized = true, LeagueGameId = 990401, LeagueTnr = Tnr, LeagueRound = 1,
                LeagueMatchNo = 1, LeagueBoard = 1 },
            // R2 B1: übertragen, aber ohne Brett (falscher Tag in der Übertragung)
            new LeagueClubGame { Id = 990303, ClubId = ClubId, Year = 2026, White = "Aditya, Mittal", WhiteFide = "990603", Black = "Hagner, Bennet",
                BlackFide = "990501", Result = "1/2-1/2", Plies = 90, Pgn = "1. e4 e5 1/2-1/2", Source = LeagueBroadcastImport.Source, SourceRound = "2.1" },
            // R2 B2: zugeordnet, Ergebnis nur aus der Partie
            new LeagueClubGame { Id = 990304, ClubId = ClubId, Year = 2026, White = "Schmider, Niklas", WhiteFide = "990502", Black = "Vaibhav, Suri",
                BlackFide = "990604", Result = "1-0", Plies = 40, Pgn = "1. d4 d5 0-1", LeagueGameId = 990412, LeagueTnr = Tnr, LeagueRound = 2, LeagueMatchNo = 1,
                LeagueBoard = 2 });
        var a = new GameAnalysis { Id = 990701, UserId = 1, Pgn = Pgn1, StartFen = Fens[0], Origin = GameAnalysisOrigin.Club, LeagueClubGameId = 990301,
            Status = GameAnalysisStatus.Done, PlyCount = 4, AccuracyBlack = 61.5 };
        _db.GameAnalyses.Add(a);
        foreach (var p in Blunder()) { p.GameAnalysisId = a.Id; _db.GameAnalysisPositions.Add(p); }
        _db.ClubGameSummaries.Add(new ClubGameSummary { ClubGameId = 990301, Status = ClubGameSummaryStatus.Done, Markdown = "# x" });
        _db.ClubGameSummaries.Add(new ClubGameSummary { ClubGameId = 990304, Status = ClubGameSummaryStatus.Requested });
        _db.LeagueViews.Add(new LeagueView { Tnr = Tnr, Json = """
            {"fixtures":{"Schachklub Schwaz":{"3":{"opp":"SV Gamlitz","boards":[
              {"board":1,"opp_color":"s","cand":[{"n":"Berczes, David","elo":2341,"p":0.8,"fide":"990605","g":300},{"n":"Selten, Kurt","p":0.1}]},
              {"board":2,"opp_color":"w","cand":[{"n":"Sakelsek, Tadej","elo":2407,"p":0.6,"fide":"990606"}]}]}}}}
            """ });
        _db.LeaguePlayerProfiles.Add(new LeaguePlayerProfile { FideId = "990605", Name = "Berczes, David", ProfileJson = """
            {"n":300,"white":{"lines":[["1.d4 Nf6 2.c4 e6",40,60]]},"black_e4":{"lines":[["1.e4 c5 2.Nf3 d6",80,55],["1.e4 e5 2.Nf3 Nc6",10,40]]},
             "black_d4":{"lines":[["1.d4 Nf6 2.c4 g6",30,50]]}}
            """ });
        await _db.SaveChangesAsync();
    }

    [Fact]
    public void DpOf_UndExpectedOf_FideTabelle()
    {
        Assert.Equal(0, LeagueSeasonReport.DpOf(0.5));
        Assert.Equal(-149, LeagueSeasonReport.DpOf(0.3));
        Assert.Equal(-366, LeagueSeasonReport.DpOf(0.1));
        Assert.Equal(800, LeagueSeasonReport.DpOf(1));
        Assert.Equal(-800, LeagueSeasonReport.DpOf(0));
        Assert.Equal(193, LeagueSeasonReport.DpOf(0.75));
        Assert.Equal(0.5, LeagueSeasonReport.ExpectedOf(2400, 2400), 6);
        // Differenz über 400 wird gekappt
        Assert.Equal(LeagueSeasonReport.ExpectedOf(2000, 2400), LeagueSeasonReport.ExpectedOf(1800, 2400), 6);
        Assert.Equal(0.0909, LeagueSeasonReport.ExpectedOf(2000, 2400), 4);
    }

    [Fact]
    public async Task Build_TabelleBretterLueckenUndBilanz()
    {
        await SeedAsync();
        var r = (await Service().BuildAsync(Schwaz, Tnr, null, null))!;
        Assert.Equal(Own, r.Team);
        Assert.Equal(2, r.Played);   // R2 nur über die Vereinspartien (beide Bretter mit Ergebnis)
        Assert.Equal(3, r.Rounds);

        // R1: Brett 1 hängt eine fremde Partie (Pilz) → Lücke „mismatch", keine Partie am Brett; Brett 2 richtig
        var r1 = r.Matches.Single(m => m.Round == 1);
        Assert.Equal((0.5, 1.5), (r1.OwnPoints!.Value, r1.OppPoints!.Value));
        Assert.Null(r1.Boards[0].ClubGameId);
        Assert.Equal(990301, r1.Boards[1].ClubGameId);
        Assert.Equal("done", r1.Boards[1].Summary);
        Assert.Equal(61.5, r1.Boards[1].Accuracy);
        Assert.False(r1.Boards[1].OwnWhite);   // Brett 2: Heim hat Schwarz
        Assert.Contains(r.Gaps, g => g.Kind == "mismatch" && g.ClubGameId == 990302 && g.Round == 1 && g.Board == 1);
        Assert.Contains(r.Gaps, g => g.Kind == "missing" && g.Round == 1 && g.Board == 1);

        // R2: Brett 1 über die FIDE-IDs gefunden (nicht zugeordnet), Ergebnisse aus den Partien → vorläufig
        var r2 = r.Matches.Single(m => m.Round == 2);
        Assert.Equal(990303, r2.Boards[0].ClubGameId);
        Assert.Equal("found", r2.Boards[0].Link);
        Assert.Equal("game", r2.Boards[0].ResultSource);
        Assert.Equal("requested", r2.Boards[1].Summary);
        Assert.True(r2.Provisional);
        Assert.Equal((1.5, 0.5), (r2.OwnPoints!.Value, r2.OppPoints!.Value));
        Assert.Contains(r.Gaps, g => g.Kind == "unlinked" && g.ClubGameId == 990303);

        // Tabelle nach R2: Schwaz 0,5 + 1,5 → 1 Niederlage, 1 Sieg = 2 MP, 2 BP; die eigene R2 vorläufig
        var own = r.Standings.Single(s => s.Own);
        Assert.Equal((2, 1, 0, 1, 2, 2.0, true), (own.Played, own.Won, own.Drawn, own.Lost, own.MatchPoints, own.BoardPoints, own.Provisional));
        Assert.Equal(A, r.Standings[0].Team);   // 2 Siege, 4 MP
        Assert.True(r.StandingsComplete);

        // Schmider: 0 (gegen 2557) + 1 (gegen 2569) → 1/2, Schnitt 2563, Leistung 2563 + 0
        var s = r.Players.Single(p => p.Name == "Schmider, Niklas");
        Assert.Equal((2, 1.0, 2563, 2563), (s.Games, s.Points, s.AvgOpp!.Value, s.Performance!.Value));
        Assert.Equal((new LeagueSeasonReport.ColorScore(1, 1), new LeagueSeasonReport.ColorScore(1, 0)), (s.White, s.Black));
        Assert.Equal(new[] { 2 }, s.Boards);
        Assert.Equal(Math.Round(1 - LeagueSeasonReport.ExpectedOf(2398, 2557) - LeagueSeasonReport.ExpectedOf(2398, 2569), 2), s.Diff);
        // Hagner: R1 ohne Partie, Ergebnis bleibt offiziell (½), R2 aus der übertragenen Partie (½)
        Assert.Equal((2, 1.0), (r.Players.Single(p => p.Name == "Hagner, Bennet").Games, r.Players.Single(p => p.Name == "Hagner, Bennet").Points));

        // upTo = 1: Tabelle nur R1
        var only1 = (await Service().BuildAsync(Schwaz, Tnr, null, 1))!;
        Assert.Equal(1, only1.Played);
        Assert.Equal(0, only1.Standings.Single(x => x.Own).MatchPoints);
    }

    /// <summary>Ohne Mannschaftspunkte zählen die Bretter: ein beidseitig kampfloses („- -“) gibt keiner Seite etwas.</summary>
    [Fact]
    public async Task Build_BeidseitigKampflos_KeineSeiteBekommtPunkte()
    {
        await SeedAsync();
        var match = await _db.LeagueMatches.SingleAsync(m => m.Round == 1 && m.MatchNo == 1);
        match.HomePts = match.AwayPts = null;
        var b1 = await _db.LeagueGames.SingleAsync(g => g.Id == 990401);
        (b1.Result, b1.HomeScore, b1.AwayScore, b1.Forfeit) = ("- - -", 0, 0, 2);
        await _db.SaveChangesAsync();
        var r1 = (await Service().BuildAsync(Schwaz, Tnr, null, null))!.Matches.Single(m => m.Round == 1);
        Assert.Equal((0.0, 1.0), (r1.OwnPoints!.Value, r1.OppPoints!.Value));                  // Brett 2 verloren
        Assert.False(r1.Provisional);
    }

    [Fact]
    public async Task Build_MomentAufgabeUndAusblick()
    {
        await SeedAsync();
        var r = (await Service().BuildAsync(Schwaz, Tnr, Own, null))!;
        var m = Assert.Single(r.Moments);
        Assert.Equal(("error", "990301:3", "d6", "Nc6"), (m.Kind, m.Key, m.PlayedSan, m.BestSan));
        var t = Assert.Single(Assert.Single(r.Tasks).Items);
        Assert.Equal("Schmider, Niklas", r.Tasks[0].Player);
        Assert.Equal(("blunder", "d7d6", "b8c6"), (t.Class, t.PlayedUci, t.BestUci));
        Assert.Equal(new[] { "b8c6", "e7e6" }, t.Accepted);   // −0,10 liegt innerhalb von 2 Punkten Gewinnchance, −0,90 nicht

        var f = Assert.Single(r.Outlook);
        Assert.Equal((3, C, true), (f.Round, f.Opponent, f.Home));
        var b1 = f.Boards.Single(b => b.Board == 1);
        Assert.False(b1.OppWhite);
        var cand = Assert.Single(b1.Candidates);   // „Selten" unter 20 % fällt weg
        Assert.Equal("Berczes, David", cand.Name);
        Assert.Empty(cand.Lines);
        Assert.Equal(new[] { "1.e4 c5 2.Nf3 d6", "1.e4 e5 2.Nf3 Nc6" }, cand.VsE4.Select(l => l.Moves));
        Assert.Equal(55, cand.VsE4[0].Score);
        Assert.Single(cand.VsD4);

        // Eröffnung: Schwarz, 1.e4 c5 2.Nf3 d6, verloren
        var o = Assert.Single(r.Openings, x => !x.OwnWhite && x.Items.Any(i => i.ClubGameId == 990301));
        Assert.Equal(0, o.Points);
        Assert.Equal("1.e4 c5 2.Nf3 d6", o.Line);   // nummeriert wie die Linien im Ausblick
    }

    [Fact]
    public async Task Build_Freilos_KeineZeileSpielfrei_TabelleVollstaendig()
    {
        await SeedAsync();
        _db.LeagueMatches.AddRange(
            new LeagueMatch { Tnr = Tnr, Round = 1, MatchNo = 3, Home = "SK Bergheim", Away = "spielfrei" },
            new LeagueMatch { Tnr = Tnr, Round = 2, MatchNo = 3, Home = "spielfrei", Away = "SK Bergheim" });
        await _db.SaveChangesAsync();
        var r = (await Service().BuildAsync(Schwaz, Tnr, null, null))!;
        Assert.DoesNotContain(r.Standings, s => s.Team == "spielfrei");
        Assert.True(r.StandingsComplete);
        Assert.Equal(0, r.Standings.Single(s => s.Team == "SK Bergheim").Played);   // bisher nur spielfrei, steht trotzdem da
    }

    /// <summary>Explorer als Tabelle: nur die gelisteten Schlüssel kommen an; merkt sich das Zeitbudget.</summary>
    private sealed class PartialBook(Dictionary<string, string> openings) : RookHub.Api.Services.Games.IMasterBookSource
    {
        public TimeSpan? Budget;
        public Task<IReadOnlyDictionary<string, RookHub.Api.Services.Engines.ExplorerPositionStats>> StatsAsync(
            IReadOnlyList<(string Key, string Fen)> positions, RookHub.Api.Services.Engines.ExplorerQuery query, TimeSpan budget, CancellationToken ct)
        {
            Budget = budget;
            IReadOnlyDictionary<string, RookHub.Api.Services.Engines.ExplorerPositionStats> r = positions.Where(p => openings.ContainsKey(p.Key))
                .ToDictionary(p => p.Key, p => new RookHub.Api.Services.Engines.ExplorerPositionStats(1, new(), Opening: openings[p.Key], Eco: "B50"));
            return Task.FromResult(r);
        }
        public Task<IReadOnlyList<RookHub.Api.Services.Engines.ExplorerGame>?> MasterGamesAsync(string fen, CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<RookHub.Api.Services.Engines.ExplorerGame>?>(null);
    }

    // 1.086.2 (Prod 01.12.2026: Bericht der Landesliga 7,4 s, der lokale Explorer kalt ~12 Stellungen/s): der Bericht wartet nur
    // kurz auf noch nicht gespeicherte Stellungen und meldet die fehlenden zum Nachholen; was ankam, benennt die Eröffnung wie bisher.
    [Fact]
    public async Task Openings_ShortBudget_PendingPositionsReported_NamesFromAnswered()
    {
        var book = new PartialBook(new() { ["990301:2"] = "Sicilian Defense: Open" });
        var input = new LeagueSeasonReportAnalysis.GameInput(990301, 1, 2, A, "Schmider, Niklas", null, "Costa, Leonardo", false, 0, Blunder(), 4,
            null, Pgn1);
        IReadOnlyList<(string Key, string Fen)>? pending = null;
        var o = Assert.Single(await LeagueSeasonReportAnalysis.OpeningsAsync([input], book, default, TimeSpan.FromMilliseconds(500), p => pending = p));
        Assert.Equal(("Sicilian Defense", "B50"), (o.Name, o.Eco));
        Assert.Equal(TimeSpan.FromMilliseconds(500), book.Budget);
        Assert.Equal(new[] { "990301:0", "990301:1", "990301:3" }, pending!.Select(p => p.Key));
        Assert.Equal(Fens[3], pending![2].Fen);

        // alles angekommen → nichts nachzuholen; ohne Angabe wie bisher 4 s
        var all = new PartialBook(Enumerable.Range(0, 4).ToDictionary(i => $"990301:{i}", _ => "Sicilian Defense"));
        pending = null;
        await LeagueSeasonReportAnalysis.OpeningsAsync([input], all, default, null, p => pending = p);
        Assert.Null(pending);
        Assert.Equal(TimeSpan.FromSeconds(4), all.Budget);
    }

    [Fact]
    public async Task Build_FremdeMannschaftOderLiga_null()
    {
        await SeedAsync();
        Assert.Null(await Service().BuildAsync(Schwaz, Tnr, A, null));
        Assert.Null(await Service().BuildAsync(Schwaz, 990299, null, null));
    }

    [Fact]
    public async Task Options_LigaMitEigenerMannschaft()
    {
        await SeedAsync();
        _db.LeagueTournaments.Add(new LeagueTournament { Tnr = 990211, Season = "2026/27", League = "Landesliga", Stage = "Liga", Level = 4 });
        _db.LeagueMatches.Add(new LeagueMatch { Tnr = 990211, Round = 1, Home = "Absam", Away = "Jenbach" });
        await _db.SaveChangesAsync();
        var o = await Service().OptionsAsync(Schwaz);
        var l = Assert.Single(o.Leagues);
        Assert.Equal((Tnr, 1), (l.Tnr, l.Played));
        Assert.Equal(new[] { Own }, l.Teams);
        Assert.Equal((Tnr, Own), (o.DefaultTnr!.Value, o.DefaultTeam));
    }

    [Fact]
    public async Task Texte_PruefenSpeichernUndMomenteErsetzen()
    {
        await SeedAsync();
        var texts = new LeagueSeasonReportTexts(_db);
        var doc = """
            { "model": "claude-fable-5-2", "effort": "xhigh", "intro": "Fünf Runden.",
              "moments": [ { "key": "990301:2", "title": "Die Eröffnung", "text": "Nach 2.Sf3 …", "maxim": "%MAXIM%" } ],
              "tasks": { "990301:3": { "hint": "Entwickeln", "explanation": "2…d6 lässt …" } },
              "players": { "990502": { "text": "Schmider: zwei harte Gegner." } } }
            """.Replace("%MAXIM%", RookHub.Api.Services.Engines.ChessMaxims.All[0].Id);
        var saved = await texts.SaveAsync(Schwaz, Tnr, Own, "internal", doc, 1, new DateTime(2026, 11, 29));
        Assert.Equal("xhigh", saved.Effort);
        var r = (await Service().BuildAsync(Schwaz, Tnr, Own, null))!;
        Assert.Equal("Fünf Runden.", r.Texts.Internal!.Intro);
        Assert.Null(r.Texts.Public);
        Assert.Equal(RookHub.Api.Services.Engines.ChessMaxims.All[0].Text, r.Texts.Maxims[RookHub.Api.Services.Engines.ChessMaxims.All[0].Id]);
        // die Momente aus dem Text ersetzen die berechneten
        var m = Assert.Single(r.Moments);
        Assert.Equal(("990301:2", "chosen", "Nf3"), (m.Key, m.Kind, m.PlayedSan));

        async Task<string?> Code(string json, string edition = "public") =>
            (await Assert.ThrowsAsync<DomainValidationException>(() => texts.SaveAsync(Schwaz, Tnr, Own, edition, json, 1, DateTime.UtcNow))).Code;
        Assert.Equal("unknownMaxim", await Code("""{ "tasks": { "990301:3": { "maxim": "erfunden" } } }"""));
        Assert.Equal("unknownGame", await Code("""{ "moments": [ { "key": "990301:4" } ] }"""));   // hinter dem letzten Halbzug
        Assert.Equal("unknownGame", await Code("""{ "moments": [ { "key": "990999:1" } ] }"""));
        Assert.Equal("invalidKey", await Code("""{ "tasks": { "abc": { } } }"""));
        Assert.Equal("invalidJson", await Code("""{ "intro": "x", "unbekannt": 1 }"""));
        Assert.Equal("invalidEdition", await Code("{}", "homepage"));

        Assert.True(await texts.DeleteAsync(ClubId, Tnr, Own, "internal"));
        Assert.Null((await texts.BothAsync(ClubId, Tnr, Own)).Internal);
    }
}
