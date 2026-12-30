using RookHub.Api.Services.Repertoires;

namespace RookHub.Api.Tests.Repertoires;

/// <summary>„Linien aus Baum" beim PGN-Upload (1.174.0): Partie mit Varianten → eine Partie je Linie.</summary>
public class PgnTreeMergerLinesTests
{
    private static string MoveText(PgnTreeMerger.Game g) => string.Join(" ", g.MoveText.Split('\n').Select(l => l.Trim()).Where(l => l.Length > 0));

    [Fact]
    public void NestedVariations_SplitIntoAllRootToLeafPaths_MainlineFirst()
    {
        var pgn = "[Event \"Caro\"]\n[White \"?\"]\n[Black \"?\"]\n[Result \"*\"]\n\n"
                + "1. e4 c6 2. d4 (2. Nc3 d5 (2... e5) 3. Nf3) 2... d5 3. e5 (3. Nc3 dxe4) 3... Bf5 *\n";
        var r = PgnTreeMerger.ToLines(pgn);
        var games = PgnTreeMerger.SplitGames(r.Pgn);
        Assert.Equal(new[]
        {
            "1. e4 c6 2. d4 d5 3. e5 Bf5 *",
            "1. e4 c6 2. d4 d5 3. Nc3 dxe4 *",
            "1. e4 c6 2. Nc3 d5 3. Nf3 *",
            "1. e4 c6 2. Nc3 e5 *",
        }, games.Select(MoveText));
        Assert.Equal(1, r.SplitGames);
        Assert.Equal(4, r.Lines);
        Assert.Equal(new[] { "Main line", "3. Nc3", "2. Nc3", "2. Nc3 2... e5" }, games.Select(g => g.Header("White")));
        Assert.All(games, g => Assert.Equal("Caro", g.Header("Black")));   // Kapitel aus [Event], wenn White/Black leer
        Assert.Equal(new[] { "1.1", "1.2", "1.3", "1.4" }, games.Select(g => g.Header("Round")));
        Assert.All(games, g => Assert.Equal("Caro", g.Header("Event")));
    }

    [Fact]
    public void CommentsNagsAndShapes_StayOnTheirMoves_IntroOnFirstLineOnly()
    {
        var pgn = "[Event \"K\"]\n[White \"Französisch\"]\n[Black \"Kapitel 2\"]\n\n"
                + "{Einleitung} 1. e4 e6 {[%csl Gd5][%cal Gd7d5] Plan d5} 2. d4 $1 (2. d3 ?! {zu passiv}) 2... d5 *";
        var games = PgnTreeMerger.SplitGames(PgnTreeMerger.ToLines(pgn).Pgn);
        Assert.Equal(2, games.Count);
        Assert.Equal("{Einleitung} 1. e4 e6 {[%csl Gd5] [%cal Gd7d5] Plan d5} 2. d4 $1 d5 *", MoveText(games[0]));
        Assert.Equal("1. e4 e6 {[%csl Gd5] [%cal Gd7d5] Plan d5} 2. d3 $6 {zu passiv} *", MoveText(games[1]));
        Assert.Equal("Französisch", games[0].Header("White"));
        Assert.Equal("Französisch: 2. d3", games[1].Header("White"));
        Assert.All(games, g => Assert.Equal("Kapitel 2", g.Header("Black")));
    }

    [Fact]
    public void FenStart_KeepsSetUp_AndNumbersFromTheStartPosition()
    {
        const string fen = "8/8/8/4k3/8/8/4P3/4K3 b - - 0 40";
        var pgn = "[Event \"Endspiel\"]\n[SetUp \"1\"]\n[FEN \"" + fen + "\"]\n\n40... Kd5 (40... Ke4 41. Kf2) 41. Kd2 *";
        var games = PgnTreeMerger.SplitGames(PgnTreeMerger.ToLines(pgn).Pgn);
        Assert.Equal(2, games.Count);
        Assert.All(games, g => { Assert.Equal(fen, g.Header("FEN")); Assert.Equal("1", g.Header("SetUp")); });
        Assert.Equal("40... Kd5 41. Kd2 *", MoveText(games[0]));
        Assert.Equal("40... Ke4 41. Kf2 *", MoveText(games[1]));
        Assert.Equal("40... Ke4", games[1].Header("White"));
    }

    [Fact]
    public void DuplicatesAndPrefixes_AcrossGames_AreDropped()
    {
        var pgn = "[Event \"A\"]\n\n1. e4 e5 (1... c5 2. Nf3) 2. Nf3 *\n\n"
                + "[Event \"B\"]\n\n1. e4 c5 2. Nf3 d6 (2... Nc6) *\n\n"      // verlängert A/1...c5, dupliziert nichts
                + "[Event \"C\"]\n\n1. e4 e5 2. Nf3 *\n\n"                       // ohne Varianten, doppelt zu A-Hauptlinie
                + "[Event \"D\"]\n\n1. e4 *\n";                                   // Präfix
        var r = PgnTreeMerger.ToLines(pgn);
        var games = PgnTreeMerger.SplitGames(r.Pgn);
        Assert.Equal(new[] { "1. e4 e5 2. Nf3 *", "1. e4 c5 2. Nf3 d6 *", "1. e4 c5 2. Nf3 Nc6 *" }, games.Select(MoveText));
        Assert.Equal(3, r.Dropped);   // A: 1...c5 2.Nf3 (Präfix), C (doppelt), D (Präfix)
        Assert.Equal(2, r.SplitGames);
    }

