using RookHub.Api.DTOs.Games;
using RookHub.Api.Models;
using RookHub.Api.Services.Engines;
using RookHub.Api.Services.Games;

namespace RookHub.Api.Services.League;

/// <summary>
/// Der Teil des Saisonberichts (<see cref="LeagueSeasonReport"/>), der aus den Engine-Analysen der Vereinspartien kommt (1.048.0):
/// <list type="bullet">
/// <item><b>Schlüsselmomente</b> (<see cref="Moments"/>): je Partie höchstens einer, zusammen höchstens <see cref="MaxMoments"/> —
/// <c>error</c> (eigener Fehler/grober Fehler, der die Partie kostete), <c>missed</c> (verpasste Chance: Miss-Regel der Partieseite
/// oder ≥ 70 % → ≤ 55 %), <c>save</c> (Rettung: eigene Gewinnchance fiel auf ≤ 20 %, Partie trotzdem nicht verloren) und
/// <c>seized</c> (Chance genutzt: grober Fehler des Gegners, danach gewonnen). Eine Rettung kommt immer mit, wenn es eine gibt.
/// Die Fehler kommen aus <see cref="GameMistakes.Find"/> — dieselben Klassen und dieselbe Regel „ohnehin verloren" wie die
/// Partieseite. Stehen im hochgeladenen Text Momente (<c>moments[].key</c> = „Partie:Halbzug"), gelten GENAU diese.</item>
/// <item><b>Aufgaben</b> (<see cref="Tasks"/>): je eigenem Spieler seine Fehler, groben Fehler und verpassten Chancen (höchstens
/// <see cref="MaxTasksPerPlayer"/>, die schwersten, dann in Partiefolge) — Stellung vor dem Fehlzug, der Spieler ist am Zug. Als
/// richtig gilt der Bestzug und jeder Kandidat der Suche höchstens <see cref="GameMistakes.ExcellentLimit"/> Punkte Gewinnchance
/// dahinter (wie „Eigene Fehler nachspielen", <c>EQUIVALENT_LIMIT</c>).</item>
/// <item><b>Eröffnungen</b> (<see cref="OpeningsAsync"/>): je Farbe und Eröffnung (ECO + Name aus dem Meister-Explorer, sonst die
/// ersten Züge) Partien, Punkte und wie oft die eigene Seite nach Zug <see cref="OpeningEndMove"/> laut Engine schon schlechter stand
/// (≤ −0,50).</item>
/// </list>
/// </summary>
public static class LeagueSeasonReportAnalysis
{
    public const int MaxMoments = 6;
    public const int MaxTasksPerPlayer = 8;
    public const int OpeningEndMove = 15;
    /// <summary>„Schlechter nach der Eröffnung": ab −0,50 aus eigener Sicht.</summary>
    public const int WorseCp = -50;
    /// <summary>Rettung: die eigene Gewinnchance fiel (vor einem eigenen Zug, ab Zug 10) auf höchstens so viel.</summary>
    public const double SaveWin = 20;

    /// <param name="Positions">Stellungen der Hauptanalyse (Stockfish, <c>null</c> = keine).</param>
    public sealed record GameInput(int ClubGameId, int Round, int Board, string Opponent, string Player, string? PlayerFide, string? OppPlayer,
        bool OwnWhite, double? OwnScore, List<GameAnalysisPosition>? Positions, int PlyCount, IReadOnlySet<int>? MasterBook, string? Pgn)
    {
        public string PlayerKey => PlayerFide ?? LeagueNames.NameKey(Player);
    }

    /// <param name="Kind"><c>error</c> · <c>missed</c> · <c>save</c> · <c>seized</c> · <c>chosen</c> (aus dem Text, ohne eigene Regel).</param>
    /// <param name="Ply">Halbzug (0 = erster Zug); die Stellung <paramref name="Fen"/> steht VOR ihm.</param>
    /// <param name="WinBefore">Gewinnchance der EIGENEN Seite vor dem Zug (0–100).</param>
    public sealed record Moment(string Key, string Kind, int ClubGameId, int Round, int Board, string Player, string? Opponent,
        string? OppPlayer, bool OwnWhite, double? OwnScore, int Ply, string Fen, string? PlayedSan, string? BestSan,
        IReadOnlyList<string> BestLine, IReadOnlyList<string> Refutation, string? EvalBefore, string? EvalAfter, double? WinBefore,
        double? WinAfter, double Weight);

