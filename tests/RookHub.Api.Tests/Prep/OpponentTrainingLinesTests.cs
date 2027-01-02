using System.Diagnostics;
using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Configuration;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Prep;
using RookHub.Api.Services.Chessable;
using RookHub.Api.Services.Repertoires;
using RookHub.Api.Services.Social;

namespace RookHub.Api.Tests.Prep;

/// <summary>
/// Trainingslinien gegen einen Gegner (2026-10-07): Linien des eigenen Repertoires, gereiht nach den Partien EINES Gegners —
/// Produkt über die Gegnerzüge, Zugumstellungen, nie erreichte Stellungen, falsche Farbe, Grenze + „weitere", Reihenfolge,
/// Kapitelfarben wie im Trainer. Ohne DB, bis auf den Dienst (In-Memory).
/// </summary>
public class OpponentTrainingLinesTests
{
    private static RepertoireReach.Graph Graph(char color, params string[] lines) =>
        RepertoireReach.Build(lines.Select((l, i) => $"[Event \"x\"]\n[Black \"K\"]\n\n{l} *\n")
            .SelectMany(PgnMoveTree.ParseSections).Where(s => s.Moves.Count > 0), color);

    private static OpponentTrainingLines.Game G(string moves, bool opponentWhite, int? year = 2024) =>
        new(moves.Split(' ', StringSplitOptions.RemoveEmptyEntries), opponentWhite, year);

    private static IEnumerable<OpponentTrainingLines.Game> Times(int n, string moves, bool opponentWhite, int? year = 2024) =>
        Enumerable.Range(0, n).Select(_ => G(moves, opponentWhite, year));

    private static OpponentTrainingLines.Line ByFirst(OpponentTrainingLines.Result r, string sans) =>
        r.Lines.Single(l => string.Join(' ', l.Sans) == sans);

    [Fact]
    public void Probability_IsTheProductOverTheOpponentMoves_OwnMovesCountOne()
    {
        // Nutzer Weiß, Gegner Schwarz: 1.e4 c5 (3 von 4) 2.Nf3 d6 (2 von 3 nach 2.Nf3)
        var g = Graph('w', "1. e4 c5 2. Nf3 d6", "1. e4 e5 2. Nf3 Nc6");
        var games = Times(2, "e4 c5 Nf3 d6", false, 2023)
            .Concat(Times(1, "e4 c5 Nf3 Nc6", false, 2025))
            .Concat(Times(1, "e4 e5 Nf3 Nc6", false, 2019));

        var r = OpponentTrainingLines.Rank(g, ["K", "K"], games);

        Assert.Equal(4, r.Games);
        var najdorf = ByFirst(r, "e4 c5 Nf3 d6");
        Assert.Equal(0.75 * (2.0 / 3), najdorf.Probability, 6);
        Assert.Equal(2, najdorf.Reached);
        Assert.Equal(2023, najdorf.LastYear);
        Assert.False(najdorf.NeverReached);
        var open = ByFirst(r, "e4 e5 Nf3 Nc6");
        Assert.Equal(0.25 * 1.0, open.Probability, 6);
        Assert.Equal(2019, open.LastYear);
        Assert.Equal("e4 c5 Nf3 d6", string.Join(' ', r.Lines[0].Sans));     // wahrscheinlichste zuerst
    }

    [Fact]
    public void Transposition_CountsTheSamePositionOverAnotherMoveOrder()
    {
        // Repertoire (Schwarz): 1.d4 Nf6 2.c4 e6 3.Nc3 Bb4 — der Gegner kommt über 1.c4 e6 2.Nc3 Nf6 3.d4 in dieselbe Stellung.
        var g = Graph('b', "1. e4 e5", "1. d4 Nf6 2. c4 e6 3. Nc3 Bb4");
        var games = Times(3, "c4 e6 Nc3 Nf6 d4 Bb4", true);

        var r = OpponentTrainingLines.Rank(g, ["K", "K"], games);

        // Seit 2026-11-26 (Zugumstellung): die 1.e4-Linie widerspricht seinem ersten Zug (immer 1.c4) und fehlt; die Nimzo-Linie
        // beginnt an der Stellung, die er wirklich erreicht (nach 3.Sc3) — mit dem Schlüssel der Ursprungslinie.
        Assert.Equal(1, r.ExcludedFirstMove);
        var line = Assert.Single(r.Lines);
        Assert.Equal(new[] { "Bb4" }, line.Sans);
        Assert.Equal(5, line.TransposedFrom);
        Assert.Equal(0, line.BridgeMoves);
        Assert.NotNull(line.StartFen);
        Assert.Equal(ChessableTrainedLineService.LineKeyFromSans(["d4", "Nf6", "c4", "e6", "Nc3", "Bb4"]), line.Key);
        Assert.False(line.NeverReached);
        Assert.Equal(3, line.Reached);
        Assert.Equal(1.0, line.Probability, 6);                 // er erreicht die Stellung in allen drei Partien
    }

    [Fact]
    public void Transposition_InsideTheProduct_MergesBothMoveOrders()
    {
        // Nutzer Schwarz: 1.d4 Nf6 2.c4 e6 — der Gegner spielt 1.c4 (2) und 1.d4 (2); nach 1.c4 Nf6 2.d4 steht dieselbe Stellung.
        var g = Graph('b', "1. d4 Nf6 2. c4 e6", "1. c4 Nf6 2. d4 e6");
        var games = Times(2, "d4 Nf6 c4 e6", true).Concat(Times(2, "c4 Nf6 d4 e6", true));

        var r = OpponentTrainingLines.Rank(g, ["K", "K"], games);

        Assert.Equal(1, r.Lines.Count(l => l.Sans[0] == "d4"));
        Assert.Equal(0.5, ByFirst(r, "d4 Nf6 c4 e6").Probability, 6);
        Assert.Equal(4, ByFirst(r, "d4 Nf6 c4 e6").Reached);           // vier Partien erreichen die Stellung nach 2.c4
        Assert.Equal(0.5, ByFirst(r, "c4 Nf6 d4 e6").Probability, 6);
    }

    [Fact]
    public void NeverReachedPosition_StaysInTheList_AtTheEnd()
    {
        // nach 1.d4 war er nie (anders als 1…c6 nach 1.e4: das widerspräche ihm und fiele weg) — „nie erreicht" bleibt drin
        var g = Graph('w', "1. d4 d5 2. c4 e6", "1. e4 c5 2. Nf3 d6", "1. e4 e5 2. Nf3 Nc6");
        var games = Times(5, "e4 c5 Nf3 d6", false).Concat(Times(1, "e4 e5 Nf3 Nc6", false));

        var r = OpponentTrainingLines.Rank(g, ["K", "K", "K"], games);

        Assert.Equal(3, r.Lines.Count);
        Assert.Equal(0, r.ExcludedFirstMove);
        var caro = r.Lines[^1];
        Assert.Equal("d4 d5 c4 e6", string.Join(' ', caro.Sans));
        Assert.True(caro.NeverReached);
        Assert.Equal(0, caro.Probability);
        Assert.Equal(0, caro.Reached);
        Assert.Null(caro.LastYear);
    }

