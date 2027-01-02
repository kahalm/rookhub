using Chess;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Repertoires;

namespace RookHub.Api.Tests.Repertoires;

/// <summary>„Partien zählen als Wiederholung“ (Issue #91): was in einer Partie gespielt wurde, ändert den Lernstand der Stellung.</summary>
public class RepertoireCountedGamesServiceTests : IDisposable
{
    private static readonly DateTime Start = new(2026, 12, 20, 9, 0, 0, DateTimeKind.Utc);
    private static readonly DateTime Played = new(2026, 12, 21, 18, 0, 0, DateTimeKind.Utc);
    private static readonly DateTime Now = new(2026, 12, 22, 8, 0, 0, DateTimeKind.Utc);
    private const string Italian = "1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5";
    private readonly AppDbContext _db;
    private readonly RepertoireCountedGamesService _svc;
    private readonly RoutingHttpMessageHandler _platforms = new();

    public RepertoireCountedGamesServiceTests()
    {
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        _svc = new RepertoireCountedGamesService(_db, new RepertoirePositionIndexer(_db), new OnlineGameFetcher(new HttpClient(_platforms),
            new MemoryCache(new MemoryCacheOptions()), new TestLogger<OnlineGameFetcher>())) { InlineBudget = TimeSpan.FromMinutes(2) };
    }

    public void Dispose() => _db.Dispose();

    // ─── Hilfen ─────────────────────────────────────────────────────────

    private async Task<int> CreateUserAsync(string name = "u")
    {
        var u = new AppUser { Username = name, Email = name + "@x.y", PasswordHash = "h" };
        _db.AppUsers.Add(u);
        await _db.SaveChangesAsync();
        _db.UserProfiles.Add(new UserProfile { UserId = u.Id });
        await _db.SaveChangesAsync();
        return u.Id;
    }

    private async Task<int> RepertoireAsync(int owner, string moves, string color = "white", string name = "R")
    {
        var pgn = $"[Event \"R\"]\n[White \"L\"]\n[Black \"K\"]\n[ChessableColor \"{color}\"]\n\n{moves} *\n\n";
        var rep = new Repertoire { UserId = owner, Name = name, Kind = RepertoireKind.Opening };
        _db.Repertoires.Add(rep);
        await _db.SaveChangesAsync();
        _db.RepertoireFiles.Add(new RepertoireFile { RepertoireId = rep.Id, FileName = "f.pgn", PgnContent = pgn, FileSize = pgn.Length });
        await _db.SaveChangesAsync();
        return rep.Id;
    }

    /// <summary>Repertoire mit einer gelernten Linie: jede eigene Stellung auf <paramref name="level"/>, fällig <paramref name="due"/>.</summary>
    private async Task<int> LearnedAsync(int user, string moves, DateTime? due = null, int level = 3, string color = "white", string name = "R")
    {
        var rep = await RepertoireAsync(user, moves, color, name);
        await new RepertoirePositionIndexer(_db).IndexAsync(rep, CancellationToken.None);
        var key = (await _db.RepertoireIndexLines.SingleAsync(l => l.RepertoireId == rep)).LineKey!;
        _db.RepertoireCardStates.Add(new RepertoireCardState { UserId = user, RepertoireId = rep, CardKey = key, InPool = true, Level = level });
        var board = new ChessBoard();
        foreach (var (san, i) in moves.Split(' ').Where(t => !t.EndsWith('.')).Select((s, i) => (s, i)))
        {
            var fen = board.ToFen();
            var uci = PgnParser.ToUci(board.Moves(generateSan: true).First(m => m.San == san));
            board.Move(san);
            if (i % 2 != (color == "white" ? 0 : 1)) continue;
            var hash = RepertoirePositionIndexer.HashFen(fen);
            if (await _db.RepertoirePositionStates.AnyAsync(s => s.UserId == user && s.KeyHash == hash && s.Move == uci)) continue;
            _db.RepertoirePositionStates.Add(new RepertoirePositionState
            {
                UserId = user, KeyHash = hash, Move = uci, Fen = RepertoireReach.Key(fen), AfterHash = RepertoirePositionIndexer.HashFen(board.ToFen()),
                Level = level, DueAt = due ?? Played.AddDays(-1), LastReviewedAt = Start.AddDays(-5), FromCardKey = key, FromRepertoireId = rep,
            });
        }
        await _db.SaveChangesAsync();
        return rep;
    }