    public sealed record TaskItem(string Key, int ClubGameId, int Round, int Board, string? Opponent, int Ply, string Fen, string PlayedSan,
        string PlayedUci, string? BestSan, string? BestUci, IReadOnlyList<string> BestLine, IReadOnlyList<string> Refutation,
        IReadOnlyList<string> Accepted, string Class, string EvalBefore, string EvalAfter, double Loss);

    public sealed record PlayerTasks(string PlayerKey, string Player, List<TaskItem> Items);

    /// <param name="Variation">Voller Name aus dem Explorer („Sicilian Defense: Najdorf Variation"), sonst <c>null</c>.</param>
    public sealed record OpeningGame(int ClubGameId, int Round, int Board, string Player, string? OppPlayer, double? Score, int? EvalCp,
        string? EvalMate, IReadOnlyList<string> Moves, string? Eco = null, string? Variation = null);

    public sealed record Opening(string Key, bool OwnWhite, string? Eco, string? Name, string Line, int Games, double Points, int Worse,
        List<OpeningGame> Items);

    // ── Bewertungen je Halbzug ─────────────────────────────────────────────────────────────────

    private sealed record Rows(Dictionary<int, GameAnalysisPosition> ByPly, Dictionary<int, GameEvalPlyDto> Evals);

    private static Rows RowsOf(GameInput g)
    {
        var byPly = (g.Positions ?? new()).GroupBy(p => p.Ply).ToDictionary(x => x.Key, x => x.First());
        var evals = new Dictionary<int, GameEvalPlyDto>();
        foreach (var p in byPly.Values)
            if (GameEvals.PlyOf(p.Ply, p.Fen, p.GameMoveUci, p.CandidatesJson, p.Depth) is { } e) evals[p.Ply] = e;
        return new Rows(byPly, evals);
    }

    /// <summary>Gewinnchance der eigenen Seite in der Stellung vor Halbzug <paramref name="ply"/>.</summary>
    private static double? OwnWin(Rows r, int ply, bool ownWhite)
    {
        if (!r.Evals.TryGetValue(ply, out var e) || !r.ByPly.TryGetValue(ply, out var p)) return null;
        var w = GameAccuracy.WinPercent(e.Cp, e.Mate, FenFields.WhiteToMove(p.Fen));
        return w is null ? null : ownWhite ? w : 100 - w;
    }

    // ── Schlüsselmomente ───────────────────────────────────────────────────────────────────────

    /// <param name="chosen">Momente aus dem hochgeladenen Text — gesetzt, gelten genau diese (in ihrer Reihenfolge).</param>
    public static List<Moment> Moments(IReadOnlyList<GameInput> games, IReadOnlyList<LeagueSeasonReportTexts.MomentText>? chosen = null)
    {
        if (chosen is { Count: > 0 })
        {
            var list = new List<Moment>();
            foreach (var c in chosen)
            {
                if (!LeagueSeasonReportTexts.TryParseKey(c.Key, out var id, out var ply)) continue;
                if (games.FirstOrDefault(g => g.ClubGameId == id) is not { } g || At(g, ply, "chosen") is not { } m) continue;
                list.Add(m);
            }
            return list;
        }
        var all = new List<Moment>();
        foreach (var g in games.Where(g => g.Positions is { Count: > 0 }))
        {
            var flaws = GameMistakes.Find(g.Positions!, g.PlyCount, g.MasterBook);
            var rows = RowsOf(g);
            var score = g.OwnScore ?? 0.5;
            foreach (var f in flaws)
            {
                if (f.White == g.OwnWhite)
                {
                    var missed = f.Class == "miss" || f.WinBefore >= 70 && f.WinAfter <= 55;
                    if (missed && score < 1)
                        all.Add(FromFlaw(g, f, "missed", f.Loss + 15));
                    else if (f.Class is "mistake" or "blunder" && score < 1 && f.WinAfter <= 35)
                        all.Add(FromFlaw(g, f, "error", f.Loss + (score == 0 ? 20 : 5)));
                }
                else if (f.Class is "blunder" or "mistake" && score == 1 && 100 - f.WinAfter >= 75)
                {
                    // der Gegner patzt, die eigene Seite steht danach auf Gewinn — gezeigt wird die Stellung NACH dem Patzer
                    if (At(g, f.Ply + 1, "seized") is { } m) all.Add(m with { Weight = f.Loss * 0.8 });
                }
            }
            if (score >= 0.5)
            {
                // tiefster Punkt vor einem eigenen Zug ab Zug 10
                (int Ply, double Win)? low = null;
                foreach (var ply in rows.Evals.Keys.Where(p => p >= 18 && p < g.PlyCount).OrderBy(p => p))
                {
                    if (!rows.ByPly.TryGetValue(ply, out var pos) || FenFields.WhiteToMove(pos.Fen) != g.OwnWhite) continue;
                    if (OwnWin(rows, ply, g.OwnWhite) is { } w && (low is null || w < low.Value.Win)) low = (ply, w);
                }
                if (low is { Win: <= SaveWin } l && At(g, l.Ply, "save") is { } m)
                    all.Add(m with { Weight = (SaveWin + 30 - l.Win) + (score == 1 ? 15 : 0) });
            }
        }
        var picked = new List<Moment>();
        var bestSave = all.Where(m => m.Kind == "save").OrderByDescending(m => m.Weight).FirstOrDefault();
        if (bestSave is not null) picked.Add(bestSave);
        foreach (var m in all.OrderByDescending(m => m.Weight).ThenBy(m => m.Round).ThenBy(m => m.Board))
        {
            if (picked.Count >= MaxMoments) break;
            if (picked.Any(p => p.ClubGameId == m.ClubGameId)) continue;
            picked.Add(m);
        }
        return picked.OrderBy(m => m.Round).ThenBy(m => m.Board).ThenBy(m => m.Ply).ToList();
    }