    [Fact]
    public void FillRule_FullLinesFirst_ThenOneOpponentMoveMissing_ThenTwo_NeverReachedLast()
    {
        // Nutzer Weiß; der Gegner hat zweimal Schwarz gespielt
        var g = Graph('w',
            "1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 6. Be3",   // 0: voll
            "1. e4 e5 2. Nf3 Nc6 3. Bb5 Nf6 4. O-O",                          // 1: ein Gegnerzug fehlt (a6 statt Nf6), Anfang 1/2
            "1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 g6 6. Be3",    // 2: ein Gegnerzug fehlt (der letzte)
            "1. e4 c5 2. Nf3 e6 3. d4 d5",                                     // 3: zwei fehlen
            "1. e4 c6 2. d4 d5",                                               // 4: nie
            "1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4");                          // 5: voll
        var games = new[] { G("e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6", false), G("e4 e5 Nf3 Nc6 Bb5 a6", false) };

        var r = OpponentTrainingLines.Rank(g, ["K", "K", "K", "K", "K", "K"], games);

        // 4 (1…c6) widerspricht seinem ersten Zug — er hat nach 1.e4 gespielt, nur nie 1…c6: fehlt seit 2026-11-26
        Assert.Equal(new[] { 0, 5, 1, 2, 3 }, r.Lines.Select(l => l.Index));
        Assert.Equal(1, r.ExcludedFirstMove);
        var najdorf = r.Lines[0];
        Assert.Equal((5, 0), (najdorf.Matched, najdorf.Missing));
        Assert.Equal(0.5, najdorf.Probability, 6);
        Assert.Equal(0.5, najdorf.PrefixProbability, 6);
        var spanish = r.Lines[2];
        Assert.Equal((2, 1), (spanish.Matched, spanish.Missing));
        Assert.Equal(0, spanish.Probability);
        Assert.Equal(0.5, spanish.PrefixProbability, 6);
        Assert.Equal(1, spanish.PrefixReached);           // die Partie, die bis 2...Sc6 dabei war
        Assert.False(spanish.NeverReached);
        var dragon = r.Lines[3];
        Assert.Equal((4, 1), (dragon.Matched, dragon.Missing));
        var twoMissing = r.Lines[4];
        Assert.Equal((1, 2), (twoMissing.Matched, twoMissing.Missing));
    }

    [Fact]
    public void FillRule_UsersExample_OneGame_FewFullLines_TheNextComeFromOneMoveEarlier()
    {
        // Wunsch des Users: er hat nur EINMAL gespielt — voll getroffen ist nur die eine Linie; aufgefüllt wird, „als ob er
        // den letzten Zug nicht gespielt hätte, sondern eins vorher abgewichen wäre", dann zwei vorher …
        var tails = new[] { "a6", "g6", "e6", "Nc6", "e5", "Bd7", "Qb6", "h6" };
        var lines = tails.Select(t => $"1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 {t} 6. h3").ToList();
        lines.Add("1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 e5 5. Nb5");             // weicht einen Zug früher ab
        lines.Add("1. e4 c5 2. Nf3 d6 3. d4 Nf6 4. Nc3");                          // zwei früher
        lines.Add("1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 g6 5. Nc3 Bg7 6. Be3");  // weicht früher ab UND geht weiter: zwei fehlen
        var g = Graph('w', lines.ToArray());
        var r = OpponentTrainingLines.Rank(g, Enumerable.Repeat("K", lines.Count).ToList(),
            [G("e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be3 e5", false, 2026)]);

        Assert.Equal(0, r.Lines[0].Missing);
        Assert.Equal("a6", r.Lines[0].Sans[9]);
        // sieben Linien weichen erst beim letzten Gegnerzug ab; die früher abweichenden (4...e5, 3...Sf6) enden gleich danach,
        // ihnen fehlt also AUCH nur ein Gegnerzug — gleiche Stufe, gleicher Anfang (1/1), gleiche Partien → Repertoire-Reihenfolge
        Assert.All(r.Lines.Skip(1).Take(8), l => Assert.Equal(1, l.Missing));
        Assert.Equal(new[] { "g6", "e6", "Nc6", "e5", "Bd7", "Qb6", "h6" }, r.Lines.Skip(1).Take(7).Select(l => l.Sans[9]));
        Assert.Equal(1, r.Lines[^3].Missing);
        Assert.Equal("e5", r.Lines[^3].Sans[7]);
        Assert.Equal((2, 1), (r.Lines[^2].Matched, r.Lines[^2].Missing));
        Assert.Equal((3, 2), (r.Lines[^1].Matched, r.Lines[^1].Missing));   // zwei fehlende: nach allen mit einem
    }

    [Fact]
    public void WrongColor_CountsNoGames()
    {
        // Repertoire Weiß → gezählt werden nur Partien, in denen der Gegner SCHWARZ hatte; seine Weißpartien zählen nicht.
        var g = Graph('w', "1. e4 c5 2. Nf3 d6");
        var r = OpponentTrainingLines.Rank(g, ["K"], Times(4, "e4 c5 Nf3 d6", opponentWhite: true));

        Assert.Equal(0, r.Games);
        Assert.True(Assert.Single(r.Lines).NeverReached);
    }

    [Fact]
    public void Order_ProbabilityThenGamesThenRepertoireOrder()
    {
        // zwei gleich wahrscheinliche Linien (je 1/2 nach 1.e4, gleich viele Partien) in Repertoire-Reihenfolge, die nie
        // erreichten dahinter, ebenfalls in Repertoire-Reihenfolge (mehr Partien bei gleicher Wahrscheinlichkeit: Transpositionstest)
        var g = Graph('w', "1. d4 d5", "1. c4 e5", "1. e4 c5 2. Nf3", "1. e4 e5 2. Nf3 Nc6");
        var games = Times(2, "e4 c5 Nc3", false).Concat(Times(2, "e4 e5 Nf3 Nc6", false));

        var r = OpponentTrainingLines.Rank(g, ["K", "K", "K", "K"], games);

        Assert.Equal(new[] { "e4 c5 Nf3", "e4 e5 Nf3 Nc6", "d4 d5", "c4 e5" }, r.Lines.Select(l => string.Join(' ', l.Sans)));
        Assert.Equal(0.5, r.Lines[0].Probability, 6);
        Assert.Equal(0.5, r.Lines[1].Probability, 6);
    }

    [Fact]
    public void OnlyTheFirst40Plies_Count()
    {
        var shuffle = string.Join(' ', Enumerable.Repeat("Nf3 Nf6 Ng1 Ng8", 10));        // 40 Halbzüge zurück in die Grundstellung
        var g = Graph('w', "1. e4 c5");
        var r = OpponentTrainingLines.Rank(g, ["K"], [G(shuffle + " e4 c5", false)]);
        Assert.True(Assert.Single(r.Lines).NeverReached);
    }

    [Fact]
    public void Key_IsTheTrainerLineKey_AndEndIsTheEndPosition()
    {
        var g = Graph('w', "1. e4 c5 2. Nf3 d6");
        var line = Assert.Single(OpponentTrainingLines.Rank(g, ["K"], []).Lines);
        Assert.Equal(ChessableTrainedLineService.LineKeyFromSans(["e4", "c5", "Nf3", "d6"]), line.Key);
        Assert.Equal(g.Mainlines[0][^1].Key, line.End);
        Assert.Null(line.StartFen);
        Assert.Equal("K", line.Chapter);
    }

    [Fact]
    public void ThousandsOfGames_StayFast()
    {
        var g = Graph('w', "1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6", "1. e4 e5 2. Nf3 Nc6 3. Bb5 a6", "1. e4 e6 2. d4 d5");
        var rnd = new Random(7);
        var openings = new[]
        {
            "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be3 e5 Nb3 Be6 f3 Be7 Qd2 O-O O-O-O Nbd7 g4 b5",
            "e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O h3 Nb8 d4 Nbd7",
            "e4 e6 d4 d5 Nc3 Bb4 e5 c5 a3 Bxc3+ bxc3 Ne7 Qg4 O-O Bd3 Nbc6 Qh5 Ng6",
        };
        // 3000 Partien, je eine Abweichung irgendwo — der Präfixbaum hat dann viele Äste
        var games = Enumerable.Range(0, 3000).Select(i =>
        {
            var m = openings[i % 3].Split(' ').ToList();
            var cut = 6 + rnd.Next(m.Count - 6);
            return new OpponentTrainingLines.Game(m.Take(cut).ToList(), false, 2000 + i % 25);
        }).ToList();

        var sw = Stopwatch.StartNew();
        var r = OpponentTrainingLines.Rank(g, ["K", "K", "K"], games);
        sw.Stop();

        Assert.Equal(3000, r.Games);
        Assert.True(sw.ElapsedMilliseconds < 3000, $"{sw.ElapsedMilliseconds} ms");
    }