    private async Task<int> GameAsync(int user, string moves, string side = "white", DateTime? playedAt = null, Action<SavedGame>? with = null)
    {
        var g = new SavedGame
        {
            UserId = user, Source = "pgn", White = "A", Black = "B", OwnerSide = side, TimeControl = "600",
            PlayedAt = playedAt ?? Played, Pgn = $"[Event \"x\"]\n\n{moves} *", ShareToken = Guid.NewGuid().ToString("N"),
        };
        with?.Invoke(g);
        _db.SavedGames.Add(g);
        await _db.SaveChangesAsync();
        return g.Id;
    }

    private Task<GameCountSettingsDto> EnableAsync(int user, DateTime? at = null, bool online = false, int[]? excluded = null, params string[] speeds) =>
        _svc.SaveSettingsAsync(user, new GameCountSettingsRequestDto
        {
            Enabled = true, Online = online, Excluded = excluded?.ToList(), Speeds = speeds.Length > 0 ? [.. speeds] : ["blitz", "rapid", "classical", "unknown"],
        }, at ?? Start, CancellationToken.None);

    private Task<GameCountRunDto> RunAsync(int user, DateTime? now = null, bool ask = false) => _svc.RunAsync(user, ask, now ?? Now, CancellationToken.None);

    private async Task<CountedGameDto> OnlyGameAsync(int user) => Assert.Single((await _svc.ListAsync(user, 0, CancellationToken.None)).Games);

    private async Task<RepertoirePositionState> StateAsync(int user, string move) =>
        await _db.RepertoirePositionStates.AsNoTracking().SingleAsync(s => s.UserId == user && s.Move == move);

    // ─── Wertung ────────────────────────────────────────────────────────

    [Fact]
    public async Task Run_RepertoireMoveAndDue_AdvancesFromTheTimeOfTheGame()
    {
        var user = await CreateUserAsync();
        await LearnedAsync(user, Italian);
        await EnableAsync(user);
        var id = await GameAsync(user, "1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. d3 d6");

        var run = await RunAsync(user);

        Assert.Equal((1, 0), (run.Games, run.Pending));
        var game = await OnlyGameAsync(user);
        Assert.Equal((id, 3, 0, true, "w"), (game.GameId!.Value, game.Right, game.Wrong, game.Counted, game.Color));
        Assert.Equal(new[] { "e4", "Nf3", "Bc4" }, game.Moves.Select(m => m.San));
        Assert.Equal(new[] { 1, 3, 5 }, game.Moves.Select(m => m.Ply));
        Assert.All(game.Moves, m => Assert.Equal((true, 3, 4, (string?)null), (m.Right, m.LevelBefore, m.LevelAfter, m.Expected)));
        var state = await StateAsync(user, "f1c4");
        // Stufe 4 = 2,5 Tage, gerechnet ab der Partie. Die Übernahme aus den Linien fasst den Stand danach nicht mehr an.
        Assert.Equal((4, 1, Played.AddDays(2.5), Played, ""), (state.Level, state.Reps, state.DueAt, state.LastReviewedAt, state.FromCardKey));
    }

    [Fact]
    public async Task Run_RepertoireMoveNotDueAtTheTimeOfTheGame_CountsButChangesNothing()
    {
        var user = await CreateUserAsync();
        // Zwischen Partie und Lauf fällig geworden: es zählt der Zeitpunkt der Partie.
        await LearnedAsync(user, Italian, due: Played.AddHours(1));
        await EnableAsync(user);
        await GameAsync(user, Italian);

        await RunAsync(user);

        var game = await OnlyGameAsync(user);
        Assert.Equal((3, 0, 0), (game.Right, game.Wrong, game.Moves.Count));
        Assert.Equal((3, Played.AddHours(1)), ((await StateAsync(user, "e2e4")).Level, (await StateAsync(user, "e2e4")).DueAt));
    }

