using System.Reflection;
using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Configuration;
using RookHub.Api.Authorization;
using RookHub.Api.Controllers.League;
using RookHub.Api.Controllers.Prep;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Prep;
using RookHub.Api.Services.Repertoires;
using RookHub.Api.Services.Social;

namespace RookHub.Api.Tests.Prep;

/// <summary>
/// „Abweichungen trainieren" (Wunsch 2026-11-07): Stellungen des Repertoires, in denen der Gegner einen Zug spielt, den das Repertoire
/// nicht kennt — Zug nicht im Repertoire, Zugumstellung, Farbe, Häufigkeit/Reihung, Fortsetzungsbaum mit Verzweigung und Ende;
/// dazu Dienst (Quellen, Positionen, Cache), Trainingslinien mit <c>positions</c> und die Rechte der Endpunkte.
/// </summary>
public class OpponentDeviationsTests
{
    private static RepertoireReach.Graph Graph(char color, params string[] lines) =>
        RepertoireReach.Build(lines.Select(l => $"[Event \"x\"]\n[Black \"K\"]\n\n{l} *\n")
            .SelectMany(PgnMoveTree.ParseSections).Where(s => s.Moves.Count > 0), color);

    private static IEnumerable<OpponentTrainingLines.Game> Times(int n, string moves, bool opponentWhite, int? year = 2024) =>
        Enumerable.Range(0, n).Select(_ => new OpponentTrainingLines.Game(moves.Split(' ', StringSplitOptions.RemoveEmptyEntries), opponentWhite, year));

    private static string Key(string sans)
    {
        var b = new Chess.ChessBoard();
        foreach (var s in sans.Split(' ', StringSplitOptions.RemoveEmptyEntries)) b.Move(s);
        return RepertoireReach.Key(b.ToFen());
    }

    /// <summary>Fall 2026-11-07 (Maras): der Weg zur Abweichung lief über 5…Db6 aus einer Kommentar-Variante des Chessable-Kurses —
    /// er erreicht die Db6-Stellungen öfter. Bei einer Chessable-Linie zählt nur die Hauptlinie, der Weg geht über 5…Ld7.</summary>
    [Fact]
    public void ChessableCommentVariation_IsNotPartOfThePath()
    {
        var g = RepertoireReach.Build(PgnMoveTree.ParseSections(
            "[Event \"Kurs\"]\n[Black \"Schnellstarter\"]\n[ChessableOid \"1\"]\n\n"
            + "1. e4 e6 2. d4 d5 3. e5 c5 4. c3 Nc6 5. Nf3 Bd7 ({Der andere Hauptzug wäre} 5... Qb6 6. a3 c4) 6. a3 c4 *\n"), 'b');
        // Er spielt nach 5…Db6 6.Ld3 (5×) und nach 5…Ld7 6.Ld3 (2×)
        var games = Times(5, "e4 e6 d4 d5 e5 c5 c3 Nc6 Nf3 Qb6 Bd3", true)
            .Concat(Times(2, "e4 e6 d4 d5 e5 c5 c3 Nc6 Nf3 Bd7 Bd3", true));

        var r = OpponentDeviations.Find(g, games);

        var d = Assert.Single(r.Deviations);
        Assert.Equal("Bd3", d.San);
        Assert.Equal(2, d.Games);
        Assert.Equal(new[] { "e4", "e6", "d4", "d5", "e5", "c5", "c3", "Nc6", "Nf3", "Bd7" }, d.Path);
        Assert.DoesNotContain(r.Deviations, x => x.Path.Contains("Qb6"));
    }

    [Fact]
    public void MoveNotInRepertoire_IsADeviation_WithPathCountsAndRepertoireMoves()
    {
        // Nutzer Weiß: 1.e4 c5 2.Nf3 d6 — der Gegner (Schwarz) spielt 2…Nc6 (3×, zuletzt 2025) und 2…d6 (1×, im Repertoire)
        var g = Graph('w', "1. e4 c5 2. Nf3 d6");
        var games = Times(2, "e4 c5 Nf3 Nc6 d4", false, 2023).Concat(Times(1, "e4 c5 Nf3 Nc6", false, 2025))
            .Concat(Times(1, "e4 c5 Nf3 d6", false, 2019));

        var r = OpponentDeviations.Find(g, games);

        Assert.Equal(4, r.Games);
        var d = Assert.Single(r.Deviations);
        Assert.Equal(new[] { "e4", "c5", "Nf3" }, d.Path);
        Assert.Equal("Nc6", d.San);
        Assert.Equal(3, d.Games);
        Assert.Equal(4, d.Reached);
        Assert.Equal(2025, d.LastYear);
        Assert.Equal(new[] { "d6" }, d.Repertoire);
        Assert.Equal(Key("e4 c5 Nf3"), RepertoireReach.Key(d.Fen));
        Assert.Equal(1, r.Total);
        // Stellung vor der Abweichung: erreicht 4×, seine Züge dort
        var at = r.Positions[Key("e4 c5 Nf3")];
        Assert.Equal(4, at.Reached);
        Assert.Equal(3, at.Moves["Nc6"]);
        Assert.Equal(1, at.Moves["d6"]);
        Assert.Equal(4, r.Positions[RepertoireReach.StandardStartKey].Reached);
    }