    // ── Dienst: Repertoire-Auswahl, Farben, Grenze ───────────────────────────────────────────────

    private sealed class Db(DbContextOptions<AppDbContext>? options = null) : IDisposable
    {
        public readonly AppDbContext Ctx = new(options ?? new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        public TrainingLinesService Service(Dictionary<string, string?>? cfg = null)
        {
            var notifications = new NotificationService(Ctx);
            var reps = new RepertoireService(Ctx, new RepertoireAnalyzeService(Ctx, new MemoryCache(new MemoryCacheOptions())),
                new FriendService(Ctx, notifications), notifications);
            return new TrainingLinesService(Ctx, reps, new ConfigurationBuilder().AddInMemoryCollection(cfg ?? new()).Build());
        }

        public async Task<int> RepertoireAsync(int userId, string name, string pgn, bool forExtension = true)
        {
            if (!Ctx.AppUsers.Any(u => u.Id == userId)) Ctx.AppUsers.Add(new AppUser { Id = userId, Username = "u" + userId, PasswordHash = "x" });
            var rep = new Repertoire { UserId = userId, Name = name, UseForPreparation = forExtension };
            Ctx.Repertoires.Add(rep);
            await Ctx.SaveChangesAsync();
            Ctx.RepertoireFiles.Add(new RepertoireFile { RepertoireId = rep.Id, FileName = "a.pgn", PgnContent = pgn, FileSize = pgn.Length });
            await Ctx.SaveChangesAsync();
            return rep.Id;
        }

        public void Dispose() => Ctx.Dispose();
    }

    private static string Section(string chapter, string moves, string? white = null) =>
        $"[Event \"x\"]\n[White \"{white ?? "?"}\"]\n[Black \"{chapter}\"]\n\n{moves} *\n\n";

    private static Task<List<OpponentTrainingLines.Game>> NoGames() => Task.FromResult(new List<OpponentTrainingLines.Game>());

    [Fact]
    public async Task Service_ListsOnlyOwnRepertoiresForExtension_ForeignIs404_OwnUnflaggedOnlyWhenAskedFor()
    {
        using var db = new Db();
        var mine = await db.RepertoireAsync(1, "B-Sizilianisch", Section("Sizilianisch", "1. e4 c5 2. Nf3 d6"));
        var off = await db.RepertoireAsync(1, "A-Aus", Section("x", "1. d4 d5"), forExtension: false);
        var foreign = await db.RepertoireAsync(2, "Fremd", Section("x", "1. d4 d5"));
        var svc = db.Service();

        var r = await svc.LinesAsync(1, new TrainingLinesService.Query(null, null, TrainingLinesService.ParseOverrides(null), null), NoGames, default);
        Assert.NotNull(r);
        var reps = r!["repertoires"]!.AsArray();
        Assert.Equal(mine, Assert.Single(reps)!["id"]!.GetValue<int>());
        // 1.e4 c5 2.Sf3 d6 endet mit einem Schwarzzug → Auto-Erkennung: das Kapitel wird als Schwarz trainiert
        Assert.Equal(new[] { "b" }, reps[0]!["colors"]!.AsArray().Select(x => x!.GetValue<string>()));
        Assert.Null(r["repertoire"]);                                       // ohne Wahl: alle markierten
        Assert.Equal(mine, r["lines"]!.AsArray()[0]!["repertoireId"]!.GetValue<int>());
        // Eigenes, nicht markiertes Repertoire ausdrücklich verlangt (so fragt der Trainer eines „Prep: …"-Repertoires, Hotfix
        // 0.894.5 — vorher 404 = „Reihenfolge des Gegners konnte nicht geladen werden"): wird gerechnet, bleibt aber aus der Liste
        // der Auswahl ohne Wahl draußen (oben).
        var asked = await svc.LinesAsync(1, new TrainingLinesService.Query(off, null, TrainingLinesService.ParseOverrides(null), null), NoGames, default);
        Assert.NotNull(asked);
        Assert.Equal(off, asked!["repertoire"]!.GetValue<int>());
        Assert.Equal(off, asked["lines"]!.AsArray()[0]!["repertoireId"]!.GetValue<int>());
        Assert.Null(await svc.LinesAsync(1, new TrainingLinesService.Query(foreign, null, TrainingLinesService.ParseOverrides(null), null), NoGames, default));
    }

    [Fact]
    public async Task Service_WithoutRepertoire_AnswersEmpty_AndDoesNotLoadGames()
    {
        using var db = new Db();
        var called = false;
        var r = await db.Service().LinesAsync(5, new TrainingLinesService.Query(null, null, TrainingLinesService.ParseOverrides(null), null), () => { called = true; return NoGames(); }, default);
        Assert.Empty(r!["repertoires"]!.AsArray());
        Assert.Null(r["repertoire"]);
        Assert.Empty(r["lines"]!.AsArray());
        Assert.False(called);
    }

    [Fact]
    public async Task Service_ColorPerChapterLikeTheTrainer_DefaultIsTheColorWithMoreLines_OverridesWin()
    {
        using var db = new Db();
        // Kapitel „Weiß": Linien enden mit einem Weißzug; Kapitel „Französisch": mit einem Schwarzzug (2 Linien)
        var pgn = Section("Weiß", "1. e4 c5 2. Nf3") + Section("Französisch", "1. e4 e6") + Section("Französisch", "1. d4 e6 2. c4 d5");
        var id = await db.RepertoireAsync(1, "Gemischt", pgn);
        var svc = db.Service();

        var r = (await svc.LinesAsync(1, new TrainingLinesService.Query(id, null, TrainingLinesService.ParseOverrides(null), null), NoGames, default))!;
        Assert.Equal("b", r["color"]!.GetValue<string>());
        Assert.Equal(new[] { "w", "b" }, r["colors"]!.AsArray().Select(x => x!.GetValue<string>()));
        Assert.Equal(2, r["total"]!.GetValue<int>());

        var w = (await svc.LinesAsync(1, new TrainingLinesService.Query(id, "w", TrainingLinesService.ParseOverrides(null), null), NoGames, default))!;
        Assert.Equal("w", w["color"]!.GetValue<string>());
        Assert.Equal("Weiß", Assert.Single(w["lines"]!.AsArray())!["chapter"]!.GetValue<string>());

        // eigene Festlegung: „Weiß" doch als Schwarz → dann gibt es nur noch Schwarz
        var o = (await svc.LinesAsync(1, new TrainingLinesService.Query(id, null, TrainingLinesService.ParseOverrides("{\"Weiß\":\"b\"}"), null), NoGames, default))!;
        Assert.Equal(new[] { "b" }, o["colors"]!.AsArray().Select(x => x!.GetValue<string>()));
        Assert.Equal(3, o["total"]!.GetValue<int>());
    }

