using RookHub.Api.Services.BoardPhoto;
using Xunit;

namespace RookHub.Api.Tests.BoardPhoto;

/// <summary>„Stellung aus Bild“: Fußpunkte → Felder, Abgleich zweier Lesungen und Prüfung der Antwort.</summary>
public class BoardPhotoReadingTests
{
    // Ein schräges Brett wie auf einem echten Foto (Foto 2 des Testsatzes): a1 unten, a8 links, h8 hinten, h1 rechts.
    private static readonly PhotoPoint[] Corners = [new(928.6, 1168), new(418.5, 933.4), new(748.9, 760.8), new(1198.2, 873.8)];
    private static readonly BoardHomography Board = BoardHomography.FromCorners(Corners)!;

    private static SeenPiece At(string square, char piece, bool sure = true, double du = 0.5, double dv = 0.5, string alt = "")
        => new(piece, Board.ToPhoto(square[0] - 'a' + du, square[1] - '1' + dv), sure, alt.ToArray());

    private static SeenBoard Seen(params SeenPiece[] pieces) => new(pieces, []);

    private static DTOs.BoardPhoto.BoardPhotoResultDto Read(SeenBoard a, SeenBoard? b = null, int w = 1300, int h = 1300)
        => BoardPhotoReading.Combine(a, b, Board, w, h);

    [Fact]
    public void Homographie_trifftDieEcken_undKehrtSichUm()
    {
        Assert.Equal(928.6, Board.ToPhoto(0, 0).X, 3);
        Assert.Equal(760.8, Board.ToPhoto(8, 8).Y, 3);
        var p = Board.ToPhoto(4.3, 6.7);
        var (u, v) = Board.ToBoard(p.X, p.Y);
        Assert.Equal((4.3, 6.7), (Math.Round(u, 6), Math.Round(v, 6)));
    }

    [Fact]
    public void Homographie_lehntEntarteteEckenAb()
    {
        Assert.Null(BoardHomography.FromCorners([new(0, 0), new(0, 0), new(100, 100), new(100, 0)]));
        Assert.Null(BoardHomography.FromCorners([new(0, 0), new(100, 100), new(0, 100), new(100, 0)]));   // überschlagen
        Assert.Null(BoardHomography.FromCorners([new(0, 0), new(0, double.NaN), new(100, 100), new(100, 0)]));
    }

    [Fact]
    public void Fusspunkte_werdenZuFeldern_ohneMarkierung()
    {
        var r = Read(Seen(At("g1", 'K'), At("g8", 'k'), At("e4", 'P')));
        Assert.Equal("6k1/8/8/8/4P3/8/8/6K1", r.Placement);
        Assert.Empty(r.Uncertain);
        Assert.Empty(r.Warnings);
    }

    [Fact]
    public void WidersprechenSichZweiLesungen_wirdDasFeldMarkiert_undEtwasSchlaegtLeer()
    {
        var a = Seen(At("g1", 'K'), At("g8", 'k'), At("d3", 'P'));
        var b = Seen(At("g1", 'K'), At("g8", 'k'), At("d3", 'B'), At("h7", 'p'));
        var r = Read(a, b);
        Assert.Equal("6k1/7p/8/8/8/3P4/8/6K1", r.Placement);
        var d3 = r.Uncertain.Single(u => u.Square == "d3");
        Assert.Equal(("disagree", "B"), (d3.Reason, Assert.Single(d3.Alternatives)));
        Assert.Equal(".", Assert.Single(r.Uncertain.Single(u => u.Square == "h7").Alternatives));
    }

    [Fact]
    public void Widerspruch_BauerAufDerGrundreiheVerliert_dannZaehltSicher()
    {
        var kings = new[] { At("a5", 'K'), At("h5", 'k') };
        Assert.StartsWith("2b5/", Read(Seen([.. kings, At("c8", 'p')]), Seen([.. kings, At("c8", 'b')])).Placement);
        Assert.Contains("/2N5/", Read(Seen([.. kings, At("c3", 'B', sure: false)]), Seen([.. kings, At("c3", 'N')])).Placement);
    }

