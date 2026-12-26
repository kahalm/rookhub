using RookHub.Api.Services.League;

namespace RookHub.Api.Tests.League;

public class OpeningTreeCounterTests
{
    private static OpeningTreeCounter.Game G(string moves, double? pts = 1, string year = "2020", bool online = false) =>
        new(moves.Split(' ', StringSplitOptions.RemoveEmptyEntries), pts, year, online);

    private static string[] L(string moves) => moves.Split(' ', StringSplitOptions.RemoveEmptyEntries);

    [Fact]
    public void Count_Transposition_SameResultForBothMoveOrders()
    {
        var games = new[]
        {
            G("d4 d5 c4 e6 Nf3 Nf6 g3 Bb4+", 1, "2025"),
            G("d4 d5 Nf3 Nf6 c4 e6 g3 Bb4+", 0, "2013", online: true),
            G("d4 d5 Nf3 Nf6 c4 e6 g3"),               // endet in der Stellung
            G("d4 d5 Nf3 Nf6 c4 c6 g3 Bf5"),           // andere Stellung
        };
        var a = OpeningTreeCounter.Count(L("d4 d5 c4 e6 Nf3 Nf6 g3"), games, 30);
        var b = OpeningTreeCounter.Count(L("d4 d5 Nf3 Nf6 c4 e6 g3"), games, 30);
        foreach (var r in new[] { a, b })
        {
            Assert.True(r.ByPosition);
            Assert.Equal(3, r.Total);
            Assert.Equal(1, r.Ended);
            Assert.Equal(1, r.OnlineGames);
            Assert.Equal(2, r.Board);
            var m = Assert.Single(r.Moves);
            Assert.Equal(("Bb4+", 2, 1.0, 2, "2025"), (m.San, m.N, m.Pts, m.Scored, m.Last));
        }
    }

    [Theory]
    [InlineData("d4 d5 c4 e6 Nf3 Nf6 g3")]
    [InlineData("d4 Zz9")]                        // unlesbar: Zählung über den Textpräfix
    public void Count_WinsDrawsLosses_FromThePlayersView(string line)
    {
        var other = line.Contains("Zz9") ? line : "d4 d5 Nf3 Nf6 c4 e6 g3";
        var games = new[] { G(line + " Bb4+"), G(other + " Bb4+", 0.5), G(other + " Bb4+", 0.5), G(line + " Bb4+", 0), G(line + " Bb4+", null) };
        var m = Assert.Single(OpeningTreeCounter.Count(L(line), games, 30).Moves);
        Assert.Equal((5, 4, 1, 2, 1), (m.N, m.Scored, m.Wins, m.Draws, m.Losses));
    }

    [Fact]
    public void Count_SameMoveDifferentSpelling_IsOneContinuation()
    {
        var games = new[] { G("d4 d5 c4 e6 Nf3 Nf6 g3 Bb4+"), G("d4 d5 c4 e6 Nf3 Nf6 g3 Bb4"), G("d4 d5 Nf3 Nf6 c4 e6 g3 Bb4+") };
        var r = OpeningTreeCounter.Count(L("d4 d5 c4 e6 Nf3 Nf6 g3"), games, 30);
        var m = Assert.Single(r.Moves);
        Assert.Equal(("Bb4+", 3), (m.San, m.N));
    }

    [Fact]
    public void Count_Repetition_CountsAGameOnce()
    {
        var r = OpeningTreeCounter.Count(L("Nf3"), new[] { G("Nf3 Nf6 Ng1 Ng8 Nf3 e6") }, 30);
        Assert.Equal(1, r.Total);
        Assert.Equal("Nf6", Assert.Single(r.Moves).San);
    }

    [Fact]
    public void Count_EmptyLine_FirstMovesOfAllGames()
    {
        var r = OpeningTreeCounter.Count([], new[] { G("e4 e5"), G("d4"), G("e4 c5") }, 30);
        Assert.Equal(3, r.Total);
        Assert.Equal(new[] { ("e4", 2), ("d4", 1) }, r.Moves.Select(m => (m.San, m.N)));
    }

    [Fact]
    public void Count_ReachedOnlyAfterMaxPlies_NotCounted()
    {
        var r = OpeningTreeCounter.Count(L("e4 e5"), new[] { G("Nf3 Nf6 Ng1 Ng8 e4 e5 Nf3"), G("e4 e5 Nc3") }, 4);
        Assert.Equal(1, r.Total);
        Assert.Equal("Nc3", Assert.Single(r.Moves).San);
    }

    [Fact]
    public void Count_UnplayableLine_FallsBackToTextPrefix()
    {
        var r = OpeningTreeCounter.Count(L("e4 Zz9"), new[] { G("e4 Zz9 Nf3"), G("e4 e5") }, 30);
        Assert.False(r.ByPosition);
        Assert.Equal(1, r.Total);
        Assert.Equal("Nf3", Assert.Single(r.Moves).San);
    }
}
