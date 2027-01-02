using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.Data;
using RookHub.Api.DTOs;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Repertoires;
using RookHub.Api.DTOs.Repertoires;

namespace RookHub.Api.Tests.Repertoires;

public class RepertoireServiceExtendedTests : IDisposable
{
    private readonly AppDbContext _db;
    private readonly RepertoireService _service;

    public RepertoireServiceExtendedTests()
    {
        var options = new DbContextOptionsBuilder<AppDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options;
        _db = new AppDbContext(options);
        var cache = new MemoryCache(new MemoryCacheOptions());
        _service = TestServices.Repertoire(_db, cache);
    }

    public void Dispose() => _db.Dispose();

    private async Task<int> CreateUserAsync(string username = "testuser")
    {
        var user = new AppUser
        {
            Username = username,
            Email = $"{username}@example.com",
            PasswordHash = "hash"
        };
        _db.AppUsers.Add(user);
        await _db.SaveChangesAsync();
        return user.Id;
    }

    private async Task<(int UserId, int RepId)> CreateRepertoireWithFileAsync()
    {
        var userId = await CreateUserAsync();
        var rep = await _service.CreateAsync(userId, new CreateRepertoireDto { Name = "Test Repertoire" });
        var pgn = "[Event \"Test\"]\n1. e4 e5 *";
        using var stream = new MemoryStream(System.Text.Encoding.UTF8.GetBytes(pgn));
        await _service.UploadFileAsync(rep.Id, userId, "game.pgn", stream);
        return (userId, rep.Id);
    }

    #region GetById

    [Fact]
    public async Task GetById_ReturnsRepertoireWithFiles()
    {
        var (userId, repId) = await CreateRepertoireWithFileAsync();

        var result = await _service.GetByIdAsync(repId, userId);

        Assert.Equal("Test Repertoire", result.Name);
        Assert.Single(result.Files);
        Assert.Equal("game.pgn", result.Files[0].FileName);
    }

    [Fact]
    public async Task GetById_NotFound_Throws()
    {
        var userId = await CreateUserAsync();

        await Assert.ThrowsAsync<NotFoundException>(() =>
            _service.GetByIdAsync(99999, userId));
    }

    [Fact]
    public async Task GetById_WrongUser_Throws()
    {
        var (_, repId) = await CreateRepertoireWithFileAsync();
        var otherUser = await CreateUserAsync("other");

        await Assert.ThrowsAsync<NotFoundException>(() =>
            _service.GetByIdAsync(repId, otherUser));
    }

    // ---- Codereview N8-004: erst prüfen, dann laden — und nie die Dateiinhalte für die Detailansicht ----
    // Nachweis über den Change-Tracker: Include(r => r.Files) materialisierte (und verfolgte) jede Datei samt
    // PgnContent/ChessableOidsCache; eine Projektion auf die Kopfdaten materialisiert keine RepertoireFile.

    [Fact]
    public async Task GetById_ForeignId_LoadsNothingBeforeThe404()
    {
        var (_, repId) = await CreateRepertoireWithFileAsync();
        var otherUser = await CreateUserAsync("other");
        _db.ChangeTracker.Clear();

        await Assert.ThrowsAsync<NotFoundException>(() => _service.GetByIdAsync(repId, otherUser));

        Assert.Empty(_db.ChangeTracker.Entries<RepertoireFile>());
        Assert.Empty(_db.ChangeTracker.Entries<Repertoire>());
    }

    [Fact]
    public async Task GetCombinedPgn_ForeignId_LoadsNothingBeforeThe404()
    {
        var (_, repId) = await CreateRepertoireWithFileAsync();
        var otherUser = await CreateUserAsync("other");
        _db.ChangeTracker.Clear();

        await Assert.ThrowsAsync<NotFoundException>(() => _service.GetCombinedPgnAsync(repId, otherUser));

        Assert.Empty(_db.ChangeTracker.Entries<RepertoireFile>());
        Assert.Empty(_db.ChangeTracker.Entries<Repertoire>());
    }

    [Fact]
    public async Task GetById_OwnRepertoire_ListsTheFilesWithoutLoadingTheirContents()
    {
        var (userId, repId) = await CreateRepertoireWithFileAsync();
        _db.ChangeTracker.Clear();

        var result = await _service.GetByIdAsync(repId, userId);

        var file = Assert.Single(result.Files);
        Assert.Equal("game.pgn", file.FileName);
        Assert.True(file.FileSize > 0);
        Assert.True(result.IsOwner);
        Assert.Empty(_db.ChangeTracker.Entries<RepertoireFile>());
    }