    [Fact]
    public void DifferentStartPositions_AreNeverPrefixesOfEachOther()
    {
        const string fen = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";
        var pgn = "[Event \"A\"]\n\n1. e4 e5 *\n\n[Event \"B\"]\n[SetUp \"1\"]\n[FEN \"" + fen + "\"]\n\n1... e5 *\n";
        Assert.Equal(2, PgnTreeMerger.SplitGames(PgnTreeMerger.ToLines(pgn).Pgn).Count);
    }

    [Fact]
    public void GamesWithoutVariations_AndModelGames_StayVerbatim()
    {
        var model = "[Event \"K\"]\n[White \"Model Game 1: Carlsen - Caruana\"]\n[Black \"Model Games\"]\n[Result \"1-0\"]\n\n"
                  + "1. e4 e5 (1... c5) 2. Nf3 {gut} 1-0";
        var plain = "[Event \"P\"]\n[White \"Kasparov\"]\n[Black \"Karpov\"]\n[Result \"0-1\"]\n\n1. d4 Nf6 2. c4 ; Zeilenkommentar\n0-1";
        var r = PgnTreeMerger.ToLines(model + "\n\n" + plain);
        var games = PgnTreeMerger.SplitGames(r.Pgn);
        Assert.Equal(2, games.Count);
        Assert.Equal(0, r.SplitGames);
        Assert.Equal("1. e4 e5 (1... c5) 2. Nf3 {gut} 1-0", MoveText(games[0]));
        Assert.Equal("1-0", games[0].Header("Result"));
        Assert.Equal("1. d4 Nf6 2. c4 ; Zeilenkommentar 0-1", MoveText(games[1]));
        Assert.Equal("Karpov", games[1].Header("Black"));
    }

    [Fact]
    public void ManyDeviations_NameIsShortened()
    {
        // jede Linie weicht bei jedem Zug von der ersten Fortsetzung ab → 7 Abzweigungen
        var pgn = "1. e4 (1. d4 d5 (1... Nf6 2. c4 (2. Nf3 g6 (2... d5 3. g3 (3. e3 e6 (3... c5 4. c3 (4. b3 b6 (4... g6))))))))) *";
        var games = PgnTreeMerger.SplitGames(PgnTreeMerger.ToLines(pgn).Pgn);
        var last = games[^1];
        Assert.Equal("1. d4 1... Nf6 … 3... c5 4. b3 4... g6", last.Header("White"));
        Assert.Equal("1. d4 Nf6 2. Nf3 d5 3. e3 c5 4. b3 g6 *", MoveText(last));
    }

    /// <summary>Gegenprobe zur Doppel-/Präfix-Prüfung: dieselbe Regel über Zeichenketten, an Mustern, wie sie Kurse und eigene
    /// Repertoires haben.</summary>
    [Theory]
    [InlineData("1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 *", "1. e4 e5 2. Nf3 Nc6 *", "1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 *", "1. e4 e5 2. Nf3 Nf6 *")]           // Kapitel mit Wiederholungen
    [InlineData("1. d4 d5 (1... Nf6 2. c4 (2. Nf3 g6) 2... e6) 2. c4 e6 (2... c6 3. Nf3) *", "1. d4 Nf6 2. c4 *", "1. d4 d5 2. c4 c6 3. Nf3 Nf6 *")]   // Baum + Linien
    [InlineData("1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# *", "1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7 *", "1. f3 e5 2. g4 Qh4+ *", "1. f3 e5 2. g4 Qh4 *")]   // Schachzeichen
    [InlineData("1. d4 Nf6 2. c4 e6 *", "1. c4 Nf6 2. d4 e6 *", "1. c4 Nf6 2. d4 e6 3. Nc3 (3. Nf3 b6) 3... Bb4 *")]                              // Zugumstellung
    [InlineData("1. e4 $1 {gut} c5 {Sizilianisch} (1... e5 {offen} 2. Nf3) 2. Nf3 $14 *", "1. e4 c5 2. Nf3 d6 *", "1. e4 *")]                     // kommentiert
    public void DuplicatesAndPrefixes_MatchTheRuleOnPlainStrings(params string[] games)
    {
        static string Plain(string text) => string.Join(' ', System.Text.RegularExpressions.Regex.Replace(text, @"\{[^}]*\}|\$\d+|\d+\.+|[+#*]", " ")
            .Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        // Je Partie einzeln zerlegt: innerhalb eines Baums gibt es weder Doppelte noch Präfixe.
        var all = games.SelectMany(g => PgnTreeMerger.SplitGames(PgnTreeMerger.ToLines("[Event \"x\"]\n\n" + g + "\n").Pgn)).Select(g => Plain(g.MoveText)).ToList();
        var expected = all.Where((line, i) => all.IndexOf(line) == i && !all.Any(o => o.StartsWith(line + " ", StringComparison.Ordinal))).ToList();

        var r = PgnTreeMerger.ToLines(string.Join("\n", games.Select(g => "[Event \"x\"]\n\n" + g + "\n")));
        Assert.Equal(expected, PgnTreeMerger.SplitGames(r.Pgn).Select(g => Plain(g.MoveText)));
        Assert.Equal((expected.Count, all.Count - expected.Count), (r.Lines, r.Dropped));
    }
}
