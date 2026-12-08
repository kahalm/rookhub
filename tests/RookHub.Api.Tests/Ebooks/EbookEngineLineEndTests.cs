using RookHub.Api.Models;
using RookHub.Api.Services.Courses;
using RookHub.Api.Services.Ebooks;
using RookHub.Api.Services.Puzzles;
using Xunit;

namespace RookHub.Api.Tests.Ebooks;

/// <summary>Engine-Lösungen ohne Matt enden am letzten eindeutigen Löserzug (1.116.0). Werte aus Buch 32 (Stockfish, Tiefe 13).</summary>
public class EbookEngineLineEndTests
{
    /// <summary>Attrappe: Hauptvariante für die Wurzel, je Löserzug (Index in der Linie) bester Zug + Bewertungen der zwei besten.</summary>
    private sealed class LineEngine(int score, string line, Dictionary<int, (string Best, int First, int Second)> top, bool mate = false) : IPositionEvaluator
    {
        public List<int> TopCalls { get; } = [];
        public bool CrashOnTop { get; init; }
        public Task<UciResult?> EvaluateAsync(string fen, IReadOnlyList<string>? moves, int moveTimeMs, CancellationToken ct)
            => Task.FromResult<UciResult?>(new UciResult(score, mate, line.Split(' ')));
        public Task<IReadOnlyList<UciResult>> EvaluateTopAsync(string fen, IReadOnlyList<string>? moves, int count, int moveTimeMs, CancellationToken ct)
        {
            if (CrashOnTop) throw new IOException("Stockfish beendet");
            TopCalls.Add(moves!.Count);
            var t = top[moves.Count];
            return Task.FromResult<IReadOnlyList<UciResult>>([new UciResult(t.First, false, [t.Best]), new UciResult(t.Second, false, ["a1a1"])]);
        }
        public ValueTask DisposeAsync() => ValueTask.CompletedTask;
    }

    private const string ForkFen = "8/1b6/p6k/4p1p1/4P1Pp/3P1R1P/1b4K1/8 w - - 0 1";
    private const string ForkLine = "f3f6 h6g7 f6b6 b2c1 b6b7 g7f6 b7a7";

    private static async Task<EbookDiagram> SolveAsync(string fen, LineEngine e)
    {
        var d = new EbookDiagram { Fen = fen };
        await EbookSolutionChecker.CheckAsync(e, d, 100, default);
        Assert.Equal(EbookSolutionCheck.Engine, d.SolutionCheck);
        Assert.Equal("engine", d.SolutionSource);
        return d;
    }

    [Fact]
    public async Task Book32Problem1_EndsWithTheFork()
    {
        var e = new LineEngine(630, ForkLine, new() { [2] = ("f6b6", 436, 143), [4] = ("b6b7", 467, 439), [6] = ("b7b6", 525, 525) });
        var d = await SolveAsync(ForkFen, e);
        Assert.Equal("f3f6 h6g7 f6b6", d.SolutionUci);
        Assert.Equal("Rf6+ Kg7 Rb6", d.SolutionSan);
        Assert.Equal(630, d.EngineEval);
    }

    [Fact]
    public async Task OneOpenMove_BeforeALaterOnlyMove_IsBridged()
    {
        // 1.Txe7+ Kxe7 2.Db4+ (auch 2.Te1+) Ke8 3.Te1+ Kd8 4.Se6+
        const string line = "e1e7 e8e7 g4b4 e7e8 c1e1 e8d8 g5e6";
        var e = new LineEngine(505, line, new() { [2] = ("c1e1", 753, 712), [4] = ("c1e1", 749, -598), [6] = ("g5e6", 717, 256) });
        Assert.Equal(line, (await SolveAsync("r1r1k3/pp1qn2p/5pp1/3p2N1/6Q1/8/PP3PPP/2R1R1K1 w - - 0 1", e)).SolutionUci);
    }