    [Fact]
    public void UserLeavingTheRepertoire_IsNoDeviation_AndOnlyTheOtherColorCounts()
    {
        // Nutzer Weiß, 1.e4 e5 2.Nf3 — in seinen Partien spielte SEIN Gegner (meine Seite) 2.Bc4: das ist meine Abweichung, nicht seine
        var g = Graph('w', "1. e4 e5 2. Nf3 Nc6");
        var games = Times(3, "e4 e5 Bc4 Nf6", false)
            .Concat(Times(5, "d4 d5 c4", true));                       // er mit Weiß: zählt gegen ein Weiß-Repertoire nicht

        var r = OpponentDeviations.Find(g, games);

        Assert.Equal(3, r.Games);
        Assert.Empty(r.Deviations);
    }

    [Fact]
    public void Transposition_BackIntoTheRepertoire_IsNoDeviation_AndTheSamePositionOverTwoPathsCountsOnce()
    {
        // Nutzer Schwarz: 1.d4 Nf6 2.c4 e6 3.Nc3 Bb4. Gegner kommt über 1.c4 e6 2.Nc3 Nf6 3.d4 — jeder seiner Züge verlässt das Repertoire
        // zunächst (1.c4 kennt es nicht) → das ist EINE Abweichung an der Grundstellung; nach 3.d4 ist er wieder drin.
        var g = Graph('b', "1. d4 Nf6 2. c4 e6 3. Nc3 Bb4 4. Qc2 O-O");
        var games = Times(2, "c4 e6 Nc3 Nf6 d4 Bb4 a3", true)        // 4.a3: Abweichung NACH der Zugumstellung
            .Concat(Times(1, "d4 Nf6 c4 e6 Nc3 Bb4 a3", true));      // gleiche Stellung, gleicher Zug, anderer Weg

        var r = OpponentDeviations.Find(g, games);

        var c4 = r.Deviations.Single(d => d.San == "c4");
        Assert.Empty(c4.Path);
        Assert.Equal(2, c4.Games);
        var a3 = r.Deviations.Single(d => d.San == "a3");
        Assert.Equal(3, a3.Games);                                    // beide Wege zusammen
        Assert.Equal(3, a3.Reached);
        // Pfad aus dem REPERTOIRE (1.c4 steht dort nicht), obwohl er die Stellung meist über 1.c4 erreicht hat (Hotfix 0.893.1)
        Assert.Equal(new[] { "d4", "Nf6", "c4", "e6", "Nc3", "Bb4" }, a3.Path);
        Assert.Equal(new[] { "Qc2" }, a3.Repertoire);
        Assert.Equal("a3", r.Deviations[0].San);                     // mehr Partien zuerst
        Assert.Equal(2, r.Deviations.Count);
    }

    [Fact]
    public void ExplanatoryVariation_DeadEnd_IsNoDeviation_AndNeverPartOfThePath()
    {
        // Prod-Befund 2026-11-07 (Gegner 1608169/Maras, Nutzer Schwarz, Martinović-Französisch): „will auf 1.e4 c5 von mir" — das Kapitel
        // erwähnt Sizilianisch nur als Erklär-Variante „(… 1.e4 c5 {…})" bzw. „(1...c5 {…})". Die Stellung nach 1.e4 c5 ist im Graph eine
        // Sackgasse; jeder seiner Weißzüge dort war eine „Abweichung" mit Weg 1.e4 c5.
        var g = Graph('b', "1. e4 ({Sizilianer (} 1.e4 c5 {)}) 1... e6 (1...c5 {es tun}) 2. d4 d5 3. Nd2 c5 4. exd5 exd5");
        Assert.True(g.Nodes.ContainsKey(Key("e4 c5")));               // die Erwähnung steht im Graph …
        var games = Times(5, "e4 c5 Nf3 d6 d4", true, 2026)              // … er spielt Sizilianisch-Partien dorthin
            .Concat(Times(2, "e4 e6 d4 d5 Nd2 c5 Ngf3 Nc6", true, 2025));

        var r = OpponentDeviations.Find(g, games);

        var d = Assert.Single(r.Deviations);                           // nur die echte Abweichung 4.Ngf3 statt 4.exd5
        Assert.Equal("Ngf3", d.San);
        Assert.Equal(new[] { "e4", "e6", "d4", "d5", "Nd2", "c5" }, d.Path);
        Assert.Equal(new[] { "exd5" }, d.Repertoire);
        Assert.DoesNotContain(r.Deviations, x => x.Path.Count >= 2 && x.Path[1] == "c5");
    }

