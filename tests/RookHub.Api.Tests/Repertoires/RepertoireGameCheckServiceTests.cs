using Chess;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Repertoires;

namespace RookHub.Api.Tests.Repertoires;

/// <summary>„Partien prüfen“ (Issue #91): wo verlassen die eigenen Partien das Repertoire, und wer war es?</summary>
public class RepertoireGameCheckServiceTests : IDisposable
{
    private static readonly DateTime Day = new(2026, 12, 20, 18, 0, 0, DateTimeKind.Utc);
    private readonly AppDbContext _db;
    private readonly RepertoireGameCheckService _svc;
    private readonly RoutingHttpMessageHandler _platforms = new();
    private int _minute;

    public RepertoireGameCheckServiceTests()
    {
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        _svc = new RepertoireGameCheckService(_db, new RepertoirePositionIndexer(_db), new OnlineGameFetcher(new HttpClient(_platforms),
            new MemoryCache(new MemoryCacheOptions()), new TestLogger<OnlineGameFetcher>())) { InlineBudget = TimeSpan.FromMinutes(2) };
    }

    public void Dispose() => _db.Dispose();

    // ─── Hilfen ─────────────────────────────────────────────────────────

    private static string Line(string moves, string color = "white", string chapter = "K") =>
        $"[Event \"R\"]\n[White \"L\"]\n[Black \"{chapter}\"]\n[ChessableColor \"{color}\"]\n\n{moves} *\n\n";

    private async Task<int> CreateUserAsync(string name = "u")
    {
        var u = new AppUser { Username = name, Email = name + "@x.y", PasswordHash = "h" };
        _db.AppUsers.Add(u);
        await _db.SaveChangesAsync();
        _db.UserProfiles.Add(new UserProfile { UserId = u.Id, LichessUsername = "ich_" + name, FideId = "123" });
        await _db.SaveChangesAsync();
        return u.Id;
    }

    private async Task<int> RepertoireAsync(int owner, string name, params string[] pgns)
    {
        var rep = new Repertoire { UserId = owner, Name = name, Kind = RepertoireKind.Opening };
        _db.Repertoires.Add(rep);
        await _db.SaveChangesAsync();
        foreach (var pgn in pgns)
            _db.RepertoireFiles.Add(new RepertoireFile { RepertoireId = rep.Id, FileName = "f.pgn", PgnContent = pgn, FileSize = pgn.Length });
        await _db.SaveChangesAsync();
        return rep.Id;
    }

    /// <summary>Eine gespeicherte Partie; ohne <paramref name="playedAt"/> je Aufruf eine Minute später.</summary>
    private async Task<int> GameAsync(int user, string moves, string side = "white", DateTime? playedAt = null, Action<SavedGame>? with = null)
    {
        var g = new SavedGame
        {
            UserId = user, Source = "pgn", White = "A", Black = "B", OwnerSide = side, TimeControl = "600",
            PlayedAt = playedAt ?? Day.AddMinutes(++_minute), Pgn = $"[Event \"x\"]\n\n{moves} *", ShareToken = Guid.NewGuid().ToString("N"),
        };
        with?.Invoke(g);
        _db.SavedGames.Add(g);
        await _db.SaveChangesAsync();
        return g.Id;
    }

    private Task<GameCheckResultDto> CheckAsync(int user, string[]? speeds = null, int[]? include = null, int[]? exclude = null, DateOnly? from = null) =>
        _svc.CheckAsync(user, new GameCheckRequestDto
        {
            From = from ?? new DateOnly(2026, 12, 1), Speeds = speeds?.ToList(), Include = include?.ToList(), Exclude = exclude?.ToList(),
        }, CancellationToken.None);

    private static string FenAfter(params string[] sans)
    {
        var b = new ChessBoard();
        foreach (var s in sans) b.Move(s);
        return b.ToFen();
    }

    // ─── Wer ist abgewichen? ────────────────────────────────────────────