    [Fact]
    public async Task TwoOpenMovesInARow_EndTheLine_WithoutSearchingFurther()
    {
        // 1.Dxe7 Tb8 2.Dc5 Se2 3.b4 Txb4 4.Dxb4: der letzte Zug ist wieder eindeutig, gehört aber zur Verwertung.
        var e = new LineEngine(494, "h4e7 a8b8 e7c5 d4e2 b2b4 b8b4 c5b4", new() { [2] = ("e7a7", 770, 766), [4] = ("e7d6", 812, 781) });
        var d = await SolveAsync("r5k1/4r1p1/4p3/3p1p2/3n3Q/N5P1/1P3PK1/8 w - - 0 1", e);
        Assert.Equal("h4e7", d.SolutionUci);
        Assert.Equal([2, 4], e.TopCalls);
    }

    [Fact]
    public async Task PlainRecapture_StaysBeforeAnOnlyMove_AndIsNotSearched()
    {
        // 1.Td7+ Txd7 2.Txd7+ (Zurückschlagen) Kg8 3.Txb7 gewinnt den Läufer.
        var e = new LineEngine(521, "d2d7 c7d7 d1d7 g7g8 d7b7 a8c8 g2g4", new() { [4] = ("d7b7", 646, 68), [6] = ("g2g3", 698, 671) });
        var d = await SolveAsync("r7/pbr3kp/1p3pp1/8/8/1P3N1P/P2R1PP1/3R2K1 w - - 0 1", e);
        Assert.Equal("d2d7 c7d7 d1d7 g7g8 d7b7", d.SolutionUci);
        Assert.Equal([4, 6], e.TopCalls);
    }

    private sealed record SharedCase(string Name, string Fen, string Line, Dictionary<int, System.Text.Json.JsonElement[]> Top, int Keep, int[] Searched);