    /// <summary>Repertoire-Pfad (alle Züge im Repertoire) — prüft, dass jeder Halbzug eine Kante des Graphen ist.</summary>
    private static void AssertRepertoirePath(RepertoireReach.Graph g, IReadOnlyList<string> path)
    {
        var node = g.Nodes[RepertoireReach.StandardStartKey];
        var b = new Chess.ChessBoard();
        foreach (var san in path)
        {
            Assert.True(b.Move(san), san);
            var next = RepertoireReach.Key(b.ToFen());
            Assert.Contains(node.Children, c => c.Child.Key == next);
            node = g.Nodes[next];
        }
    }

    [Fact]
    public void Path_ComesFromTheRepertoire_NotFromHisTransposingGames()
    {
        // Prod-Befund 2026-11-07 (Gegner Maras, Nutzer Schwarz): „Auf dem Weg zur Abweichung kommt hier 1…c5" — c5 steht nicht im
        // Repertoire. Repertoire Schwarz: 1.e4 e6 2.d4 d5 3.e5 c5 4.c3 Nc6 5.Nf3 Qb6 6.a3. Seine Partien (er Weiß) erreichen die
        // Stellung nach 5…Qb6 nur über 1.e4 c5 2.c3 e6 3.d4 d5 4.e5 Nc6 5.Nf3 Qb6 und spielen dort 6.Be2 statt 6.a3.
        var g = Graph('b', "1. e4 e6 2. d4 d5 3. e5 c5 4. c3 Nc6 5. Nf3 Qb6 6. a3");
        var games = Times(4, "e4 c5 c3 e6 d4 d5 e5 Nc6 Nf3 Qb6 Be2 cxd4", true, 2026);

        var r = OpponentDeviations.Find(g, games);

        var d = Assert.Single(r.Deviations);
        Assert.Equal("Be2", d.San);
        Assert.Equal(new[] { "e4", "e6", "d4", "d5", "e5", "c5", "c3", "Nc6", "Nf3", "Qb6" }, d.Path);
        Assert.Equal("e6", d.Path[1]);                                // kein 1…c5
        AssertRepertoirePath(g, d.Path);
        Assert.Equal(new[] { "a3" }, d.Repertoire);                 // der Repertoire-Zug des GEGNERS (Weiß) an dieser Stellung
        Assert.Equal(4, d.Games);
        Assert.Equal(4, d.Reached);                                 // Häufigkeit je Stellung (Zugumstellung zählt mit)
        Assert.Equal(2026, d.LastYear);
        // die Pfad-Stellungen tragen seine Zahlen, soweit er sie erreicht hat (nach 1.e4 e6 nie — dann fehlt sie)
        Assert.Equal(4, r.Positions[Key("e4 e6 d4 d5 e5 c5 c3 Nc6 Nf3 Qb6")].Reached);
        Assert.False(r.Positions.ContainsKey(Key("e4 e6")));
    }

    [Fact]
    public void Path_AmongEquallyShortRepertoirePaths_PrefersTheOneHisGamesReach()
    {
        // Zwei gleich lange Repertoire-Wege zur Stellung nach 1.d4 Nf6 2.c4 e6; er spielt nur 1.c4 Nf6 2.d4 e6 3.g3 (Abweichung)
        var g = Graph('b', "1. d4 Nf6 2. c4 e6 3. Nc3 Bb4", "1. c4 Nf6 2. d4 e6 3. Nc3 Bb4");
        var r = OpponentDeviations.Find(g, Times(3, "c4 Nf6 d4 e6 g3", true));
        var d = Assert.Single(r.Deviations);
        Assert.Equal(new[] { "c4", "Nf6", "d4", "e6" }, d.Path);
        Assert.Equal(new[] { "Nc3" }, d.Repertoire);
    }