    private static Moment FromFlaw(GameInput g, GameMistakes.Flaw f, string kind, double weight) =>
        new($"{g.ClubGameId}:{f.Ply}", kind, g.ClubGameId, g.Round, g.Board, g.Player, g.Opponent, g.OppPlayer, g.OwnWhite, g.OwnScore,
            f.Ply, f.FenBefore, f.PlayedSan, f.BestSan, f.BestLine, f.Refutation, f.EvalBefore, f.EvalAfter,
            f.White == g.OwnWhite ? f.WinBefore : 100 - f.WinBefore, f.White == g.OwnWhite ? f.WinAfter : 100 - f.WinAfter, weight);

    /// <summary>Ein Moment an Halbzug <paramref name="ply"/> aus der Analyse (Stellung davor, gespielter und bester Zug, Linien).</summary>
    internal static Moment? At(GameInput g, int ply, string kind)
    {
        var rows = RowsOf(g);
        if (!rows.ByPly.TryGetValue(ply, out var p)) return null;
        var white = FenFields.WhiteToMove(p.Fen);
        rows.Evals.TryGetValue(ply, out var e);
        var best = e is null ? new List<string>()
            : GameMistakes.LineSans(p.Fen, e.Candidates.FirstOrDefault()?.Pv is { Count: > 0 } pv ? pv : e.BestUci is null ? null : new[] { e.BestUci }, 8);
        var refutation = rows.ByPly.TryGetValue(ply + 1, out var next) && rows.Evals.TryGetValue(ply + 1, out var ne)
            ? GameMistakes.LineSans(next.Fen, ne.Candidates.FirstOrDefault()?.Pv is { Count: > 0 } npv ? npv : ne.BestUci is null ? null : new[] { ne.BestUci }, 6)
            : new List<string>();
        var before = OwnWin(rows, ply, g.OwnWhite);
        var after = OwnWin(rows, ply + 1, g.OwnWhite);
        return new Moment($"{g.ClubGameId}:{ply}", kind, g.ClubGameId, g.Round, g.Board, g.Player, g.Opponent, g.OppPlayer, g.OwnWhite,
            g.OwnScore, ply, p.Fen, string.IsNullOrEmpty(p.GameMoveSan) ? null : p.GameMoveSan, best.FirstOrDefault(), best, refutation,
            e is null ? null : GameMistakes.EvalText(e.Cp, e.Mate, white),
            rows.Evals.TryGetValue(ply + 1, out var ae) ? GameMistakes.EvalText(ae.Cp, ae.Mate, white) : null,
            before is null ? null : Math.Round(before.Value, 1), after is null ? null : Math.Round(after.Value, 1), 0);
    }

    // ── Aufgaben ───────────────────────────────────────────────────────────────────────────────