    [Theory]
    [InlineData(false)]   // Datei kommt dazu: die alte bleibt veraltet, also auch das Repertoire
    [InlineData(true)]    // Datei ersetzt die alte: ganz aktuell
    public async Task UploadFile_IntoStaleRepertoire_IsOnlyCurrentWhenTheOldFileIsReplaced(bool replace)
    {
        var (userId, repId) = await CreateRepertoireWithFileAsync();
        var rep = await _db.Repertoires.Include(r => r.Files).SingleAsync(r => r.Id == repId);
        Assert.Equal(RookHub.Api.Services.Courses.ImportPipeline.CurrentVersion, rep.ImportVersion);   // erste Datei
        rep.ImportVersion = 19;
        await _db.SaveChangesAsync();
        int[] old = [rep.Files.Single().Id];
        _db.ChangeTracker.Clear();

        using var second = new MemoryStream(System.Text.Encoding.UTF8.GetBytes("[Event \"Zwei\"]\n1. d4 d5 *"));
        await _service.UploadFileAsync(repId, userId, "second.pgn", second, replacedFileIds: replace ? old : null);

        Assert.Equal(replace ? RookHub.Api.Services.Courses.ImportPipeline.CurrentVersion : 19,
            (await _db.Repertoires.AsNoTracking().SingleAsync(r => r.Id == repId)).ImportVersion);
    }

    [Fact]
    public async Task GetCombinedPgn_KeepsTheFileOrder_OfTheLineSource()
    {
        // gameIndex zählt über die Dateien in File.Id-Reihenfolge (RepertoireLineSource) — das PGN muss dazu passen.
        var (userId, repId) = await CreateRepertoireWithFileAsync();
        using var second = new MemoryStream(System.Text.Encoding.UTF8.GetBytes("[Event \"Zwei\"]\n1. d4 d5 *"));
        await _service.UploadFileAsync(repId, userId, "second.pgn", second);
        _db.ChangeTracker.Clear();

        var pgn = await _service.GetCombinedPgnAsync(repId, userId);

        Assert.True(pgn.IndexOf("1. e4 e5", StringComparison.Ordinal) < pgn.IndexOf("1. d4 d5", StringComparison.Ordinal));
        Assert.Empty(_db.ChangeTracker.Entries<RepertoireFile>());
    }

    #endregion

    #region Update

    [Fact]
    public async Task Update_UpdatesName()
    {
        var userId = await CreateUserAsync();
        var rep = await _service.CreateAsync(userId, new CreateRepertoireDto { Name = "Old Name" });

        var result = await _service.UpdateAsync(rep.Id, userId, new UpdateRepertoireDto { Name = "New Name" });

        Assert.Equal("New Name", result.Name);
    }

    [Fact]
    public async Task Update_PartialUpdate_OnlyChangesProvided()
    {
        var userId = await CreateUserAsync();
        var rep = await _service.CreateAsync(userId, new CreateRepertoireDto
        {
            Name = "My Repertoire", Description = "Original desc", IsPublic = false
        });

        var result = await _service.UpdateAsync(rep.Id, userId, new UpdateRepertoireDto { Name = "Updated" });

        Assert.Equal("Updated", result.Name);
        Assert.Equal("Original desc", result.Description);
        Assert.False(result.IsPublic);
    }

    [Fact]
    public async Task ThreeSwitches_AreIndependent_AndPreparationFollowsRepCheckOnlyOnCreate()
    {
        var userId = await CreateUserAsync();
        static (bool, bool, bool) Of(RepertoireDto r) => (r.UseForReview, r.UseForExtension, r.UseForPreparation);

        var rep = await _service.CreateAsync(userId, new CreateRepertoireDto { Name = "Rep" });
        Assert.Equal((true, true, true), Of(rep));
        Assert.Equal((true, false, false), Of(await _service.CreateAsync(userId, new CreateRepertoireDto { Name = "Kurs", UseForExtension = false })));

        Assert.Equal((true, false, true), Of(await _service.UpdateAsync(rep.Id, userId, new UpdateRepertoireDto { UseForExtension = false })));
        Assert.Equal((false, false, true), Of(await _service.UpdateAsync(rep.Id, userId, new UpdateRepertoireDto { UseForReview = false })));
        await _service.UpdateAsync(rep.Id, userId, new UpdateRepertoireDto { UseForPreparation = false, Name = "Neu" });
        Assert.Equal((false, false, false), Of((await _service.GetAllAsync(userId)).Single(r => r.Id == rep.Id)));
        var detail = await _service.GetByIdAsync(rep.Id, userId);
        Assert.Equal((false, false), (detail.UseForReview, detail.UseForPreparation));
    }