    [Theory]
    [InlineData('b')]
    [InlineData('w')]
    public void Colors_UserColorRepertoire_OpponentMovesAreTheOtherColor(char color)
    {
        // Beide Farben im Repertoire; jede Seite sieht nur ihre Farbe, Abweichungen sind Züge der GEGNERFARBE, der Nutzer zieht
        // im Pfad nur Züge seiner Farbe (ungerade/gerade Halbzüge), Repertoire-Züge an der Abweichung sind Gegnerzüge.
        var white = Graph('w', "1. e4 e5 2. Nf3 Nc6 3. Bb5");
        var black = Graph('b', "1. e4 e6 2. d4 d5 3. e5 c5");
        var g = color == 'w' ? white : black;
        var games = Times(2, "e4 e5 Nf3 d6", false)                 // er Schwarz: weicht 2…d6 vom Weiß-Repertoire ab
            .Concat(Times(3, "e4 e6 d4 d5 Nc3", true));                // er Weiß: weicht 3.Nc3 vom Schwarz-Repertoire ab

        var r = OpponentDeviations.Find(g, games);

        var d = Assert.Single(r.Deviations);
        if (color == 'w')
        {
            Assert.Equal(2, r.Games);
            Assert.Equal("d6", d.San);
            Assert.Equal(new[] { "e4", "e5", "Nf3" }, d.Path);
            Assert.Equal(new[] { "Nc6" }, d.Repertoire);
            Assert.False(Chess.ChessBoard.LoadFromFen(d.Fen).Turn == Chess.PieceColor.White);   // Gegner (Schwarz) am Zug
        }
        else
        {
            Assert.Equal(3, r.Games);
            Assert.Equal("Nc3", d.San);
            Assert.Equal(new[] { "e4", "e6", "d4", "d5" }, d.Path);
            Assert.Equal(new[] { "e5" }, d.Repertoire);
            Assert.True(Chess.ChessBoard.LoadFromFen(d.Fen).Turn == Chess.PieceColor.White);    // Gegner (Weiß) am Zug
        }
        AssertRepertoirePath(g, d.Path);
    }

    [Fact]
    public void LineWithOwnStartFen_NotReachableFromTheStartPosition_IsLeftOut()
    {
        // Linie ab eigener Stellung (nach 1.e4 c5 2.Nf3 d6), Grundstellung erreicht sie im Repertoire nicht → keine Abweichung dort
        var sections = PgnMoveTree.ParseSections(
            "[Event \"x\"]\n[FEN \"rnbqkbnr/pp2pppp/3p4/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 3\"]\n[SetUp \"1\"]\n\n3. d4 cxd4 4. Nxd4 *\n"
            + "\n[Event \"y\"]\n\n1. d4 d5 *\n");
        var g = RepertoireReach.Build(sections.Where(s => s.Moves.Count > 0), 'w');
        var r = OpponentDeviations.Find(g, Times(2, "e4 c5 Nf3 d6 d4 Nf6", false));
        Assert.Empty(r.Deviations);
    }

    [Fact]
    public void Ranking_GamesThenYearThenShorterPath_TakeAndTotal()
    {
        var g = Graph('w', "1. e4 e5 2. Nf3 Nc6 3. Bb5 a6");
        var games = Times(2, "e4 c5", false, 2020)                    // 2×, 2020
            .Concat(Times(2, "e4 e5 Nf3 d6", false, 2024))            // 2×, 2024 → vor c5
            .Concat(Times(5, "e4 e5 Nf3 Nc6 Bb5 Nf6", false, 2010));  // 5× → zuerst

        var r = OpponentDeviations.Find(g, games);
        Assert.Equal(new[] { "Nf6", "d6", "c5" }, r.Deviations.Select(d => d.San));

        var two = OpponentDeviations.Find(g, games, take: 2);
        Assert.Equal(2, two.Deviations.Count);
        Assert.Equal(3, two.Total);
        Assert.False(two.Positions.ContainsKey(Key("e4 c5")));       // nur Stellungen der gezeigten Abweichungen
    }

    [Fact]
    public void ContinuationTree_BranchesOnHisMoves_AndEnds()
    {
        // Nutzer Weiß, 1.e4 e5; er spielt 1…c5. Danach in seinen Partien: 2.Nf3 d6 (3×) bzw. 2.Nf3 Nc6 (1×), 2.c3 d5 (2×)
        var g = Graph('w', "1. e4 e5 2. Nf3");
        var games = Times(3, "e4 c5 Nf3 d6 d4", false).Concat(Times(1, "e4 c5 Nf3 Nc6", false))
            .Concat(Times(2, "e4 c5 c3 d5", false));

        var r = OpponentDeviations.Find(g, games);

        var d = Assert.Single(r.Deviations);
        Assert.Equal("c5", d.San);
        var afterNf3 = r.Positions[Key("e4 c5 Nf3")];
        Assert.Equal(4, afterNf3.Reached);
        Assert.Equal(3, afterNf3.Moves["d6"]);                        // mehrere Gegnerzüge → mehrere Linien
        Assert.Equal(1, afterNf3.Moves["Nc6"]);
        Assert.Equal(2, r.Positions[Key("e4 c5 c3")].Moves["d5"]);
        // Stellung nach meiner Antwort (Weiß am Zug nach 1…c5) trägt KEINE Züge (nur seine verzweigen)
        Assert.Empty(r.Positions[Key("e4 c5")].Moves);
        // Ende: nach 2…Nc6 hat er nichts mehr gespielt; eine nie erreichte Stellung fehlt ganz
        Assert.Empty(r.Positions[Key("e4 c5 Nf3 Nc6")].Moves);
        Assert.False(r.Positions.ContainsKey(Key("e4 c5 Nc3")));
    }