    [Fact]
    public async Task Service_LimitsTo50ByDefault_RestAsMore_TakeAndConfigChangeIt()
    {
        using var db = new Db();
        // 60 verschiedene Weiß-Linien: 1.e4 mit je eigener Antwort und eigenem zweiten Zug
        var firsts = new[] { "a6", "a5", "b6", "b5", "c6", "c5", "d6", "d5", "e6", "e5", "f6", "f5", "g6", "g5", "h6", "h5", "Na6", "Nc6", "Nf6", "Nh6" };
        var seconds = new[] { "Nf3", "d4", "Nc3" };
        var pgn = string.Concat(firsts.SelectMany(a => seconds.Select(b => Section("Weiß", $"1. e4 {a} 2. {b}"))));
        var id = await db.RepertoireAsync(1, "Viel", pgn);

        var r = (await db.Service().LinesAsync(1, new TrainingLinesService.Query(id, "w", TrainingLinesService.ParseOverrides(null), null), NoGames, default))!;
        Assert.Equal(60, r["total"]!.GetValue<int>());
        Assert.Equal(50, r["lines"]!.AsArray().Count);
        Assert.Equal(10, r["more"]!.GetValue<int>());

        var all = (await db.Service().LinesAsync(1, new TrainingLinesService.Query(id, "w", TrainingLinesService.ParseOverrides(null), 5000), NoGames, default))!;
        Assert.Equal(60, all["lines"]!.AsArray().Count);
        Assert.Equal(0, all["more"]!.GetValue<int>());

        var cfg = (await db.Service(new() { [TrainingLinesService.TakeKey] = "7" }).LinesAsync(1, new TrainingLinesService.Query(id, "w", TrainingLinesService.ParseOverrides(null), null), NoGames, default))!;
        Assert.Equal(7, cfg["lines"]!.AsArray().Count);
        Assert.Equal(53, cfg["more"]!.GetValue<int>());
    }

    [Fact]
    public async Task CreateRepertoire_TakesTheChosenLineCount_WithoutTakeAtMost50()
    {
        using var db = new Db();
        // Wunsch 2026-11-25: die auf der Karte gewählte Linienzahl gilt auch fürs Trainings-Repertoire
        var firsts = new[] { "a6", "a5", "b6", "b5", "c6", "c5", "d6", "d5", "e6", "e5", "f6", "f5", "g6", "g5", "h6", "h5", "Na6", "Nc6", "Nf6", "Nh6" };
        var seconds = new[] { "Nf3", "d4", "Nc3" };
        var pgn = string.Concat(firsts.SelectMany(a => seconds.Select(b => Section("Weiß", $"1. e4 {a} 2. {b}"))));
        var id = await db.RepertoireAsync(1, "Viel", pgn);
        var svc = db.Service();
        TrainingLinesService.Query Take(int? n) => new(id, "w", TrainingLinesService.ChapterOverrides.None, n);

        Assert.Equal(50, (await svc.CreateRepertoireAsync(1, "Huber", Take(null), NoGames, default))!.Lines);
        Assert.Equal(10, (await svc.CreateRepertoireAsync(1, "Huber", Take(10), NoGames, default, replace: true))!.Lines);
        // „Alle": alle 60 (über der alten festen 50)
        Assert.Equal(60, (await svc.CreateRepertoireAsync(1, "Huber", Take(TrainingLinesService.MaxTake), NoGames, default, replace: true))!.Lines);
        // der Rumpf reicht take durch
        var req = new TrainingLinesService.CreateRequest(id, "w", null, null, null, null, null, null, null, Take: 25);
        Assert.Equal(25, req.ToQuery().Take);
        Assert.Equal(25, (await svc.CreateRepertoireAsync(1, "Huber", req.ToQuery(), NoGames, default, replace: true))!.Lines);
        // geklemmt wie die Liste
        Assert.Equal(1, svc.RepertoireTake(0));
        Assert.Equal(TrainingLinesService.MaxTake, svc.RepertoireTake(999_999));
    }

    private static TrainingLinesService.Query Q(int? rep, string? color = null) =>
        new(rep, color, TrainingLinesService.ChapterOverrides.None, null);

    [Fact]
    public async Task CreateRepertoire_CopiesTheRankedSectionsUnchanged_InThisOrder_ReplacesTheSameName()
    {
        using var db = new Db();
        // Abschnitte mit Kommentaren und Varianten — sie müssen unverändert ankommen
        var pgn = Section("Offen", "1. e4 e5 {Hauptlinie} 2. Nf3 (2. Bc4 Nf6) 2... Nc6 3. Bb5")
                  + Section("Sizilianisch", "1. e4 c5 2. Nf3 d6 3. d4")
                  + Section("Caro", "1. e4 c6 2. d4 d5 3. e5");
        var source = await db.RepertoireAsync(1, "Weiß-Repertoire", pgn);
        db.Ctx.Repertoires.Single(r => r.Id == source).Kind = RepertoireKind.Opening;
        await db.Ctx.SaveChangesAsync();
        var games = () => Task.FromResult(new List<OpponentTrainingLines.Game>
        {
            G("e4 c5 Nf3 d6 d4 cxd4", false, 2025), G("e4 c5 Nf3 d6 d4 cxd4", false, 2024), G("e4 e5 Nf3 Nc6 Bb5 a6", false, 2023),
            G("e4 c6 Nc3 d5", false, 2022),   // auch 1…c6 — sonst widerspräche die Caro-Linie seinem ersten Zug und fiele weg
        });
        var svc = db.Service();

        var created = (await svc.CreateRepertoireAsync(1, "Huber, Franz", Q(source), games, default))!;
        var year = DateTime.UtcNow.Year;
        Assert.Equal($"Prep: Huber, Franz {year}", created.Name);
        Assert.Equal(3, created.Lines);
        Assert.False(created.Replaced);

        var rep = db.Ctx.Repertoires.AsNoTracking().Single(r => r.Id == created.Id);
        Assert.False(rep.UseForPreparation);              // sonst wäre es selbst eine Quelle der Vorbereitung
        Assert.Equal(RepertoireKind.Opening, rep.Kind);
        Assert.Contains("Weiß-Repertoire", rep.Description);
        Assert.Contains("4 Partien", rep.Description);

        // dieselben Linien-Schlüssel wie die gereihten Quelllinien, in dieser Reihenfolge; Abschnitte unverändert
        var ranked = (await svc.LinesAsync(1, Q(source), games, default))!["lines"]!.AsArray().Select(l => l!["key"]!.GetValue<string>()).ToList();
        var file = db.Ctx.RepertoireFiles.AsNoTracking().Single(f => f.RepertoireId == created.Id).PgnContent;
        var copied = RepertoireReach.Build(TrainingLinesService.Sections(file), 'w');
        Assert.Equal(ranked, copied.Mainlines.Select(KeyOf));
        Assert.Contains("{Hauptlinie}", file);
        Assert.Contains("(2. Bc4 Nf6)", file);
        Assert.Contains("[Black \"Sizilianisch\"]", file);
        Assert.StartsWith("[Event", file);
        Assert.Equal(pgn, db.Ctx.RepertoireFiles.AsNoTracking().Single(f => f.RepertoireId == source).PgnContent);   // Quelle unberührt

        // zweites Mal OHNE replace: 409 „exists" — nichts geschrieben (Rückfrage nur, wenn wirklich eins da ist)
        var fileBefore = db.Ctx.RepertoireFiles.AsNoTracking().Single(f => f.RepertoireId == created.Id);
        var exists = await Assert.ThrowsAsync<TrainingLinesService.RepertoireExistsException>(() =>
            svc.CreateRepertoireAsync(1, "Huber, Franz", Q(source), games, default));
        Assert.Equal(created.Id, exists.Id);
        Assert.Equal(created.Name, exists.Name);
        var fileAfter = db.Ctx.RepertoireFiles.AsNoTracking().Single(f => f.RepertoireId == created.Id);
        Assert.Equal((fileBefore.Id, fileBefore.PgnContent), (fileAfter.Id, fileAfter.PgnContent));

        // mit replace: dasselbe Repertoire, Inhalt ersetzt, kein zweites
        var again = (await svc.CreateRepertoireAsync(1, "Huber, Franz", Q(source), games, default, replace: true))!;
        Assert.Equal(created.Id, again.Id);
        Assert.True(again.Replaced);
        Assert.Equal(1, db.Ctx.Repertoires.Count(r => r.UserId == 1 && r.Name == created.Name));
        Assert.Equal(1, db.Ctx.RepertoireFiles.Count(f => f.RepertoireId == created.Id));
    }

