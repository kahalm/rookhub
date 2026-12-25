using RookHub.Api.DTOs.Engines;
using RookHub.Api.Services.Engines.AnalysisRooms;
using RookHub.Api.Services.Games;

namespace RookHub.Api.Tests.Engines.AnalysisRooms;

/// <summary>Zugbaum eines Analyseraums (1.079.0): Eingang prüfen, flache Form, Knoten über den Weg, hochstufen, löschen.</summary>
public class RoomTreeTests
{
    private static AnalysisTreeDto Dto(params (int P, string U)[] nodes) =>
        new() { N = [.. nodes.Select(n => new AnalysisTreeNodeDto { P = n.P, U = n.U })] };

    [Fact]
    public void FromDto_WithFen_DropsIllegalMovesWithSubtree_AndDuplicates()
    {
        // 1.e4 e5 | 1.e4 (illegal e2e5) | 1.d4 | 1.e4 doppelt
        var tree = RoomTree.FromDto(Dto((-1, "e2e4"), (0, "e7e5"), (-1, "e2e5"), (2, "e7e5"), (-1, "d2d4"), (-1, "e2e4")), RoomChess.StartFen);
        Assert.Equal(3, tree.Count);
        Assert.Equal(["e2e4", "d2d4"], tree.Root.Children.Select(c => c.Uci));
        Assert.NotNull(tree.Find(["e2e4", "e7e5"]));
        Assert.Null(tree.Find(["e2e5"]));
    }

    [Fact]
    public void FromDto_NormalizesCastlingAsKingTakesRook()
    {
        const string fen = "r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1";
        var tree = RoomTree.FromDto(Dto((-1, "e1h1")), fen);
        Assert.Equal("e1g1", Assert.Single(tree.Root.Children).Uci);
    }

    [Fact]
    public void ToDto_RoundTrips_MainlineFirst_AndKeepsComments()
    {
        var dto = Dto((-1, "e2e4"), (0, "e7e5"), (0, "c7c5"), (-1, "d2d4"));
        dto.N![1].C = "Hauptzug";
        var tree = RoomTree.FromDto(dto, RoomChess.StartFen);
        var back = RoomTree.Parse(tree.Serialize()).ToDto();
        Assert.Equal(["e2e4", "e7e5", "c7c5", "d2d4"], back.N!.Select(n => n.U));
        Assert.Equal([-1, 0, 0, -1], back.N!.Select(n => n.P));
        Assert.Equal("Hauptzug", back.N![1].C);
    }

    [Fact]
    public void Promote_MovesOneLevel_MakeMainline_AllLevels()
    {
        var tree = RoomTree.FromDto(Dto((-1, "e2e4"), (0, "e7e5"), (0, "c7c5"), (2, "g1f3"), (2, "b1c3"), (-1, "d2d4")), RoomChess.StartFen);
        var deep = tree.Find(["e2e4", "c7c5", "b1c3"])!;
        RoomTree.Promote(deep);
        Assert.Equal("b1c3", tree.Find(["e2e4", "c7c5"])!.Children[0].Uci);
        Assert.Equal("e7e5", tree.Find(["e2e4"])!.Children[0].Uci);   // nur EINE Stufe
        RoomTree.MakeMainline(deep);
        Assert.Equal("c7c5", tree.Find(["e2e4"])!.Children[0].Uci);
    }

    [Fact]
    public void Remove_DropsSubtree_AndCount()
    {
        var tree = RoomTree.FromDto(Dto((-1, "e2e4"), (0, "e7e5"), (1, "g1f3"), (-1, "d2d4")), RoomChess.StartFen);
        tree.Remove(tree.Find(["e2e4"])!);
        Assert.Equal(1, tree.Count);
        Assert.Null(tree.Find(["e2e4", "e7e5"]));
    }

    [Fact]
    public void FromDto_CapsNodes()
    {
        // Gespeicherter Stand (ohne FEN, nur Form): über der Tiefe wird abgeschnitten.
        var moves = new List<(int, string)>();
        string[] cycle = ["g1f3", "g8f6", "f3g1", "f6g8"];
        for (var i = 0; i < RoomTree.MaxPly + 10; i++) moves.Add((i - 1, cycle[i % 4]));
        var tree = RoomTree.FromDto(Dto([.. moves]), null);
        Assert.Equal(RoomTree.MaxPly, tree.Count);
    }

    [Fact]
    public void FenAt_GivesThePositionAfterThePath()
    {
        var fen = RoomChess.FenAt(RoomChess.StartFen, ["e2e4", "e7e5"]);
        Assert.StartsWith("rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w", fen);
        Assert.Equal(RoomChess.StartFen, RoomChess.FenAt(RoomChess.StartFen, []));
        Assert.Null(RoomChess.FenAt(RoomChess.StartFen, ["e2e4", "e2e4"]));
    }

    /// <summary>Die schnelle Fassung liefert dieselbe FEN wie das Nachspielen mit Zugprüfung — Rochaderechte, en passant,
    /// Umwandlung und Zähler eingeschlossen.</summary>
    [Theory]
    [InlineData(RoomChess.StartFen)]
    [InlineData("r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R w KQkq - 0 1")]
    [InlineData("r3k2r/p6P/8/2pP4/8/8/p6P/R3K2R w KQkq c6 0 10")]
    [InlineData("r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 5 1")]
    [InlineData("4k3/PPPP4/8/8/8/8/pppp4/4K3 b - - 12 40")]
    public void FenAt_MatchesPlay_OnRandomGames(string start)
    {
        var random = new Random(7);
        for (var game = 0; game < 6; game++)
        {
            var fen = start;
            var path = new List<string>();
            for (var ply = 0; ply < 80; ply++)
            {
                var moves = Chess.ChessBoard.LoadFromFen(fen).Moves();
                if (moves.Length == 0) break;
                var special = moves.Where(m => m.Parameter is not null).ToArray();
                var move = special.Length > 0 && random.Next(2) == 0 ? special[random.Next(special.Length)] : moves[random.Next(moves.Length)];
                var played = RoomChess.Play(fen, GamePlies.ToUci(move));
                Assert.NotNull(played);
                path.Add(played.Value.Uci);
                fen = played.Value.Fen;
                Assert.Equal(fen, RoomChess.FenAt(start, path));
            }
        }
    }

    /// <summary>Eine lange Linie wird nicht mit Zugerzeugung nachgespielt (die belegte bei 600 Halbzügen rund 27 MB, das
    /// Versetzen der Figuren rund 250 KB) — am Speicher gemessen statt an der Uhr.</summary>
    [Fact]
    public void FenAt_LongLine_StaysCheap()
    {
        string[] cycle = ["g1f3", "g8f6", "f3g1", "f6g8"];
        var path = Enumerable.Range(0, RoomTree.MaxPly).Select(i => cycle[i % 4]).ToList();
        RoomChess.FenAt(RoomChess.StartFen, path);
        var before = GC.GetAllocatedBytesForCurrentThread();
        var fen = RoomChess.FenAt(RoomChess.StartFen, path);
        Assert.True(GC.GetAllocatedBytesForCurrentThread() - before < 2_000_000);
        Assert.Equal("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 600 301", fen);
    }

    [Theory]
    [InlineData("e2e4", true)]
    [InlineData("e7e8q", true)]
    [InlineData("e2e9", false)]
    [InlineData("e2", false)]
    [InlineData("e2e4; drop", false)]
    public void IsUciShape(string uci, bool ok) => Assert.Equal(ok, RoomChess.IsUciShape(uci));
}
