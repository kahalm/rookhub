using RookHub.Api.Services;
using RookHub.Api.Services.Chessable;
using RookHub.Api.Services.Repertoires;

namespace RookHub.Api.Tests.Repertoires;

/// <summary>Zusammenführen einer eigenen Linie (rein): enthalten, verlängert, verzweigt, Farben und Kapitel.</summary>
public class OwnLinesMergerTests
{
    private static readonly Dictionary<string, char> NoColors = new();

    private static string Course(string moves, string chapter = "Italienisch", string headers = "") =>
        $"[Event \"Kurs\"]\n[White \"Linie\"]\n[Black \"{chapter}\"]\n{headers}\n{moves} *\n";

    private static OwnLinesMerger.Result Merge(string moves, string? own = null, string? course = null, char color = 'w',
        string? chapter = null, Dictionary<string, char>? colors = null) =>
        OwnLinesMerger.Merge(new OwnLinesMerger.Request("Mein Repertoire", color, moves.Split(' '), chapter),
            course == null ? [] : [course], own, colors ?? NoColors);

    private static string Key(string moves) => ChessableTrainedLineService.LineKeyFromSans(moves.Split(' '));

    private static List<ParsedSection> Games(OwnLinesMerger.Result result) => PgnMoveTree.ParseSections(result.OwnPgn!);

    private static string[] MovesOf(ParsedSection s) => [.. s.Moves.Select(m => m.San)];

    [Fact]
    public void Merge_CourseTarget_OnlyOwnLinesMakeItUnchanged()
    {
        var request = new OwnLinesMerger.Request("Kurs", 'w', ["e4", "e5"], null, Course: true);
        string[] course = [Course("1. e4 e5 2. Nf3")];

        var added = OwnLinesMerger.Merge(request, course, null, NoColors);

        Assert.Equal("added", added.Outcome);
        Assert.Equal("unchanged", OwnLinesMerger.Merge(request, course, added.OwnPgn, NoColors).Outcome);
        Assert.Equal("unchanged", OwnLinesMerger.Merge(request with { Course = false }, course, null, NoColors).Outcome);
    }

    [Theory]
    [InlineData("e4", "lbve4kkccho")]
    [InlineData("e4 e5 Nf3 Nc6 Bb5", "l2eac1aan9n2")]
    [InlineData("e4 e5 Nf3 Nc6 Bc4 Bc5 O-O Nf6", "lcvspxwtgmj")]
    public void Merge_EmptyRepertoire_AddsLineWithTheTrainersKey(string moves, string key)
    {
        var result = Merge(moves);

        Assert.Equal(("added", key), (result.Outcome, result.LineKey));
        Assert.Empty(result.RetiredKeys);
        var game = Assert.Single(Games(result));
        Assert.Equal(moves.Split(' '), MovesOf(game));
        Assert.Equal(("Eigene Züge", 'w'), (game.Black, game.ChessableColor));
        Assert.StartsWith("1. e4", game.White);
        Assert.Contains("[Event \"Mein Repertoire\"]", result.OwnPgn);
    }

    private const string Noted = "[Event \"a\"]\n[Black \"Meins\"]\n[ChessableColor \"white\"]\n\n1. e4 $1 {Raum} e5 2. Nf3 $16 {Zentrum} *";

    private static string Text(string? pgn) => OwnLineNotes.Split(PgnMoveTree.EventHeaderSplit.Split(pgn!)[^1]).MoveText;

    [Theory]
    [InlineData("e4 e5 Nf3 Nc6", "1. e4 $1 {Raum} e5 2. Nf3 $16 {Zentrum} Nc6 *")]   // verlängert
    [InlineData("e4 e5 Bc4", "1. e4 $1 {Raum} e5 2. Bc4 *")]                          // verzweigt
    [InlineData("d4", "1. d4 *")]
    public void Merge_TakesOverTheNotesOfTheSharedMoves(string moves, string expected)
    {
        var result = Merge(moves, Noted);

        Assert.Equal(expected, Text(result.OwnPgn));
        Assert.Equal(Key(moves), result.LineKey);
    }

    [Fact]
    public void Merge_OtherColour_TakesNoNotes() => Assert.Equal("1. e4 e5 2. Bc4 *", Text(Merge("e4 e5 Bc4", Noted, color: 'b').OwnPgn));