    [Fact]
    public async Task Check_OwnDeviation_NamesPositionMoveAndRepertoireMove()
    {
        var user = await CreateUserAsync();
        var rep = await RepertoireAsync(user, "Englisch", Line("1. c4 e5 2. Nc3 Nf6 3. g3"));
        var game = await GameAsync(user, "1. c4 e5 2. Nf3 Nc6");

        var r = await CheckAsync(user);

        var spot = Assert.Single(r.Spots);
        Assert.Equal(("own", "w", "Nf3", "g1f3", 1), (spot.Kind, spot.Color, spot.San, spot.Uci, spot.Count));
        Assert.Equal(FenAfter("c4", "e5"), spot.Fen);
        Assert.Equal(new[] { "c4", "e5" }, spot.Path);
        var move = Assert.Single(spot.Expected);
        Assert.Equal(("Nc3", "b1c3"), (move.San, move.Uci));
        Assert.Equal((rep, "Englisch"), (move.Repertoires[0].Id, move.Repertoires[0].Name));
        Assert.Equal(game, Assert.Single(spot.Games).Id);
        Assert.Equal((1, 0), (r.Checked, r.InRepertoire));
    }

    [Fact]
    public async Task Check_OpponentDeviatesFirst_IsNotMyMistake()
    {
        var user = await CreateUserAsync();
        await RepertoireAsync(user, "R", Line("1. c4 e5 2. Nc3 Nf6 3. g3"));
        await GameAsync(user, "1. c4 c5 2. e4 e5");

        var spot = Assert.Single((await CheckAsync(user)).Spots);

        Assert.Equal("opponent", spot.Kind);
        Assert.Equal(("c5", "e5"), (spot.San, spot.Expected.Single().San));
    }

    [Fact]
    public async Task Check_RepertoireEnds_IsNoMistakeEither()
    {
        var user = await CreateUserAsync();
        await RepertoireAsync(user, "R", Line("1. c4 e5 2. Nc3 Nf6"));
        await GameAsync(user, "1. c4 e5 2. Nc3 Nf6 3. g3");

        var spot = Assert.Single((await CheckAsync(user)).Spots);

        Assert.Equal("end", spot.Kind);
        Assert.Empty(spot.Expected);
    }

    [Fact]
    public async Task Check_WholeGameInRepertoire_HasNoSpot()
    {
        var user = await CreateUserAsync();
        await RepertoireAsync(user, "R", Line("1. c4 e5 2. Nc3 Nf6 3. g3"));
        await GameAsync(user, "1. c4 e5 2. Nc3");

        var r = await CheckAsync(user);

        Assert.Empty(r.Spots);
        Assert.Equal((1, 1), (r.Checked, r.InRepertoire));
    }

    [Fact]
    public async Task Check_FirstMoveDiffers_IsReportedAtTheStart()
    {
        var user = await CreateUserAsync();
        await RepertoireAsync(user, "R", Line("1. c4 e5"));
        await GameAsync(user, "1. e4 e5");

        var spot = Assert.Single((await CheckAsync(user)).Spots);

        Assert.Equal(("own", "e4", 0), (spot.Kind, spot.San, spot.Path.Count));
        Assert.Equal("c4", spot.Expected.Single().San);
    }

    [Fact]
    public async Task Check_Transposition_IsNoDeviation()
    {
        var user = await CreateUserAsync();
        await RepertoireAsync(user, "R", Line("1. d4 Nf6 2. c4 e6 3. Nc3 Bb4"));
        await GameAsync(user, "1. c4 Nf6 2. Nc3 e6 3. d4 Bb4 4. Qc2");

        var spot = Assert.Single((await CheckAsync(user)).Spots);

        Assert.Equal(("end", "Qc2"), (spot.Kind, spot.San));
    }

    [Fact]
    public async Task Check_MoveFromAnotherOwnRepertoire_IsNoMistake()
    {
        var user = await CreateUserAsync();
        await RepertoireAsync(user, "Haupt", Line("1. c4 e5 2. Nc3"));
        var other = await RepertoireAsync(user, "Alternative", Line("1. e4 e5 2. Nf3"));
        await GameAsync(user, "1. e4 e5 2. Nf3");

        Assert.Empty((await CheckAsync(user)).Spots);
        Assert.Equal("e4", Assert.Single((await CheckAsync(user, exclude: [other])).Spots).San);
    }

    [Fact]
    public async Task Check_VariationMove_IsToleratedButNeverExpected()
    {
        var user = await CreateUserAsync();
        await RepertoireAsync(user, "R", Line("1. c4 e5 2. Nc3 (2. e3 Nf6) 2... Nf6"));
        await GameAsync(user, "1. c4 e5 2. e3");
        await GameAsync(user, "1. c4 e5 2. a3");

        var spot = Assert.Single((await CheckAsync(user)).Spots);

        Assert.Equal(("own", "a3"), (spot.Kind, spot.San));
        Assert.Equal(new[] { "Nc3" }, spot.Expected.Select(e => e.San));
    }