    [Fact]
    public void ContinuationTree_StopsAfterTailPlies()
    {
        var g = Graph('w', "1. e4 e5");
        var tail = "Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be3 e5 Nb3 Be6 f3 Be7 Qd2 O-O O-O-O Nbd7 g4 b5";
        var r = OpponentDeviations.Find(g, Times(1, "e4 c5 " + tail, false));
        var sans = tail.Split(' ');
        Assert.True(r.Positions.ContainsKey(Key("e4 c5 " + string.Join(' ', sans.Take(OpponentDeviations.TailPlies)))));
        Assert.False(r.Positions.ContainsKey(Key("e4 c5 " + string.Join(' ', sans.Take(OpponentDeviations.TailPlies + 1)))));
    }

    // ── Dienst + Endpunkte ───────────────────────────────────────────────────────────────────────

    private sealed class Db : IDisposable
    {
        public readonly AppDbContext Ctx = new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        public readonly MemoryCache Cache = new(new MemoryCacheOptions());
        public TrainingLinesService Service()
        {
            var notifications = new NotificationService(Ctx);
            var reps = new RepertoireService(Ctx, new RepertoireAnalyzeService(Ctx, new MemoryCache(new MemoryCacheOptions())),
                new FriendService(Ctx, notifications), notifications);
            return new TrainingLinesService(Ctx, reps, new ConfigurationBuilder().Build(), cache: Cache);
        }

        public async Task<int> RepertoireAsync(int userId, string name, string pgn)
        {
            if (!Ctx.AppUsers.Any(u => u.Id == userId)) Ctx.AppUsers.Add(new AppUser { Id = userId, Username = "u" + userId, PasswordHash = "x" });
            var rep = new Repertoire { UserId = userId, Name = name, UseForPreparation = true };
            Ctx.Repertoires.Add(rep);
            await Ctx.SaveChangesAsync();
            Ctx.RepertoireFiles.Add(new RepertoireFile { RepertoireId = rep.Id, FileName = "a.pgn", PgnContent = pgn, FileSize = pgn.Length });
            await Ctx.SaveChangesAsync();
            return rep.Id;
        }

        public void Dispose() { Ctx.Dispose(); Cache.Dispose(); }
    }

    private static TrainingLinesService.Query Q(int? rep = null, string? color = null) =>
        new(rep, color, TrainingLinesService.ParseOverrides(null), null);

    private static Task<List<OpponentTrainingLines.Game>> GamesOf(IEnumerable<OpponentTrainingLines.Game> g) => Task.FromResult(g.ToList());

    [Fact]
    public async Task Service_Deviations_FromMarkedRepertoires_WithPositionsElo_CachedPerScope_ForeignIs404()
    {
        using var db = new Db();
        // Kapitel endet mit einem Weißzug → als Weiß trainiert
        var id = await db.RepertoireAsync(1, "Weiß", "[Event \"x\"]\n[White \"?\"]\n[Black \"Offen\"]\n\n1. e4 e5 2. Nf3 *\n");
        var foreign = await db.RepertoireAsync(2, "Fremd", "[Event \"x\"]\n[White \"?\"]\n[Black \"Offen\"]\n\n1. d4 *\n");
        var svc = db.Service();
        var calls = 0;
        Task<List<OpponentTrainingLines.Game>> games() { calls++; return GamesOf(Times(3, "e4 c5 Nf3 d6", false, 2022)); }

        var r = (await svc.DeviationsAsync(1, Q(), games, default, () => Task.FromResult<int?>(2150), "prep:9"))!;
        Assert.Equal("w", r["color"]!.GetValue<string>());
        Assert.Equal(3, r["games"]!.GetValue<int>());
        Assert.Equal(2150, r["elo"]!.GetValue<int>());
        var d = Assert.Single(r["deviations"]!.AsArray())!;
        Assert.Equal("c5", d["san"]!.GetValue<string>());
        Assert.Equal(new[] { "e4" }, d["path"]!.AsArray().Select(x => x!.GetValue<string>()));
        Assert.Equal(new[] { "e5" }, d["repertoire"]!.AsArray().Select(x => x!.GetValue<string>()));
        Assert.Equal(3, r["positions"]![Key("e4 c5 Nf3")]!["m"]!["d6"]!.GetValue<int>());
        Assert.Equal(0, r["more"]!.GetValue<int>());

        await svc.DeviationsAsync(1, Q(), games, default, null, "prep:9");
        Assert.Equal(1, calls);                                       // zweite Abfrage aus dem Speicher
        db.Ctx.Repertoires.Single(x => x.Id == id).Color = "w";       // Farbe festgelegt: rechnet neu
        await db.Ctx.SaveChangesAsync();
        await svc.DeviationsAsync(1, Q(), games, default, null, "prep:9");
        Assert.Equal(2, calls);

        var noElo = (await svc.DeviationsAsync(1, Q(), games, default))!;
        Assert.Equal(TrainingExplorer.DefaultElo, noElo["elo"]!.GetValue<int>());
        Assert.Null(await svc.DeviationsAsync(1, Q(foreign), games, default));
        Assert.Equal(id, r["repertoires"]!.AsArray().Single()!["id"]!.GetValue<int>());
    }

