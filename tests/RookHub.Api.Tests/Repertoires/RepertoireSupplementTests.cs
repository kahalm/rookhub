using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Repertoires;

namespace RookHub.Api.Tests.Repertoires;

/// <summary>„Ergänzungen“: eigene Züge zu genau diesem Repertoire, auch ohne Schreibziel und trotz Sperre, und beim Teilen privat.</summary>
public class RepertoireSupplementTests : IDisposable
{
    private const string Course = "[Event \"Kurs\"]\n[White \"Linie\"]\n[Black \"Italienisch\"]\n[ChessableColor \"white\"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4 *\n";

    private readonly AppDbContext _db;
    private readonly RepertoireService _repertoires;
    private readonly RepertoireOwnLinesService _own;
    private readonly RepertoireTrainingService _training;

    public RepertoireSupplementTests()
    {
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        _repertoires = TestServices.Repertoire(_db);
        _own = new RepertoireOwnLinesService(_db, _repertoires);
        _training = new RepertoireTrainingService(_db);
    }

    public void Dispose() => _db.Dispose();

    private async Task<int> UserAsync(string name = "owner")
    {
        var user = new AppUser { Username = name, Email = $"{name}@test.com", PasswordHash = "x" };
        _db.AppUsers.Add(user);
        await _db.SaveChangesAsync();
        return user.Id;
    }

    private async Task<int> RepertoireAsync(int userId, Action<Repertoire>? change = null)
    {
        var rep = new Repertoire { UserId = userId, Name = "Italienisch", ChessableCourseId = "1" };
        change?.Invoke(rep);
        rep.Files.Add(new RepertoireFile { FileName = "kurs.pgn", PgnContent = Course, FileSize = Course.Length });
        _db.Repertoires.Add(rep);
        await _db.SaveChangesAsync();
        return rep.Id;
    }

    private async Task<int> ShareAsync(int rep, int owner)
    {
        var friend = await UserAsync("friend");
        _db.RepertoireShares.Add(new RepertoireShare { RepertoireId = rep, OwnerId = owner, RecipientId = friend });
        await _db.SaveChangesAsync();
        return friend;
    }

    private Task<OwnLineResultDto> SaveAsync(int user, int rep, string moves, string color = "w") =>
        _own.SaveAsync(user, rep, new SaveOwnLineDto { Moves = [.. moves.Split(' ')], Color = color, Supplement = true });

