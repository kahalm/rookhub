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

    [Fact]
    public void EmptyInput_GivesEmptyTree() => Assert.Equal("\n", PgnTreeMerger.ToTree("", "K"));
}