    [Fact]
    public async Task CreateRepertoire_Replace_KeepsTheOwnLinesFile()
    {
        using var db = new Db();
        var source = await db.RepertoireAsync(1, "Weiß-Repertoire", Section("Offen", "1. e4 e5 2. Nf3 Nc6 3. Bb5"));
        var svc = db.Service();
        var created = (await svc.CreateRepertoireAsync(1, "Huber, Franz", Q(source), NoGames, default))!;
        const string own = "[Event \"Eigene\"]\n\n1. d4 d5 *\n";
        var file = new RepertoireFile { RepertoireId = created.Id, FileName = "eigene-zuege.pgn", PgnContent = own, IsOwnLines = true };
        db.Ctx.RepertoireFiles.Add(file);
        await db.Ctx.SaveChangesAsync();

        await svc.CreateRepertoireAsync(1, "Huber, Franz", Q(source), NoGames, default, replace: true);

        Assert.Equal(own, db.Ctx.RepertoireFiles.AsNoTracking().Single(f => f.Id == file.Id).PgnContent);
        Assert.Equal(2, db.Ctx.RepertoireFiles.Count(f => f.RepertoireId == created.Id));
    }

    [Fact]
    public async Task CreateRepertoire_SetsTheColor_ReplaceSwitchesIt_AndReleasesOwnChapterColors()
    {
        using var db = new Db();
        await db.RepertoireAsync(1, "Repertoire", Section("Spanisch", "1. e4 e5 2. Nf3 Nc6 3. Bb5") + Section("Damengambit", "1. d4 d5 2. c4 e6"));
        var svc = db.Service();
        TrainingLinesService.Query Mine(string color) => new(null, color, TrainingLinesService.ChapterOverrides.None, null);
        string? Color(int id) => db.Ctx.Repertoires.AsNoTracking().Single(r => r.Id == id).Color;

        var created = (await svc.CreateRepertoireAsync(1, "Huber, Franz", Mine("w"), NoGames, default))!;
        Assert.Equal("w", Color(created.Id));

        // Kapitelfarben im Konto, wie ?trainColor=w sie bisher für jedes Kapitel festschrieb; ein anderer Leser hat eigene
        db.Ctx.RepertoireTrainingPrefs.AddRange(
            new RepertoireTrainingPref { UserId = 1, RepertoireId = created.Id, ChapterColorsJson = "{\"Damengambit\":\"w\",\"Alt\":\"b\",\"Frei\":\"auto\"}" },
            new RepertoireTrainingPref { UserId = 2, RepertoireId = created.Id, ChapterColorsJson = "{\"Damengambit\":\"w\"}" });
        await db.Ctx.SaveChangesAsync();

        var again = (await svc.CreateRepertoireAsync(1, "Huber, Franz", Mine("b"), NoGames, default, replace: true))!;
        Assert.Equal(created.Id, again.Id);
        Assert.Equal("b", Color(again.Id));
        var prefs = db.Ctx.RepertoireTrainingPrefs.AsNoTracking().ToDictionary(p => p.UserId, p => p.ChapterColorsJson);
        Assert.Equal("{\"Damengambit\":\"auto\",\"Alt\":\"auto\",\"Frei\":\"auto\"}", prefs[1]);
        Assert.Equal("{\"Damengambit\":\"w\"}", prefs[2]);
    }

    [Fact]
    public async Task CreateRepertoire_RemembersTheOpponent_ReplaceUpdatesIt_DetailReturnsIt()
    {
        using var db = new Db();
        var source = await db.RepertoireAsync(1, "Weiß-Repertoire", Section("Offen", "1. e4 e5 2. Nf3 Nc6 3. Bb5") + Section("Sizilianisch", "1. e4 c5 2. Nf3 d6 3. d4"));
        var svc = db.Service();
        var req = new TrainingLinesService.CreateRequest(source, "w", null, "both", "blitz,rapid", 3, null, true, null);

        var created = (await svc.CreateRepertoireAsync(1, "Moritz, Christian Mag.", req.ToQuery(), NoGames, default,
            trainer: req.Opponent("prep:42", "Moritz, Christian Mag.")))!;
        var detail = await new RepertoireService(db.Ctx, new RepertoireAnalyzeService(db.Ctx, new MemoryCache(new MemoryCacheOptions())),
            new FriendService(db.Ctx, new NotificationService(db.Ctx)), new NotificationService(db.Ctx)).GetByIdAsync(created.Id, 1);
        var o = Assert.IsType<RookHub.Api.DTOs.Repertoires.RepertoireOpponentDto>(detail.Opponent);
        Assert.Equal("prep:42", o.Opponent);
        Assert.Equal("Moritz", o.Name);                 // wie die Karte: Teil vor dem Komma
        Assert.Equal("w", o.Color);                     // meine Farbe
        Assert.Equal(new Dictionary<string, string> { ["source"] = "both", ["speeds"] = "blitz,rapid", ["years"] = "3", ["all"] = "true" }, o.Params);

        // Ersetzen setzt den Gegner neu (anderer Schlüssel, andere Filter)
        var req2 = new TrainingLinesService.CreateRequest(source, "w", null, "board", null, null, null, null, null, true);
        await svc.CreateRepertoireAsync(1, "Moritz, Christian Mag.", req2.ToQuery(), NoGames, default, replace: true,
            trainer: req2.Opponent("league:1608169", "Moritz, Christian Mag."));
        var after = RookHub.Api.DTOs.Repertoires.RepertoireOpponentDto.Parse(db.Ctx.Repertoires.AsNoTracking().Single(r => r.Id == created.Id).OpponentJson)!;
        Assert.Equal("league:1608169", after.Opponent);
        Assert.Equal(new Dictionary<string, string> { ["source"] = "board" }, after.Params);

        // ohne Gegner (alte Aufrufe) bleibt die Spalte leer; die Quelle hat nie einen
        Assert.Null(db.Ctx.Repertoires.AsNoTracking().Single(r => r.Id == source).OpponentJson);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("kaputt")]
    [InlineData("{\"opponent\":\"evil:1\"}")]
    public void OpponentDto_Unusable_IsNull(string? json) => Assert.Null(RookHub.Api.DTOs.Repertoires.RepertoireOpponentDto.Parse(json));

    [Fact]
    public void OpponentDto_DropsUnknownParamsAndColors()
    {
        var o = RookHub.Api.DTOs.Repertoires.RepertoireOpponentDto.Parse("{\"opponent\":\"league:1608169\",\"color\":\"x\",\"params\":{\"source\":\"both\",\"evil\":\"1\"}}")!;
        Assert.Null(o.Color);
        Assert.Equal(new Dictionary<string, string> { ["source"] = "both" }, o.Params);
    }

    // ── Chessable-Stand + Alternativen (0.885.0) ──────────────────────────────────────────────────

    private static string ChessableSection(string oid, string white, string moves) =>
        $"[Event \"x\"]\n[White \"{white}\"]\n[Black \"Spanisch\"]\n[ChessableOid \"{oid}\"]\n\n{moves} *\n\n";

    private void AddSession(Db db, string oid, string json, DateTime at) =>
        db.Ctx.ChessableSessionMoves.Add(new ChessableSessionMove { UserId = 1, Bid = "1", Oid = oid, MovesJson = json, CreatedAt = at });

