using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Engines;
using RookHub.Api.Services.Games;

namespace RookHub.Api.Tests.Games;

/// <summary>PGN-Upload: die Partie behält ihre Hauptvariante, alles andere wird ihre Analyse.</summary>
public class SavedGameImportAnalysisTests : IDisposable
{
    private const string Start = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
    private const string Annotated = """
        [Event "Klub"]
        [White "Anna"]
        [Black "Berta"]
        [Result "1-0"]

        {Vorwort} 1. e4! {[%clk 1:30:00] gut
        so [%cal Ge2e4]} e5 $6 $14 ({statt dessen} 1... c5 {scharf} 2. Nf3 (2. c3$5 $132 {ruhig}) 2... d6)
        2. Nf3 Nc6 (2... Kd6 3. d4) 3. Bb5 1-0
        """;

    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
    private readonly LineStudyService _studies;
    private readonly SavedGameService _games;

    public SavedGameImportAnalysisTests()
    {
        _studies = TestServices.LineStudies(_db);
        _games = TestServices.SavedGames(_db);
        _db.AppUsers.Add(new AppUser { Id = 997301, Username = "u", PasswordHash = "x" });
        _db.SaveChanges();
    }

    public void Dispose() => _db.Dispose();

    /// <summary>Unter dieser Kennung sucht das Analysebrett die Partie.</summary>
    private async Task<string> KeyOfSavedGameAsync()
    {
        var pgn = (await _db.SavedGames.SingleAsync()).Pgn;
        return LineStudyKey.Of(Start, PgnParser.TryExtractUciMainline(Start, PgnParser.SplitGames(pgn).Single().MoveText)!);
    }

    [Fact]
    public async Task Import_KeepsVariationsSymbolsAndComments_InTheAnalysisOfTheGame()
    {
        var result = await _games.ImportPgnAsync(997301, Annotated);

        Assert.Equal((1, 0), (result.Imported, result.AnalysesNotSaved));
        Assert.DoesNotContain("c5", (await _db.SavedGames.SingleAsync()).Pgn);
        var study = (await _studies.GetAsync(997301, await KeyOfSavedGameAsync()))!;
        Assert.Equal("Anna – Berta", study.Title);
        Assert.Equal("Vorwort", study.Tree.C);
        Assert.Equal([
            "-1 e2e4 !  gut so [%cal Ge2e4]",
            "0 e7e5 ?! ⩲ ",
            "1 g1f3   ",
            "2 b8c6   ",
            "3 f1b5   ",
            "0 c7c5   statt dessen scharf",
            "5 g1f3   ",
            "6 d7d6   ",
            "5 c2c3 !? ⇆ ruhig",
        ], study.Tree.N!.Select(n => $"{n.P} {n.U} {n.G} {n.V} {n.C}"));
    }

    [Fact]
    public async Task Import_LeavesTheEngineAlone_UntilTheGameIsOpened()
    {
        await _games.ImportPgnAsync(997301, Annotated);
        Assert.Equal(0, await _db.LineStudyPositions.CountAsync());

        var opened = (await _studies.GetAsync(997301, await KeyOfSavedGameAsync()))!;

        Assert.Equal(10, opened.Total);
        Assert.Equal(10, await _db.LineStudyPositions.CountAsync());
        await _studies.GetAsync(997301, await KeyOfSavedGameAsync());
        Assert.Equal(10, await _db.LineStudyPositions.CountAsync());
    }

    [Fact]
    public async Task ImportAgain_AddsToTheAnalysis_AndKeepsWhatWasThere()
    {
        await _games.ImportPgnAsync(997301, Annotated.Replace("(2... Kd6 3. d4)", ""));
        var key = await KeyOfSavedGameAsync();
        var mine = (await _studies.GetAsync(997301, key))!;
        mine.Tree.N![2].C = "mein Kommentar";
        await _studies.SaveAsync(997301, new() { GameKey = key, StartFen = Start, Tree = mine.Tree });

        var result = await _games.ImportPgnAsync(997301, Annotated.Replace("(2... Kd6 3. d4)", "(2... d6)"));

        Assert.Equal((0, 1), (result.Imported, result.Duplicates));
        var study = (await _studies.GetAsync(997301, key))!;
        Assert.Equal(10, study.Tree.N!.Count);
        Assert.Equal("mein Kommentar", study.Tree.N[2].C);
        Assert.Equal("gut so [%cal Ge2e4]", study.Tree.N[0].C);
    }

    [Fact]
    public async Task Import_PlainGameWithClocks_StoresNoAnalysis()
    {
        await _games.ImportPgnAsync(997301, "[White \"A\"]\n\n1. e4 {[%clk 0:03:00] [%eval 0.2]} e5 {[%clk 0:03:00]} 2. Nf3 $146 *");
        Assert.Equal(1, await _db.SavedGames.CountAsync());
        Assert.Equal(0, await _db.LineStudies.CountAsync());
    }

