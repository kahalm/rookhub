using Chess;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.Accounts.Erasure;
using RookHub.Api.Services.Chessable;
using RookHub.Api.Services.Repertoires;
using Xunit;

namespace RookHub.Api.Tests.Repertoires;

/// <summary>Lernstand der Linien auf Stellung und eigenen Zug übertragen (Issue #7).</summary>
public class RepertoirePositionTakeoverTests : IDisposable
{
    private static readonly DateTime Now = new(2026, 12, 20, 12, 0, 0, DateTimeKind.Utc);
    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
    private readonly RepertoirePositionTakeover _takeover;

    public RepertoirePositionTakeoverTests() => _takeover = new RepertoirePositionTakeover(_db);

    public void Dispose() => _db.Dispose();

    private async Task<int> UserAsync(string name = "u")
    {
        var user = new AppUser { Username = name, PasswordHash = "x" };
        _db.AppUsers.Add(user);
        await _db.SaveChangesAsync();
        return user.Id;
    }

    private static string Line(string moves, string color = "white", string chapter = "K", string name = "L", string extra = "") =>
        $"[Event \"R\"]\n[White \"{name}\"]\n[Black \"{chapter}\"]\n[ChessableColor \"{color}\"]\n{extra}\n{moves} *\n\n";

    private async Task<int> RepertoireAsync(int user, params string[] lines)
    {
        var rep = new Repertoire { UserId = user, Name = "R" };
        rep.Files.Add(new RepertoireFile { FileName = "r.pgn", PgnContent = string.Concat(lines) });
        _db.Repertoires.Add(rep);
        await _db.SaveChangesAsync();
        return rep.Id;
    }

    private async Task PgnAsync(int rep, params string[] lines)
    {
        (await _db.RepertoireFiles.SingleAsync(f => f.RepertoireId == rep)).PgnContent = string.Concat(lines);
        await _db.SaveChangesAsync();
    }

    private static string Key(string moves) => ChessableTrainedLineService.LineKeyFromSans(moves.Split(' '));

    /// <summary>Stand der Linie mit diesen Zügen, zuletzt trainiert vor so vielen Tagen.</summary>
    private async Task CardAsync(int user, int rep, string moves, int level, double daysAgo = 1, int lapses = 0)
    {
        var key = Key(moves);
        var card = await _db.RepertoireCardStates.FirstOrDefaultAsync(c => c.UserId == user && c.RepertoireId == rep && c.CardKey == key);
        if (card == null) _db.RepertoireCardStates.Add(card = new RepertoireCardState { UserId = user, RepertoireId = rep, CardKey = key, InPool = true });
        (card.Level, card.Lapses, card.LastReviewedAt, card.DueAt) = (level, lapses, Now.AddDays(-daysAgo), Now.AddDays(level));
        await _db.SaveChangesAsync();
    }

    private Task<int> RunAsync(int user, int rep) => _takeover.RunAsync(user, rep, Now, CancellationToken.None);

    private static long After(string moves)
    {
        var board = new ChessBoard();
        foreach (var san in moves.Split(' ', StringSplitOptions.RemoveEmptyEntries)) board.Move(san);
        return RepertoirePositionIndexer.HashFen(board.ToFen());
    }

    private async Task<int?> LevelAsync(int user, string before, string uci)
    {
        var hash = After(before);
        return await _db.RepertoirePositionStates.Where(s => s.UserId == user && s.KeyHash == hash && s.Move == uci).Select(s => (int?)s.Level).FirstOrDefaultAsync();
    }

