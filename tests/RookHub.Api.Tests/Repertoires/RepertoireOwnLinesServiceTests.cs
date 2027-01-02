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

    [Theory]
    [InlineData("12345", "added")]
    [InlineData(null, "unchanged")]
    public async Task Save_MoveFromTheUploadedFile_IsUnchangedOnlyOutsideACourse(string? courseId, string expected)
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user);
        (await _db.Repertoires.SingleAsync(r => r.Id == rep)).ChessableCourseId = courseId;
        await _db.SaveChangesAsync();

        Assert.Equal(expected, (await SaveAsync(user, rep, "e4 e5")).Result);
        Assert.Equal("unchanged", (await SaveAsync(user, rep, "e4 e5")).Result);
    }

    private Task<OwnLineResultDto> DirectAsync(int userId, int repertoireId, string moves) =>
        _service.SaveAsync(userId, repertoireId, new SaveOwnLineDto { Moves = [.. moves.Split(' ')], Color = "w", Supplement = true, Direct = true });

    private static OwnLineDto Line(string moves) => new() { Moves = [.. moves.Split(' ')], Color = "w", Supplement = true };

    [Fact]
    public async Task Direct_AppendsToTheUploadedFile_AndTheOriginalStaysWordForWord()
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user);

        Assert.Equal("added", (await DirectAsync(user, rep, "e4 e5 Nf3 Nc6 Bc4")).Result);
        Assert.Equal("extended", (await DirectAsync(user, rep, "e4 e5 Nf3 Nc6 Bc4 Bc5")).Result);
        Assert.Equal("unchanged", (await DirectAsync(user, rep, "e4 e5 Nf3 Nc6 Bc4 Bc5")).Result);
        await _service.NoteAsync(user, rep, Line("e4 e5 Nf3 Nc6 Bc4"), new OwnLineNoteDto { Sign = "!", Comment = "Italienisch" });

        var file = Assert.Single(await FilesAsync(rep));
        Assert.StartsWith(CoursePgn, file.PgnContent);
        Assert.Equal(CoursePgn, DirectLines.Split(file.PgnContent).Original.TrimEnd('\n') + "\n");
        Assert.Equal(1, file.PgnContent.Split(DirectLines.Tag).Length - 1);
        Assert.Contains("Bc4 $1 {Italienisch}", file.PgnContent);
        Assert.Equal("Italienisch", (await _service.NoteAsync(user, rep, Line("e4 e5 Nf3 Nc6 Bc4"), null)).Comment);
    }

    [Fact]
    public async Task Direct_RemoveTakesOnlyWhatWasWritten()
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user);
        await DirectAsync(user, rep, "e4 e5 Nf3 Nc6 Bc4 Bc5");

        await Assert.ThrowsAsync<ConflictException>(() => _service.RemoveAsync(user, rep, Line("e4 e5 Nf3 Nc6 Bb5"), dryRun: false));
        Assert.Equal(1, (await _service.RemoveAsync(user, rep, Line("e4 e5 Nf3 Nc6 Bc4"), dryRun: true)).RemovedLines);
        Assert.Contains("Bc4", (await FilesAsync(rep))[0].PgnContent);
        Assert.Equal(1, (await _service.RemoveAsync(user, rep, Line("e4 e5 Nf3 Nc6 Bc4"), dryRun: false)).RemovedLines);
        Assert.Equal(CoursePgn.Trim(), Assert.Single(await FilesAsync(rep)).PgnContent.Trim());
    }

    [Theory]
    [InlineData("12345", "kurs.pgn", false)]
    [InlineData(null, "chessable-12345.pgn", false)]
    [InlineData(null, "chessly-spanisch.pgn", false)]
    [InlineData(null, "kurs.pgn", true)]
    public async Task Direct_CourseOrLocked_GoesToTheSupplementInstead(string? courseId, string fileName, bool locked)
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user, locked: locked);
        var stored = await _db.Repertoires.Include(r => r.Files).SingleAsync(r => r.Id == rep);
        (stored.ChessableCourseId, stored.OwnLinesAllowed) = (courseId, locked);
        stored.Files.Single().FileName = fileName;
        await _db.SaveChangesAsync();

        await DirectAsync(user, rep, "d4 d5");

        var files = await FilesAsync(rep);
        Assert.Equal(CoursePgn, files.Single(f => !f.IsOwnLines).PgnContent);
        Assert.Contains("1. d4 d5", files.Single(f => f.IsOwnLines).PgnContent);
        Assert.False((await TestServices.Repertoire(_db).GetByIdAsync(rep, user)).DirectAllowed);
    }

    [Fact]
    public async Task Direct_SeveralFiles_WritesWhereTheLineBelongs()
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user);
        const string second = "[Event \"Zwei\"]\n[Black \"Damengambit\"]\n\n1. d4 d5 2. c4 e6 *\n";
        _db.RepertoireFiles.Add(new RepertoireFile { RepertoireId = rep, FileName = "zwei.pgn", PgnContent = second });
        await _db.SaveChangesAsync();

        await DirectAsync(user, rep, "d4 d5 c4 c6");

        var files = await FilesAsync(rep);
        Assert.Equal(CoursePgn, files[0].PgnContent);
        Assert.StartsWith(second, files[1].PgnContent);
        Assert.Equal(2, files.Count);
    }

    [Fact]
    public async Task Direct_OnlyTheOwnerSeesTheTag_AndNoDownloadCarriesIt()
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user);
        await DirectAsync(user, rep, "d4 d5");
        var service = TestServices.Repertoire(_db);

        Assert.True((await service.GetByIdAsync(rep, user)).DirectAllowed);
        Assert.Contains(DirectLines.Tag, await service.GetCombinedPgnAsync(rep, user, tagOwn: true));
        Assert.DoesNotContain("RookHubOwn", await service.GetCombinedPgnAsync(rep, user));
        Assert.DoesNotContain("RookHubOwn", (await service.DownloadFileAsync(rep, (await FilesAsync(rep))[0].Id, user)).Content);
    }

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
    public async Task Save_Extending_MovesStateOfAllUsers_AndReplacesAnOutdatedNewKey()
    {
        var owner = await UserAsync();
        var friend = await UserAsync("friend");
        var rep = await RepertoireAsync(owner);
        await SaveAsync(owner, rep, "d4 d5");
        var (oldKey, newKey) = (Key("d4 d5"), Key("d4 d5 c4"));
        var later = DateTime.UtcNow.AddDays(30);
        _db.RepertoireCardStates.AddRange(
            new RepertoireCardState { UserId = owner, RepertoireId = rep, CardKey = oldKey, Level = 4, InPool = true, DueAt = later },
            new RepertoireCardState { UserId = friend, RepertoireId = rep, CardKey = oldKey, Level = 7, DueAt = later },
            new RepertoireCardState { UserId = friend, RepertoireId = rep, CardKey = newKey, Level = 1, DueAt = later });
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
        Assert.True(cards[1].DueAt <= DateTime.UtcNow);
        var marks = await _db.RepertoireFlashcardMarks.AsNoTracking().OrderBy(m => m.UserId).ToListAsync();
        Assert.Equal(new[] { (owner, newKey), (friend, newKey) }, marks.Select(m => (m.UserId, m.LineKey)));
        Assert.DoesNotContain("1. d4 d5 *", (await FilesAsync(rep))[1].PgnContent);
    }

    /// <summary>Trägt schon eine andere Linie die neue Zugfolge (hier: dieselben Züge für Schwarz), gehört der Stand ihr.</summary>
    [Fact]
    public async Task Save_Extending_KeepsTheStateOfAnotherLineWithTheSameMoves()
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user);
        await SaveAsync(user, rep, "d4 d5 c4", "b");
        await SaveAsync(user, rep, "d4 d5");
        var (oldKey, newKey) = (Key("d4 d5"), Key("d4 d5 c4"));
        _db.RepertoireCardStates.AddRange(
            new RepertoireCardState { UserId = user, RepertoireId = rep, CardKey = oldKey, Level = 7 },
            new RepertoireCardState { UserId = user, RepertoireId = rep, CardKey = newKey, Level = 3 });
        await _db.SaveChangesAsync();

        Assert.Equal("extended", (await SaveAsync(user, rep, "d4 d5 c4")).Result);

        var card = await _db.RepertoireCardStates.AsNoTracking().SingleAsync();
        Assert.Equal((newKey, 3), (card.CardKey, card.Level));
    }

    /// <summary>Verlängert und wieder gekürzt: der Lernstand geht beide Wege mit, für jeden Nutzer; ein alter Stand unter dem
    /// kurzen Schlüssel gilt nicht mehr.</summary>
    [Fact]
    public async Task Remove_CopiesStateOfAllUsersToTheShortenedLine()
    {
        var owner = await UserAsync();
        var friend = await UserAsync("friend");
        var rep = await RepertoireAsync(owner);
        await SaveAsync(owner, rep, "d4 d5 c4");
        var (rest, full) = (Key("d4 d5 c4"), Key("d4 d5 c4 e6 Nc3"));
        _db.RepertoireCardStates.Add(new RepertoireCardState { UserId = owner, RepertoireId = rep, CardKey = rest, Level = 8, InPool = true, Reps = 9 });
        _db.RepertoireFlashcardMarks.Add(new RepertoireFlashcardMark { UserId = owner, RepertoireId = rep, LineKey = rest });
        await _db.SaveChangesAsync();
        await SaveAsync(owner, rep, "d4 d5 c4 e6 Nc3");
        var due = DateTime.UtcNow.AddDays(20);
        _db.RepertoireCardStates.AddRange(
            new RepertoireCardState { UserId = friend, RepertoireId = rep, CardKey = full, Level = 5, Paused = true, DueAt = due },
            new RepertoireCardState { UserId = friend, RepertoireId = rep, CardKey = rest, Level = 1 });
        await _db.SaveChangesAsync();

        await RemoveAsync(owner, rep, "d4 d5 c4 e6");

        var cards = await _db.RepertoireCardStates.AsNoTracking().Where(c => c.CardKey == rest).OrderBy(c => c.UserId).ToListAsync();
        Assert.Equal(new[] { (owner, 8, true, false, 9), (friend, 5, false, true, 0) }, cards.Select(c => (c.UserId, c.Level, c.InPool, c.Paused, c.Reps)));
        Assert.Equal(due, cards[1].DueAt);
        Assert.Equal(2, await _db.RepertoireCardStates.CountAsync(c => c.CardKey == full));   // für „Rückgängig“
        Assert.Equal(new[] { full, rest }.Order(), (await _db.RepertoireFlashcardMarks.Select(m => m.LineKey).ToListAsync()).Order());
    }

    /// <summary>Verlängern macht sofort fällig, Kürzen nimmt das zurück: fällig wie nach dem letzten Training, mit den Intervallen
    /// des Repertoires vor denen des Nutzers vor der Vorgabe (Stufe 2 = 10 h).</summary>
    [Theory]
    [InlineData(null, null, 10)]
    [InlineData(null, 30.0, 30)]
    [InlineData(50.0, 30.0, 50)]
    public async Task ExtendThenRemove_IsDueAsAfterTheLastReview(double? repertoireHours, double? userHours, int expectedHours)
    {
        static string Intervals(double hours) =>
            "[" + string.Join(",", Enumerable.Repeat($"{{\"value\":{hours},\"unit\":\"h\"}}", 9)) + "]";
        var user = await UserAsync();
        var rep = await RepertoireAsync(user);
        await SaveAsync(user, rep, "d4 d5 c4");
        var reviewed = DateTime.UtcNow.AddHours(-1);
        _db.RepertoireCardStates.Add(new RepertoireCardState
        {
            UserId = user, RepertoireId = rep, CardKey = Key("d4 d5 c4"), Level = 2, InPool = true,
            LastReviewedAt = reviewed, DueAt = reviewed.AddHours(expectedHours),
        });
        if (userHours is { } u) _db.RepertoireSrSettings.Add(new RepertoireSrSettings { UserId = user, IntervalsJson = Intervals(u) });
        if (repertoireHours is { } r) (await _db.Repertoires.SingleAsync(x => x.Id == rep)).SrIntervalsJson = Intervals(r);
        await _db.SaveChangesAsync();

        await SaveAsync(user, rep, "d4 d5 c4 e6 Nc3");
        Assert.True((await _db.RepertoireCardStates.AsNoTracking().SingleAsync()).DueAt <= DateTime.UtcNow);
        await RemoveAsync(user, rep, "d4 d5 c4 e6");

        var card = await _db.RepertoireCardStates.AsNoTracking().SingleAsync(c => c.CardKey == Key("d4 d5 c4"));
        Assert.Equal((2, reviewed, reviewed.AddHours(expectedHours)), (card.Level, card.LastReviewedAt!.Value, card.DueAt));
    }

    [Fact]
    public async Task Remove_SeveralLines_TheHighestLevelCounts()
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user);
        await SaveAsync(user, rep, "d4 d5 c4 e6 Nc3");
        await SaveAsync(user, rep, "d4 d5 c4 c6");
        _db.RepertoireCardStates.AddRange(
            new RepertoireCardState { UserId = user, RepertoireId = rep, CardKey = Key("d4 d5 c4 e6 Nc3"), Level = 2 },
            new RepertoireCardState { UserId = user, RepertoireId = rep, CardKey = Key("d4 d5 c4 c6"), Level = 6 });
        await _db.SaveChangesAsync();

        await RemoveAsync(user, rep, "d4 d5 c4");

        Assert.Equal(6, (await _db.RepertoireCardStates.SingleAsync(c => c.CardKey == Key("d4 d5"))).Level);
    }

    /// <summary>Hat eine Linie der anderen Farbe genau die Züge des Rests, gehört der Stand darunter ihr.</summary>
    [Fact]
    public async Task Remove_KeepsTheStateOfAnotherLineWithTheRest()
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user);
        await SaveAsync(user, rep, "d4 d5", "b");
        await SaveAsync(user, rep, "d4 d5 c4");
        _db.RepertoireCardStates.AddRange(
            new RepertoireCardState { UserId = user, RepertoireId = rep, CardKey = Key("d4 d5"), Level = 3 },
            new RepertoireCardState { UserId = user, RepertoireId = rep, CardKey = Key("d4 d5 c4"), Level = 8 });
        await _db.SaveChangesAsync();

        await RemoveAsync(user, rep, "d4 d5 c4");

        Assert.Equal(3, (await _db.RepertoireCardStates.SingleAsync(c => c.CardKey == Key("d4 d5"))).Level);
    }

    private Task<OwnLineRemovalDto> RemoveAsync(int userId, int repertoireId, string moves, string color = "w", bool dryRun = false) =>
        _service.RemoveAsync(userId, repertoireId, new OwnLineDto { Moves = [.. moves.Split(' ')], Color = color }, dryRun);

    private async Task<string> OwnAsync(int id) => (await FilesAsync(id)).Single(f => f.IsOwnLines).PgnContent;

    private static List<string> MovesOf(string pgn) =>
        pgn.Split('\n').Where(l => l.StartsWith("1. ")).Select(l => l.TrimEnd(' ', '*')).ToList();

    [Fact]
    public async Task Remove_CutsEveryOwnLineAtThatMove_AndKeepsOneShortenedLine()
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user);
        await SaveAsync(user, rep, "d4 d5 c4 e6");
        await SaveAsync(user, rep, "d4 d5 c4 c6");
        await SaveAsync(user, rep, "c4 e5");

        var result = await RemoveAsync(user, rep, "d4 d5 c4");

        Assert.Equal(2, result.RemovedLines);
        Assert.Equal(new[] { "1. d4 d5", "1. c4 e5" }, MovesOf(await OwnAsync(rep)));
        var files = await FilesAsync(rep);
        Assert.Equal(CoursePgn, files[0].PgnContent);
        Assert.Equal(System.Text.Encoding.UTF8.GetByteCount(files[1].PgnContent), files[1].FileSize);
        Assert.True((await StoredAsync(rep)).UpdatedAt > Old);
    }

    [Theory]
    [InlineData("e4 e5 Nf3 Nc6 Bc4", "e4 e5 Nf3")]   // Rest „e4 e5“ ist Anfang der Kurslinie
    [InlineData("d4", "d4")]                          // nichts bleibt übrig
    public async Task Remove_DropsAShortenedLineThatIsCoveredOrEmpty_AndKeepsTheFileRow(string line, string remove)
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user);
        await SaveAsync(user, rep, line);

        var result = await RemoveAsync(user, rep, remove);

        Assert.Equal(1, result.RemovedLines);
        var own = (await FilesAsync(rep))[1];
        Assert.True(own.IsOwnLines);
        Assert.Equal("", own.PgnContent);
        Assert.Equal(0, own.FileSize);
    }

    [Fact]
    public async Task Remove_InACourse_KeepsTheRestTheCourseLineCovers()
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user);
        (await _db.Repertoires.SingleAsync(r => r.Id == rep)).ChessableCourseId = "12345";
        await _db.SaveChangesAsync();
        await SaveAsync(user, rep, "e4 e5 Nf3 Nc6 Bc4");

        await RemoveAsync(user, rep, "e4 e5 Nf3 Nc6 Bc4");

        Assert.Equal(new[] { "1. e4 e5 2. Nf3 Nc6" }, MovesOf(await OwnAsync(rep)));
    }

    [Theory]
    [InlineData("e4 e5 Nf3", "w")]   // nur in der hochgeladenen Datei
    [InlineData("g3", "w")]          // nirgends
    [InlineData("d4 d5", "b")]       // Linie der anderen Farbe
    public async Task Remove_WithoutAnOwnLine_Is409NotOwnLine(string moves, string color)
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user);
        await SaveAsync(user, rep, "d4 d5");
        var before = await OwnAsync(rep);

        var ex = await Assert.ThrowsAsync<ConflictException>(() => RemoveAsync(user, rep, moves, color));

        Assert.Equal("not_own_line", ex.Code);
        Assert.Equal(before, await OwnAsync(rep));
    }

    [Fact]
    public async Task Remove_DryRun_CountsAndWritesNothing()
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user);
        await SaveAsync(user, rep, "d4 d5");
        var before = (await OwnAsync(rep), (await StoredAsync(rep)).UpdatedAt);

        var result = await RemoveAsync(user, rep, "d4", dryRun: true);

        Assert.Equal((1, (OwnLinesUndoDto?)null), (result.RemovedLines, result.Undo));
        Assert.Equal(before, (await OwnAsync(rep), (await StoredAsync(rep)).UpdatedAt));
    }

    [Theory]
    [InlineData("d4 d5 c4 e6", "d4 d5 c4")]   // verkürzt
    [InlineData("d4 d5", "d4")]               // eigene Datei wird leer
    public async Task Restore_AfterRemove_IsByteIdentical_AndKeepsLineState(string line, string remove)
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user);
        await SaveAsync(user, rep, line);
        _db.RepertoireCardStates.Add(new RepertoireCardState { UserId = user, RepertoireId = rep, CardKey = Key(line), Level = 4 });
        _db.RepertoireFlashcardMarks.Add(new RepertoireFlashcardMark { UserId = user, RepertoireId = rep, LineKey = Key(line) });
        await _db.SaveChangesAsync();
        var before = await OwnAsync(rep);

        var removed = await RemoveAsync(user, rep, remove);
        var web = new System.Text.Json.JsonSerializerOptions(System.Text.Json.JsonSerializerDefaults.Web);
        var undo = System.Text.Json.JsonSerializer.Deserialize<OwnLinesUndoDto>(
            System.Text.Json.JsonSerializer.Serialize(removed.Undo, web), web)!;
        await _service.RestoreAsync(user, rep, undo);

        Assert.Equal(before, await OwnAsync(rep));
        Assert.Equal(4, (await _db.RepertoireCardStates.AsNoTracking().SingleAsync(c => c.CardKey == Key(line))).Level);
        Assert.True(await _db.RepertoireFlashcardMarks.AnyAsync(m => m.LineKey == Key(line)));
        var again = await Assert.ThrowsAsync<ConflictException>(() => _service.RestoreAsync(user, rep, undo));
        Assert.Equal("changed_since", again.Code);
    }

    [Theory]
    [InlineData(true, RepertoireWriteTarget.White, "own_edits_locked")]
    [InlineData(false, RepertoireWriteTarget.None, "not_write_target")]
    public async Task RemoveAndRestore_CheckLockThenTarget(bool locked, RepertoireWriteTarget target, string code)
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user, target, locked);

        var remove = await Assert.ThrowsAsync<ConflictException>(() => RemoveAsync(user, rep, "e5"));
        var restore = await Assert.ThrowsAsync<ConflictException>(
            () => _service.RestoreAsync(user, rep, new OwnLinesUndoDto("kein PGN", default)));

        Assert.Equal((code, code), (remove.Code, restore.Code));
    }

    [Fact]
    public async Task RemoveAndRestore_Foreign_Is404()
    {
        var owner = await UserAsync();
        var friend = await UserAsync("friend");
        var rep = await RepertoireAsync(owner);

        await Assert.ThrowsAsync<NotFoundException>(() => RemoveAsync(friend, rep, "e4"));
        await Assert.ThrowsAsync<NotFoundException>(
            () => _service.RestoreAsync(friend, rep, new OwnLinesUndoDto("1. e4 *", Old)));
    }

    [Theory]
    [InlineData("")]
    [InlineData("nur Text")]
    [InlineData("1. e4 e5 *\0")]
    [InlineData("zu gross")]
    // In dieser Form schreibt der Server nie; das nächste Speichern oder Entfernen verlöre es still.
    [InlineData("[Event \"A\"]\n\n{Einleitung} 1. d4 d5 *\n")]
    [InlineData("[Event \"A\"]\n\n1. d4 {[%info]} d5 *\n")]
    [InlineData("[Event \"A\"]\n\n1. d4 {eins} {zwei} d5 *\n")]
    [InlineData("[Event \"A\"]\n\n1. d4 {offen d5 *\n")]
    [InlineData("[Event \"A\"]\n\n1. d4 d5 ; Kommentar\n*\n")]
    [InlineData("[Event \"A\"]\n\n1. d4 (1. e4 e5) d5 *\n")]
    [InlineData("[Event \"A\"]\n\n1. d4 $99 d5 *\n")]
    [InlineData("[Event \"A\"]\n\n1. d4 d5! *\n")]
    [InlineData("Vorspann\n[Event \"A\"]\n\n1. d4 d5 *\n")]
    public async Task Restore_ChecksThePgnLikeAnUpload(string pgn)
    {
        if (pgn == "zu gross") pgn = "1. e4 {" + new string('ä', (int)(RepertoireService.MaxFileSize / 2)) + "} *";
        var user = await UserAsync();
        var rep = await RepertoireAsync(user);

        await Assert.ThrowsAsync<DomainValidationException>(
            () => _service.RestoreAsync(user, rep, new OwnLinesUndoDto(pgn, Old)));

        Assert.Single(await FilesAsync(rep));
    }

    [Fact]
    public async Task Restore_WritesOnlyTheOwnFile_EvenWithoutOne()
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user);

        await _service.RestoreAsync(user, rep, new OwnLinesUndoDto("1. d4 d5 *\n", Old));

        var files = await FilesAsync(rep);
        Assert.Equal(CoursePgn, files[0].PgnContent);
        Assert.Equal(("eigene-zuege.pgn", true, "1. d4 d5 *\n"), (files[1].FileName, files[1].IsOwnLines, files[1].PgnContent));
    }

    /// <summary>Alles, was der Server selbst schreibt, lässt sich auch zurückholen — samt Sonderzeichen in den Köpfen.</summary>
    [Fact]
    public async Task Restore_AcceptsEverythingTheServerWrites()
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user);
        (await _db.Repertoires.SingleAsync(r => r.Id == rep)).Name = "[Mein] {Rep} (1; $2) \"x\\y\"";
        await _db.SaveChangesAsync();
        string[] castling = ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5", "O-O", "Nf6"];
        string[] promotion = ["b4", "a5", "bxa5", "b6", "axb6", "c6", "b7", "c5", "bxa8=Q", "c4"];
        foreach (var moves in new[] { castling, promotion, ["e4", "f6", "d4", "g5", "Qh5#"] })
            await _service.SaveAsync(user, rep, new SaveOwnLineDto { Moves = [.. moves], Color = "w", Chapter = "K {1} (2); $3 ü" });
        await SaveAsync(user, rep, "d4 d5", "b");
        await _service.SaveAsync(user, rep, new SaveOwnLineDto
        {
            Moves = ["d4", "d5", "c4"], Color = "w",
            Notes = [new() { Ply = 3, Sign = "!?", Evaluation = "+−", Comment = " Zeile 1;\r\n[Event \"x\"] {(1. e4) $5 [%info]} 2. Zug 😀\0" }, new() { Ply = 1, Comment = "}" }],
        });
        var before = await OwnAsync(rep);
        Assert.Contains("1. d4 {)} d5 2. c4 $5 $18 {Zeile 1; (Event \"x\") ((1. e4) $5 (%info)) 2. Zug 😀} *", before);

        await _service.RestoreAsync(user, rep, (await RemoveAsync(user, rep, "d4 d5 c4")).Undo!);

        Assert.Equal(before, await OwnAsync(rep));
    }

    [Fact]
    public async Task Note_IsWrittenIntoEveryOwnLineWithTheMove_AndKeepsTheIndexFresh()
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user);
        await SaveAsync(user, rep, "d4 d5 c4 e6");
        await SaveAsync(user, rep, "d4 d5 c4 c6");
        await SaveAsync(user, rep, "d4 d5 Nf3");
        var stored = await StoredAsync(rep);
        _db.RepertoireIndexStates.Add(new RepertoireIndexState
        {
            RepertoireId = rep, Complete = true, Version = RepertoirePositionIndexer.CurrentVersion, SourceUpdatedAt = stored.UpdatedAt,
        });
        await _db.SaveChangesAsync();
        var dto = new OwnLineDto { Moves = ["d4", "d5", "c4"], Color = "w" };

        var set = await _service.NoteAsync(user, rep, dto, new OwnLineNoteDto { Sign = "!", Evaluation = "", Comment = "Damengambit" });

        Assert.Equal(("!", null, "Damengambit"), (set.Sign, set.Evaluation, set.Comment));
        Assert.Equal(new[] { "1. d4 d5 2. c4 $1 {Damengambit} e6", "1. d4 d5 2. c4 $1 {Damengambit} c6", "1. d4 d5 2. Nf3" }, MovesOf(await OwnAsync(rep)));
        var after = await StoredAsync(rep);
        Assert.True(after.UpdatedAt > stored.UpdatedAt);
        Assert.True(RepertoirePositionIndexer.IsFresh(await _db.RepertoireIndexStates.AsNoTracking().SingleAsync(), after.UpdatedAt));
        var read = await _service.NoteAsync(user, rep, dto, null);
        Assert.Equal(("!", null, "Damengambit"), (read.Sign, read.Evaluation, read.Comment));
        await _service.NoteAsync(user, rep, dto, new OwnLineNoteDto { Sign = "!", Comment = "Damengambit" });
        Assert.Equal(after.UpdatedAt, (await StoredAsync(rep)).UpdatedAt);

        await _service.NoteAsync(user, rep, dto, new OwnLineNoteDto());
        Assert.DoesNotContain("$", await OwnAsync(rep));
        Assert.DoesNotContain("{", await OwnAsync(rep));
    }

    /// <summary>Notiz an einem Kurszug: der Kurs bleibt, wie er ist, gelernt wird nichts zusätzlich, und der Index sieht sie nicht.</summary>
    [Fact]
    public async Task Note_OnACourseMove_LiesInTheSupplementAndIsNoLine()
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user, RepertoireWriteTarget.None);
        await new RepertoirePositionIndexer(_db).IndexAsync(rep, CancellationToken.None);
        var dto = new OwnLineDto { Moves = ["e4", "e5", "Nf3"], Color = "w", Supplement = true };
        Assert.Null((await _service.NoteAsync(user, rep, dto, null)).Comment);

        await _service.NoteAsync(user, rep, dto, new OwnLineNoteDto { Sign = "!", Comment = "Greift e5 an" });

        var files = await FilesAsync(rep);
        Assert.Equal((CoursePgn, 2), (files[0].PgnContent, files.Count));
        Assert.Contains("1. e4 e5 2. Nf3 $1 {Greift e5 an} *", files[1].PgnContent);
        Assert.Contains("[White \"Info | ", files[1].PgnContent);
        Assert.Contains("[Black \"Spanisch\"]", files[1].PgnContent);
        Assert.True(OwnLineNotes.IsOwnForm(files[1].PgnContent));
        Assert.Equal("Greift e5 an", (await _service.NoteAsync(user, rep, dto, null)).Comment);
        Assert.True(RepertoirePositionIndexer.IsFresh(await _db.RepertoireIndexStates.AsNoTracking().SingleAsync(), (await StoredAsync(rep)).UpdatedAt));
        var index = RepertoirePositionIndexer.Build(rep, files.Select(f => f.PgnContent), 1);
        Assert.False(Assert.Single(index.Lines).IsOwn);

        // Eine eigene Linie danach übernimmt sie und steht vor ihr; die Nummern der Linien bleiben richtig.
        await _service.SaveAsync(user, rep, new SaveOwnLineDto { Moves = ["e4", "e5", "Nf3", "d6"], Color = "w", Supplement = true });
        var own = (await FilesAsync(rep))[1].PgnContent;
        Assert.True(own.IndexOf("2. Nf3 $1 {Greift e5 an} d6", StringComparison.Ordinal) is > 0 and var line && line < own.IndexOf(OwnLineNotes.NoteTag, StringComparison.Ordinal));

        await _service.NoteAsync(user, rep, dto, new OwnLineNoteDto());
        own = (await FilesAsync(rep))[1].PgnContent;
        Assert.DoesNotContain(OwnLineNotes.NoteTag, own);
        Assert.DoesNotContain("{", own);
    }

    [Theory]
    [InlineData("e4 e5 Nf3", false)]   // ohne „supplement“ wie bisher nur eigene Züge
    [InlineData("e4 e5 Bc4", true)]    // steht weder im Kurs noch in der Ergänzung
    public async Task Note_OnAMoveOutsideTheSupplement_IsRefused(string moves, bool supplement)
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user);
        var dto = new OwnLineDto { Moves = [.. moves.Split(' ')], Color = "w", Supplement = supplement };

        var error = await Assert.ThrowsAsync<ConflictException>(() => _service.NoteAsync(user, rep, dto, new OwnLineNoteDto { Comment = "x" }));

        Assert.Equal("not_own_line", error.Code);
    }

    /// <summary>Die letzte Notiz weg: die Datei bleibt leer stehen, wie nach dem Entfernen der letzten Linie.</summary>
    [Fact]
    public async Task Note_OnACourseMove_Removed_LeavesAnEmptyFile()
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user);
        var dto = new OwnLineDto { Moves = ["e4"], Color = "w", Supplement = true };
        await _service.NoteAsync(user, rep, dto, new OwnLineNoteDto { Comment = "Raum" });
        await _service.NoteAsync(user, rep, dto, new OwnLineNoteDto());
        Assert.Equal("", (await FilesAsync(rep))[1].PgnContent);
    }

    /// <summary>Der Baum zeigt ein geändertes Zeichen sofort; die Zeichen der Kursdatei bleiben unberührt.</summary>
    [Fact]
    public async Task Note_ReplacesTheSignsOfTheOwnLinesInTheIndex()
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user);
        await SaveAsync(user, rep, "d4 d5 c4 e6");
        await SaveAsync(user, rep, "d4 d5 c4 c6");
        var indexer = new RepertoirePositionIndexer(_db);
        await indexer.IndexAsync(rep, CancellationToken.None);
        _db.RepertoireIndexMarks.Add(new RepertoireIndexMark { KeyHash = 1, RepertoireId = rep, GameIndex = 0, Uci = "e2e4", Sign = 2 });
        await _db.SaveChangesAsync();
        var dto = new OwnLineDto { Moves = ["d4", "d5", "c4"], Color = "w" };
        async Task<string[]> OwnMarksAsync() => (await _db.RepertoireIndexMarks.AsNoTracking().OrderBy(m => m.GameIndex).ToListAsync())
            .Select(m => $"{m.Uci} {m.Sign} {m.Evaluation}").ToArray();

        await _service.NoteAsync(user, rep, dto, new OwnLineNoteDto { Sign = "!", Evaluation = "±" });
        Assert.Equal(["e2e4 2 0", "c2c4 1 16", "c2c4 1 16"], await OwnMarksAsync());
        await _service.NoteAsync(user, rep, dto, new OwnLineNoteDto { Sign = "?!" });
        Assert.Equal(["e2e4 2 0", "c2c4 6 0", "c2c4 6 0"], await OwnMarksAsync());

        var state = await _db.RepertoireIndexStates.AsNoTracking().SingleAsync();
        Assert.True(RepertoirePositionIndexer.IsFresh(state, (await StoredAsync(rep)).UpdatedAt));
        Assert.Equal(RepertoireMarkIndex.CurrentVersion, state.MarksVersion);
    }

    /// <summary>Der Zugpfad zeigt an jedem Zug, was dort steht, mit einer einzigen Anfrage.</summary>
    [Fact]
    public async Task Note_Read_NamesTheNotesOnTheWay()
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user);
        await SaveAsync(user, rep, "d4 d5 c4 e6");
        OwnLineDto To(params string[] moves) => new() { Moves = [.. moves], Color = "w" };
        await _service.NoteAsync(user, rep, To("d4"), new OwnLineNoteDto { Sign = "!?", Evaluation = "±" });
        await _service.NoteAsync(user, rep, To("d4", "d5", "c4", "e6"), new OwnLineNoteDto { Comment = "Weiter hinten" });

        var read = await _service.NoteAsync(user, rep, To("d4", "d5", "c4"), null);

        Assert.Null(read.Sign);
        var first = Assert.Single(read.Path);
        Assert.Equal((1, "!?", "±"), (first.Ply, first.Sign, first.Evaluation));
    }

    [Fact]
    public async Task Note_OnAnOutdatedIndex_LeavesItOutdated()
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user);
        await SaveAsync(user, rep, "d4 d5");
        _db.RepertoireIndexStates.Add(new RepertoireIndexState { RepertoireId = rep, Complete = true, Version = RepertoirePositionIndexer.CurrentVersion, SourceUpdatedAt = Old });
        await _db.SaveChangesAsync();

        await _service.NoteAsync(user, rep, new OwnLineDto { Moves = ["d4"], Color = "w" }, new OwnLineNoteDto { Sign = "!" });

        Assert.Equal(Old, (await _db.RepertoireIndexStates.AsNoTracking().SingleAsync()).SourceUpdatedAt);
    }

    [Theory]
    [InlineData("e4", "w", "not_own_line")]      // steht nur im Kurs
    [InlineData("d4 d5", "b", "not_own_line")]   // eigene Linie der anderen Farbe
    [InlineData("d4 d5 Kxe9", "w", null)]
    public async Task Note_OnlyOnOwnMoves(string moves, string color, string? code)
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user);
        await SaveAsync(user, rep, "d4 d5");
        var before = await OwnAsync(rep);
        var dto = new OwnLineDto { Moves = [.. moves.Split(' ')], Color = color };

        var note = new OwnLineNoteDto { Sign = "!" };
        if (code == null) await Assert.ThrowsAsync<DomainValidationException>(() => _service.NoteAsync(user, rep, dto, note));
        else Assert.Equal(code, (await Assert.ThrowsAsync<ConflictException>(() => _service.NoteAsync(user, rep, dto, note))).Code);
        await Assert.ThrowsAsync<NotFoundException>(async () => await _service.NoteAsync(await UserAsync("friend"), rep, dto, null));
        Assert.Equal(before, await OwnAsync(rep));
    }

    [Theory]
    [InlineData(0, "!", null)]
    [InlineData(3, "!", null)]
    [InlineData(1, "!!!", null)]
    [InlineData(1, null, "+-")]
    public async Task Save_InvalidNote_Is400(int ply, string? sign, string? evaluation)
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user);

        await Assert.ThrowsAsync<DomainValidationException>(() => _service.SaveAsync(user, rep, new SaveOwnLineDto
        {
            Moves = ["d4", "d5"], Color = "w", Notes = [new() { Ply = ply, Sign = sign, Evaluation = evaluation }],
        }));

        Assert.Single(await FilesAsync(rep));
    }

    [Fact]
    public async Task Save_NullInNotes_Is400()
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user);

        await Assert.ThrowsAsync<DomainValidationException>(() => _service.SaveAsync(user, rep, new SaveOwnLineDto { Moves = ["d4"], Color = "w", Notes = [null!] }));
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