    [Fact]
    public void Merge_NewNotes_ReachEveryOwnLineWithTheMove_EvenWhenNothingIsAdded()
    {
        var notes = new Dictionary<int, MoveNote> { [0] = new("?!", null, null) };
        OwnLinesMerger.Result With(string moves) =>
            OwnLinesMerger.Merge(new OwnLinesMerger.Request("R", 'w', moves.Split(' '), null, Notes: notes), [], Noted, NoColors);

        var added = With("e4 e5 Bc4");
        var unchanged = With("e4 e5");

        Assert.Contains("1. e4 $6 e5 2. Nf3 $16 {Zentrum} *", added.OwnPgn);
        Assert.Contains("1. e4 $6 e5 2. Bc4 *", added.OwnPgn);
        Assert.Equal(("unchanged", "1. e4 $6 e5 2. Nf3 $16 {Zentrum} *"), (unchanged.Outcome, Text(unchanged.OwnPgn)));
        Assert.StartsWith("[Event \"a\"]\n[Black \"Meins\"]", unchanged.OwnPgn);
    }

    [Fact]
    public void Remove_TheShortenedLineKeepsItsNotes() =>
        Assert.Equal("1. e4 $1 {Raum} e5 *", Text(Remove("e4 e5 Nf3", Noted).OwnPgn));

    [Theory]
    [InlineData("!", "±", "⩲ ist zu wenig")]
    [InlineData("??", "−+", null)]
    [InlineData(null, "∞", "{x}")]
    public void Notes_AreReadByTheCommentReader(string? sign, string? evaluation, string? comment)
    {
        var note = new MoveNote(sign, evaluation, OwnLineNotes.Clean(comment));
        var pgn = OwnLinesMerger.Merge(new OwnLinesMerger.Request("R", 'w', ["e4", "e5"], null, Notes: new Dictionary<int, MoveNote> { [0] = note }), [], null, NoColors).OwnPgn!;

        var mark = Assert.Single(PositionCommentReader.Marks(pgn));

        Assert.Equal(("e2e4", sign, evaluation), (mark.Uci, mark.Sign, mark.Evaluation));
        Assert.Equal(note, OwnLineNotes.Read(OwnLineNotes.Split(pgn).MoveText).Notes[0]);
        Assert.True(OwnLineNotes.IsOwnForm(pgn));
    }

    [Theory]
    [InlineData("1. e4 e5 2. Nf3")]
    [InlineData("1.e4! (1. d4 d5) e5 {Kommentar} 2.Nf3")]
    public void Merge_StartOfACourseMainline_IsUnchanged(string course)
    {
        var result = Merge("e4 e5 Nf3", course: Course(course));

        Assert.Equal("unchanged", result.Outcome);
        Assert.Null(result.OwnPgn);
    }

    [Fact]
    public void Merge_Unchanged_ReturnsTheKeyOfTheContainingLine() =>
        Assert.Equal(Key("e4 e5 Nf3"), Merge("e4", course: Course("1. e4 e5 2. Nf3")).LineKey);

    [Theory]
    [InlineData("1. e4 c5 (1... e5 2. Nf3) 2. Nf3")]   // nur in einer Variante
    [InlineData("1. Nf3 e5 2. e4")]                    // Zugumstellung
    public void Merge_OtherMoveSequence_IsItsOwnLine(string course) =>
        Assert.Equal("added", Merge("e4 e5 Nf3", course: Course(course, headers: "[ChessableColor \"white\"]")).Outcome);

    [Fact]
    public void Merge_InfoLineOrOtherStartPosition_DoesNotContain()
    {
        Assert.Equal("added", Merge("e4", course: Course("{[%info]} 1. e4 e5")).Outcome);
        Assert.Equal("added", Merge("e4", course: Course("1. e4 e5",
            headers: "[FEN \"4k3/8/8/8/8/8/4P3/4K3 w - - 0 1\"]")).Outcome);
    }

    [Fact]
    public void Merge_LineOfTheOtherColour_DoesNotContain() =>
        Assert.Equal("added", Merge("e4 e5", course: Course("1. e4 e5 2. Nf3"), color: 'b').Outcome);

