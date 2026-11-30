using System.Globalization;
using RookHub.Api.Models;
using RookHub.Api.Services.League;
using Xunit.Abstractions;

namespace RookHub.Api.Tests.League;

/// <summary>
/// Backtest der Endplatz-Prognose gegen einen Abzug des Bestands (1.062.0). Läuft nur, wenn <c>LEAGUE_DUMP_DIR</c> auf einen
/// Ordner mit den TSV-Abzügen zeigt (<c>t.tsv</c>, <c>r.tsv</c>, <c>m.tsv</c>, <c>g.tsv</c>, <c>p.tsv</c> — Spalten und Abfragen in
/// <c>docs/api/leaguehub-tiroler-ligen-aufstellungs-prognosen.md</c>, Abschnitt „Endplatz-Prognose"); sonst sofort grün.
/// </summary>
public class LeagueStandingsBacktestTests(ITestOutputHelper output)
{
    [Fact]
    public void Backtest_OnDump_PrintsErrorPerRound()
    {
        var dir = Environment.GetEnvironmentVariable("LEAGUE_DUMP_DIR");
        if (string.IsNullOrEmpty(dir) || !File.Exists(Path.Combine(dir, "g.tsv"))) return;
        static string? N(string s) => s == "NULL" ? null : s;
        static int? I(string s) => s == "NULL" ? null : int.Parse(s, CultureInfo.InvariantCulture);
        static double? D(string s) => s == "NULL" ? null : double.Parse(s, CultureInfo.InvariantCulture);
        IEnumerable<string[]> Rows(string f) => File.ReadLines(Path.Combine(dir, f)).Where(l => l.Length > 0).Select(l => l.Split('\t'));

        var ts = Rows("t.tsv").Select(c => new LeagueTournament
        {
            Tnr = int.Parse(c[0]), Name = c[1], Season = c[2], Level = int.Parse(c[3]), League = c[4], Grp = c[5], Stage = c[6],
            Aborted = c[7] == "1", Rounds = I(c[8]), Boards = I(c[9]), Source = N(c[10]), SourceRef = N(c[11]),
        }).ToList();
        var rounds = Rows("r.tsv").Select(c => new LeagueRound
        {
            Tnr = int.Parse(c[0]), Round = int.Parse(c[1]), Date = c[2] == "NULL" ? null : DateOnly.Parse(c[2], CultureInfo.InvariantCulture),
        }).ToList();
        var matches = Rows("m.tsv").Select(c => new LeagueMatch
        {
            Id = int.Parse(c[0]), Tnr = int.Parse(c[1]), Round = int.Parse(c[2]), MatchNo = I(c[3]), Home = c[4], Away = c[5],
            HomePts = D(c[6]), AwayPts = D(c[7]),
        }).ToList();
        var games = Rows("g.tsv").Select(c => new LeagueGame
        {
            Id = int.Parse(c[0]), Tnr = int.Parse(c[1]), Round = int.Parse(c[2]), MatchNo = int.Parse(c[3]), Board = int.Parse(c[4]),
            HomeTeam = c[5], AwayTeam = c[6], HomePlayer = N(c[7]), AwayPlayer = N(c[8]), HomeColor = N(c[9]), HomeScore = D(c[10]),
            AwayScore = D(c[11]), Forfeit = int.Parse(c[12]), HomeFide = N(c[13]), AwayFide = N(c[14]), HomeElo = I(c[15]), AwayElo = I(c[16]),
            Result = c[10] == "NULL" ? "" : "x",
        }).ToList();
        var players = Rows("p.tsv").Select(c => new LeaguePlayer
        {
            Id = int.Parse(c[0]), Tnr = int.Parse(c[1]), Team = c[2], RosterBoard = I(c[3]), Name = c[4], NameKey = c[5],
            FideId = N(c[6]), EloI = I(c[7]), EloN = I(c[8]),
        }).ToList();

        var cases = LeagueStandingsBacktest.Run(ts, rounds, matches, games, players, LeagueModels.WithEmbedded(LeagueModel.FromEmbedded()),
            runs: 5000, log: output.WriteLine);
        output.WriteLine("Runde | Fälle | Teams | MAE Prognose | MAE Stand | Brier | wahrscheinlichster Platz getroffen");
        foreach (var s in LeagueStandingsBacktest.ByRound(cases))
            output.WriteLine($"{s.Round} | {s.Cases} | {s.TeamsTotal} | {s.Mae:0.00} | {s.MaeBase:0.00} | {s.Brier:0.000} | {s.ModeHit:P0}");
        var all = cases.Sum(c => c.Teams);
        output.WriteLine($"gesamt: {cases.Count} Fälle, MAE {cases.Sum(c => c.Mae * c.Teams) / all:0.00} (Stand {cases.Sum(c => c.MaeBase * c.Teams) / all:0.00}), Brier {cases.Sum(c => c.Brier * c.Teams) / all:0.000}");
        Assert.NotEmpty(cases);
    }
}