    public static List<PlayerTasks> Tasks(IReadOnlyList<GameInput> games)
    {
        var result = new List<PlayerTasks>();
        foreach (var player in games.GroupBy(g => g.PlayerKey))
        {
            var items = new List<TaskItem>();
            foreach (var g in player.Where(g => g.Positions is { Count: > 0 }))
            {
                var rows = RowsOf(g);
                foreach (var f in GameMistakes.Find(g.Positions!, g.PlyCount, g.MasterBook)
                             .Where(f => f.White == g.OwnWhite && f.Class is "mistake" or "blunder" or "miss"))
                {
                    if (string.IsNullOrEmpty(f.BestSan)) continue;
                    rows.Evals.TryGetValue(f.Ply, out var e);
                    var bestUci = e?.BestUci?.ToLowerInvariant();
                    if (bestUci is null || bestUci == f.PlayedUci.ToLowerInvariant()) continue;
                    items.Add(new TaskItem($"{g.ClubGameId}:{f.Ply}", g.ClubGameId, g.Round, g.Board, g.OppPlayer, f.Ply, f.FenBefore,
                        f.PlayedSan, f.PlayedUci, f.BestSan, bestUci, f.BestLine, f.Refutation, Accepted(e!, f.FenBefore, f.PlayedUci),
                        f.Class, f.EvalBefore, f.EvalAfter, Math.Round(f.Loss, 1)));
                }
            }
            if (items.Count == 0) continue;
            var chosen = items.OrderByDescending(i => i.Loss).ThenBy(i => i.Round).Take(MaxTasksPerPlayer)
                .OrderBy(i => i.Round).ThenBy(i => i.Ply).ToList();
            result.Add(new PlayerTasks(player.Key, player.First().Player, chosen));
        }
        return result.OrderBy(p => games.Where(g => g.PlayerKey == p.PlayerKey).Min(g => g.Board)).ThenBy(p => p.Player, StringComparer.Ordinal).ToList();
    }

    /// <summary>Bestzug und jeder Kandidat höchstens <see cref="GameMistakes.ExcellentLimit"/> Punkte Gewinnchance dahinter (Sicht des
    /// Ziehenden), ohne den gespielten Fehlzug; nur spielbare (UCI klein, Rochade als König zwei Felder).</summary>
    internal static List<string> Accepted(GameEvalPlyDto e, string fen, string playedUci)
    {
        var white = FenFields.WhiteToMove(fen);
        double? Mine(int? cp, int? mate)
        {
            var w = GameAccuracy.WinPercent(cp, mate, white);
            return w is null ? null : white ? w : 100 - w;
        }
        var top = e.Candidates.Count > 0 ? Mine(e.Candidates[0].Cp, e.Candidates[0].Mate) : null;
        var list = new List<string>();
        foreach (var c in e.Candidates)
        {
            var uci = c.Uci.ToLowerInvariant();
            if (uci == playedUci.ToLowerInvariant() || MoveComparisonService.SanOf(fen, uci) is null) continue;
            if (list.Count > 0 && (top is null || Mine(c.Cp, c.Mate) is not { } w || top.Value - w > GameMistakes.ExcellentLimit)) continue;
            if (!list.Contains(uci)) list.Add(uci);
        }
        return list;
    }

    // ── Eröffnungen ────────────────────────────────────────────────────────────────────────────

