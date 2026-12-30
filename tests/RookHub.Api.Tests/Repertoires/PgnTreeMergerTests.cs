using RookHub.Api.Services.Repertoires;

namespace RookHub.Api.Tests.Repertoires;

/// <summary>„PGN herunterladen – als Baum" (1.171.0): Linien → ein Zugbaum je Startstellung.</summary>
public class PgnTreeMergerTests
{
    private static string Game(string moves, string white = "Kapitel 1", string? fen = null, string extra = "") =>
        "[Event \"Kurs\"]\n[White \"" + white + "\"]\n[Black \"x\"]\n[Result \"*\"]\n"
        + (fen is null ? "" : "[SetUp \"1\"]\n[FEN \"" + fen + "\"]\n") + extra + "\n" + moves + " *\n\n";

    private static string MoveText(string tree) =>
        string.Join(" ", tree.Split('\n').Where(l => !l.StartsWith('[') && l.Trim().Length > 0)).Trim();

    [Fact]
    public void SameMoves_Merge_FirstLineIsMainline_VariationsInOrder()
    {
        var pgn = Game("1. e4 c6 2. d4 d5 3. e5") + Game("1. e4 c6 2. d4 d5 3. Nc3") + Game("1. e4 c6 2. Nc3 d5");
        var tree = PgnTreeMerger.ToTree(pgn, "Caro");
        Assert.Single(PgnTreeMerger.SplitGames(tree));
        Assert.Equal("1. e4 c6 2. d4 (2. Nc3 d5) 2... d5 3. e5 (3. Nc3) *", MoveText(tree));
        Assert.Contains("[Event \"Caro\"]", tree);
        Assert.Contains("[Black \"3 lines\"]", tree);
    }

    [Fact]
    public void Comments_AndNags_AreKeptOnce_ArrowsUnited()
    {
        var pgn = Game("1. e4 {Bester Zug. [%cal Ge2e4]} c6! 2. d4 $1")
                + Game("1. e4 {Bester Zug. [%cal Gd2d4]} c6 $1 2. d4 {Zentrum}")
                + Game("1. e4 {Bester Zug. Klar.} c6 2. d4!?");
        var moves = MoveText(PgnTreeMerger.ToTree(pgn, "K"));
        Assert.Equal("1. e4 {[%cal Ge2e4,Gd2d4] Bester Zug. Klar.} 1... c6 $1 2. d4 $1 $5 {Zentrum} *", moves);
    }

    [Fact]
    public void Transpositions_StayDistinctBranches()
    {
        var pgn = Game("1. d4 Nf6 2. c4 e6") + Game("1. c4 e6 2. d4 Nf6");
        Assert.Equal("1. d4 (1. c4 e6 2. d4 Nf6) 1... Nf6 2. c4 e6 *", MoveText(PgnTreeMerger.ToTree(pgn, "K")));
    }

    [Fact]
    public void OwnStartPosition_GetsOwnTree_WithFen_AndBlackToMoveNumbering()
    {
        const string fen = "8/8/8/4k3/8/8/4P3/4K3 b - - 0 40";
        var pgn = Game("1. e4 e5") + Game("40... Kd5 41. Kd2", fen: fen) + Game("40... Kd5 41. Ke2", fen: fen) + Game("1. d4 d5");
        var tree = PgnTreeMerger.ToTree(pgn, "K");
        var games = PgnTreeMerger.SplitGames(tree);
        Assert.Equal(2, games.Count);
        Assert.Equal("1. e4 (1. d4 d5) 1... e5", games[0].MoveText.Replace("*", "").Trim());
        Assert.Equal(fen, games[1].Header("FEN"));
        Assert.Equal("40... Kd5 41. Kd2 (41. Ke2)", games[1].MoveText.Replace("*", "").Trim());
    }