    /// <summary>Dieselben Fälle rechnet „Stockfish jetzt“ im Leser nach (<c>ebook-engine-line.spec.ts</c>) — die Regel steht zweimal da.</summary>
    [Fact]
    public async Task SharedCases_MatchTheBrowserRule()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "compose.dev.yml"))) dir = dir.Parent;
        var json = await File.ReadAllTextAsync(Path.Combine(dir!.FullName, "src/frontend/app/src/app/features/ebooks/ebook-engine-line-end.cases.json"));
        var cases = System.Text.Json.JsonSerializer.Deserialize<SharedCase[]>(json, System.Text.Json.JsonSerializerOptions.Web)!;
        Assert.NotEmpty(cases);
        foreach (var c in cases)
        {
            var e = new LineEngine(0, c.Line, c.Top.ToDictionary(t => t.Key, t => (t.Value[0].GetString()!, t.Value[1].GetInt32(), t.Value[2].GetInt32())));
            var keep = await EbookEngineLineEnd.PliesAsync(e, c.Fen, c.Line.Split(' '), 100, default);
            Assert.True(c.Keep == keep, $"{c.Name}: {keep} statt {c.Keep}");
            Assert.Equal(c.Searched, e.TopCalls);
        }
    }

    [Theory]
    [InlineData("4r1k1/4r3/8/8/8/8/4R3/4R1K1 w - - 0 1", "e2e7 e8e7 e1e7", true)]   // Turm gegen Turm, dann Turm zurück
    [InlineData("7k/8/4p3/8/8/5q2/4B3/5RK1 b - - 0 1", "f3f1 e2f1 e6e5", false)]     // kein Schlag auf demselben Feld
    [InlineData("2r3k1/3p4/4n3/8/6Q1/8/8/4R1K1 w - - 0 1", "e1e6 d7e6 g4e6", false)]  // Opfer: Turm für Springer und Bauer, Dxe6+ gabelt
    [InlineData("7k/8/8/8/8/8/5PPP/r2r2K1 w - - 0 1", "g1h1 d1d8 h2h3", false)]
    public void ForcedOrPlainRecapture(string fen, string line, bool plain) =>
        Assert.Equal(plain, EbookEngineLineEnd.IsForcedOrPlainRecapture(fen, line.Split(' '), 2));

    [Fact]
    public void OnlyLegalMove_CountsAsForced() =>
        // Nach 1…Ta1+ hat Weiß nur Kh2.
        Assert.True(EbookEngineLineEnd.IsForcedOrPlainRecapture("r5k1/8/8/8/8/7P/5PP1/6K1 w - - 0 1", ["h3h4", "a8a1", "g1h2"], 2));

    [Theory]
    [InlineData("a1a8", 436, 143, true)]
    [InlineData("a1a8", 300, 190, false)]    // höchstens 120 cp Abstand
    [InlineData("a1a8", 1200, 700, false)]   // der zweite gewinnt ebenso klar (≥ 400)
    [InlineData("a1a7", 436, 143, false)]    // die Linie spielt gar nicht den besten Zug
    public void OnlyGoodMove_UsesTheBookMoveRule(string move, int best, int second, bool only) =>
        Assert.Equal(only, EbookEngineLineEnd.IsOnlyGoodMove([new UciResult(best, false, ["a1a8"]), new UciResult(second, false, ["e2e4"])], move));

    [Fact]
    public async Task MateLine_IsNotShortened_AndCostsNoExtraSearch()
    {
        var e = new LineEngine(9998, "a1a8 e8d7 a8a7", [], mate: true);
        Assert.Equal("a1a8 e8d7 a8a7", (await SolveAsync("4k3/8/8/8/8/8/4P3/R3K3 w - - 0 1", e)).SolutionUci);
        Assert.Empty(e.TopCalls);
    }

    [Fact]
    public async Task CrashWhileShortening_KeepsTheWholeLine()
    {
        var d = new EbookDiagram { Fen = ForkFen };
        await Assert.ThrowsAsync<IOException>(() => EbookSolutionChecker.CheckAsync(new LineEngine(630, ForkLine, []) { CrashOnTop = true }, d, 100, default));
        Assert.Equal(EbookSolutionCheck.Engine, d.SolutionCheck);
        Assert.Equal(ForkLine, d.SolutionUci);
    }

    [Theory]
    [InlineData("f3f6", "Rf6+")]
    [InlineData("f3f6 h6g7 f6b6", "Rf6+ Kg7 Rb6")]
    public void ShortLine_IsAPuzzleInTheCourse_AndSolvableInTheReader(string uci, string san)
    {
        var d = new EbookDiagram { Id = 1, Page = 1, Fen = ForkFen, SolutionUci = uci, SolutionSan = san, SolutionSource = "engine", EngineEval = 630 };
        var pgn = EbookCourseBuilder.BuildPgn("Buch", [d]);
        Assert.Equal(1, pgn.Puzzles);
        var p = Assert.Single(PgnImportService.ParsePgn("buch.pgn", pgn.Text, keepCommentOnlyAsInfo: true, playFromStartPosition: true).Puzzles);
        Assert.Equal((uci, -1, false), (p.Moves, p.StartPly, p.IsInfoOnly));
        Assert.Equal(new BookSolverLine.ReaderSolve(true, false), BookSolverLine.ForReader(d.Fen, d.SolutionUci, d.EngineEval));
    }

    [Fact]
    public void ParseTop_LastExactScorePerRank()
    {
        var top = UciEngineSession.ParseTop([
            "info depth 11 seldepth 14 multipv 1 score cp 400 nodes 900 pv f6b6 b2c1",
            "info depth 11 seldepth 14 multipv 2 score cp 130 nodes 900 pv f6e6",
            "info depth 12 seldepth 15 multipv 1 score cp 436 nodes 990 pv f6b6 b2c1",
            "info depth 12 seldepth 15 multipv 2 score cp 90 upperbound nodes 999 pv f6e6",
            "bestmove f6b6",
        ], 2);
        Assert.Equal([436, 130], top.Select(t => t.Score));
        Assert.Equal("f6b6", top[0].Pv[0]);
        Assert.Single(UciEngineSession.ParseTop(["info depth 5 multipv 1 score cp 10 pv g1h2", "bestmove g1h2"], 2));
    }
}
