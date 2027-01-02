using RookHub.Api.Services.Engines;

namespace RookHub.Api.Tests.Engines;

/// <summary>Dieselben festen Werte wie in <c>line-study.service.spec.ts</c>: rechnen Server und Oberfläche verschieden, findet die
/// Partie ihre Analyse nicht mehr.</summary>
public class LineStudyKeyTests
{
    private const string Start = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

    [Theory]
    [InlineData(Start, "", "g:feb322200a003713:0")]
    [InlineData(Start, "e2e4 e7e5 g1f3 b8c6 f1b5 g8f6 e1g1", "g:d1f777c1c19e73e4:7")]
    [InlineData("  4k3/P7/8/8/8/8/8/4K3 w - - 5 40 ", "a7a8q", "g:9cbe56a876b5760e:1")]
    public void Of_MatchesTheClient(string fen, string ucis, string expected) =>
        Assert.Equal(expected, LineStudyKey.Of(fen, ucis.Split(' ', StringSplitOptions.RemoveEmptyEntries)));
}