    [Fact]
    public async Task Run_OwnDeviation_ResetsOnlyThisPosition_EvenIfNotDue()
    {
        var user = await CreateUserAsync();
        await LearnedAsync(user, Italian, due: Played.AddDays(30), level: 6);
        await EnableAsync(user);
        await GameAsync(user, "1. e4 e5 2. Nf3 Nc6 3. h3 Nf6");

        await RunAsync(user);

        var game = await OnlyGameAsync(user);
        Assert.Equal((2, 1), (game.Right, game.Wrong));
        var move = Assert.Single(game.Moves);
        Assert.Equal((5, "h3", "Bc4", false, 6, 1), (move.Ply, move.San, move.Expected, move.Right, move.LevelBefore, move.LevelAfter));
        var state = await StateAsync(user, "f1c4");
        Assert.Equal((1, 1, Played.AddHours(4)), (state.Level, state.Lapses, state.DueAt));
        Assert.Equal((6, 6), ((await StateAsync(user, "e2e4")).Level, (await StateAsync(user, "g1f3")).Level));
    }

    [Fact]
    public async Task Run_BlackSide_CountsBlackMovesOnly()
    {
        var user = await CreateUserAsync();
        await LearnedAsync(user, "1. e4 c5 2. Nf3 d6", color: "black");
        await EnableAsync(user);
        await GameAsync(user, "1. e4 c5 2. Nf3 Nc6", side: "black");

        await RunAsync(user);

        var game = await OnlyGameAsync(user);
        Assert.Equal((1, 1, "b"), (game.Right, game.Wrong, game.Color));
        Assert.Equal(new[] { "c5", "Nc6" }, game.Moves.Select(m => m.San));
    }

    [Fact]
    public async Task Run_AfterTransposition_StillCounts()
    {
        var user = await CreateUserAsync();
        await LearnedAsync(user, "1. d4 Nf6 2. c4 e6 3. Nc3 Bb4 4. e3 O-O");
        await EnableAsync(user);
        await GameAsync(user, "1. c4 Nf6 2. Nc3 e6 3. d4 Bb4 4. e3 O-O");

        await RunAsync(user);

        // 1.c4 statt 1.d4 ist ein Fehler, 4.e3 nach der Zugumstellung richtig; dazwischen stehen fremde Stellungen.
        var game = await OnlyGameAsync(user);
        Assert.Equal((1, 1), (game.Right, game.Wrong));
        Assert.Equal(new[] { "c4", "e3" }, game.Moves.Select(m => m.San));
    }

    // ─── Keine Wertung ──────────────────────────────────────────────────

    [Theory]
    [InlineData("1. e4 e5 2. Nf3 Nc6 3. Bb5 a6", "white")]            // anderes eigenes Repertoire
    [InlineData("1. e4 e5 2. Nf3 (2. Nc3) 2... Nc6 3. Bb5", "white")] // dort nur Hauptzug, hier geduldet
    [InlineData("1. e4 e5 2. Nf3 Nc6 3. Bc4 (3. Bb5) 3... Bc5", "white")] // nur als Variante
    public async Task Run_MoveFromAnotherOwnRepertoire_IsNoMistake(string other, string color)
    {
        var user = await CreateUserAsync();
        await LearnedAsync(user, Italian);
        await RepertoireAsync(user, other, color, "Anderes");
        await EnableAsync(user);
        await GameAsync(user, "1. e4 e5 2. Nf3 Nc6 3. Bb5 a6");

        await RunAsync(user);

        Assert.Equal((2, 0), ((await OnlyGameAsync(user)).Right, (await OnlyGameAsync(user)).Wrong));
        Assert.Equal(3, (await StateAsync(user, "f1c4")).Level);
    }

    [Fact]
    public async Task Run_MoveOnlyInARepertoireOfTheOtherColour_IsAMistake()
    {
        var user = await CreateUserAsync();
        await LearnedAsync(user, Italian);
        await RepertoireAsync(user, "1. e4 e5 2. Nf3 Nc6 3. Bb5 a6", "black", "Schwarz");
        await EnableAsync(user);
        await GameAsync(user, "1. e4 e5 2. Nf3 Nc6 3. Bb5 a6");

        await RunAsync(user);

        Assert.Equal(1, (await OnlyGameAsync(user)).Wrong);
    }