    [Fact]
    public void ModelGames_AreAppendedUnchanged_NotMerged()
    {
        var pgn = Game("1. e4 e5") + Game("1. e4 c5 2. Nf3 1-0", white: "Model Game 1: Carlsen – Anand", extra: "[ModelWhite \"Carlsen\"]\n")
                + Game("1. e4 c6 2. d4", white: "Partie", extra: "").Replace("[Black \"x\"]", "[Black \"Model Games\"]");
        var games = PgnTreeMerger.SplitGames(PgnTreeMerger.ToTree(pgn, "K"));
        Assert.Equal(3, games.Count);
        Assert.Equal("1. e4 e5", games[0].MoveText.Replace("*", "").Trim());
        Assert.Equal("Carlsen", games[1].Header("ModelWhite"));
        Assert.Equal("Model Games", games[2].Header("Black"));
    }

    [Fact]
    public void ExistingVariations_InsideALine_AreMergedToo()
    {
        var pgn = Game("1. e4 e5 (1... c5 2. Nf3) 2. Nf3") + Game("1. e4 c5 2. Nc3");
        Assert.Equal("1. e4 e5 (1... c5 2. Nf3 (2. Nc3)) 2. Nf3 *", MoveText(PgnTreeMerger.ToTree(pgn, "K")));
    }

    [Fact]
    public void ChessableTrainingComments_AreKept()
    {
        var pgn = Game("{ [%tqu \"En\",\"Finde den Zug\"] Pointe. } 2.Nf3 Nc6 3. Bb5 $1 a6",
            fen: "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2");
        var tree = PgnTreeMerger.ToTree(pgn, "K");
        Assert.Contains("[%tqu \"En\",\"Finde den Zug\"]", tree);
        Assert.Contains("Pointe.", tree);
        Assert.Contains("2. Nf3 Nc6 3. Bb5 $1 a6", tree);
    }

    // ── Ausgabeform verschachtelter Bäume (Zugnummern, Leerzeichen, Klammern zeichengenau) ──

    [Theory]
    // Variante in der Variante, danach läuft jede Ebene weiter
    [InlineData("1. e4 e5 (1... c5 2. Nf3 (2. Nc3 Nc6 (2... d6 3. f4) 3. g3) 2... d6) 2. Nf3 Nc6",
        "1. e4 e5 (1... c5 2. Nf3 (2. Nc3 Nc6 (2... d6 3. f4) 3. g3) 2... d6) 2. Nf3 Nc6 *")]
    // mehrere Geschwister an einer Stelle, auch beim ersten Zug
    [InlineData("1. e4 (1. d4 d5 (1... Nf6 2. c4)) (1. c4) (1. Nf3 d5) 1... e5",
        "1. e4 (1. d4 d5 (1... Nf6 2. c4)) (1. c4) (1. Nf3 d5) 1... e5 *")]
    // Kommentar vor und nach dem Zug, Kommentar vor einer Klammer, NAG in der Variante
    [InlineData("{Start} 1. e4 {a} e5 {b} ({c} 1... c5 $1 {d} 2. Nf3 {e} d6) 2. Nf3 {f}",
        "{Start}  1. e4 {a} 1... e5 {b} ({c} 1... c5 $1 {d} 2. Nf3 {e} 2... d6) 2. Nf3 {f} *")]
    // zwei Klammern enden zugleich, danach ein schwarzer Zug mit Nummer
    [InlineData("1. d4 (1. e4 e5 (1... c5 2. Nf3 (2. c3))) 1... d5",
        "1. d4 (1. e4 e5 (1... c5 2. Nf3 (2. c3))) 1... d5 *")]
    public void NestedVariations_KeepNumbersSpacesAndParentheses(string moves, string expected)
        => Assert.Equal(expected, MoveText(PgnTreeMerger.ToTree(Game(moves), "K")));