    /// <summary>Eröffnungsbilanz; ECO + Name aus dem Meister-Explorer (<paramref name="book"/>, nur der lokale, kurzes Zeitbudget) — ohne
    /// ihn die ersten sechs Halbzüge als Name.</summary>
    /// <param name="budget">So lange wartet der Bericht auf Stellungen, die noch nicht gespeichert sind (Vorgabe 4 s).</param>
    /// <param name="onPending">Bekommt die Stellungen, die in der Zeit nicht ankamen — der Bericht holt sie im Hintergrund nach
    /// (1.086.2), damit der nächste Aufruf ihre Namen aus dem Speicher hat.</param>
    public static async Task<List<Opening>> OpeningsAsync(IReadOnlyList<GameInput> games, IMasterBookSource? book, CancellationToken ct,
        TimeSpan? budget = null, Action<IReadOnlyList<(string Key, string Fen)>>? onPending = null)
    {
        var lines = new List<(GameInput G, List<string> Sans, List<string> Fens, int? Cp, int? Mate)>();
        foreach (var g in games)
        {
            var rows = RowsOf(g);
            var sans = rows.ByPly.Count > 0
                ? rows.ByPly.Values.Where(p => p.Ply < g.PlyCount).OrderBy(p => p.Ply).Select(p => p.GameMoveSan).ToList()
                : g.Pgn is null ? new List<string>() : ClubPgnText.SansOf(g.Pgn).ToList();
            if (sans.Count == 0) continue;
            var fens = rows.ByPly.Values.Where(p => p.Ply <= 24).OrderBy(p => p.Ply).Select(p => p.Fen).ToList();
            // Stellung nach Zug 15 (vor Halbzug 30); kürzere Partie: die letzte bewertete
            var at = Math.Min(2 * OpeningEndMove, g.PlyCount);
            var e = rows.Evals.Where(x => x.Key <= at).OrderByDescending(x => x.Key).Select(x => x.Value).FirstOrDefault();
            int? cp = null, mate = null;
            if (e is not null) { cp = e.Cp is { } c ? g.OwnWhite ? c : -c : null; mate = e.Mate is { } m ? g.OwnWhite ? m : -m : null; }
            lines.Add((g, sans, fens, cp, mate));
        }
        var names = new Dictionary<int, (string? Eco, string? Name)>();
        if (book is not null && lines.Count > 0)
        {
            try
            {
                var asked = lines.SelectMany(l => l.Fens.Select((f, i) => (Key: $"{l.G.ClubGameId}:{i}", Fen: f))).ToList();
                var stats = await book.StatsAsync(asked, GameMasterBook.Masters, budget ?? TimeSpan.FromSeconds(4), ct);
                if (onPending is not null && asked.Where(a => !stats.ContainsKey(a.Key)).ToList() is { Count: > 0 } open) onPending(open);
                foreach (var l in lines)
                    for (var i = l.Fens.Count - 1; i >= 0; i--)
                        if (stats.TryGetValue($"{l.G.ClubGameId}:{i}", out var s) && !string.IsNullOrEmpty(s.Opening))
                        {
                            names[l.G.ClubGameId] = (s.Eco, s.Opening);
                            break;
                        }
            }
            catch (Exception) when (!ct.IsCancellationRequested) { /* Explorer weg: ohne Namen */ }
        }
        var result = new List<Opening>();
        // Gruppe = die Eröffnungsfamilie (Name vor dem Doppelpunkt: „Sicilian Defense: Najdorf Variation" → „Sicilian Defense"),
        // ohne Namen die ersten vier Halbzüge — sonst stünde jede Partie allein da.
        static string? Family(string? name) => name?.Split(':')[0].Trim() is { Length: > 0 } f ? f : null;
        foreach (var grp in lines.GroupBy(l => (l.G.OwnWhite, Key: Family(names.GetValueOrDefault(l.G.ClubGameId).Name)
                     ?? string.Join(' ', l.Sans.Take(4)))))
        {
            var first = grp.First();
            var ecos = grp.Select(l => names.GetValueOrDefault(l.G.ClubGameId).Eco).Where(e => e is not null).Distinct().OrderBy(e => e).ToList();
            var nm = (Eco: ecos.Count == 0 ? null : string.Join('/', ecos), Name: Family(names.GetValueOrDefault(first.G.ClubGameId).Name));
            var items = grp.Select(l => new OpeningGame(l.G.ClubGameId, l.G.Round, l.G.Board, l.G.Player, l.G.OppPlayer, l.G.OwnScore, l.Cp,
                l.Mate is { } m ? m.ToString() : null, l.Sans.Take(2 * OpeningEndMove).ToList(), names.GetValueOrDefault(l.G.ClubGameId).Eco,
                names.GetValueOrDefault(l.G.ClubGameId).Name)).OrderBy(i => i.Round).ToList();
            var common = CommonPrefix(grp.Select(l => l.Sans).ToList(), 12);
            result.Add(new Opening($"{(grp.Key.OwnWhite ? "w" : "b")}:{grp.Key.Key}", grp.Key.OwnWhite, nm.Eco, nm.Name,
                Numbered(common.Count > 0 ? common : first.Sans.Take(6)), items.Count, items.Sum(i => i.Score ?? 0),
                grp.Count(l => l.Mate is < 0 || l.Mate is null && l.Cp is <= WorseCp), items));
        }
        return result.OrderBy(o => o.OwnWhite ? 0 : 1).ThenByDescending(o => o.Games).ThenBy(o => o.Key, StringComparer.Ordinal).ToList();
    }

    /// <summary>„1.d4 Nf6 2.c4" — dieselbe Form wie die Linien im Ausblick (<see cref="LeagueProfileBuilder"/>).</summary>
    private static string Numbered(IEnumerable<string> sans) => string.Join(' ', sans.Select((s, i) => i % 2 == 0 ? $"{i / 2 + 1}.{s}" : s));

    private static List<string> CommonPrefix(List<List<string>> lines, int max)
    {
        var r = new List<string>();
        for (var i = 0; i < max; i++)
        {
            if (lines.Any(l => l.Count <= i)) break;
            var s = lines[0][i];
            if (lines.Any(l => l[i] != s)) break;
            r.Add(s);
        }
        return r;
    }
}