    [Fact]
    public void Merge_LongerThanACourseLine_AddsAndRetiresNothing()
    {
        var result = Merge("e4 e5 Nf3", course: Course("1. e4 e5"));

        Assert.Equal("added", result.Outcome);
        Assert.Empty(result.RetiredKeys);
    }

    [Fact]
    public void Merge_Extending_ReplacesEveryOwnPrefix_LongestKeyFirst()
    {
        var own = string.Join("\n\n",
            "[Event \"a\"]\n[Black \"Eigene Züge\"]\n[ChessableColor \"white\"]\n\n1. e4 *",
            "[Event \"b\"]\n[Black \"Meins\"]\n[ChessableColor \"white\"]\n\n1. e4 e5 *",
            "[Event \"c\"]\n[Black \"Eigene Züge\"]\n[ChessableColor \"white\"]\n\n1. d4 d5 *");

        var result = Merge("e4 e5 Nf3", own);

        Assert.Equal(("extended", Key("e4 e5 Nf3")), (result.Outcome, result.LineKey));
        Assert.Equal(new[] { Key("e4 e5"), Key("e4") }, result.RetiredKeys);
        var games = Games(result);
        Assert.Equal(2, games.Count);
        Assert.Equal(new[] { "d4", "d5" }, MovesOf(games[0]));
        Assert.Equal(new[] { "e4", "e5", "Nf3" }, MovesOf(games[1]));
        Assert.Equal("Meins", games[1].Black);   // bleibt im Kapitel der ersetzten Linie
    }

    [Fact]
    public void Merge_Extending_KeepsTheKeyACourseLineStillCarries()
    {
        var own = Merge("e4 e5").OwnPgn;

        var result = Merge("e4 e5 Nf3", own, course: Course("1. e4 e5"));

        Assert.Equal("extended", result.Outcome);
        Assert.Empty(result.RetiredKeys);
    }

    [Fact]
    public void Merge_Branch_KeepsBothOwnLines()
    {
        var own = Merge("e4 e5").OwnPgn;

        var result = Merge("e4 c5", own);

        Assert.Equal("added", result.Outcome);
        Assert.Equal(2, Games(result).Count);
    }

    [Fact]
    public void Merge_BothColours_GetSeparateChapters_AndExtendingLeavesTheOtherColour()
    {
        var white = Merge("e4 e5").OwnPgn;
        var black = Merge("e4 c5", white, color: 'b').OwnPgn;

        var result = Merge("e4 e5 Nf3", black);
        var games = Games(result);

        Assert.Equal("extended", result.Outcome);
        Assert.Equal(new (string?, char?)[] { ("Eigene Züge (Schwarz)", 'b'), ("Eigene Züge", 'w') },
            games.Select(g => (g.Black, g.ChessableColor)));
    }

    [Fact]
    public void Merge_ChapterOfTheOtherColour_GetsAChapterWithColourSuffix()
    {
        var course = Course("1. e4 e5 2. Nf3");

        Assert.Equal("Italienisch (Schwarz)", Games(Merge("e4 c5", course: course, color: 'b', chapter: "Italienisch"))[0].Black);
        Assert.Equal("Italienisch", Games(Merge("d4 d5 c4", course: course, chapter: "Italienisch"))[0].Black);
        Assert.Equal("Italienisch (Weiß)", Games(Merge("d4 d5 c4", course: course, chapter: "Italienisch",
            colors: new() { ["Italienisch"] = 'b' }))[0].Black);
    }

    [Fact]
    public void Merge_ChapterText_CannotBreakTheHeaders()
    {
        var game = Assert.Single(Games(Merge("e4", chapter: " \"A\"\n[Event [%info] {x} ")));

        Assert.Equal("'A' (Event (%info) (x)", game.Black);
    }

    /// <summary>Wie im Gesamtbaum gilt die Farbe des Kapitels. Sonst hieße es „schon enthalten“, ohne dass der Zug je erschiene.</summary>
    [Fact]
    public void Merge_OwnLineInAChapterRecolouredByTheUser_DoesNotContain()
    {
        var own = Merge("e4 e5").OwnPgn;
        var colors = new Dictionary<string, char> { ["Eigene Züge"] = 'b', ["Eigene Züge (Weiß)"] = 'b' };

        var result = Merge("e4 e5", own, colors: colors);

        Assert.Equal("added", result.Outcome);
        Assert.Equal("Eigene Züge (Weiß) (Weiß)", Games(result)[1].Black);
        Assert.Equal("unchanged", Merge("e4 e5", result.OwnPgn, colors: colors).Outcome);
    }