    [Fact]
    public async Task Check_WriteTargetMove_ReplacesCourseMoves()
    {
        var user = await CreateUserAsync();
        await RepertoireAsync(user, "Kurs", Line("1. c4 e5 2. Nc3"), Line("1. c4 e5 2. Nc3 Nf6"));
        var mine = await RepertoireAsync(user, "Meins", Line("1. c4 e5 2. g3"));
        (await _db.Repertoires.FindAsync(mine))!.WriteTarget = RepertoireWriteTarget.White;
        await _db.SaveChangesAsync();
        await GameAsync(user, "1. c4 e5 2. a3");

        Assert.Equal(new[] { "g3" }, Assert.Single((await CheckAsync(user)).Spots).Expected.Select(e => e.San));
    }

    // ─── Farbe ──────────────────────────────────────────────────────────

    [Fact]
    public async Task Check_UsesRepertoireOfThePlayedColour()
    {
        var user = await CreateUserAsync();
        await RepertoireAsync(user, "Weiß", Line("1. e4 e5 2. Nf3"));
        await RepertoireAsync(user, "Schwarz", Line("1. e4 c5 2. Nf3 d6", "black"));
        await GameAsync(user, "1. e4 e5 2. Nf3", "black");

        var spot = Assert.Single((await CheckAsync(user)).Spots);

        Assert.Equal(("own", "b", "e5"), (spot.Kind, spot.Color, spot.San));
        Assert.Equal(new[] { "c5" }, spot.Expected.Select(e => e.San));
    }

    [Fact]
    public async Task Check_ColourWithoutRepertoire_IsCountedNotListed()
    {
        var user = await CreateUserAsync();
        await RepertoireAsync(user, "Weiß", Line("1. e4 e5 2. Nf3"));
        await GameAsync(user, "1. d4 d5", "black");

        var r = await CheckAsync(user);

        Assert.Empty(r.Spots);
        Assert.Equal((0, 1), (r.Checked, r.WithoutRepertoire));
    }

    [Theory]
    [InlineData("ich_u", "Gast", "w")]
    [InlineData("Gast", "ich_u", "b")]
    public async Task Check_SideFromAccountName(string white, string black, string color)
    {
        var user = await CreateUserAsync();
        await RepertoireAsync(user, "W", Line("1. e4 e5"));
        await RepertoireAsync(user, "S", Line("1. e4 c5", "black"));
        await GameAsync(user, "1. d4 d5", with: g => { g.OwnerSide = null; g.Source = "lichess"; g.White = white; g.Black = black; });

        Assert.Equal(color, Assert.Single((await CheckAsync(user)).Spots).Color);
    }

    [Fact]
    public async Task Check_ForeignGames_AreIgnored()
    {
        var user = await CreateUserAsync();
        var other = await CreateUserAsync("v");
        await RepertoireAsync(user, "W", Line("1. e4 e5"));
        await GameAsync(other, "1. d4 d5");
        await GameAsync(user, "1. d4 d5", with: g => g.OwnerSide = null);   // nur zugeschaut

        var r = await CheckAsync(user);

        Assert.Equal((0, 0, 0), (r.Checked, r.Unreadable, r.Spots.Count));
    }

    // ─── Zeitraum, Bedenkzeit, Doppelte ─────────────────────────────────

    [Fact]
    public async Task Check_FromDate_IsInclusive_AndUndatedGamesAreCounted()
    {
        var user = await CreateUserAsync();
        await RepertoireAsync(user, "W", Line("1. e4 e5"));
        await GameAsync(user, "1. d4 d5", playedAt: new DateTime(2026, 12, 10, 0, 0, 0, DateTimeKind.Utc));
        await GameAsync(user, "1. c4 d5", playedAt: new DateTime(2026, 12, 9, 23, 59, 59, DateTimeKind.Utc));
        await GameAsync(user, "1. b4 d5", with: g => g.PlayedAt = null);

        var r = await CheckAsync(user, from: new DateOnly(2026, 12, 10));

        Assert.Equal("d4", Assert.Single(r.Spots).San);
        Assert.Equal((1, 1), (r.Checked, r.WithoutDate));
    }

    [Theory]
    [InlineData("pgn", "60", null, "bullet")]
    [InlineData("lichess", "180+2", null, "blitz")]
    [InlineData("pgn", "900+10", null, "rapid")]
    [InlineData("pgn", "5400+30", null, "classical")]
    [InlineData("chess.com", "1/86400", null, "daily")]
    [InlineData("pgn", null, null, "unknown")]
    [InlineData("chess.com", null, "Blitz", "blitz")]
    [InlineData("pgn", null, "2026/27", "unknown")]
    public void SpeedOf_FromTimeControlOrClassifier(string source, string? control, string? classifier, string expected) =>
        Assert.Equal(expected, RepertoireGameCheckService.SpeedOf(source, control, classifier));