    [Fact]
    public async Task DueCount_CountsLinesTheTrainerWouldAsk_AndIsMissingWhenReviewIsOff()
    {
        var userId = await CreateUserAsync();
        var rep = await _service.CreateAsync(userId, new CreateRepertoireDto { Name = "Rep" });
        using (var pgn = new MemoryStream(System.Text.Encoding.UTF8.GetBytes(
            "[Event \"a\"]\n[Black \"K\"]\n\n1. e4 e5 2. Nf3 *\n\n[Event \"b\"]\n[Black \"K\"]\n\n1. e4 c5 2. Nf3 *")))
            await _service.UploadFileAsync(rep.Id, userId, "a.pgn", pgn);
        var past = DateTime.UtcNow.AddHours(-1);
        RepertoireCardState Card(string key) => new() { UserId = userId, RepertoireId = rep.Id, CardKey = key, InPool = true, DueAt = past };
        static string Key(params string[] sans) => RookHub.Api.Services.Chessable.ChessableTrainedLineService.LineKeyFromSans(sans);
        var paused = Card(Key("e4", "c5", "Nf3"));
        paused.Paused = true;
        _db.RepertoireCardStates.AddRange(Card(Key("e4", "e5", "Nf3")), paused, Card("l-gibt-es-nicht-mehr"));
        await _db.SaveChangesAsync();
        async Task<int?> DueAsync() => (await _service.GetAllAsync(userId)).Single().DueCount;

        Assert.Equal(2, await DueAsync());                  // ohne Index: jeder Stand zählt
        await new RepertoirePositionIndexer(_db).IndexAsync(rep.Id, default);
        Assert.Equal(1, await DueAsync());
        paused.Paused = false;
        _db.Update(paused);
        await _db.SaveChangesAsync();
        Assert.Equal(2, await DueAsync());

        await _service.UpdateAsync(rep.Id, userId, new UpdateRepertoireDto { UseForReview = false });
        Assert.Null(await DueAsync());
        Assert.Equal(3, await _db.RepertoireCardStates.CountAsync());   // der Lernstand bleibt
    }

    [Fact]
    public async Task LineColor_FixedColorWins_OtherwiseTheChaptersDecide()
    {
        var userId = await CreateUserAsync();
        async Task<int> AddAsync(string name, string moves, string? color = null)
        {
            var rep = await _service.CreateAsync(userId, new CreateRepertoireDto { Name = name, Color = color });
            using var pgn = new MemoryStream(System.Text.Encoding.UTF8.GetBytes(moves));
            await _service.UploadFileAsync(rep.Id, userId, "a.pgn", pgn);
            await new RepertoirePositionIndexer(_db).IndexAsync(rep.Id, default);
            return rep.Id;
        }
        const string white = "[Event \"a\"]\n[Black \"W\"]\n\n1. e4 e5 2. Nf3 *\n\n", black = "[Event \"b\"]\n[Black \"S\"]\n\n1. e4 c5 *\n\n";
        await AddAsync("weiß", white);
        await AddAsync("beide", white + black);
        await AddAsync("fest", white, "b");
        await _service.CreateAsync(userId, new CreateRepertoireDto { Name = "leer" });

        Assert.Equal(["beide:both", "fest:b", "leer:", "weiß:w"],
            (await _service.GetAllAsync(userId)).OrderBy(r => r.Name, StringComparer.Ordinal).Select(r => $"{r.Name}:{r.LineColor}"));
    }

    [Fact]
    public async Task UseForExtension_DefaultsTrue_AndCanBeToggled()
    {
        var userId = await CreateUserAsync();
        var rep = await _service.CreateAsync(userId, new CreateRepertoireDto { Name = "Rep" });
        Assert.True(rep.UseForExtension); // Default true (bestehendes Verhalten)

        var off = await _service.UpdateAsync(rep.Id, userId, new UpdateRepertoireDto { UseForExtension = false });
        Assert.False(off.UseForExtension);

        // Teil-Update ohne das Feld laesst es unveraendert.
        var nameOnly = await _service.UpdateAsync(rep.Id, userId, new UpdateRepertoireDto { Name = "Renamed" });
        Assert.False(nameOnly.UseForExtension);

        var on = await _service.UpdateAsync(rep.Id, userId, new UpdateRepertoireDto { UseForExtension = true });
        Assert.True(on.UseForExtension);
    }

    [Fact]
    public async Task Update_NotFound_Throws()
    {
        var userId = await CreateUserAsync();

        await Assert.ThrowsAsync<NotFoundException>(() =>
            _service.UpdateAsync(99999, userId, new UpdateRepertoireDto { Name = "X" }));
    }