    [Theory]
    [InlineData("Reference Games", true)]
    [InlineData("Model Games", true)]
    [InlineData("IV.A10) Model Games: 2...d6 Sicilian #1: Najdorf", true)]
    [InlineData("IV.D4) Other Sicilians: Model Games", true)]
    [InlineData("Musterpartien", true)]
    [InlineData("Game 1", true)]
    [InlineData("game 9", true)]
    [InlineData("Illustrative Games", true)]
    [InlineData("Center Game", false)]
    [InlineData("Vienna Game 2.Nc3", false)]
    [InlineData("Italian Game: Giuoco Piano", false)]
    [InlineData("Learning the Game", false)]
    [InlineData("Game 1 Overview", false)]
    // 0.994.1: Übungen/Tests/Taktik-Sammlungen und weitere Partiesammlungen (echte Kapitelnamen von Prod)
    [InlineData("VII) Tactical Exercises", true)]
    [InlineData("VIII) Additional Games For Self-Study", true)]
    [InlineData("VI) It's Your Move: Exercises and Memory Markers", true)]
    [InlineData("Training Exercises", true)]
    [InlineData("Exercises", true)]
    [InlineData("Exercises - Level 2", true)]
    [InlineData("Basic Exercises - Level 1", true)]
    [InlineData("Memory markers", true)]
    [InlineData("Puzzles", true)]
    [InlineData("Tactical puzzles", true)]
    [InlineData("Warmup Puzzles", true)]
    [InlineData("Real-Life Puzzles", true)]
    [InlineData("My Favorite Geometrical Puzzle", true)]
    [InlineData("Thematic Tactics", true)]
    [InlineData("Typical Tactics", true)]
    [InlineData("Main tactics", true)]
    [InlineData("Tactics Hour", true)]
    [InlineData("Tactics", true)]
    [InlineData("Drawing Tactics", true)]
    [InlineData("Tactics & Strategy", true)]
    [InlineData("Thematic Italian Tactics", true)]
    [InlineData("2b) Jobava London Sub-Sidelines: Tactics", true)]
    [InlineData("Muddy Waters: Tactics Quiz", true)]
    [InlineData("Theme based tactics drills", true)]
    [InlineData("Typical Tactical Ideas", true)]
    [InlineData("Review: Typical ideas & Thematic Tactics", true)]
    [InlineData("Final Test", true)]
    [InlineData("Basic Test", true)]
    [InlineData("Tests", true)]
    [InlineData("Test Positions", true)]
    [InlineData("Training Positions", true)]
    [InlineData("15. Abschlusstest", true)]
    [InlineData("3. Eingangstest", true)]
    [InlineData("Taktikaufgaben", true)]
    [InlineData("Übungen", true)]
    [InlineData("Ejercicios", true)]
    [InlineData("Partidas Modelo", true)]
    [InlineData("Partidas modelo de la Escandinava", true)]
    [InlineData("Partidas de referencia", true)]
    [InlineData("d4 Game Examples", true)]
    [InlineData("Other Game Examples", true)]
    [InlineData("Continuations Game Examples", true)]
    [InlineData("Instructive Games", true)]
    [InlineData("Student Games", true)]
    [InlineData("Inspirational games", true)]
    [InlineData("Illustrative Master Games", true)]
    [InlineData("Kamil's Games", true)]
    [InlineData("Kamil’s Games", true)]
    [InlineData("Scotch Game 4...Qh4", false)]
    [InlineData("[NEW] Scotch Game 4...Qf6", false)]
    [InlineData("Italian Game: 3rd Move Deviations", false)]
    [InlineData("Italian Game: Giuoco Piano Mainline", false)]
    [InlineData("Vienna Game 2.Nc3 Nf6: 3.f4 With 5.Qf3", false)]
    [InlineData("Centre Game 2.d4", false)]
    [InlineData("The Italian Game: Introduction and Overview", false)]
    [InlineData("Lesson 4: Sveshnikov - The Tactical 9.Bxf6", false)]
    [InlineData("La Táctica 5.Ad2 con 7.O-O", false)]
    [InlineData("Philidor Endgame 4.dxe5", false)]
    [InlineData("Chapter 3: dxc5 Endgame (8.Nbd2-9.Nb3 Be7 10.c3)", false)]
    [InlineData("Middlegame Decision-Making", false)]
    [InlineData("Key Middlegame Themes", false)]
    [InlineData("Practical Endgames", false)]
    [InlineData("The Italian − Practice Your Move Orders", false)]
    [InlineData("Bonus Chapter: Dealing With Early e5 Pushes", false)]
    [InlineData("Anhang", false)]
    [InlineData("Appendix", false)]
    [InlineData("Testing Quickstarter (GM Defenses)", false)]
    [InlineData("II.) Quickstarter Guide #1: 1.e4 c5", false)]
    [InlineData("IV.A9) Scheveningen and Other Rare Lines after 2...d6", false)]
    [InlineData("The Endgame", false)]
    [InlineData("Bonus Level", false)]
    [InlineData("Middlegame Play Examples", false)]
    [InlineData("", false)]
    [InlineData(null, false)]
    public void GamesOrExercisesChapter_Recognised(string? chapter, bool expected) =>
        Assert.Equal(expected, TrainingLinesService.IsGamesOrExercisesChapter(chapter));

