using Chess;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Chessable;
using RookHub.Api.Services.Repertoires;
using Xunit;

namespace RookHub.Api.Tests.Repertoires;

/// <summary>Bewerten und Planen je Stellung und eigenem Zug (Issue #7).</summary>
public class RepertoirePositionTrainingTests : IDisposable
{
    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
    private readonly RepertoireTrainingService _training;
    private readonly int _user;

    public RepertoirePositionTrainingTests()
    {
        _training = new RepertoireTrainingService(_db);
        var user = new AppUser { Username = "u", PasswordHash = "x" };
        _db.AppUsers.Add(user);
        _db.SaveChanges();
        _user = user.Id;
    }

    public void Dispose() => _db.Dispose();

    private static string Key(string moves) => ChessableTrainedLineService.LineKeyFromSans(moves.Split(' '));

    private async Task<int> RepertoireAsync(string name, string color, params string[] lines)
    {
        var rep = new Repertoire { UserId = _user, Name = name };
        rep.Files.Add(new RepertoireFile { FileName = "r.pgn", PgnContent = string.Concat(lines.Select(l =>
            $"[Event \"R\"]\n[White \"L\"]\n[Black \"K\"]\n[ChessableColor \"{color}\"]\n\n{l} *\n\n")) });
        _db.Repertoires.Add(rep);
        await _db.SaveChangesAsync();
        await new RepertoirePositionIndexer(_db).IndexAsync(rep.Id, CancellationToken.None);
        return rep.Id;
    }

    /// <summary>Die Linie geübt; <paramref name="results"/> je eigenem Zug, der Rest wurde nicht abgefragt.</summary>
    private async Task ReviewAsync(int rep, string moves, bool white, int level, params string[] results)
    {
        var board = new ChessBoard();
        var positions = new List<PositionReviewDto>();
        foreach (var san in moves.Split(' '))
        {
            var before = board.ToFen();
            board.Move(san);
            if (before.Contains(" w ") != white) continue;
            positions.Add(new PositionReviewDto
            {
                Fen = RepertoireReach.Key(before), After = RepertoireReach.Key(board.ToFen()), Move = PgnParser.ToUci(board.ExecutedMoves[^1]),
                Result = results.ElementAtOrDefault(positions.Count) ?? "keep", Level = level, DueAt = DateTime.UtcNow.AddDays(9),
            });
        }
        await _training.ReviewLineAsync(_user, rep, new LineReviewRequest { LineKey = Key(moves), Correct = !results.Contains("wrong"), Positions = positions });
    }

    private async Task<Dictionary<string, int>> LevelsAsync() => await _db.RepertoirePositionStates.AsNoTracking().ToDictionaryAsync(s => s.Move, s => s.Level);

    private async Task AllDueAsync(params string[] moves)
    {
        foreach (var s in await _db.RepertoirePositionStates.Where(s => moves.Contains(s.Move)).ToListAsync()) s.DueAt = DateTime.UtcNow.AddHours(-1);
        await _db.SaveChangesAsync();
    }

    private async Task<Dictionary<int, int>> DueAsync() => await new RepertoirePositionTraining(_db).DueLinesAsync(_user, DateTime.UtcNow);

    [Fact]
    public async Task Review_WrongMove_OnlyThatPositionFallsBack_TheRestKeepsWhatTheLineHad()
    {
        var rep = await RepertoireAsync("R", "white", "1. e4 e5 2. Nf3 Nc6 3. Bb5");

        await ReviewAsync(rep, "e4 e5 Nf3 Nc6 Bb5", true, 5, "keep", "wrong", "correct");

        Assert.Equal(new() { ["e2e4"] = 5, ["g1f3"] = 1, ["f1b5"] = 6 }, await LevelsAsync());
        var line = Assert.Single((await _training.GetLineStatesAsync(_user, rep))!);
        Assert.Equal((1, 1), (line.Level, line.PositionLevel));   // die Linie selbst zählt weiter wie bisher
        Assert.InRange(line.PositionDueAt!.Value, DateTime.UtcNow.AddHours(3), DateTime.UtcNow.AddHours(5));
    }

    [Fact]
    public async Task Review_CorrectButNotDue_StaysWhereItIs()
    {
        var rep = await RepertoireAsync("R", "white", "1. e4 e5 2. Nf3");
        await ReviewAsync(rep, "e4 e5 Nf3", true, 0, "correct", "correct");
        await AllDueAsync("g1f3");

        await ReviewAsync(rep, "e4 e5 Nf3", true, 0, "correct", "correct");

        Assert.Equal(new() { ["e2e4"] = 1, ["g1f3"] = 2 }, await LevelsAsync());
    }

    [Fact]
    public async Task Review_Hinted_HoldsTheLevel()
    {
        var rep = await RepertoireAsync("R", "white", "1. e4 e5 2. Nf3");
        await ReviewAsync(rep, "e4 e5 Nf3", true, 4, "hinted", "correct");
        Assert.Equal(new() { ["e2e4"] = 4, ["g1f3"] = 5 }, await LevelsAsync());
    }

    [Fact]
    public async Task Takeover_LeavesReviewedPositionsAlone()
    {
        var rep = await RepertoireAsync("R", "white", "1. e4 e5 2. Nf3", "1. e4 c5 2. Nc3");
        _db.RepertoireCardStates.Add(new RepertoireCardState { UserId = _user, RepertoireId = rep, CardKey = Key("e4 c5 Nc3"), InPool = true, Level = 8,
            LastReviewedAt = DateTime.UtcNow.AddDays(-3), DueAt = DateTime.UtcNow.AddDays(30) });
        await ReviewAsync(rep, "e4 e5 Nf3", true, 5, "wrong", "correct");

        await new RepertoirePositionTakeover(_db).RunAsync(_user, rep, DateTime.UtcNow, CancellationToken.None);

        Assert.Equal(new() { ["e2e4"] = 1, ["g1f3"] = 6, ["b1c3"] = 8 }, await LevelsAsync());
    }