    [Fact]
    public async Task Run_DeviationHiddenInGameCheck_IsNoMistake()
    {
        var user = await CreateUserAsync();
        await LearnedAsync(user, Italian);
        await EnableAsync(user);
        var board = new ChessBoard();
        foreach (var san in new[] { "e4", "e5", "Nf3", "Nc6" }) board.Move(san);
        _db.RepertoireGameCheckHides.Add(new RepertoireGameCheckHide { UserId = user, Color = "w", KeyHash = RepertoirePositionIndexer.HashFen(board.ToFen()), Uci = "h2h3" });
        await _db.SaveChangesAsync();
        await GameAsync(user, "1. e4 e5 2. Nf3 Nc6 3. h3 Nf6");

        await RunAsync(user);

        Assert.Equal(0, (await OnlyGameAsync(user)).Wrong);
    }

    [Theory]
    [InlineData("paused")]
    [InlineData("excluded")]
    [InlineData("reviewOff")]
    [InlineData("never")]
    public async Task Run_NothingToReview_ChangesNothingAndIsNotListed(string why)
    {
        var user = await CreateUserAsync();
        var rep = why == "never" ? await RepertoireAsync(user, Italian) : await LearnedAsync(user, Italian);
        if (why == "paused") (await _db.RepertoireCardStates.SingleAsync()).Paused = true;
        if (why == "reviewOff") (await _db.Repertoires.SingleAsync()).UseForReview = false;
        await _db.SaveChangesAsync();
        await EnableAsync(user, excluded: why == "excluded" ? [rep] : null);
        await GameAsync(user, "1. e4 e5 2. Nf3 Nc6 3. h3");

        Assert.Equal(0, (await RunAsync(user)).Games);
        Assert.Empty((await _svc.ListAsync(user, 0, CancellationToken.None)).Games);
        Assert.All(await _db.RepertoirePositionStates.AsNoTracking().ToListAsync(), s => Assert.Equal(3, s.Level));
        Assert.Equal(1, await _db.RepertoireCountedGames.CountAsync());
    }

    [Fact]
    public async Task Run_PositionReviewedAfterTheGame_KeepsTheYoungerStand()
    {
        var user = await CreateUserAsync();
        await LearnedAsync(user, Italian);
        await EnableAsync(user);
        await GameAsync(user, "1. e4 e5 2. Nf3 Nc6 3. h3");
        var state = await _db.RepertoirePositionStates.SingleAsync(s => s.Move == "f1c4");
        state.LastReviewedAt = Played.AddHours(2);
        await _db.SaveChangesAsync();

        await RunAsync(user);

        var game = await OnlyGameAsync(user);
        Assert.Equal(1, game.Wrong);
        Assert.DoesNotContain(game.Moves, m => !m.Right);
        Assert.Equal(3, (await StateAsync(user, "f1c4")).Level);
    }

    // ─── Welche Partien ─────────────────────────────────────────────────

    [Fact]
    public async Task Run_OnlyOnceAndOnlyFromTheDayItWasSwitchedOn()
    {
        var user = await CreateUserAsync();
        await LearnedAsync(user, Italian, due: Start.AddDays(-3));
        await GameAsync(user, Italian, playedAt: Start.Date.AddMinutes(-1));
        await GameAsync(user, Italian, playedAt: Start.Date.AddMinutes(1));
        await EnableAsync(user);

        Assert.Equal(1, (await RunAsync(user)).Games);
        Assert.Equal(0, (await RunAsync(user)).Games);
        Assert.Equal(4, (await StateAsync(user, "e2e4")).Level);

        // Aus und wieder an: der Tag des neuen Einschaltens gilt.
        await _svc.SaveSettingsAsync(user, new GameCountSettingsRequestDto { Speeds = ["rapid"] }, Now, CancellationToken.None);
        Assert.Equal(0, (await RunAsync(user)).Games);
        Assert.Equal(DateOnly.FromDateTime(Now), (await EnableAsync(user, Now)).Since);
        // Eine geänderte Auswahl verschiebt ihn nicht.
        Assert.Equal(DateOnly.FromDateTime(Now), (await EnableAsync(user, Now.AddDays(3), speeds: "blitz")).Since);
    }