    /// <summary>Viele Ebenen: die Ausgabe braucht keinen Stapelplatz je Ebene (hier ein Thread mit 256 KB).</summary>
    [Theory]
    [InlineData(200)]
    [InlineData(200_000)]
    public void ManyLevels_RenderWithoutRecursion(int levels)
    {
        var sb = new System.Text.StringBuilder("1. a b");
        for (var i = 0; i < levels; i++) sb.Append(" (c d");
        sb.Append(')', levels);
        var pgn = Game(sb.ToString());

        string? tree = null;
        var thread = new Thread(() => tree = PgnTreeMerger.ToTree(pgn, "K"), 256 * 1024);
        thread.Start();
        thread.Join();

        Assert.NotNull(tree);
        Assert.Equal(levels, tree!.Count(c => c == '('));
        Assert.Equal(levels, tree!.Count(c => c == ')'));
        Assert.StartsWith("1. a b (1... c 2. d (2. c d (2... c 3. d (3. c d", MoveText(tree!));
        Assert.EndsWith("d" + new string(')', levels) + " *", MoveText(tree!));
        // Der Baum liest sich wieder als derselbe Baum.
        Assert.Equal(tree, PgnTreeMerger.ToTree(tree!, "K"));
    }

    [Fact]
    public void Commands_KeepNameAndArgument()
    {
        var moves = MoveText(PgnTreeMerger.ToTree(
            Game("1. e4 {[%cal  Ge2e4 , Rd2d4][%CSL a][%eval 0.3][%x][%y\n] t [% z] [%w-1 2]} e5"), "K"));
        Assert.Equal("1. e4 {[%cal Ge2e4,Rd2d4] [%CSL a] [%eval 0.3] [%x ] [%y ] [%w -1 2] t [% z]} 1... e5 *", moves);
    }

    [Fact]
    public void ContainsText_SameAsOrdinalContains()
    {
        var random = new Random(20261224);
        string Text(int max) => string.Concat(Enumerable.Range(0, random.Next(0, max)).Select(_ => random.Next(4) == 0 ? 'b' : 'a'));
        for (var i = 0; i < 20_000; i++)
        {
            var (text, part) = (Text(20), Text(6));
            Assert.Equal(text.Contains(part, StringComparison.Ordinal), PgnTreeMerger.ContainsText(text, part));
        }
    }

    /// <summary>Viele Einträge an einem Knoten: Reihenfolge und Doppel wie bei wenigen.</summary>
    [Fact]
    public void ManyEntriesAtOneMove_KeepOrder_WithoutDuplicates()
    {
        var numbers = Enumerable.Range(100, 40).ToList();
        string All(string format) => string.Join(" ", numbers.Concat(numbers).Select(n => string.Format(format, n)));
        var moves = MoveText(PgnTreeMerger.ToTree(Game("1. e4 " + All("${0}") + " " + All("{{t{0}}}") + " " + All("{{[%cal {0}]}}") + " "
            + All("{{[%x {0}]}}") + " " + All("(1. a{0})")), "K"));
        Assert.Equal("1. e4 " + string.Join(" ", numbers.Select(n => $"${n}")) + " {[%cal " + string.Join(",", numbers) + "] "
            + string.Join(" ", numbers.Select(n => $"[%x {n}]")) + " " + string.Join(" ", numbers.Select(n => $"t{n}")) + "} "
            + string.Join(" ", numbers.Select(n => $"(1. a{n})")) + " *", moves);
    }

    [Fact]
    public void SplitGames_BlankLinesAroundHeaders()
    {
        var games = PgnTreeMerger.SplitGames("\n\n[White \"a\"]\n\n[Black \"b\"]\n\n1. e4\n\n2. d4\n[White \"c\"]\n\n");
        Assert.Equal(["a", "c"], games.Select(g => g.Header("White")));
        Assert.Equal("b", games[0].Header("Black"));
        Assert.Equal(["1. e4\n\n2. d4", ""], games.Select(g => g.MoveText.Trim()));
    }

    [Fact]
    public void EmptyInput_GivesEmptyTree() => Assert.Equal("\n", PgnTreeMerger.ToTree("", "K"));
}