    [Fact]
    public async Task DueLines_CountLinesWithADuePosition_AcrossRepertoires_NotTheOtherSideNorTheOtherMove()
    {
        var white = await RepertoireAsync("W", "white", "1. e4 e5 2. Nf3", "1. e4 c5 2. Nc3");
        var other = await RepertoireAsync("W2", "white", "1. e4 e5 2. Nc3", "1. d4 d5");
        var black = await RepertoireAsync("B", "black", "1. e4 e5 2. Nf3 Nc6");
        await ReviewAsync(white, "e4 e5 Nf3", true, 3);
        await ReviewAsync(white, "e4 c5 Nc3", true, 3);
        await ReviewAsync(other, "e4 e5 Nc3", true, 3);
        await ReviewAsync(other, "d4 d5", true, 3);
        await ReviewAsync(black, "e4 e5 Nf3 Nc6", false, 3);
        Assert.Empty(await DueAsync());

        await AllDueAsync("g1f3");
        Assert.Equal(new() { [white] = 1 }, await DueAsync());
        await AllDueAsync("e2e4");
        Assert.Equal(new() { [white] = 2, [other] = 1 }, await DueAsync());

        await _training.SetPausedAsync(_user, white, [Key("e4 c5 Nc3")], true);
        Assert.Equal(1, (await DueAsync())[white]);
    }

    [Fact]
    public async Task DueLines_OwnChapterColorDecides()
    {
        var rep = await RepertoireAsync("R", "white", "1. e4 e5 2. Nf3 Nc6");
        await _training.SetChapterColorsAsync(_user, rep, new Dictionary<string, string> { ["K"] = "b" });
        await ReviewAsync(rep, "e4 e5 Nf3 Nc6", false, 3);
        await AllDueAsync("e7e5");
        Assert.Equal(new() { [rep] = 1 }, await DueAsync());
        Assert.Equal(3, Assert.Single((await _training.GetLineStatesAsync(_user, rep))!).PositionLevel);
    }

    [Fact]
    public async Task Positions_OnlyThoseOfTheRepertoire_WithReadableKey()
    {
        var first = await RepertoireAsync("A", "white", "1. e4 e5 2. Nf3");
        var second = await RepertoireAsync("B", "white", "1. e4 c5", "1. d4 d5");
        await ReviewAsync(first, "e4 e5 Nf3", true, 3);
        await ReviewAsync(second, "d4 d5", true, 6);

        var states = (await _training.GetPositionStatesAsync(_user, second))!;

        Assert.Equal(["d2d4", "e2e4"], states.Select(s => s.Move).Order());
        Assert.All(states, s => Assert.Equal(RepertoireReach.StandardStartKey, s.Fen));
        Assert.Null(await _training.GetPositionStatesAsync(_user + 1, second));
    }

    [Fact]
    public async Task Elsewhere_FindsTheMoveInAnotherOwnRepertoireOfThatSide()
    {
        var first = await RepertoireAsync("A", "white", "1. e4 e5 2. Nf3", "1. e4 e5 2. Nc3");
        await RepertoireAsync("Wiener", "white", "1. e4 e5 2. Nc3");
        await RepertoireAsync("Schwarz", "black", "1. e4 e5 2. Bc4 Nf6");
        async Task<string?> At(string played)
        {
            var board = new ChessBoard();
            board.Move("e4"); board.Move("e5");
            var before = board.ToFen();
            board.Move(played);
            return (await _training.GetMoveElsewhereAsync(_user, first, before, board.ToFen()))!.Name;
        }

        Assert.Equal("Wiener", await At("Nc3"));
        Assert.Null(await At("Nf3"));   // nur im geübten Repertoire
        Assert.Null(await At("Bc4"));   // dort zieht der Gegner so
    }

    [Fact]
    public async Task MakeDueAndReset_ReachThePositionsOfTheLine()
    {
        var rep = await RepertoireAsync("R", "white", "1. e4 e5 2. Nf3", "1. d4 d5 2. c4");
        await ReviewAsync(rep, "e4 e5 Nf3", true, 3);
        await ReviewAsync(rep, "d4 d5 c4", true, 3);

        await _training.MakeDueAsync(_user, rep, [Key("e4 e5 Nf3")]);
        Assert.Equal(["e2e4", "g1f3"], await _db.RepertoirePositionStates.Where(s => s.DueAt <= DateTime.UtcNow).Select(s => s.Move).OrderBy(m => m).ToListAsync());

        await _training.ResetLinesAsync(_user, rep, [Key("e4 e5 Nf3")]);
        Assert.Equal(["c2c4", "d2d4"], (await LevelsAsync()).Keys.Order());
        await _training.ResetAsync(_user, rep);
        Assert.Empty(await LevelsAsync());
    }

    [Fact]
    public async Task CountByPosition_KnownLineWithoutAState_JoinsThePool()
    {
        var rep = await RepertoireAsync("R", "white", "1. e4 e5 2. Nf3", "1. e4 e5 2. Nf3 Nc6");
        await ReviewAsync(rep, "e4 e5 Nf3", true, 3);

        Assert.Equal(1, await _training.CountByPositionAsync(_user, rep, [Key("e4 e5 Nf3 Nc6")]));

        var line = (await _training.GetLineStatesAsync(_user, rep))!.Single(l => l.LineKey == Key("e4 e5 Nf3 Nc6"));
        Assert.Equal((true, 3), (line.InPool, line.PositionLevel));
        Assert.Null(await _training.CountByPositionAsync(_user + 1, rep, ["x"]));
    }
}
