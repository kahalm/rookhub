using System.Security.Claims;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Controllers.Repertoires;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Chessable;
using RookHub.Api.Services.Repertoires;

namespace RookHub.Api.Tests.Repertoires;

/// <summary>Eigene Linie speichern: Rechte und Reihenfolge der Prüfungen, die eine eigene Datei, Umzug des Lernstands.</summary>
public class RepertoireOwnLinesServiceTests : IDisposable
{
    private static readonly DateTime Old = new(2020, 1, 1, 0, 0, 0, DateTimeKind.Utc);
    private const string CoursePgn = "[Event \"Kurs\"]\n[Black \"Spanisch\"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 *\n";

    private readonly AppDbContext _db;
    private readonly RepertoireOwnLinesService _service;

    public RepertoireOwnLinesServiceTests()
    {
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        _service = new RepertoireOwnLinesService(_db, TestServices.Repertoire(_db));
    }

    public void Dispose() => _db.Dispose();

    private async Task<int> UserAsync(string name = "owner")
    {
        var user = new AppUser { Username = name, Email = $"{name}@test.com", PasswordHash = "x" };
        _db.AppUsers.Add(user);
        await _db.SaveChangesAsync();
        return user.Id;
    }

    private async Task<int> RepertoireAsync(int userId, RepertoireWriteTarget target = RepertoireWriteTarget.Both, bool locked = false)
    {
        var rep = new Repertoire
        {
            UserId = userId, Name = "Spanisch", WriteTarget = target, OwnEditsLocked = locked, UpdatedAt = Old,
        };
        rep.Files.Add(new RepertoireFile { FileName = "kurs.pgn", PgnContent = CoursePgn, FileSize = CoursePgn.Length });
        _db.Repertoires.Add(rep);
        await _db.SaveChangesAsync();
        return rep.Id;
    }

    private Task<OwnLineResultDto> SaveAsync(int userId, int repertoireId, string moves, string color = "w") =>
        _service.SaveAsync(userId, repertoireId, new SaveOwnLineDto { Moves = [.. moves.Split(' ')], Color = color });

    private Task<List<RepertoireFile>> FilesAsync(int id) =>
        _db.RepertoireFiles.AsNoTracking().Where(f => f.RepertoireId == id).OrderBy(f => f.Id).ToListAsync();

    private Task<Repertoire> StoredAsync(int id) => _db.Repertoires.AsNoTracking().SingleAsync(r => r.Id == id);

    private static string Key(string moves) => ChessableTrainedLineService.LineKeyFromSans(moves.Split(' '));