    [Fact]
    public async Task Alternatives_OnlyTrainedOnesStay_MainLinesAlways_CountedAndNamed()
    {
        using var db = new Db();
        var pgn = ChessableSection("10", "1 | Spanisch | Hauptlinie", "1. e4 e5 2. Nf3 Nc6 3. Bb5")                        // Hauptlinie, ungelernt
                  + ChessableSection("11", "12 | Steinitz ohne f2-f4 | Alternative 3.d4 #1", "1. e4 e5 2. Nf3 d6 3. d4")    // Alternative, trainiert
                  + ChessableSection("12", "12 | Steinitz | Alternative 3.exf5 #2", "1. e4 e5 2. Nf3 f5 3. exf5")           // Alternative, übersprungen
                  + ChessableSection("13", "2...Nf6 3.Nxe5 [Alternative] #1", "1. e4 e5 2. Nf3 Nf6 3. Nxe5");            // Alternative (0.994.1), nie trainiert
        var id = await db.RepertoireAsync(1, "Weiß", pgn);
        var at = new DateTime(2026, 11, 1, 0, 0, 0, DateTimeKind.Utc);
        AddSession(db, "11", """[{"mid":0,"practiceMode":"w","level":4}]""", at);
        AddSession(db, "12", """[{"mid":0,"practiceMode":"w","level":0,"alternativeSkipped":true}]""", at);
        await db.Ctx.SaveChangesAsync();

        var r = (await db.Service().LinesAsync(1, Q(id, "w"), NoGames, default))!;
        var firstMoves = r["lines"]!.AsArray().Select(l => l!["moves"]!.AsArray()[3]!.GetValue<string>()).Order().ToList();
        Assert.Equal(["Nc6", "d6"], firstMoves.Order(StringComparer.Ordinal));
        Assert.Equal(2, r["skippedAlternatives"]!.GetValue<int>());
        var trained = r["lines"]!.AsArray().Single(l => l!["moves"]!.AsArray()[3]!.GetValue<string>() == "d6")!;
        Assert.Equal("2026-11-01", trained["chessableLastTrained"]!.GetValue<string>());
        Assert.Equal(4, trained["chessableLevel"]!.GetValue<int>());
        Assert.Equal("https://www.chessable.com/variation/11/", trained["chessableUrl"]!.GetValue<string>());
        var main = r["lines"]!.AsArray().Single(l => l!["moves"]!.AsArray()[3]!.GetValue<string>() == "Nc6")!;
        Assert.Null(main["chessableLastTrained"]);
        Assert.Equal("https://www.chessable.com/variation/10/", main["chessableUrl"]!.GetValue<string>());

        var created = (await db.Service().CreateRepertoireAsync(1, "Huber", Q(id, "w"), NoGames, default))!;
        Assert.Equal(2, created.Lines);
        var rep = db.Ctx.Repertoires.AsNoTracking().Single(x => x.Id == created.Id);
        Assert.Contains("2 ungelernte Alternativen ausgelassen.", rep.Description);
        var file = db.Ctx.RepertoireFiles.AsNoTracking().Single(f => f.RepertoireId == created.Id).PgnContent;
        Assert.Contains("[ChessableLastTrained \"2026.11.01\"]", file);
        Assert.Contains("[ChessableLevel \"4\"]", file);
        Assert.Contains("{Chessable: zuletzt trainiert 01.11.2026, Stufe 4 – https://www.chessable.com/variation/11/}", file);
        Assert.Contains("{Chessable: noch nicht trainiert – https://www.chessable.com/variation/10/}", file);
        Assert.Contains("[ChessableUrl \"https://www.chessable.com/variation/10/\"]", file);
        // dieselben Linien-Schlüssel wie die Liste
        var keys = r["lines"]!.AsArray().Select(l => l!["key"]!.GetValue<string>()).ToList();
        Assert.Equal(keys, RepertoireReach.Build(TrainingLinesService.Sections(file), 'w').Mainlines.Select(KeyOf));
    }

    [Fact]
    public async Task Alternatives_OfTheOpponent_AreMainLines_Stay()
    {
        // 0.994.1: „Alternative 2...d6" im Weiß-Repertoire ist eine Hauptlinie gegen eine Alternative von Schwarz — bleibt ungelernt
        using var db = new Db();
        var pgn = ChessableSection("20", "1 | Spanisch | Alternative 2...d6 #1", "1. e4 e5 2. Nf3 d6 3. d4")
                  + ChessableSection("21", "Spanisch 3.Bb5 a6 (4.Ba4 ALTERNATIVE)", "1. e4 e5 2. Nf3 Nc6 3. Bb5");
        var id = await db.RepertoireAsync(1, "Weiß", pgn);

        var r = (await db.Service().LinesAsync(1, Q(id, "w"), NoGames, default))!;
        var firstMoves = r["lines"]!.AsArray().Select(l => l!["moves"]!.AsArray()[3]!.GetValue<string>()).ToList();
        Assert.Equal(["d6"], firstMoves);
        Assert.Equal(1, r["skippedAlternatives"]!.GetValue<int>());
    }

    [Fact]
    public async Task CreateRepertoire_WrongMovesFromChessable_CommentAtTheMove()
    {
        using var db = new Db();
        var id = await db.RepertoireAsync(1, "Weiß", ChessableSection("20", "Spanisch", "1. e4 e5 2. Nf3 Nc6 3. Bb5"));
        var at = new DateTime(2026, 11, 3, 0, 0, 0, DateTimeKind.Utc);
        AddSession(db, "20", """[{"mid":1,"practiceMode":"w","level":2,"wrong":["Bc4"]}]""", at);
        AddSession(db, "20", """[{"mid":1,"practiceMode":"w","level":3,"wrong":["Nc3","d4"]}]""", at.AddDays(1));
        await db.Ctx.SaveChangesAsync();
        var created = (await db.Service().CreateRepertoireAsync(1, "Huber", Q(id, "w"), NoGames, default))!;
        var file = db.Ctx.RepertoireFiles.AsNoTracking().Single(f => f.RepertoireId == created.Id).PgnContent;
        Assert.Contains("{Chessable: hier 3× falsch (zuletzt 2.d4)} 2. Nf3", file);
        Assert.Contains("Stufe 3", file);
    }

    private static string KeyOf(List<RepertoireReach.Node> nodes)
    {
        var sans = new List<string>();
        for (var k = 0; k + 1 < nodes.Count; k++) sans.Add(nodes[k].Children.First(c => ReferenceEquals(c.Child, nodes[k + 1])).San);
        return ChessableTrainedLineService.LineKeyFromSans(sans);
    }

    [Fact]
    public async Task CreateRepertoire_AtMost50Lines_EvenIfTheListMayShowMore()
    {
        using var db = new Db();
        var firsts = new[] { "a6", "a5", "b6", "b5", "c6", "c5", "d6", "d5", "e6", "e5", "f6", "f5", "g6", "g5", "h6", "h5", "Na6", "Nc6", "Nf6", "Nh6" };
        var seconds = new[] { "Nf3", "d4", "Nc3" };
        var id = await db.RepertoireAsync(1, "Viel", string.Concat(firsts.SelectMany(a => seconds.Select(b => Section("Weiß", $"1. e4 {a} 2. {b}")))));

        var created = (await db.Service(new() { [TrainingLinesService.TakeKey] = "500" })
            .CreateRepertoireAsync(1, "Gegner", Q(id, "w"), NoGames, default))!;
        Assert.Equal(50, created.Lines);
        var file = db.Ctx.RepertoireFiles.AsNoTracking().Single(f => f.RepertoireId == created.Id).PgnContent;
        Assert.Equal(50, TrainingLinesService.Sections(file).Count);
    }

    [Fact]
    public async Task CreateRepertoire_SourceHasTheTargetName_IsRefusedAndStaysUntouched()
    {
        using var db = new Db();
        var name = TrainingLinesService.RepertoireName("Huber, Franz", DateTime.UtcNow.Year);
        var pgn = Section("K", "1. e4 c5 2. Nf3 d6");
        var source = await db.RepertoireAsync(1, name, pgn);   // die Quelle heißt schon wie das Ziel (und ist freigegeben)

        var e = await Assert.ThrowsAsync<TrainingLinesService.SameRepertoireException>(() =>
            db.Service().CreateRepertoireAsync(1, "Huber, Franz", Q(source), NoGames, default));
        Assert.Contains(name, e.Message);
        Assert.IsAssignableFrom<RookHub.Api.Exceptions.DomainValidationException>(e);   // ohne eigenen catch: 400
        Assert.Equal(pgn, db.Ctx.RepertoireFiles.AsNoTracking().Single(f => f.RepertoireId == source).PgnContent);
        Assert.Equal(1, db.Ctx.Repertoires.Count(r => r.UserId == 1));
    }