    [Fact]
    public async Task Save_WithoutWriteTarget_GoesToTheSupplement_AndCanBeUndone()
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user);

        Assert.Equal("added", (await SaveAsync(user, rep, "e4 e5 Nf3 Nc6 Bb5")).Result);
        Assert.Equal(RepertoireWriteTarget.None, (await _db.Repertoires.AsNoTracking().SingleAsync()).WriteTarget);
        var file = await _db.RepertoireFiles.AsNoTracking().SingleAsync(f => f.IsOwnLines);
        Assert.Contains("Bb5", file.PgnContent);

        var removed = await _own.RemoveAsync(user, rep, new OwnLineDto { Moves = ["e4", "e5", "Nf3", "Nc6", "Bb5"], Color = "w", Supplement = true }, false);
        Assert.Equal(1, removed.RemovedLines);
        Assert.True(removed.Undo!.Supplement);
        await _own.RestoreAsync(user, rep, removed.Undo);
        Assert.Contains("Bb5", await _repertoires.GetCombinedPgnAsync(rep, user, onlyOwnLines: true));
    }

    [Fact]
    public async Task Remove_Whole_LeavesNoRest_AndNoLongerLine()
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user);
        await SaveAsync(user, rep, "e4 e5 Nf3 Nc6 Bb5");
        await SaveAsync(user, rep, "d4 d5 c4");
        OwnLineDto Line(string moves) => new() { Moves = [.. moves.Split(' ')], Color = "w", Supplement = true };

        // Genau diese Linie: ein Anfang davon ist keine.
        Assert.Equal("not_own_line", (await Assert.ThrowsAsync<ConflictException>(() => _own.RemoveAsync(user, rep, Line("d4 d5"), false, whole: true))).Code);
        var removed = await _own.RemoveAsync(user, rep, Line("d4 d5 c4"), false, whole: true);
        var own = await _repertoires.GetCombinedPgnAsync(rep, user, onlyOwnLines: true);
        Assert.DoesNotContain("d4", own);
        Assert.Contains("Bb5", own);
        await _own.RestoreAsync(user, rep, removed.Undo!);
        Assert.Contains("c4", await _repertoires.GetCombinedPgnAsync(rep, user, onlyOwnLines: true));
    }

    [Fact]
    public async Task CombinedPgn_MarksOwnLines_OnlyForTheOwner()
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user);
        await SaveAsync(user, rep, "d4 d5 c4");
        var friend = await ShareAsync(rep, user);
        Assert.Contains(RepertoireService.OwnLineTag, await _repertoires.GetCombinedPgnAsync(rep, user, tagOwn: true));
        var theirs = await _repertoires.GetCombinedPgnAsync(rep, friend, tagOwn: true);
        Assert.Contains("c4", theirs);
        Assert.DoesNotContain("RookHubOwn", theirs);
    }

    [Fact]
    public async Task Save_LineOfTheCourse_ChangesNothing()
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user);
        Assert.Equal("unchanged", (await SaveAsync(user, rep, "e4 e5 Nf3")).Result);
        Assert.Single(await _db.RepertoireFiles.AsNoTracking().ToListAsync());
    }

    [Theory]
    [InlineData(false, false)]
    [InlineData(true, true)]
    public async Task Save_Locked_OnlyWhenAllowed(bool allowed, bool works)
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user, r => { r.OwnEditsLocked = true; r.OwnLinesAllowed = allowed; });

        if (works) Assert.Equal("added", (await SaveAsync(user, rep, "d4 d5")).Result);
        else Assert.Equal("own_edits_locked", (await Assert.ThrowsAsync<ConflictException>(() => SaveAsync(user, rep, "d4 d5"))).Code);
    }

    [Fact]
    public async Task Save_OtherColorPreparationOrForeign_IsRejected()
    {
        var user = await UserAsync();
        var white = await RepertoireAsync(user, r => r.Color = "w");
        var prep = await RepertoireAsync(user, r => r.OpponentJson = new RepertoireOpponentDto { Opponent = "prep:7", Color = "w" }.ToJson());
        var friend = await ShareAsync(white, user);

        Assert.Equal("repertoire_color", (await Assert.ThrowsAsync<ConflictException>(() => SaveAsync(user, white, "d4 d5", "b"))).Code);
        Assert.Equal("write_target_prep", (await Assert.ThrowsAsync<DomainValidationException>(() => SaveAsync(user, prep, "d4 d5"))).Code);
        await Assert.ThrowsAsync<NotFoundException>(() => SaveAsync(friend, white, "d4 d5"));
    }

    [Fact]
    public async Task Pgn_OwnLinesComeLast_AreTagged_AndCanBeSplit()
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user);
        await SaveAsync(user, rep, "d4 d5");
        _db.RepertoireFiles.Add(new RepertoireFile { RepertoireId = rep, FileName = "neu.pgn", PgnContent = "[Event \"Neu\"]\n\n1. c4 *\n" });
        await _db.SaveChangesAsync();

        var all = await _repertoires.GetCombinedPgnAsync(rep, user, tagOwn: true);
        Assert.True(all.IndexOf("1. c4", StringComparison.Ordinal) < all.IndexOf("1. d4", StringComparison.Ordinal));
        Assert.Equal(2, all.Split(RepertoireService.OwnLineTag).Length);
        Assert.True(all.IndexOf(RepertoireService.OwnLineTag, StringComparison.Ordinal) > all.IndexOf("1. c4", StringComparison.Ordinal));
        Assert.DoesNotContain("d4", await _repertoires.GetCombinedPgnAsync(rep, user, withoutOwnLines: true));
        var own = await _repertoires.GetCombinedPgnAsync(rep, user, onlyOwnLines: true);
        Assert.Contains("1. d4 d5", own);
        Assert.DoesNotContain("c4", own);
        Assert.DoesNotContain("RookHubOwn", own + (await _db.RepertoireFiles.SingleAsync(f => f.IsOwnLines)).PgnContent);
    }

    [Fact]
    public async Task Recipient_SeesTheSupplementUnlessItIsPrivate()
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user);
        var friend = await ShareAsync(rep, user);
        await SaveAsync(user, rep, "d4 d5");
        var before = (await _db.Repertoires.AsNoTracking().SingleAsync()).UpdatedAt;
        Assert.Contains("d4", await _repertoires.GetCombinedPgnAsync(rep, friend));
        Assert.Equal(2, (await _repertoires.GetByIdAsync(rep, friend)).Files.Count);

        var dto = await _repertoires.UpdateAsync(rep, user, new UpdateRepertoireDto { OwnLinesPrivate = true });

        Assert.True(dto.OwnLinesPrivate);
        Assert.True(dto.UpdatedAt > before);   // sonst hielte das Gerät des Empfängers den alten Text
        Assert.DoesNotContain("d4", await _repertoires.GetCombinedPgnAsync(rep, friend));
        Assert.Contains("d4", await _repertoires.GetCombinedPgnAsync(rep, user));
        var shared = await _repertoires.GetByIdAsync(rep, friend);
        Assert.False(Assert.Single(shared.Files).IsOwnLines);
        Assert.False(shared.OwnLinesPrivate);
        Assert.Equal(1, (await _repertoires.GetAllAsync(friend)).Single().FileCount);
        var own = await _db.RepertoireFiles.SingleAsync(f => f.IsOwnLines);
        await Assert.ThrowsAsync<NotFoundException>(() => _repertoires.DownloadFileAsync(rep, own.Id, friend));
        Assert.Equal(2, (await _repertoires.GetByIdAsync(rep, user)).Files.Count);
    }

    [Fact]
    public async Task Recipient_TreeAndSearch_SkipAPrivateSupplement()
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user, r => r.OwnLinesPrivate = true);
        var friend = await ShareAsync(rep, user);
        await SaveAsync(user, rep, "d4 d5");
        var indexer = new RepertoirePositionIndexer(_db);
        const string start = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
        const string afterD4 = "rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1";
        async Task<MergedTreeResultDto> Tree(int who) => await new MergedTreeService(_db, indexer) { InlineBudget = TimeSpan.FromMinutes(2) }
            .GetAsync(who, new MergedTreeRequestDto { Fen = start, Color = "w", Include = [rep] }, CancellationToken.None);
        async Task<int> Hits(int who)
        {
            using var cache = new MemoryCache(new MemoryCacheOptions());
            return (await new RepertoirePositionLookupService(new RepertoireLineSource(_db, cache), _db, indexer)
                .LookupAsync(who, afterD4, CancellationToken.None)).Repertoires.Count;
        }

        var mine = await Tree(user);
        Assert.Equal(["d4", "e4"], mine.Moves.Select(m => m.San).Order());
        Assert.Equal([1, 0], mine.Moves.OrderBy(m => m.San).Select(m => m.Repertoires.Single().OwnLineCount));
        Assert.Equal(["e4"], (await Tree(friend)).Moves.Select(m => m.San));
        Assert.Equal((1, 0), (await Hits(user), await Hits(friend)));
    }

    [Fact]
    public async Task NoteOnACourseMove_InTheTree_ForTheOwnerAndWithASharedSupplement()
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user);
        var friend = await ShareAsync(rep, user);
        using var cache = new MemoryCache(new MemoryCacheOptions());
        var indexer = new RepertoirePositionIndexer(_db);
        const string start = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
        const string afterE4 = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";
        async Task<string[]> Tree(int who, string color = "w") => (await new MergedTreeService(_db, indexer, cache) { InlineBudget = TimeSpan.FromMinutes(2) }
                .GetAsync(who, new MergedTreeRequestDto { Fen = start, Color = color, Include = [rep] }, CancellationToken.None))
            .Moves.SelectMany(m => m.Marks.Select(k => $"{m.San} {k.Sign}{k.Evaluation}")).ToArray();
        async Task<(string Text, bool Own, int Game)[]> Comments(int who, string color = "w") => (await new PositionCommentService(_db,
                    new RepertoirePositionLookupService(new RepertoireLineSource(_db, cache), _db, indexer), cache)
                .GetAsync(who, new PositionCommentsRequestDto { Fen = afterE4, Color = color, Include = [rep] }, CancellationToken.None))
            .Comments.Select(c => (c.Text, c.Places.Single().Own, c.Places.Single().GameIndex)).ToArray();
        Task Note(string? sign, string? comment) => _own.NoteAsync(user, rep, new OwnLineDto { Moves = ["e4"], Color = "w", Supplement = true },
            new OwnLineNoteDto { Sign = sign, Comment = comment });
        Assert.Empty(await Tree(user));

        await Note("!", "Mein Zug.");

        Assert.Equal(["e4 !"], await Tree(user));
        Assert.Equal([("Mein Zug.", true, 0)], await Comments(user));
        Assert.Equal(["e4 !"], await Tree(friend));
        Assert.Equal([("Mein Zug.", false, 0)], await Comments(friend));
        Assert.Empty(await Tree(user, "b"));
        Assert.Empty(await Comments(user, "b"));

        await Note("?!", null);   // der Zwischenspeicher hält nichts Altes
        Assert.Equal(["e4 ?!"], await Tree(user));
        Assert.Empty(await Comments(user));

        await Note("!", "Mein Zug.");
        await _repertoires.UpdateAsync(rep, user, new UpdateRepertoireDto { OwnLinesPrivate = true });
        Assert.Equal(["e4 !"], await Tree(user));
        Assert.Empty(await Tree(friend));
        Assert.Empty(await Comments(friend));

        // Der Kurs verliert den Zug: die Notiz hängt an nichts mehr.
        var course = await _db.RepertoireFiles.SingleAsync(f => !f.IsOwnLines);
        course.PgnContent = course.PgnContent.Replace("1. e4", "1. c4");
        (await _db.Repertoires.SingleAsync()).UpdatedAt = DateTime.UtcNow.AddSeconds(5);
        await _db.SaveChangesAsync();
        Assert.Empty(await Tree(user));
        Assert.Empty(await Comments(user));
    }

    [Theory]
    [InlineData(true, "White")]
    [InlineData(false, "None")]
    public async Task Update_LockWithSupplement_KeepsTheWriteTarget(bool allowed, string target)
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user, r => r.WriteTarget = RepertoireWriteTarget.White);
        var dto = await _repertoires.UpdateAsync(rep, user, new UpdateRepertoireDto { OwnEditsLocked = true, OwnLinesAllowed = allowed });
        Assert.Equal((true, allowed, target), (dto.OwnEditsLocked, dto.OwnLinesAllowed, dto.WriteTarget.ToString()));
    }

    [Fact]
    public async Task PatchDecisions_ChangesSinglePositions_AllowsSeveralMoves()
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user);
        var other = await UserAsync("other");
        Assert.True(await _training.SetDecisionsAsync(user, rep, new RepertoireDecisionsDto
        {
            Choices = new() { ["w|a"] = "e2e4", ["w|b"] = "d2d4" }, Lines = new() { ["l"] = true },
        }));

        Assert.True(await _training.PatchDecisionsAsync(user, rep, new() { ["w|a"] = "e2e4 d2d4", ["w|b"] = null, ["w|c"] = "" }));

        var saved = (await _training.GetAllDecisionsAsync(user))[rep];
        Assert.Equal(["w|a=e2e4 d2d4", "w|c="], saved.Choices.Select(c => $"{c.Key}={c.Value}").Order());
        Assert.True(saved.Lines["l"]);
        Assert.False(await _training.PatchDecisionsAsync(user, rep, new() { ["w|a"] = "e2e4  d2d4" }));
        Assert.False(await _training.PatchDecisionsAsync(user, rep, new() { ["w|a"] = string.Join(' ', Enumerable.Repeat("e2e4", 9)) }));
        Assert.False(await _training.PatchDecisionsAsync(user, rep, []));
        Assert.Null(await _training.PatchDecisionsAsync(other, rep, new() { ["w|a"] = "" }));
        Assert.Empty(await _training.GetAllDecisionsAsync(other));
    }
}