    [Fact]
    public async Task Save_WritesOnlyTheOneOwnFile()
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user);

        var first = await SaveAsync(user, rep, "d4 d5");
        var second = await SaveAsync(user, rep, "c4 e5");

        Assert.Equal(new OwnLineResultDto("added", Key("d4 d5")), first);
        Assert.Equal("added", second.Result);
        var files = await FilesAsync(rep);
        Assert.Equal(2, files.Count);
        Assert.Equal(CoursePgn, files[0].PgnContent);
        Assert.True(files[1].IsOwnLines);
        Assert.Equal("eigene-zuege.pgn", files[1].FileName);
        Assert.Equal(System.Text.Encoding.UTF8.GetByteCount(files[1].PgnContent), files[1].FileSize);
        Assert.Contains("1. d4 d5 *", files[1].PgnContent);
        Assert.Contains("1. c4 e5 *", files[1].PgnContent);
        var stored = await StoredAsync(rep);
        Assert.True(stored.UpdatedAt > Old);
        Assert.Equal(0, stored.ImportVersion);
    }

    [Fact]
    public async Task Save_Contained_ChangesNothing()
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user);

        var result = await SaveAsync(user, rep, "e4 e5 Nf3");

        Assert.Equal(new OwnLineResultDto("unchanged", Key("e4 e5 Nf3 Nc6 Bb5")), result);
        Assert.Single(await FilesAsync(rep));
        Assert.Equal(Old, (await StoredAsync(rep)).UpdatedAt);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Save_CarriesAValidCacheMissAlong_ButNotAnOutdatedOne(bool valid)
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user);
        var tracked = await _db.Repertoires.SingleAsync(r => r.Id == rep);
        tracked.CacheMissAt = valid ? Old : Old.AddDays(-1);
        await _db.SaveChangesAsync();

        await SaveAsync(user, rep, "d4");

        var stored = await StoredAsync(rep);
        Assert.Equal(valid, stored.CacheMissAt >= stored.UpdatedAt);
    }

    [Fact]
    public async Task Save_ForeignOrShared_Is404_EvenIfLockedAndInvalid()
    {
        var owner = await UserAsync();
        var friend = await UserAsync("friend");
        var rep = await RepertoireAsync(owner, locked: true);
        _db.RepertoireShares.Add(new RepertoireShare { RepertoireId = rep, OwnerId = owner, RecipientId = friend });
        await _db.SaveChangesAsync();

        await Assert.ThrowsAsync<NotFoundException>(() => SaveAsync(friend, rep, "e5"));
        await Assert.ThrowsAsync<NotFoundException>(() => SaveAsync(owner, rep + 100, "e4"));
    }

    [Theory]
    [InlineData(true, RepertoireWriteTarget.None, "w", "e5", "own_edits_locked")]
    [InlineData(false, RepertoireWriteTarget.None, "w", "e5", "not_write_target")]
    [InlineData(false, RepertoireWriteTarget.White, "b", "e4", "not_write_target")]
    [InlineData(false, RepertoireWriteTarget.Black, "w", "e4", "not_write_target")]
    public async Task Save_LockThenTargetThenMoves_Is409(bool locked, RepertoireWriteTarget target, string color, string moves, string code)
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user, target, locked);

        var ex = await Assert.ThrowsAsync<ConflictException>(() => SaveAsync(user, rep, moves, color));

        Assert.Equal(code, ex.Code);
        Assert.Single(await FilesAsync(rep));
    }

    [Theory]
    [InlineData("e5")]
    [InlineData("e4 e4")]
    [InlineData("e4 Unsinn")]
    public async Task Save_IllegalMoves_Is400(string moves)
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user);

        var ex = await Assert.ThrowsAsync<DomainValidationException>(() => SaveAsync(user, rep, moves));

        Assert.Equal("invalid_moves", ex.Code);
        Assert.Single(await FilesAsync(rep));
    }

    [Theory]
    [InlineData(0)]
    [InlineData(201)]
    public async Task Save_NoneOrTooManyPlies_Is400(int plies)
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user);
        var moves = Enumerable.Range(0, plies).Select(i => new[] { "Nf3", "Nf6", "Ng1", "Ng8" }[i % 4]).ToList();

        var ex = await Assert.ThrowsAsync<DomainValidationException>(
            () => _service.SaveAsync(user, rep, new SaveOwnLineDto { Moves = moves, Color = "w" }));

        Assert.Equal("invalid_moves", ex.Code);
    }

    [Fact]
    public async Task Save_Extending_MovesStateOfAllUsers_AndAnExistingNewKeyWins()
    {
        var owner = await UserAsync();
        var friend = await UserAsync("friend");
        var rep = await RepertoireAsync(owner);
        await SaveAsync(owner, rep, "d4 d5");
        var (oldKey, newKey) = (Key("d4 d5"), Key("d4 d5 c4"));
        var later = DateTime.UtcNow.AddDays(30);
        _db.RepertoireCardStates.AddRange(
            new RepertoireCardState { UserId = owner, RepertoireId = rep, CardKey = oldKey, Level = 4, InPool = true, DueAt = later },
            new RepertoireCardState { UserId = friend, RepertoireId = rep, CardKey = oldKey, Level = 2, DueAt = later },
            new RepertoireCardState { UserId = friend, RepertoireId = rep, CardKey = newKey, Level = 7, DueAt = later });
        _db.RepertoireFlashcardMarks.AddRange(
            new RepertoireFlashcardMark { UserId = owner, RepertoireId = rep, LineKey = oldKey },
            new RepertoireFlashcardMark { UserId = friend, RepertoireId = rep, LineKey = oldKey },
            new RepertoireFlashcardMark { UserId = friend, RepertoireId = rep, LineKey = newKey });
        await _db.SaveChangesAsync();

        var result = await SaveAsync(owner, rep, "d4 d5 c4");

        Assert.Equal(new OwnLineResultDto("extended", newKey), result);
        var cards = await _db.RepertoireCardStates.AsNoTracking().OrderBy(c => c.UserId).ToListAsync();
        Assert.Equal(new[] { (owner, newKey, 4), (friend, newKey, 7) }, cards.Select(c => (c.UserId, c.CardKey, c.Level)));
        Assert.True(cards[0].DueAt <= DateTime.UtcNow);
        Assert.Equal(later, cards[1].DueAt);
        var marks = await _db.RepertoireFlashcardMarks.AsNoTracking().OrderBy(m => m.UserId).ToListAsync();
        Assert.Equal(new[] { (owner, newKey), (friend, newKey) }, marks.Select(m => (m.UserId, m.LineKey)));
        Assert.DoesNotContain("1. d4 d5 *", (await FilesAsync(rep))[1].PgnContent);
    }

    [Fact]
    public async Task Post_ReturnsResultAndKey()
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user);
        var controller = new RepertoireOwnLinesController(_service)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, user.ToString())], "Test")),
                },
            },
        };

        var response = await controller.Save(rep, new SaveOwnLineDto { Moves = ["e4", "c5"], Color = "b" }, default);

        var ok = Assert.IsType<OkObjectResult>(response.Result);
        Assert.Equal(new OwnLineResultDto("added", Key("e4 c5")), ok.Value);
    }
}