    [Fact]
    public async Task CreateRepertoire_ForeignRepertoireIsNull_NoLinesIsAValidationError()
    {
        using var db = new Db();
        var foreign = await db.RepertoireAsync(2, "Fremd", Section("x", "1. d4 d5"));
        var svc = db.Service();
        Assert.Null(await svc.CreateRepertoireAsync(1, "G", Q(foreign), NoGames, default));
        await Assert.ThrowsAsync<RookHub.Api.Exceptions.DomainValidationException>(() => svc.CreateRepertoireAsync(1, "G", Q(null), NoGames, default));
    }

    [Fact]
    public async Task AllMarked_OneRanking_ColorFilteredPerChapter_DuplicateLineOnce_FirstRepertoireByNameWins()
    {
        using var db = new Db();
        var a = await db.RepertoireAsync(1, "A Sizilianisch", Section("Najdorf", "1. e4 c5 2. Nf3 d6 3. d4") + Section("Offen", "1. e4 e5 2. Nf3 Nc6 3. Bb5"));
        // B: dieselbe Spanisch-Linie (Dublette), eine eigene Weiß-Linie und ein SCHWARZ-Kapitel (gehört nicht in die Weiß-Reihung)
        var b = await db.RepertoireAsync(1, "B Gemischt", Section("Spanisch", "1. e4 e5 2. Nf3 Nc6 3. Bb5")
            + Section("Französisch", "1. e4 e6 2. d4 d5 3. Nc3") + Section("Gegen d4", "1. d4 Nf6 2. c4 e6") + Section("Gegen d4", "1. d4 d5 2. c4 e6"));
        var games = () => Task.FromResult(new List<OpponentTrainingLines.Game>
        {
            G("e4 e6 d4 d5 Nc3", false), G("e4 e6 d4 d5 Nc3", false), G("e4 c5 Nf3 d6 d4", false), G("e4 e5 Nf3 Nc6 Bb5", false),
        });

        var r = (await db.Service().LinesAsync(1, Q(null, "w"), games, default))!;
        Assert.Null(r["repertoire"]);
        Assert.Equal("w", r["color"]!.GetValue<string>());
        var lines = r["lines"]!.AsArray();
        Assert.Equal(new[] { "e6", "c5", "e5" }, lines.Select(l => l!["moves"]![1]!.GetValue<string>()));   // 2/4, 1/4, 1/4 — kein d4-Kapitel
        Assert.Equal(b, lines[0]!["repertoireId"]!.GetValue<int>());
        Assert.Equal("B Gemischt", lines[0]!["repertoireName"]!.GetValue<string>());
        // die Spanisch-Linie steht in beiden: einmal, aus A (nach Name zuerst)
        Assert.Equal(a, lines[2]!["repertoireId"]!.GetValue<int>());
        Assert.Equal("Offen", lines[2]!["chapter"]!.GetValue<string>());
        var reps = r["repertoires"]!.AsArray();
        Assert.Equal(new[] { "w", "b" }, reps[1]!["colors"]!.AsArray().Select(x => x!.GetValue<string>()));

        // Schwarz: nur das Schwarz-Kapitel aus B
        var black = (await db.Service().LinesAsync(1, Q(null, "b"), games, default))!;
        Assert.Equal(2, black["total"]!.GetValue<int>());
        Assert.All(black["lines"]!.AsArray(), l => Assert.Equal(b, l!["repertoireId"]!.GetValue<int>()));
        // Filter auf EIN Repertoire wie bisher
        var onlyA = (await db.Service().LinesAsync(1, Q(a, "w"), games, default))!;
        Assert.Equal(a, onlyA["repertoire"]!.GetValue<int>());
        Assert.Equal(2, onlyA["total"]!.GetValue<int>());
    }

    [Fact]
    public async Task CreateFromAllMarked_SectionsOfBothSources_InRankedOrder_AtMost50AcrossAll()
    {
        using var db = new Db();
        var firsts = new[] { "a6", "a5", "b6", "b5", "c6", "c5", "d6", "d5", "e6", "e5", "f6", "f5", "g6", "g5", "h6", "h5", "Na6", "Nc6", "Nf6", "Nh6" };
        string Lines(string second) => string.Concat(firsts.Select(f => Section("K", $"1. e4 {f} 2. {second}")));
        var a = await db.RepertoireAsync(1, "A", Lines("Nf3"));           // 20 Linien
        var b = await db.RepertoireAsync(1, "B", Lines("d4") + Lines("Nc3"));  // 40 Linien
        // der Gegner spielt 1...c5 und 1...e5 — deren Linien (aus beiden Quellen) zuerst
        // je erster Zug eine Partie (sonst fielen die Linien, die seinem ersten Zug widersprechen, weg), 1…c5/1…e5 öfter
        var games = () => Task.FromResult(firsts.Select(f => G($"e4 {f} Nf3", false))
            .Concat([G("e4 c5 d4", false), G("e4 c5 d4", false), G("e4 e5 Nc3", false), G("e4 e5 Nc3", false)]).ToList());
        var svc = db.Service();

        var created = (await svc.CreateRepertoireAsync(1, "Huber, Franz", Q(null, "w"), games, default))!;
        Assert.Equal(50, created.Lines);
        var ranked = (await svc.LinesAsync(1, new(null, "w", TrainingLinesService.ChapterOverrides.None, 50), games, default))!["lines"]!.AsArray();
        var file = db.Ctx.RepertoireFiles.AsNoTracking().Single(f => f.RepertoireId == created.Id).PgnContent;
        var copied = RepertoireReach.Build(TrainingLinesService.Sections(file), 'w');
        Assert.Equal(ranked.Select(l => l!["key"]!.GetValue<string>()), copied.Mainlines.Select(KeyOf));
        Assert.Contains(ranked, l => l!["repertoireId"]!.GetValue<int>() == a);
        Assert.Contains(ranked, l => l!["repertoireId"]!.GetValue<int>() == b);
        Assert.Contains(ranked[0]!["moves"]![1]!.GetValue<string>(), new[] { "c5", "e5" });
        var rep = db.Ctx.Repertoires.AsNoTracking().Single(r => r.Id == created.Id);
        Assert.Contains("„A“", rep.Description);
        Assert.Contains("„B“", rep.Description);
    }

    [Fact]
    public async Task CreateRepertoire_Description_NamesBothColors_AndOnlyTheContributingSources()
    {
        // Wunsch 2026-10-10: „gegen Hess, Max (Weiß)" war mehrdeutig — jetzt aus Sicht des Gegners UND mit der eigenen Farbe
        using var db = new Db();
        var a = await db.RepertoireAsync(1, "A", Section("K", "1. e4 c5 2. Nf3"));
        var b = await db.RepertoireAsync(1, "B", Section("K", "1. e4 e5 2. Nf3"));
        var games = () => Task.FromResult(new List<OpponentTrainingLines.Game> { G("e4 c5 Nf3", false), G("e4 c5 Nf3", false) });
        // nur EINE Linie übernehmen: die aus A — B hat nichts beigesteuert und wird nicht genannt
        var created = (await db.Service(new() { [TrainingLinesService.TakeKey] = "1" })
            .CreateRepertoireAsync(1, "Hess, Max", Q(null, "w"), games, default))!;
        Assert.Equal(1, created.Lines);
        var description = db.Ctx.Repertoires.AsNoTracking().Single(r => r.Id == created.Id).Description!;
        Assert.StartsWith("Trainingslinien gegen Hess, Max – er hat Schwarz, ich spiele Weiß – aus „A“, ", description);
        Assert.DoesNotContain("„B“", description);
        // die 1…e5-Linie aus B widerspricht seinem ersten Zug (immer 1…c5): nicht gereiht, aber in der Beschreibung genannt
        Assert.Contains("2 Partien gezählt, 1 von 1 Linien übernommen. 1 Linie ausgelassen, weil er dort in seinen Partien nie so spielt.", description);
    }