    [Fact]
    public async Task Check_Speeds_FilterGames()
    {
        var user = await CreateUserAsync();
        await RepertoireAsync(user, "W", Line("1. e4 e5"));
        await GameAsync(user, "1. d4 d5", with: g => g.TimeControl = "60");
        await GameAsync(user, "1. c4 d5", with: g => g.TimeControl = null);

        Assert.Equal("c4", Assert.Single((await CheckAsync(user, ["blitz", "unknown"])).Spots).San);
        Assert.Equal(2, (await CheckAsync(user)).Spots.Count);
        await Assert.ThrowsAsync<DomainValidationException>(() => CheckAsync(user, ["schnell"]));
    }

    [Fact]
    public async Task Check_SamePlace_IsGrouped_MostFrequentFirst()
    {
        var user = await CreateUserAsync();
        await RepertoireAsync(user, "W", Line("1. e4 e5 2. Nf3"));
        await GameAsync(user, "1. d4 d5");
        await GameAsync(user, "1. e4 e5 2. Nc3 Nf6");
        await GameAsync(user, "1. e4 e5 2. Nc3 Nc6");

        var r = await CheckAsync(user);

        Assert.Equal(new[] { ("own", "Nc3", 2), ("own", "d4", 1) }, r.Spots.Select(s => (s.Kind, s.San, s.Count)));
        Assert.True(r.Spots[0].Games[0].PlayedAt > r.Spots[0].Games[1].PlayedAt);
    }

    [Fact]
    public async Task Check_SameGameTwice_CountsOnce()
    {
        var user = await CreateUserAsync();
        await RepertoireAsync(user, "W", Line("1. e4 e5 2. Nf3"));
        await GameAsync(user, "1. d4 d5 2. c4", playedAt: Day);
        await GameAsync(user, "1. d4 {Kommentar} d5 2. c4", playedAt: Day);
        await GameAsync(user, "1. d4 d5 2. c4", playedAt: Day.AddDays(1));

        Assert.Equal(2, Assert.Single((await CheckAsync(user)).Spots).Count);
    }

    [Fact]
    public async Task Check_OwnStartPositionOrBrokenMoves_AreUnreadable()
    {
        var user = await CreateUserAsync();
        await RepertoireAsync(user, "W", Line("1. e4 e5"));
        await GameAsync(user, "", with: g => g.Pgn = "[Event \"x\"]\n[SetUp \"1\"]\n[FEN \"4k3/8/8/8/8/8/4P3/4K3 w - - 0 1\"]\n\n1. e4 *");
        await GameAsync(user, "1. Ke5 *");

        var r = await CheckAsync(user);

        Assert.Equal((0, 2), (r.Checked, r.Unreadable));
    }

    // ─── Partien von Lichess und chess.com ──────────────────────────────

    private Task<GameCheckResultDto> CheckOnlineAsync(int user) =>
        _svc.CheckAsync(user, new GameCheckRequestDto { From = new DateOnly(2026, 12, 1), Online = true }, CancellationToken.None);

    private static string LichessGame(string id, string moves) =>
        $$$$"""{"id":"{{{{id}}}}","variant":"standard","createdAt":{{{{new DateTimeOffset(Day).ToUnixTimeMilliseconds()}}}},"players":{"white":{"user":{"name":"ich_u"}},"black":{"user":{"name":"Gast"}}},"winner":"black","moves":"{{{{moves}}}}"}""" + "\n";

    [Fact]
    public async Task Online_NewGamesCount_SavedOnesStayTheSavedOnes_NothingIsStored()
    {
        var user = await CreateUserAsync();
        await RepertoireAsync(user, "W", Line("1. e4 e5 2. Nf3"));
        var saved = await GameAsync(user, "1. d4 d5", with: g => { g.Source = "lichess"; g.ExternalId = "aaaaaaaa"; });
        _platforms.Map("/api/games/user/", LichessGame("aaaaaaaa", "d4 d5") + LichessGame("bbbbbbbb", "e4 e5 Nc3 Nf6"));

        var r = await CheckOnlineAsync(user);

        Assert.Equal(2, r.Checked);
        Assert.Equal((saved, (string?)null), (r.Spots.Single(s => s.San == "d4").Games.Single().Id, r.Spots.Single(s => s.San == "d4").Games.Single().Url));
        var online = r.Spots.Single(s => s.San == "Nc3").Games.Single();
        Assert.Equal(((int?)null, "https://lichess.org/bbbbbbbb", 3, "0-1"), (online.Id, online.Url, online.Ply, online.Result));
        Assert.Equal(new[] { ("lichess", "ok", 2), ("chess.com", "noName", 0) }, r.Online.Select(o => (o.Platform, o.Status, o.Count)));
        Assert.Equal(1, await _db.SavedGames.CountAsync());
    }

