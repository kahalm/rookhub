using System.Text;
using RookHub.Api.Exceptions;
using RookHub.Api.Services.Repertoires;

namespace RookHub.Api.Tests.Repertoires;

/// <summary>„Linien aus Baum" bei großen Dateien: Speicher und Zeit wachsen mit der Datei bzw. der Ausgabe,
/// und eine zu große Ausgabe bricht schon beim Schreiben ab.</summary>
public class PgnTreeMergerLinesScaleTests
{
    private static long Allocated(Action run)
    {
        run();                                   // Aufwärmen
        var before = GC.GetAllocatedBytesForCurrentThread();
        run();
        return GC.GetAllocatedBytesForCurrentThread() - before;
    }

    private static string Moves(int plies) => string.Join(' ', Enumerable.Range(0, plies).Select(i => "a" + i % 10));

    [Theory]
    [InlineData("")]                              // ein einziger Weg, bleibt wörtlich
    [InlineData(" (b1 b2)")]                      // zwei Wege
    public void LongLine_MemoryGrowsWithTheFile(string variation)
    {
        var pgn = "[Event \"x\"]\n\n" + Moves(5000) + variation + " *\n";
        Assert.InRange(Allocated(() => PgnTreeMerger.ToLines(pgn, maxPlies: 5001)), 0, 40_000_000);
    }

    /// <summary>Zerlegt werden nur Partien, deren Linien RookHub ganz nachspielt; ohne Varianten bleibt auch eine lange Partie wörtlich.</summary>
    [Fact]
    public void PliesPerLine_AreLimited_OnlyWhereAGameIsSplit()
    {
        string Pgn(int plies, string variation) => "[Event \"kurz\"]\n\n1. e4 e5 *\n\n[Event \"x\"]\n\n" + Moves(plies) + variation + " *\n";
        Assert.Equal(3, PgnTreeMerger.ToLines(Pgn(PgnTreeMerger.MaxSplitPlies, " (b1)")).Lines);
        var e = Assert.Throws<DomainValidationException>(() => PgnTreeMerger.ToLines(Pgn(PgnTreeMerger.MaxSplitPlies + 1, " (b1)")));
        Assert.Contains("Game 2", e.Message);
        Assert.Contains("1000", e.Message);
        Assert.Equal(2, PgnTreeMerger.ToLines(Pgn(PgnTreeMerger.MaxSplitPlies + 1, "")).Lines);
    }

    [Fact]
    public void ManyLongLines_AcrossGames_MemoryGrowsWithTheFile()
    {
        var sb = new StringBuilder();
        for (var i = 0; i < 100; i++) sb.Append("[Event \"x\"]\n\nb").Append(i).Append(' ').Append(Moves(900)).Append(" *\n\n");
        var pgn = sb.ToString();
        Assert.InRange(Allocated(() => PgnTreeMerger.ToLines(pgn)), 0, 150_000_000);
    }

    /// <summary>Viele Linien mit langem gemeinsamem Anfang: die Ausgabe wäre ein Vielfaches der Datei und endet am Deckel.</summary>
    [Fact]
    public void ManyBranchesOffALongLine_StopAtTheOutputLimit()
    {
        var sb = new StringBuilder("[Event \"x\"]\n\n");
        for (var i = 0; i < 3000; i++) sb.Append('a').Append(i % 10).Append(" (b").Append(i % 10).Append(" c1) ");
        var pgn = sb.Append("*\n").ToString();

        PgnTreeMerger.ToLines("[Event \"x\"]\n\n1. e4 (1. d4) *\n");
        var before = GC.GetAllocatedBytesForCurrentThread();
        var e = Assert.Throws<DomainValidationException>(() => PgnTreeMerger.ToLines(pgn, maxChars: 1024 * 1024, maxPlies: 4000));
        Assert.InRange(GC.GetAllocatedBytesForCurrentThread() - before, 0, 60_000_000);
        Assert.Equal("Split into lines, the file exceeds the maximum of 1 MB.", e.Message);
    }

    [Fact]
    public void OutputLimit_IsExact()
    {
        const string pgn = "[Event \"x\"]\n\n1. e4 (1. d4 d5) 1... e5 *\n";
        var full = PgnTreeMerger.ToLines(pgn).Pgn;
        Assert.Equal(full, PgnTreeMerger.ToLines(pgn, maxChars: full.Length).Pgn);
        Assert.Throws<DomainValidationException>(() => PgnTreeMerger.ToLines(pgn, maxChars: full.Length - 1));
    }

    [Fact]
    public void MoveLimit_CountsOverAllGames_ForBothDirections()
    {
        const string pgn = "[Event \"x\"]\n\n1. e4 (1. d4 d5) 1... e5 *\n\n[Event \"y\"]\n[White \"b\"]\n\n1. c4 e5 *\n";
        Assert.Equal(3, PgnTreeMerger.ToLines(pgn, maxMoves: 6).Lines);
        Assert.Throws<DomainValidationException>(() => PgnTreeMerger.ToLines(pgn, maxMoves: 5));
        Assert.NotEmpty(PgnTreeMerger.ToTree(pgn, "k", maxMoves: 6));
        Assert.Throws<DomainValidationException>(() => PgnTreeMerger.ToTree(pgn, "k", maxMoves: 5));
    }
}