    [Fact]
    public void Unsicheres_Randnahes_Verdecktes_undAusserhalbDesBilds_wirdMarkiert()
    {
        var seen = new SeenBoard([At("g1", 'K'), At("g8", 'k'), At("c3", 'B', sure: false, alt: "Q"), At("e4", 'N', du: 0.05)],
            [Board.ToPhoto(0.5, 6.5)]);
        var r = Read(seen, w: 1120);   // rechts abgeschnitten: h1 liegt nicht mehr im Bild
        var by = r.Uncertain.ToDictionary(u => u.Square, u => u.Reason);
        Assert.Equal("unsure", by["c3"]);
        Assert.Equal("Q", Assert.Single(r.Uncertain.Single(u => u.Square == "c3").Alternatives));
        Assert.Equal("edge", by["e4"]);
        Assert.Equal("hidden", by["a7"]);
        Assert.Equal("outside", by["h1"]);
    }

    [Fact]
    public void ZweiFigurenAufEinemFeld_undFigurNebenDemBrett_werdenGemeldet()
    {
        var r = Read(Seen(At("g1", 'K'), At("g8", 'k'), At("e4", 'P'), At("e4", 'q', du: 0.6), At("a1", 'R', du: -1)));
        Assert.Equal("duplicate", Assert.Single(r.Uncertain).Reason);
        Assert.Contains("/4P3/", r.Placement);
        Assert.Equal("offBoard", Assert.Single(r.Warnings).Code);
    }

    [Fact]
    public void Pruefung_meldetKoenigeUndBauern_korrigiertAberNichts()
    {
        var r = Read(Seen(At("a1", 'P'), At("c5", 'K'), At("e5", 'K')));
        Assert.Equal("8/8/8/2K1K3/8/8/8/P7", r.Placement);
        Assert.Equal(["manyWhiteKings", "noBlackKing", "pawnOnBackRank"], r.Warnings.Select(w => w.Code));
        Assert.Equal(["c5", "e5"], r.Warnings[0].Squares);
        Assert.Equal("a1", Assert.Single(r.Warnings[2].Squares));
        Assert.Equal(("a1", "unsure"), (Assert.Single(r.Uncertain).Square, r.Uncertain[0].Reason));
        Assert.Equal("empty", Assert.Single(Read(Seen()).Warnings).Code);
    }

    [Fact]
    public void Pruefung_zuVieleBauernUndFiguren()
    {
        var cells = Enumerable.Repeat('.', 64).ToArray();
        for (var i = 16; i < 33; i++) cells[i] = 'P';
        cells[0] = 'K'; cells[60] = 'k';
        Assert.Equal(["manyWhitePawns", "manyWhitePieces"], BoardPhotoReading.Check(cells, 0).Select(w => w.Code));
    }

    [Fact]
    public void Antwort_wirdZerlegtUndSkaliert_fremdesJsonAbgelehnt()
    {
        var seen = SeenBoard.Parse("""{"pieces":[{"piece":"K","x":10,"y":20,"sure":false,"alternatives":["Q","K","?"]}],"hidden":[{"x":1,"y":2}]}""", 2)!;
        var p = Assert.Single(seen.Pieces);
        Assert.Equal(('K', new PhotoPoint(20, 40), false), (p.Piece, p.Foot, p.Sure));
        Assert.Equal('Q', Assert.Single(p.Alternatives));
        Assert.Equal(new PhotoPoint(2, 4), Assert.Single(seen.Hidden));
        foreach (var bad in new[] { null, "", "nix", "[]", "{}", """{"pieces":[{"piece":"X","x":1,"y":1,"sure":true,"alternatives":[]}],"hidden":[]}""" })
            Assert.Null(SeenBoard.Parse(bad));
    }
}