    [Fact]
    public async Task Service_ReferenceGamesChapter_GivesNoLineAndNoDeviation()
    {
        // Wunsch 2026-11-07 („reference games auch ausnehmen"): Prod Repertoire 14, Kapitel „Reference Games" landete im „Prep: …".
        // Hier deckt die Referenzpartie 1…c5 ab — zählte sie mit, wäre 1…c5 keine Abweichung und eine eigene Linie.
        using var db = new Db();
        await db.RepertoireAsync(1, "Weiß",
            "[Event \"x\"]\n[White \"?\"]\n[Black \"Offen\"]\n\n1. e4 e5 2. Nf3 *\n\n"
            + "[Event \"x\"]\n[White \"Spielmann, Rudolf vs. Reti, Richard, Berlin 1928\"]\n[Black \"Reference Games\"]\n\n1. e4 c5 2. Nf3 d6 3. d4 *\n");
        var svc = db.Service();
        // eine 1…e5-Partie dazu — sonst widerspräche die einzige Linie seinem ersten Zug und fiele weg (2026-11-26)
        Task<List<OpponentTrainingLines.Game>> games() => GamesOf(Times(3, "e4 c5 Nf3 d6", false, 2022).Concat(Times(1, "e4 e5 Nf3", false, 2022)));

        var lines = (await svc.LinesAsync(1, Q(null, "w"), games, default))!;
        Assert.All(lines["lines"]!.AsArray(), l => Assert.Equal("Offen", l!["chapter"]!.GetValue<string>()));
        Assert.Single(lines["lines"]!.AsArray());

        var dev = (await svc.DeviationsAsync(1, Q(null, "w"), games, default))!;
        Assert.Equal("c5", Assert.Single(dev["deviations"]!.AsArray())!["san"]!.GetValue<string>());
    }