    [Fact]
    public async Task Run_ChosenSpeedsAndOwnGamesOnly()
    {
        var user = await CreateUserAsync();
        await LearnedAsync(user, Italian);
        await EnableAsync(user, speeds: ["rapid"]);
        await GameAsync(user, Italian, with: g => g.TimeControl = "60");
        await GameAsync(user, Italian, with: g => { g.OwnerSide = null; g.White = "Fremd"; });

        Assert.Equal(0, (await RunAsync(user)).Games);
        Assert.Equal(3, (await StateAsync(user, "e2e4")).Level);
    }

    [Fact]
    public async Task Run_SeveralGames_OldestFirst_AndUnreadableOnesDoNotComeBack()
    {
        var user = await CreateUserAsync();
        await LearnedAsync(user, Italian);
        await EnableAsync(user);
        await GameAsync(user, "1. e4 e5 2. Nf3 Nc6 3. h3", playedAt: Played.AddHours(1));
        await GameAsync(user, "1. e4 e5 2. Nf3 Nc6 3. Bc4", playedAt: Played);
        await GameAsync(user, "Unsinn", playedAt: Played.AddHours(2));

        Assert.Equal(2, (await RunAsync(user)).Games);

        var games = (await _svc.ListAsync(user, 0, CancellationToken.None)).Games;
        Assert.Equal((3, 4), (games[1].Moves[2].LevelBefore, games[1].Moves[2].LevelAfter));
        Assert.Equal((4, 1), (games[0].Moves.Single().LevelBefore, games[0].Moves.Single().LevelAfter));
        Assert.Equal(3, await _db.RepertoireCountedGames.CountAsync());
    }

    [Fact]
    public async Task Run_RepertoireWithoutIndex_WaitsInsteadOfCallingItAMistake()
    {
        var user = await CreateUserAsync();
        await LearnedAsync(user, Italian);
        await RepertoireAsync(user, "1. e4 e5 2. Nf3 Nc6 3. Bb5", name: "Neu");
        await EnableAsync(user);
        await GameAsync(user, "1. e4 e5 2. Nf3 Nc6 3. Bb5");
        _svc.InlineBudget = TimeSpan.Zero;

        Assert.Equal((0, 1), ((await RunAsync(user)).Games, (await RunAsync(user)).Pending));
        Assert.Equal(0, await _db.RepertoireCountedGames.CountAsync());

        _svc.InlineBudget = TimeSpan.FromMinutes(2);
        Assert.Equal(1, (await RunAsync(user)).Games);
        Assert.Equal(0, (await OnlyGameAsync(user)).Wrong);
    }

    [Fact]
    public async Task Run_Online_AsksEveryThreeHoursOrOnDemand_AndLinksToThePlatform()
    {
        var user = await CreateUserAsync();
        (await _db.UserProfiles.SingleAsync()).LichessUsername = "ich";
        await _db.SaveChangesAsync();
        await LearnedAsync(user, Italian);
        _platforms.Map("/api/games/user/ich", "{\"id\":\"abcd1234\",\"variant\":\"standard\",\"createdAt\":" + new DateTimeOffset(Played).ToUnixTimeMilliseconds()
            + ",\"players\":{\"white\":{\"user\":{\"name\":\"Ich\"}},\"black\":{\"user\":{\"name\":\"Gegner\"}}},\"winner\":\"white\",\"moves\":\"e4 e5 Nf3 Nc6 h3\"}");
        int Asked() => _platforms.Requests.Count(r => r.Path.Contains("/user/ich"));
        await EnableAsync(user, online: true);

        Assert.Equal(1, (await RunAsync(user)).Games);
        var game = await OnlyGameAsync(user);
        Assert.Equal((null, "https://lichess.org/abcd1234", "Gegner", 1), (game.GameId, game.Url, game.Black, game.Wrong));

        // Später gespeichert: dieselbe Partie zählt nicht noch einmal.
        await GameAsync(user, "1. e4 e5 2. Nf3 Nc6 3. h3", with: g => { g.Source = "lichess"; g.ExternalId = "abcd1234"; });
        var soon = await RunAsync(user, Now.AddHours(1));
        Assert.Equal((0, 0, 1), (soon.Games, soon.Online.Count, Asked()));
        Assert.Contains((await RunAsync(user, Now.AddHours(1), ask: true)).Online, o => o.Platform == "lichess" && o.Status == "ok");
        var later = await RunAsync(user, Now.AddHours(5));
        Assert.Equal((0, 2), (later.Games, later.Online.Count));
    }