    [Fact]
    public async Task Online_PlatformFails_SavedGamesAreStillChecked()
    {
        var user = await CreateUserAsync();
        await RepertoireAsync(user, "W", Line("1. e4 e5"));
        await GameAsync(user, "1. d4 d5");
        _platforms.Map("/api/games/user/", "", System.Net.HttpStatusCode.TooManyRequests);

        var r = await CheckOnlineAsync(user);

        Assert.Equal((1, "limited"), (r.Checked, r.Online[0].Status));
    }

    [Fact]
    public async Task Online_IsAskedOnlyOnRequest()
    {
        var user = await CreateUserAsync();
        await RepertoireAsync(user, "W", Line("1. e4 e5"));

        Assert.Empty((await CheckAsync(user)).Online);
        Assert.Equal(0, _platforms.Total);
    }

    // ─── Ausblenden ─────────────────────────────────────────────────────

    [Fact]
    public async Task Hide_MarksOnlyThisMove_AndCanBeUndone()
    {
        var user = await CreateUserAsync();
        await RepertoireAsync(user, "W", Line("1. e4 e5 2. Nf3"));
        await GameAsync(user, "1. d4 d5");
        await GameAsync(user, "1. c4 d5");
        var spot = (await CheckAsync(user)).Spots.Single(s => s.San == "d4");
        Task SetAsync(bool hidden) =>
            _svc.SetHiddenAsync(user, new GameCheckHideDto { Color = "w", Fen = spot.Fen, Uci = spot.Uci, Hidden = hidden }, CancellationToken.None);

        await SetAsync(true);
        await SetAsync(true);

        Assert.Equal(new[] { ("c4", false), ("d4", true) }, (await CheckAsync(user)).Spots.OrderBy(s => s.San).Select(s => (s.San, s.Hidden)));
        Assert.Equal(1, await _db.RepertoireGameCheckHides.CountAsync());

        await SetAsync(false);
        Assert.DoesNotContain((await CheckAsync(user)).Spots, s => s.Hidden);
    }

    [Fact]
    public async Task Hide_InvalidFenOrColour_IsRejected()
    {
        var user = await CreateUserAsync();
        await Assert.ThrowsAsync<DomainValidationException>(() =>
            _svc.SetHiddenAsync(user, new GameCheckHideDto { Color = "w", Fen = "kaputt", Uci = "e2e4", Hidden = true }, CancellationToken.None));
        await Assert.ThrowsAsync<DomainValidationException>(() =>
            _svc.SetHiddenAsync(user, new GameCheckHideDto { Color = "x", Fen = FenAfter(), Uci = "e2e4", Hidden = true }, CancellationToken.None));
    }

    [Fact]
    public async Task Check_PrivateSupplementOfASharedRepertoire_CountsOnlyForTheOwner()
    {
        var owner = await CreateUserAsync("besitzer");
        var friend = await CreateUserAsync("freund");
        var rep = await RepertoireAsync(owner, "R", Line("1. e4 e5 2. Nf3"), Line("1. e4 e5 2. Nc3 Nf6"));
        (await _db.RepertoireFiles.OrderBy(f => f.Id).LastAsync()).IsOwnLines = true;
        (await _db.Repertoires.SingleAsync()).OwnLinesPrivate = true;
        _db.RepertoireShares.Add(new RepertoireShare { RepertoireId = rep, OwnerId = owner, RecipientId = friend });
        await _db.SaveChangesAsync();
        foreach (var user in new[] { owner, friend }) await GameAsync(user, "1. e4 e5 2. Bc4");

        async Task<string[]> Expected(int user) =>
            [.. Assert.Single((await CheckAsync(user, include: [rep])).Spots).Expected.Select(m => m.San).Order()];

        Assert.Equal(["Nc3", "Nf3"], await Expected(owner));
        Assert.Equal(["Nf3"], await Expected(friend));
    }
}