    [Theory]
    [InlineData("b")]
    [InlineData("w")]
    public async Task Service_Deviations_MyColorOnly_HisGamesWithTheOtherColor(string color)
    {
        // Wunsch 2026-11-07 (Maras mit Weiß gegen mich mit Schwarz): „du matcht seinen Eröffnungsbaum gegen meine Repertoires und gibst
        // die Lines, wo er einen Zug macht, der von mir nicht abgedeckt wird." Ein Repertoire mit einem Weiß-Kapitel (Vorstoß-Franzose
        // aus weißer Sicht, 5…Db6 6.a3) und einem Schwarz-Kapitel (5…Ld7 6.Le2 Sge7). Ich Schwarz → nur das Schwarz-Kapitel, nur seine
        // Weißpartien; ich Weiß → spiegelbildlich. 6.a3 und 5…Db6 (Weiß-Kapitel) dürfen bei „ich Schwarz" nie vorkommen.
        using var db = new Db();
        await db.RepertoireAsync(1, "Gemischt",
            "[Event \"x\"]\n[White \"?\"]\n[Black \"Weiß: Vorstoß\"]\n\n1. e4 e6 2. d4 d5 3. e5 c5 4. c3 Nc6 5. Nf3 Qb6 6. a3 *\n\n"
            + "[Event \"x\"]\n[White \"?\"]\n[Black \"Schwarz: Französisch\"]\n\n1. e4 e6 2. d4 d5 3. e5 c5 4. c3 Nc6 5. Nf3 Bd7 6. Be2 Nge7 *\n");
        var svc = db.Service();
        var games = Times(3, "e4 e6 d4 d5 e5 c5 c3 Nc6 Nf3 Bd7 a3 Qb6", true, 2026)       // er Weiß: 6.a3 statt 6.Le2
            .Concat(Times(2, "e4 e6 d4 d5 e5 c5 c3 Nc6 Nf3 Nh6", false, 2025));                 // er Schwarz: 5…Sh6 statt 5…Db6

        var r = (await svc.DeviationsAsync(1, Q(color: color), () => GamesOf(games), default))!;

        Assert.Equal(color, r["color"]!.GetValue<string>());
        var d = Assert.Single(r["deviations"]!.AsArray())!;
        var path = d["path"]!.AsArray().Select(x => x!.GetValue<string>()).ToList();
        var repertoire = d["repertoire"]!.AsArray().Select(x => x!.GetValue<string>()).ToList();
        var fenBefore = d["fen"]!.GetValue<string>();
        if (color == "b")
        {
            Assert.Equal(3, r["games"]!.GetValue<int>());                          // nur seine Weißpartien
            Assert.Equal("a3", d["san"]!.GetValue<string>());
            Assert.Equal(new[] { "e4", "e6", "d4", "d5", "e5", "c5", "c3", "Nc6", "Nf3", "Bd7" }, path);
            Assert.Equal(new[] { "Be2" }, repertoire);                             // Weißzug MEINES Schwarz-Repertoires
            Assert.DoesNotContain("Qb6", path);
            Assert.Equal("w", fenBefore.Split(' ')[1]);                            // er (Weiß) am Zug
            // meine Züge im Pfad (ungerade Halbzüge) sind Schwarzzüge des Schwarz-Kapitels
            Assert.Equal(new[] { "e6", "d5", "c5", "Nc6", "Bd7" }, path.Where((_, i) => i % 2 == 1));
        }
        else
        {
            Assert.Equal(2, r["games"]!.GetValue<int>());                          // nur seine Schwarzpartien
            Assert.Equal("Nh6", d["san"]!.GetValue<string>());
            Assert.Equal(new[] { "e4", "e6", "d4", "d5", "e5", "c5", "c3", "Nc6", "Nf3" }, path);
            Assert.Equal(new[] { "Qb6" }, repertoire);                             // Schwarzzug MEINES Weiß-Repertoires
            Assert.Equal("b", fenBefore.Split(' ')[1]);                            // er (Schwarz) am Zug
            Assert.Equal(new[] { "e4", "d4", "e5", "c3", "Nf3" }, path.Where((_, i) => i % 2 == 0));
        }
    }

    [Fact]
    public async Task Service_TrainingLines_WithPositions_CarriesHisGamesPerRepertoirePosition()
    {
        using var db = new Db();
        await db.RepertoireAsync(1, "Weiß", "[Event \"x\"]\n[White \"?\"]\n[Black \"Offen\"]\n\n1. e4 e5 2. Nf3 *\n");
        var svc = db.Service();
        var games = Times(2, "e4 e5 Nf3 Nc6", false, 2021).Concat(Times(1, "e4 c5", false, 2024));

        var without = (await svc.LinesAsync(1, Q(), () => GamesOf(games), default))!;
        Assert.Null(without["positions"]);
        var r = (await svc.LinesAsync(1, Q(), () => GamesOf(games), default, positions: true))!;
        var start = r["positions"]![RepertoireReach.StandardStartKey]!;
        Assert.Equal(3, start["n"]!.GetValue<int>());
        Assert.Equal(2024, start["y"]!.GetValue<int>());
        var afterE4 = r["positions"]![Key("e4")]!;
        Assert.Equal(2, afterE4["m"]!["e5"]!.GetValue<int>());
        Assert.Equal(1, afterE4["m"]!["c5"]!.GetValue<int>());
        Assert.Equal(2, r["positions"]![Key("e4 e5 Nf3")]!["n"]!.GetValue<int>());
    }

    [Theory]
    [InlineData(typeof(PrepController), nameof(PrepController.Deviations), "player/{id:int}/deviations", Permissions.PrepView)]
    [InlineData(typeof(LeagueTrainingController), nameof(LeagueTrainingController.Deviations), "player/{fide}/deviations", Permissions.LeagueView)]
    public void Endpoints_RouteAndPermission_LikeTrainingLines(Type controller, string method, string route, string permission)
    {
        var m = controller.GetMethod(method)!;
        Assert.Equal(route, m.GetCustomAttribute<Microsoft.AspNetCore.Mvc.HttpGetAttribute>()!.Template);
        Assert.Equal(PermissionPolicyProvider.Prefix + permission, m.GetCustomAttribute<HasPermissionAttribute>()!.Policy);
    }
}