    [Fact]
    public void Description_BlackForMe_MeansHeHasWhite()
    {
        var d = TrainingLinesService.Description(" Hess, Max ", 'b', ["Gustafsson 1.e4", "Sizilianisch"], new DateTime(2026, 10, 10), 12, 5, 9);
        Assert.Equal("Trainingslinien gegen Hess, Max – er hat Weiß, ich spiele Schwarz – aus „Gustafsson 1.e4“, „Sizilianisch“, "
                     + "10.10.2026, 12 Partien gezählt, 5 von 9 Linien übernommen.", d);
        Assert.EndsWith("5 von 9 Linien übernommen. 3 Linien ausgelassen, weil er dort in seinen Partien nie so spielt.",
            TrainingLinesService.Description("X", 'b', ["A"], DateTime.UtcNow, 12, 5, 9, excludedFirstMove: 3));
        Assert.Contains("er hat Schwarz, ich spiele Weiß", TrainingLinesService.Description("X", 'w', ["A"], DateTime.UtcNow, 0, 1, 1));
        Assert.True(TrainingLinesService.Description("X", 'w', [new string('a', 2000)], DateTime.UtcNow, 0, 1, 1).Length <= 1000);
    }

    [Fact]
    public async Task CreateFromAllMarked_AMarkedRepertoireWithTheTargetName_IsLeftOut_AndReplaced()
    {
        using var db = new Db();
        var name = TrainingLinesService.RepertoireName("Huber, Franz", DateTime.UtcNow.Year);
        var source = await db.RepertoireAsync(1, "Weiß", Section("K", "1. e4 c5 2. Nf3 d6"));
        var old = await db.RepertoireAsync(1, name, Section("Alt", "1. d4 d5 2. c4"));   // früher erzeugt und angehakt
        // ohne replace: das früher erzeugte gibt es → Rückfrage (409)
        await Assert.ThrowsAsync<TrainingLinesService.RepertoireExistsException>(() =>
            db.Service().CreateRepertoireAsync(1, "Huber, Franz", Q(null, "w"), NoGames, default));
        var created = (await db.Service().CreateRepertoireAsync(1, "Huber, Franz", Q(null, "w"), NoGames, default, replace: true))!;

        Assert.Equal(old, created.Id);
        Assert.True(created.Replaced);
        Assert.Equal(1, created.Lines);
        var file = db.Ctx.RepertoireFiles.AsNoTracking().Single(f => f.RepertoireId == old).PgnContent;
        Assert.Contains("1. e4 c5", file);
        Assert.DoesNotContain("1. d4 d5", file);
        Assert.DoesNotContain(name, db.Ctx.Repertoires.AsNoTracking().Single(r => r.Id == created.Id).Description!.Split(" aus ")[1]);
        Assert.NotEqual(source, created.Id);
    }

    [Fact]
    public void Sections_DropInfoLines_LikeTheTrainer()
    {
        var pgn = Section("K", "1. e4 c5") + Section("K", "1. e4 e5", white: "Info | Erklärung") + Section("K", "1. d4 { [%info] } d5");
        var s = TrainingLinesService.Sections(pgn);
        Assert.Single(s);
        Assert.Equal("e4", s[0].Moves[0].San);
    }

    /// <summary>Gegenstück zu <c>autoChapterColors</c> in <c>repertoire-color.util.spec.ts</c>: der Kopf geht vor dem letzten Halbzug.</summary>
    [Theory]
    [InlineData("white", null, 'w')]
    [InlineData(" W ", null, 'w')]
    [InlineData("black", "black", 'b')]
    [InlineData("white", "black", 'b')]     // Köpfe uneins → letzter Halbzug
    [InlineData("rot", null, 'b')]          // unbekannter Wert → letzter Halbzug
    [InlineData(null, null, 'b')]
    public void ChapterColors_ChessableColorHeader_WinsOverLastMove(string? first, string? second, char expected)
    {
        // beide Linien enden mit einem schwarzen Zug
        var s = TrainingLinesService.Sections(WithColor("1. e4 c5", first) + WithColor("1. e4 c5 2. Nf3 d6", second));

        Assert.Equal(expected, RepertoireChapterColors.Of(s, new Dictionary<string, char>())["A"]);

        static string WithColor(string moves, string? color)
        {
            var pgn = Section("A", moves);
            return color is null ? pgn : pgn.Replace("[Black \"A\"]", $"[Black \"A\"]\n[ChessableColor \"{color}\"]");
        }
    }

    [Fact]
    public void ChapterColors_OwnChoice_WinsOverChessableColorHeader()
    {
        var s = TrainingLinesService.Sections(Section("A", "1. e4 c5").Replace("[Black \"A\"]", "[Black \"A\"]\n[ChessableColor \"white\"]"));

        Assert.Equal('b', RepertoireChapterColors.Of(s, TrainingLinesService.ParseOverrides("{\"A\":\"b\"}").Flat)["A"]);
    }

    [Fact]
    public void ChapterColors_TieFallsToTheOtherSideOfTheRoot()
    {
        var s = TrainingLinesService.Sections(Section("A", "1. e4 c5") + Section("A", "1. e4 c5 2. Nf3"));
        Assert.Equal('b', RepertoireChapterColors.Of(s, new Dictionary<string, char>())["A"]);
        Assert.Equal('w', RepertoireChapterColors.Of(s, TrainingLinesService.ParseOverrides("{\"A\":\"w\"}").Flat)["A"]);
        Assert.Empty(TrainingLinesService.ParseOverrides("kaputt").Flat);
        // je Repertoire: { "7": { "A": "b" } } — gilt nur für Repertoire 7; flach nur für ein einzeln gewähltes
        var both = TrainingLinesService.ParseOverrides("{\"A\":\"w\",\"7\":{\"A\":\"b\"}}");
        Assert.Equal('b', both.For(7, single: false)["A"]);
        Assert.Equal('w', both.For(9, single: true)["A"]);
        Assert.Empty(both.For(9, single: false));
    }

    /// <summary>Scheitert das Speichern der neuen Linien, bleibt beim Ersetzen das alte Repertoire ganz — und beim Anlegen kein leeres zurück.</summary>
    [Fact]
    public async Task CreateRepertoire_WhenTheUploadFails_KeepsTheOldOne_AndLeavesNoEmptyOne()
    {
        var fail = true;
        var options = new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString())
            .AddInterceptors(new RejectAddedInterceptor(e => fail && e is RepertoireFile { FileName: "prep-training.pgn" })).Options;
        using var db = new Db(options);
        var source = await db.RepertoireAsync(1, "Quelle", Section("Sizilianisch", "1. e4 c5 2. Nf3 d6"));

        await Assert.ThrowsAnyAsync<Exception>(() => db.Service().CreateRepertoireAsync(1, "Huber, Franz", Q(source), NoGames, default));
        db.Ctx.ChangeTracker.Clear();
        Assert.Equal([source], await db.Ctx.Repertoires.Select(r => r.Id).ToListAsync());

        fail = false;
        var created = (await db.Service().CreateRepertoireAsync(1, "Huber, Franz", Q(source), NoGames, default))!;
        var old = await db.Ctx.RepertoireFiles.AsNoTracking().SingleAsync(f => f.RepertoireId == created.Id);
        db.Ctx.ChangeTracker.Clear();
        fail = true;
        await Assert.ThrowsAnyAsync<Exception>(() => db.Service().CreateRepertoireAsync(1, "Huber, Franz", Q(source), NoGames, default, replace: true));
        db.Ctx.ChangeTracker.Clear();
        Assert.Equal(old.Id, (await db.Ctx.RepertoireFiles.AsNoTracking().SingleAsync(f => f.RepertoireId == created.Id)).Id);
    }
}