    [Fact]
    public async Task Run_TakesOnlyOwnMoves_SharedStemGetsTheBestLine()
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user, Line("1. e4 e5 2. Nf3 Nc6"), Line("1. e4 c5 2. Nc3"));
        await CardAsync(user, rep, "e4 e5 Nf3 Nc6", 7, daysAgo: 30);
        await CardAsync(user, rep, "e4 c5 Nc3", 1);

        Assert.Equal(3, await RunAsync(user, rep));

        Assert.Equal(7, await LevelAsync(user, "", "e2e4"));
        Assert.Equal(7, await LevelAsync(user, "e4 e5", "g1f3"));
        Assert.Equal(1, await LevelAsync(user, "e4 c5", "b1c3"));
        // Stufe, Fälligkeit und letztes Training kommen zusammen von derselben Linie.
        var stem = await _db.RepertoirePositionStates.SingleAsync(s => s.Move == "e2e4");
        Assert.Equal((Now.AddDays(7), Now.AddDays(-30)), (stem.DueAt, stem.LastReviewedAt));
    }

    [Fact]
    public async Task Run_TranspositionAcrossRepertoires_IsOneState_DifferentMovesAreTwo()
    {
        var user = await UserAsync();
        var first = await RepertoireAsync(user, Line("1. e4 e5 2. Nf3 Nc6 3. Bc4"));
        var second = await RepertoireAsync(user, Line("1. Nf3 Nc6 2. e4 e5 3. Bc4"), Line("1. Nf3 Nc6 2. e4 e5 3. Bb5"));
        await CardAsync(user, first, "e4 e5 Nf3 Nc6 Bc4", 2);
        await CardAsync(user, second, "Nf3 Nc6 e4 e5 Bc4", 5);
        await CardAsync(user, second, "Nf3 Nc6 e4 e5 Bb5", 1);

        await RunAsync(user, second);
        await RunAsync(user, first);

        Assert.Equal(5, await LevelAsync(user, "e4 e5 Nf3 Nc6", "f1c4"));
        Assert.Equal(1, await LevelAsync(user, "e4 e5 Nf3 Nc6", "f1b5"));
        Assert.Equal(2, await LevelAsync(user, "", "e2e4"));
    }

    [Fact]
    public async Task Run_SecondTime_ChangesNothing()
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user, Line("1. e4 e5 2. Nf3"));
        await CardAsync(user, rep, "e4 e5 Nf3", 4);
        async Task<string[]> Rows() => (await _db.RepertoirePositionStates.AsNoTracking().OrderBy(s => s.KeyHash).ToListAsync())
            .Select(s => $"{s.KeyHash} {s.Move} {s.Level} {s.DueAt:O} {s.LastReviewedAt:O} {s.FromCardKey}").ToArray();

        await RunAsync(user, rep);
        var once = await Rows();
        await RunAsync(user, rep);

        Assert.Equal(2, once.Length);
        Assert.Equal(once, await Rows());
    }

    [Fact]
    public async Task Run_FailedLine_PullsItsPositionsDown_ButNotThoseAnotherLineKnows()
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user, Line("1. e4 e5 2. Nf3"), Line("1. e4 c5 2. Nc3"));
        await CardAsync(user, rep, "e4 e5 Nf3", 7, daysAgo: 9);
        await CardAsync(user, rep, "e4 c5 Nc3", 4, daysAgo: 9);
        await RunAsync(user, rep);

        await CardAsync(user, rep, "e4 e5 Nf3", 1, lapses: 1);
        await RunAsync(user, rep);

        Assert.Equal(1, await LevelAsync(user, "e4 e5", "g1f3"));
        Assert.Equal(4, await LevelAsync(user, "", "e2e4"));
    }

    [Fact]
    public async Task Run_LineExtendedOrRepertoireDeleted_KeepsWhatWasLearned()
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user, Line("1. e4 e5 2. Nf3"));
        await CardAsync(user, rep, "e4 e5 Nf3", 7, daysAgo: 9);
        await RunAsync(user, rep);

        await PgnAsync(rep, Line("1. e4 e5 2. Nf3 Nc6 3. Bb5"));
        await CardAsync(user, rep, "e4 e5 Nf3 Nc6 Bb5", 1);
        await RunAsync(user, rep);

        Assert.Equal(7, await LevelAsync(user, "e4 e5", "g1f3"));
        Assert.Equal(1, await LevelAsync(user, "e4 e5 Nf3 Nc6", "f1b5"));

        _db.Repertoires.Remove(await _db.Repertoires.SingleAsync());
        await _db.SaveChangesAsync();
        Assert.Equal(7, await LevelAsync(user, "e4 e5", "g1f3"));
    }

    [Fact]
    public async Task Run_ColorOfTheTrainer_OwnChoiceFirst_InfoLinesAndUntrainedLinesStayOut()
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user, Line("1. e4 e5"), Line("1. d4 d5", chapter: "Info", name: "Info | Vorwort"), Line("1. c4 e5"));
        await CardAsync(user, rep, "e4 e5", 3);
        await CardAsync(user, rep, "d4 d5", 3);
        await CardAsync(user, rep, "c4 e5", 0);
        await new RepertoireTrainingService(_db).SetChapterColorsAsync(user, rep, new Dictionary<string, string> { ["K"] = "b" });

        Assert.Equal(1, await RunAsync(user, rep));

        Assert.Equal(3, await LevelAsync(user, "e4", "e7e5"));
    }

    [Fact]
    public async Task Run_PromotionCastlingOwnStartAndLongNotation_UseUci()
    {
        const string start = "[SetUp \"1\"]\n[FEN \"4k3/P7/8/8/8/8/8/4K2R w K - 0 1\"]\n";
        var user = await UserAsync();
        var rep = await RepertoireAsync(user, Line("1. a8Q+ Kd7 2. O-O", extra: start), Line("1. e4 e5 2. Ng1f3", chapter: "Lang"));
        await CardAsync(user, rep, "a8=Q Kd7 O-O", 2);
        await CardAsync(user, rep, "e4 e5 Nf3", 6);

        await RunAsync(user, rep);

        Assert.Equal(new[] { "a7a8q", "e1g1", "e2e4", "g1f3" }, (await _db.RepertoirePositionStates.Select(s => s.Move).ToListAsync()).Order());
    }

    [Fact]
    public async Task Pending_OnlyAfterAQuietHour_AndOnlyWithNewTraining()
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user, Line("1. e4 e5"));
        await CardAsync(user, rep, "e4 e5", 2, daysAgo: 0.01);
        Assert.Empty(await _takeover.PendingAsync(Now, CancellationToken.None));

        await CardAsync(user, rep, "e4 e5", 2, daysAgo: 1);
        Assert.Equal([(user, rep)], await _takeover.PendingAsync(Now, CancellationToken.None));

        await RunAsync(user, rep);
        Assert.Empty(await _takeover.PendingAsync(Now, CancellationToken.None));

        await CardAsync(user, rep, "e4 e5", 3, daysAgo: -1);
        Assert.Equal([(user, rep)], await _takeover.PendingAsync(Now.AddDays(2), CancellationToken.None));
    }

    [Fact]
    public async Task Reset_ForgetsThePositions_AndBringsBackWhatAnotherRepertoireKnows()
    {
        var (user, other) = (await UserAsync(), await UserAsync("o"));
        var first = await RepertoireAsync(user, Line("1. e4 e5 2. Nf3"), Line("1. d4 d5"));
        var second = await RepertoireAsync(user, Line("1. e4 c5"));
        await CardAsync(user, first, "e4 e5 Nf3", 8);
        await CardAsync(user, first, "d4 d5", 5);
        await CardAsync(user, second, "e4 c5", 3);
        await CardAsync(other, first, "d4 d5", 9);
        await RunAsync(user, first);
        await RunAsync(user, second);
        await RunAsync(other, first);
        var training = new RepertoireTrainingService(_db);

        await training.ResetLinesAsync(user, first, [Key("e4 e5 Nf3")]);
        Assert.Null(await LevelAsync(user, "", "e2e4"));
        Assert.Equal(5, await LevelAsync(user, "", "d2d4"));

        foreach (var (u, rep) in await _takeover.PendingAsync(Now, CancellationToken.None)) await RunAsync(u, rep);
        Assert.Equal(3, await LevelAsync(user, "", "e2e4"));
        Assert.Null(await LevelAsync(user, "e4 e5", "g1f3"));

        await training.ResetAsync(user, first);
        Assert.Null(await LevelAsync(user, "", "d2d4"));
        Assert.Equal(9, await LevelAsync(other, "", "d2d4"));
    }

    [Fact]
    public async Task AccountErasure_RemovesOnlyTheOwnPositions()
    {
        var (user, other) = (await UserAsync(), await UserAsync("o"));
        foreach (var u in new[] { user, other })
        {
            var rep = await RepertoireAsync(u, Line("1. e4 e5"));
            await CardAsync(u, rep, "e4 e5", 4);
            await RunAsync(u, rep);
        }

        await RepertoireDataEraser.LearningStateAsync(new UserErasureContext(_db, user, null!));
        await _db.SaveChangesAsync();

        Assert.Null(await LevelAsync(user, "", "e2e4"));
        Assert.Equal(4, await LevelAsync(other, "", "e2e4"));
    }

    [Fact]
    public async Task Worker_FailedOneWaitsLongerEachTime_TheOthersGoOn()
    {
        var poisoned = 0;
        await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString())
            .AddInterceptors(new RejectAddedInterceptor(e => e is RepertoirePositionState s && s.FromRepertoireId == poisoned)).Options);
        var user = new AppUser { Username = "u", PasswordHash = "x" };
        Repertoire Rep(string name, string moves) => new() { User = user, Name = name, Files = { new RepertoireFile { FileName = "r.pgn", PgnContent = Line(moves) } } };
        Repertoire bad = Rep("Kaputt", "1. e4 e5"), good = Rep("Gut", "1. d4 d5");
        db.Repertoires.AddRange(bad, good);
        await db.SaveChangesAsync();
        // Das kaputte ruht am längsten und ist deshalb zuerst dran.
        foreach (var (rep, moves, days) in new[] { (bad, "e4 e5", 2), (good, "d4 d5", 1) })
            db.RepertoireCardStates.Add(new RepertoireCardState { UserId = user.Id, RepertoireId = rep.Id, CardKey = Key(moves), InPool = true, Level = 2, LastReviewedAt = Now.AddDays(-days), DueAt = Now });
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        poisoned = bad.Id;
        var logger = new TestLogger<RepertoirePositionTakeoverWorker>();
        var retries = new RepertoirePositionTakeoverRetries();
        Task<int> Step(TimeSpan after) => RepertoirePositionTakeoverWorker.RunOnceAsync(
            new RepertoirePositionTakeover(db), retries, logger, TimeSpan.FromMinutes(1), Now + after, CancellationToken.None);
        int Errors() => logger.Levels.Count(l => l >= Microsoft.Extensions.Logging.LogLevel.Warning);
        var first = RepertoirePositionTakeoverRetries.RetryAfter;

        Assert.Equal(1, await Step(TimeSpan.Zero));
        Assert.Equal(good.Id, (await db.RepertoirePositionStates.AsNoTracking().SingleAsync()).FromRepertoireId);
        Assert.Equal(1, Errors());

        await Step(first / 2);
        Assert.Equal(1, Errors());   // ruht: kein Versuch, keine Zeile
        await Step(first);
        Assert.Equal(2, Errors());
        await Step(first * 2);
        Assert.Equal(2, Errors());   // die zweite Pause ist doppelt so lang

        poisoned = 0;
        Assert.Equal(1, await Step(first * 3));
        Assert.Equal(2, await db.RepertoirePositionStates.CountAsync());
    }

    [Fact]
    public void Retries_WaitAtMostADay_AndStartOverAfterSuccess()
    {
        var retries = new RepertoirePositionTakeoverRetries();
        for (var i = 0; i < 20; i++) retries.Postpone((1, 2), Now);
        Assert.Equal(RepertoirePositionTakeoverRetries.MaxRetryAfter, retries.Postpone((1, 2), Now));
        Assert.False(retries.IsPostponed((1, 3), Now));
        retries.Done((1, 2));
        Assert.False(retries.IsPostponed((1, 2), Now));
        Assert.Equal(RepertoirePositionTakeoverRetries.RetryAfter, retries.Postpone((1, 2), Now));
    }
}