    [Fact]
    public async Task Import_AnalysisTooLarge_StillSavesTheGame_AndSaysSo()
    {
        var many = "(1... e6 " + string.Join(' ', Enumerable.Repeat("Nf3 Nf6 Ng1 Ng8", 200)) + ")";

        var result = await _games.ImportPgnAsync(997301, $"[White \"A\"]\n\n1. e4 e5 {many} 2. Nf3 *");

        Assert.Equal((1, 1), (result.Imported, result.AnalysesNotSaved));
        Assert.Equal(0, await _db.LineStudies.CountAsync());
        Assert.False(_db.ChangeTracker.HasChanges());
    }

    [Fact]
    public async Task OwnAnalysis_IsMarkedForTheOwner_AndStaysOutOfTheSharedGame()
    {
        await _games.ImportPgnAsync(997301, Annotated);
        await _games.ImportPgnAsync(997301, "[White \"C\"]\n\n1. d4 d5 2. c4 e6 3. Nc3 *");
        // Nur geöffnet, nichts Eigenes: kein Zeichen.
        await _studies.SaveAsync(997301, new()
        {
            GameKey = LineStudyKey.Of(Start, ["d2d4", "d7d5", "c2c4", "e7e6", "b1c3"]), StartFen = Start,
            Tree = new() { N = [.. new[] { "d2d4", "d7d5", "c2c4", "e7e6", "b1c3" }.Select((u, i) => new DTOs.Engines.AnalysisTreeNodeDto { P = i - 1, U = u })] },
        });

        var list = await _games.ListAsync(997301);

        Assert.Equal(["Anna"], list.Where(g => g.HasAnalysisTree).Select(g => g.White));
        var annotated = list.Single(g => g.HasAnalysisTree);
        Assert.True((await _games.GetAsync(997301, annotated.Id))!.HasAnalysisTree);
        Assert.False((await _games.GetAsync(997301, list.Single(g => !g.HasAnalysisTree).Id))!.HasAnalysisTree);
        var shared = (await _games.GetSharedAsync(annotated.ShareToken, 997301))!;
        Assert.DoesNotContain("c5", shared.Pgn);
        Assert.Null(typeof(DTOs.Games.SharedGameDto).GetProperty(nameof(DTOs.Games.SavedGameDto.HasAnalysisTree)));
    }

    /// <summary>Was „PGN mit Analyse“ schreibt (dieselbe Datei in <c>analysis-game-pgn.spec.ts</c>), liest der Upload wieder.</summary>
    [Fact]
    public void Read_ExportedAnalysis_GivesTheSameTree()
    {
        const string exported = "{Vorwort} 1. e4 $1 {gut} (1. d4 $5 {Plan} 1... d5) 1... e5 $14 2. Nf3 *";
        var tree = AnalysisTreePgn.Read(Start, exported)!;
        Assert.Equal("Vorwort", tree.C);
        Assert.Equal(["-1 e2e4 !  gut", "0 e7e5  ⩲ ", "1 g1f3   ", "-1 d2d4 !?  Plan", "3 d7d5   "],
            tree.N!.Select(n => $"{n.P} {n.U} {n.G} {n.V} {n.C}"));
    }

    [Fact]
    public void ParseAnnotated_DeepNesting_NeedsNoStack()
    {
        var (_, moves) = PgnMoveTree.ParseAnnotated("1. e4 " + string.Concat(Enumerable.Repeat("(1. d4 ", 100_000)));
        Assert.Equal(100_001, moves.Count);
        Assert.All(moves, m => Assert.Equal(-1, m.Parent));
    }

    /// <summary>Dieselben Nummern wie <c>pgn-nags.ts</c>.</summary>
    [Fact]
    public void Nags_CoverEverySymbolOfTheBoard()
    {
        Assert.Equal(AnalysisHistoryService.Glyphs.Order(), AnalysisTreePgn.GlyphOfNag.Values.Distinct().Order());
        Assert.Equal(AnalysisHistoryService.Evaluations.Order(), AnalysisTreePgn.EvaluationOfNag.Values.Distinct().Order());
        Assert.Equal("=10 ∞13 ⩲14 ⩱15 ±16 ∓17 +−18 −+19 ⨀22 ↑36 →40 ⯹44 ⇆132",
            string.Join(' ', AnalysisTreePgn.EvaluationOfNag.GroupBy(e => e.Value).Select(g => $"{g.Key}{g.Min(e => e.Key)}").OrderBy(s => int.Parse(string.Concat(s.Where(char.IsDigit))))));
    }
}