    private static OwnLinesMerger.Removal Remove(string moves, string? own, string? course = null, bool isCourse = false,
        Dictionary<string, char>? colors = null) =>
        OwnLinesMerger.Remove(new OwnLinesMerger.Request("Mein Repertoire", 'w', moves.Split(' '), null, isCourse),
            course == null ? [] : [course], own, colors ?? NoColors);

    /// <summary>Im Kurs zählen nur eigene Linien als eigene: deckte die Kurslinie den Rest, verlören die Züge davor ihren Status.</summary>
    [Theory]
    [InlineData(true, 1)]
    [InlineData(false, 0)]
    public void Remove_RestCoveredByAnUploadedLine_StaysOnlyInACourse(bool isCourse, int kept)
    {
        var own = OwnLinesMerger.Merge(new OwnLinesMerger.Request("Kurs", 'w', ["e4", "e5", "Nf3"], null, Course: true),
            [], null, NoColors).OwnPgn;

        var removal = Remove("e4 e5 Nf3", own, Course("1. e4 e5 2. Bc4"), isCourse);

        Assert.Equal(1, removal.RemovedLines);
        var games = PgnMoveTree.ParseSections(removal.OwnPgn);
        Assert.Equal(kept, games.Count);
        if (kept > 0) Assert.Equal(new[] { "e4", "e5" }, MovesOf(games[0]));
    }

    [Fact]
    public void Remove_InACourse_RestCoveredByAnotherOwnLine_Goes()
    {
        var own = Merge("e4 e5 Bc4", Merge("e4 e5 Nf3").OwnPgn).OwnPgn;

        var games = PgnMoveTree.ParseSections(Remove("e4 e5 Nf3", own, isCourse: true).OwnPgn);

        Assert.Equal(new[] { "e4", "e5", "Bc4" }, MovesOf(Assert.Single(games)));
    }

    /// <summary>Eine Linie in einem umgefärbten Kapitel steht nicht im Baum der Farbe, sie deckt den Rest also nicht.</summary>
    [Fact]
    public void Remove_RestCoveredOnlyInARecolouredChapter_Stays()
    {
        var own = Merge("e4 e5 Nf3", Merge("e4 e5 Bc4", chapter: "Umgefärbt").OwnPgn).OwnPgn;

        var games = PgnMoveTree.ParseSections(Remove("e4 e5 Nf3", own, colors: new() { ["Umgefärbt"] = 'b' }).OwnPgn);

        Assert.Equal(new[] { 3, 2 }, games.Select(g => g.Moves.Count));
    }

    [Fact]
    public void Remove_Rest_GoesIntoAChapterOfTheColour()
    {
        var own = Merge("e4 e5 Nf3 Nf6", Merge("e4 e5 Nf3 Nc6", chapter: "Umgefärbt").OwnPgn).OwnPgn;

        var games = PgnMoveTree.ParseSections(Remove("e4 e5 Nf3", own, colors: new() { ["Umgefärbt"] = 'b' }).OwnPgn);

        Assert.Equal("Eigene Züge", Assert.Single(games).Black);
    }

    /// <summary>Die Notiz an einem Kurszug hat dieselben Züge wie der Rest, ist aber keine Linie: der Lernstand geht trotzdem auf ihn über.</summary>
    [Fact]
    public void Remove_NoteGameWithTheMovesOfTheRest_DoesNotCarryItsKey()
    {
        var request = new OwnLinesMerger.Request("Kurs", 'w', ["e4", "e5"], null, Course: true);
        string[] course = [Course("1. e4 e5 2. Bc4")];
        var own = OwnLinesMerger.Merge(request with { Moves = ["e4", "e5", "Nf3"] }, course, null, NoColors).OwnPgn;
        own = OwnLinesMerger.Note(request, course, own, NoColors, new MoveNote("!", null, null), course: true)!.Value.OwnPgn;
        Assert.Contains(OwnLineNotes.NoteTag, own);

        Assert.Equal(Key("e4 e5"), Remove("e4 e5 Nf3", own, course[0], isCourse: true).RestKey);
    }
}