    #endregion

    #region DownloadFile

    [Fact]
    public async Task DownloadFile_ReturnsFileContent()
    {
        var (userId, repId) = await CreateRepertoireWithFileAsync();
        var file = await _db.RepertoireFiles.FirstAsync(f => f.RepertoireId == repId);

        var (fileName, content) = await _service.DownloadFileAsync(repId, file.Id, userId);

        Assert.Equal("game.pgn", fileName);
        Assert.Contains("[Event", content);
    }

    [Fact]
    public async Task DownloadFile_NotFound_Throws()
    {
        var userId = await CreateUserAsync();
        var rep = await _service.CreateAsync(userId, new CreateRepertoireDto { Name = "Test" });

        await Assert.ThrowsAsync<NotFoundException>(() =>
            _service.DownloadFileAsync(rep.Id, 99999, userId));
    }

    #endregion

    #region DeleteFile

    [Fact]
    public async Task DeleteFile_RemovesFile()
    {
        var (userId, repId) = await CreateRepertoireWithFileAsync();
        var file = await _db.RepertoireFiles.FirstAsync(f => f.RepertoireId == repId);

        await _service.DeleteFileAsync(repId, file.Id, userId);

        Assert.Empty(await _db.RepertoireFiles.Where(f => f.RepertoireId == repId).ToListAsync());
    }

    [Fact]
    public async Task DeleteFile_NotFound_Throws()
    {
        var userId = await CreateUserAsync();
        var rep = await _service.CreateAsync(userId, new CreateRepertoireDto { Name = "Test" });

        await Assert.ThrowsAsync<NotFoundException>(() =>
            _service.DeleteFileAsync(rep.Id, 99999, userId));
    }

    #endregion

    #region GetExtensionList

    [Fact]
    public async Task GetExtensionList_ReturnsList()
    {
        var userId = await CreateUserAsync();
        await _service.CreateAsync(userId, new CreateRepertoireDto { Name = "Rep1" });
        await _service.CreateAsync(userId, new CreateRepertoireDto { Name = "Rep2" });

        var result = await _service.GetExtensionListAsync(userId);

        Assert.Equal(2, result.Count);
        Assert.Contains(result, r => r.Name == "Rep1");
        Assert.Contains(result, r => r.Name == "Rep2");
    }

    #endregion

    #region UploadFile Validation

    [Fact]
    public async Task UploadFile_InvalidContent_Throws()
    {
        var userId = await CreateUserAsync();
        var rep = await _service.CreateAsync(userId, new CreateRepertoireDto { Name = "Test" });

        var invalidContent = "This is not PGN content at all";
        using var stream = new MemoryStream(System.Text.Encoding.UTF8.GetBytes(invalidContent));

        await Assert.ThrowsAsync<DomainValidationException>(() =>
            _service.UploadFileAsync(rep.Id, userId, "bad.pgn", stream));
    }

    #endregion

    #region Limits

    [Fact]
    public async Task CreateRepertoire_ExceedsMaxPerUser_Throws()
    {
        var userId = await CreateUserAsync();
        for (var i = 0; i < RepertoireService.MaxRepertoiresPerUser; i++)
        {
            await _service.CreateAsync(userId, new CreateRepertoireDto { Name = $"Rep{i}" });
        }

        var ex = await Assert.ThrowsAsync<DomainValidationException>(() =>
            _service.CreateAsync(userId, new CreateRepertoireDto { Name = "One Too Many" }));
        Assert.Contains("Maximum", ex.Message);
    }

    [Fact]
    public async Task UploadFile_ExceedsMaxPerRepertoire_Throws()
    {
        var userId = await CreateUserAsync();
        var rep = await _service.CreateAsync(userId, new CreateRepertoireDto { Name = "Test" });

        for (var i = 0; i < RepertoireService.MaxFilesPerRepertoire; i++)
        {
            var pgn = $"[Event \"Game {i}\"]\n1. e4 e5 *";
            using var stream = new MemoryStream(System.Text.Encoding.UTF8.GetBytes(pgn));
            await _service.UploadFileAsync(rep.Id, userId, $"game{i}.pgn", stream);
        }

        var extraPgn = "[Event \"Extra\"]\n1. d4 d5 *";
        using var extraStream = new MemoryStream(System.Text.Encoding.UTF8.GetBytes(extraPgn));

        var ex = await Assert.ThrowsAsync<DomainValidationException>(() =>
            _service.UploadFileAsync(rep.Id, userId, "extra.pgn", extraStream));
        Assert.Contains("Maximum", ex.Message);
    }

    #endregion
}