    // ─── Rücknahme ──────────────────────────────────────────────────────

    [Fact]
    public async Task SetCounted_UndoAndRedo_RestoreTheExactStand()
    {
        var user = await CreateUserAsync();
        await LearnedAsync(user, Italian, level: 5);
        await EnableAsync(user);
        await GameAsync(user, "1. e4 e5 2. Nf3 Nc6 3. h3");
        var before = await StateAsync(user, "f1c4");
        await RunAsync(user);
        var after = await StateAsync(user, "f1c4");
        var id = (await OnlyGameAsync(user)).Id;

        var undone = await _svc.SetCountedAsync(user, id, false, CancellationToken.None);

        Assert.Equal((false, 0), (undone.Counted, undone.Kept));
        Assert.Equivalent(before, await StateAsync(user, "f1c4"));
        Assert.Equal(0, (await RunAsync(user)).Games);
        Assert.Equivalent(before, await StateAsync(user, "f1c4"));

        Assert.True((await _svc.SetCountedAsync(user, id, true, CancellationToken.None)).Counted);
        Assert.Equivalent(after, await StateAsync(user, "f1c4"));
    }

    [Fact]
    public async Task SetCounted_PositionReviewedSince_StaysAndIsReported()
    {
        var user = await CreateUserAsync();
        await LearnedAsync(user, Italian);
        await EnableAsync(user);
        await GameAsync(user, "1. e4 e5 2. Nf3 Nc6 3. h3");
        await RunAsync(user);
        var state = await _db.RepertoirePositionStates.SingleAsync(s => s.Move == "f1c4");
        (state.Level, state.LastReviewedAt, state.DueAt) = (2, Now, Now.AddHours(10));
        await _db.SaveChangesAsync();

        var undone = await _svc.SetCountedAsync(user, (await OnlyGameAsync(user)).Id, false, CancellationToken.None);

        Assert.Equal(1, undone.Kept);
        Assert.Equal((2, 3), ((await StateAsync(user, "f1c4")).Level, (await StateAsync(user, "e2e4")).Level));
    }

    [Fact]
    public async Task SetCounted_ForeignGame_IsNotFound()
    {
        var user = await CreateUserAsync();
        var other = await CreateUserAsync("v");
        await LearnedAsync(user, Italian);
        await EnableAsync(user);
        await GameAsync(user, Italian);
        await RunAsync(user);
        var id = (await OnlyGameAsync(user)).Id;

        await Assert.ThrowsAsync<NotFoundException>(() => _svc.SetCountedAsync(other, id, false, CancellationToken.None));
        Assert.Empty((await _svc.ListAsync(other, 0, CancellationToken.None)).Games);
    }

    // ─── Einstellung ────────────────────────────────────────────────────

    [Fact]
    public async Task Settings_DefaultIsOff_AndOnlyReviewedRepertoiresAreOffered()
    {
        var user = await CreateUserAsync();
        var rep = await LearnedAsync(user, Italian, name: "Italienisch");
        await RepertoireAsync(user, "1. d4 d5", name: "Nie gelernt");

        var s = await _svc.GetSettingsAsync(user, CancellationToken.None);

        Assert.Equal((false, null, false, true), (s.Enabled, s.Since, s.Online, s.WithoutNames));
        Assert.Equal(new[] { "blitz", "rapid", "classical", "unknown" }, s.Speeds);
        Assert.Equal((rep, "Italienisch", true), (Assert.Single(s.Repertoires).Id, s.Repertoires[0].Name, s.Repertoires[0].Counts));
        Assert.False(Assert.Single((await EnableAsync(user, excluded: [rep])).Repertoires).Counts);
        await Assert.ThrowsAsync<DomainValidationException>(() => EnableAsync(user, speeds: ["schnell"]));
        Assert.Equal(new[] { user }, await _svc.EnabledUsersAsync(CancellationToken.None));
    }
}
