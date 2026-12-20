using RookHub.Api.Services.Repertoires;

namespace RookHub.Api.Tests.Repertoires;

/// <summary>„Als Baum herunterladen" mit scope=chapter (1.175.0): je Kapitel ([Black]) ein eigener Baum.</summary>
public class PgnTreeMergerScopeTests
{
    private static string Line(string chapter, string moves, string? fen = null) =>
        "[Event \"Kurs\"]\n[White \"Linie\"]\n[Black \"" + chapter + "\"]\n[Result \"*\"]\n"
        + (fen is null ? "" : "[SetUp \"1\"]\n[FEN \"" + fen + "\"]\n") + "\n" + moves + " *\n\n";

    private static string MoveText(PgnTreeMerger.Game g) => string.Join(" ", g.MoveText.Split('\n').Select(l => l.Trim()).Where(l => l.Length > 0));

    [Fact]
    public void PerChapter_OneTreePerChapter_InOrderOfFirstAppearance()
    {
        var pgn = Line("Advance", "1. e4 c6 2. d4 d5 3. e5") + Line("Panov", "1. e4 c6 2. d4 d5 3. exd5")
                + Line("Advance", "1. e4 c6 2. d4 d5 3. e5 Bf5") + Line("Advance", "1. e4 c6 2. d4 d5 3. e5 c5");
        var trees = PgnTreeMerger.SplitGames(PgnTreeMerger.ToTree(pgn, "Caro", perChapter: true));
        Assert.Equal(new[] { "Advance", "Panov" }, trees.Select(t => t.Header("White")));
        Assert.Equal(new[] { "3 lines", "1 lines" }, trees.Select(t => t.Header("Black")));
        Assert.All(trees, t => Assert.Equal("Caro", t.Header("Event")));
        Assert.Equal("1. e4 c6 2. d4 d5 3. e5 Bf5 (3... c5) *", MoveText(trees[0]));
        Assert.Equal("1. e4 c6 2. d4 d5 3. exd5 *", MoveText(trees[1]));
    }

    [Fact]
    public void WholeCourse_StaysOneTree_DefaultUnchanged()
    {
        var pgn = Line("Advance", "1. e4 c6 2. d4 d5 3. e5") + Line("Panov", "1. e4 c6 2. d4 d5 3. exd5");
        Assert.Single(PgnTreeMerger.SplitGames(PgnTreeMerger.ToTree(pgn, "Caro")));
        Assert.Equal(PgnTreeMerger.ToTree(pgn, "Caro"), PgnTreeMerger.ToTree(pgn, "Caro", perChapter: false));
    }

    [Fact]
    public void PerChapter_DifferentStartPositionsInOneChapter_AreNumbered()
    {
        const string fen = "8/8/8/4k3/8/8/4P3/4K3 w - - 0 1";
        var pgn = Line("Endspiele", "1. e4 e5") + Line("Endspiele", "1. Kd2 Kd5", fen) + Line("", "1. d4 d5");
        var trees = PgnTreeMerger.SplitGames(PgnTreeMerger.ToTree(pgn, "Kurs", perChapter: true));
        Assert.Equal(new[] { "Endspiele (1)", "Endspiele (2)", "Kurs" }, trees.Select(t => t.Header("White")));
        Assert.Equal(fen, trees[1].Header("FEN"));
    }

    [Theory]
    [InlineData(null, true, false)]
    [InlineData("", true, false)]
    [InlineData("course", true, false)]
    [InlineData("Chapter", true, true)]
    [InlineData("kapitel", false, false)]
    public void TryParseScope(string? scope, bool ok, bool perChapter)
    {
        Assert.Equal(ok, PgnTreeMerger.TryParseScope(scope, out var pc));
        Assert.Equal(perChapter, pc);
    }
}
