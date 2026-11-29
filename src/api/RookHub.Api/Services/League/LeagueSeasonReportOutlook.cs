using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;

namespace RookHub.Api.Services.League;

/// <summary>
/// Ausblick des Saisonberichts (1.048.0): die restlichen Begegnungen der eigenen Mannschaft nach Runde N mit Termin, Platz des
/// Gegners und — aus der Prognose (<see cref="Models.LeagueView"/>, <c>fixtures[eigene Mannschaft][Runde].boards[].cand</c>: die
/// wahrscheinlichen Spieler des GEGNERS je Brett samt seiner Farbe <c>opp_color</c>) — je Brett bis zu <see cref="MaxCandidates"/>
/// Kandidaten ab <see cref="MinProbability"/> mit ihrem Eröffnungsprofil gegen unsere Farbe aus der Spielerkarte
/// (<see cref="Models.LeaguePlayerProfile.ProfileJson"/>: <c>white</c> bzw. <c>black_e4</c>/<c>black_d4</c>, je Linie Partien und
/// Ergebnis in Prozent aus Sicht des Spielers). Ohne Prognose bleiben die Bretter leer.
/// </summary>
public static class LeagueSeasonReportOutlook
{
    public const int MaxCandidates = 2;
    public const double MinProbability = 0.2;
    public const int LinesPerSide = 3;

    public sealed record Line(string Moves, int Games, int Score);
    /// <param name="Against"><c>white</c> (er hat Weiß — seine Weißlinien) oder <c>black</c> (seine Antworten auf 1.e4/1.d4).</param>
    public sealed record Candidate(string Name, string? Fide, int? Elo, double Probability, int? ProfileGames, List<Line> Lines,
        List<Line> VsE4, List<Line> VsD4);
    public sealed record BoardForecast(int Board, bool OppWhite, List<Candidate> Candidates);
    public sealed record Fixture(int Round, string? Date, string Opponent, bool Home, int? OppRank, int? OppMatchPoints, List<BoardForecast> Boards);

    public static async Task<List<Fixture>> BuildAsync(AppDbContext db, int tnr, string team, int played,
        List<LeagueSeasonReport.Match> matches, List<LeagueSeasonReport.Standing> table, CancellationToken ct)
    {
        var rest = matches.Where(m => m.Round > played).OrderBy(m => m.Round).ToList();
        if (rest.Count == 0) return new();
        var json = await db.LeagueViews.AsNoTracking().Where(v => v.Tnr == tnr).Select(v => v.Json).FirstOrDefaultAsync(ct);
        JsonNode? fixtures = null;
        try { fixtures = json is null ? null : JsonNode.Parse(json)?["fixtures"]?[team]; } catch (System.Text.Json.JsonException) { }
        var forecasts = new Dictionary<int, List<(int Board, bool OppWhite, List<(string N, string? Fide, int? Elo, double P, int? G)> Cand)>>();
        foreach (var m in rest)
        {
            var node = fixtures?[m.Round.ToString()]?["boards"] as JsonArray;
            var list = new List<(int, bool, List<(string, string?, int?, double, int?)>)>();
            foreach (var b in node ?? [])
            {
                if (b is null) continue;
                var cands = new List<(string, string?, int?, double, int?)>();
                foreach (var c in (b["cand"] as JsonArray ?? []).Take(5))
                {
                    if (c is null || (string?)c["n"] is not { Length: > 0 } n) continue;
                    var p = (double?)c["p"] ?? 0;
                    if (p < MinProbability || cands.Count >= MaxCandidates) continue;
                    cands.Add((n, (string?)c["fide"], (int?)c["elo"], Math.Round(p, 3), (int?)c["g"]));
                }
                list.Add(((int?)b["board"] ?? 0, (string?)b["opp_color"] == "w", cands));
            }
            forecasts[m.Round] = list;
        }
        var fides = forecasts.Values.SelectMany(l => l.SelectMany(b => b.Cand)).Select(c => c.Fide).Where(f => !string.IsNullOrEmpty(f))
            .Distinct().ToList();
        var profiles = fides.Count == 0 ? new Dictionary<string, string>()
            : (await db.LeaguePlayerProfiles.AsNoTracking().Where(p => fides.Contains(p.FideId))
                .Select(p => new { p.FideId, p.ProfileJson }).ToListAsync(ct)).ToDictionary(p => p.FideId, p => p.ProfileJson);
        var result = new List<Fixture>();
        foreach (var m in rest)
        {
            var row = table.FirstOrDefault(s => s.Team == m.Opponent);
            var boards = forecasts.GetValueOrDefault(m.Round)?.Select(b => new BoardForecast(b.Board, b.OppWhite, b.Cand.Select(c =>
            {
                JsonNode? prof = null;
                if (c.Fide is not null && profiles.TryGetValue(c.Fide, out var pj))
                    try { prof = JsonNode.Parse(pj); } catch (System.Text.Json.JsonException) { }
                return new Candidate(c.N, c.Fide, c.Elo, c.P, (int?)prof?["n"] ?? c.G,
                    b.OppWhite ? LinesOf(prof?["white"]) : new(), b.OppWhite ? new() : LinesOf(prof?["black_e4"]),
                    b.OppWhite ? new() : LinesOf(prof?["black_d4"]));
            }).ToList())).ToList() ?? new();
            result.Add(new Fixture(m.Round, m.Date, m.Opponent, m.Home, row?.Rank, row?.MatchPoints, boards));
        }
        return result;
    }

    /// <summary><c>{ "lines": [["1.d4 Nf6 2.c4 e6", 48, 66], …] }</c> → die ersten <see cref="LinesPerSide"/>.</summary>
    internal static List<Line> LinesOf(JsonNode? side)
    {
        var list = new List<Line>();
        foreach (var l in side?["lines"] as JsonArray ?? [])
        {
            if (l is not JsonArray a || a.Count < 3 || (string?)a[0] is not { Length: > 0 } moves) continue;
            list.Add(new Line(moves, (int?)a[1] ?? 0, (int?)a[2] ?? 0));
            if (list.Count >= LinesPerSide) break;
        }
        return list;
    }
}
