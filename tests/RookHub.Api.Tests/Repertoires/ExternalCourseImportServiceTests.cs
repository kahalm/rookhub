using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Repertoires;

namespace RookHub.Api.Tests.Repertoires;

// Kurs von chessiverse.com als Repertoire (RepCheck „Kurs holen"): erstes Holen legt an, erneutes ersetzt genau die Datei.
public class ExternalCourseImportServiceTests : IDisposable
{
    private readonly AppDbContext _db;
    private readonly RepertoireService _repertoires;
    private readonly ExternalCourseImportService _service;

    private const string Pgn = "[Event \"Wayward Counter: Chapter 1\"]\n[Result \"*\"]\n\n{ Willkommen } 1. e4 e5 2. Qh5 Nf6 (2... Nc6) *\n";
    private const string Pgn2 = Pgn + "\n[Event \"Kapitel 2\"]\n[Result \"*\"]\n\n1. e4 e5 2. Qh5 Nf6 3. Qxe5+ *\n";

    public ExternalCourseImportServiceTests()
    {
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        _repertoires = TestServices.Repertoire(_db, new MemoryCache(new MemoryCacheOptions()));
        _service = new ExternalCourseImportService(_db, _repertoires);
    }

    public void Dispose() => _db.Dispose();

    private async Task<int> CreateUserAsync(string name = "cv")
    {
        var user = new AppUser { Username = name, Email = name + "@example.com", PasswordHash = "hash" };
        _db.AppUsers.Add(user);
        await _db.SaveChangesAsync();
        return user.Id;
    }

    private static ExternalCourseImportInputDto Input(string pgn, string courseId = "waywardcounter") =>
        new() { Source = "chessiverse", CourseId = courseId, CourseName = "The Wayward Countergambit", Pgn = pgn };

    [Fact]
    public async Task Import_FirstTime_CreatesOpeningRepertoireWithOneFile()
    {
        var userId = await CreateUserAsync();
        var res = await _service.ImportAsync(userId, Input(Pgn));

        Assert.True(res.Created);
        Assert.False(res.Unchanged);
        Assert.Equal(1, res.Games);
        var rep = await _db.Repertoires.Include(r => r.Files).SingleAsync();
        Assert.Equal("The Wayward Countergambit", rep.Name);
        Assert.Equal(RepertoireKind.Opening, rep.Kind);
        var file = Assert.Single(rep.Files);
        Assert.Equal("chessiverse-waywardcounter.pgn", file.FileName);
        Assert.Equal(Pgn, file.PgnContent);
    }

    [Fact]
    public async Task Import_Again_ReplacesFileInSameRepertoire()
    {
        var userId = await CreateUserAsync();
        var first = await _service.ImportAsync(userId, Input(Pgn));
        var second = await _service.ImportAsync(userId, Input(Pgn2));

        Assert.False(second.Created);
        Assert.False(second.Unchanged);
        Assert.Equal(first.RepertoireId, second.RepertoireId);
        Assert.Equal(2, second.Games);
        Assert.Equal(1, await _db.Repertoires.CountAsync());
        var file = Assert.Single(await _db.RepertoireFiles.ToListAsync());
        Assert.Equal(Pgn2, file.PgnContent);
    }

    [Fact]
    public async Task Import_SameContent_IsUnchangedAndWritesNothing()
    {
        var userId = await CreateUserAsync();
        await _service.ImportAsync(userId, Input(Pgn));
        var fileId = (await _db.RepertoireFiles.SingleAsync()).Id;

        var again = await _service.ImportAsync(userId, Input(Pgn));

        Assert.True(again.Unchanged);
        Assert.Equal(fileId, (await _db.RepertoireFiles.SingleAsync()).Id);
    }

    [Fact]
    public async Task Import_OtherUser_GetsOwnRepertoire()
    {
        var a = await CreateUserAsync("a");
        var b = await CreateUserAsync("b");
        var ra = await _service.ImportAsync(a, Input(Pgn));
        var rb = await _service.ImportAsync(b, Input(Pgn));

        Assert.True(rb.Created);
        Assert.NotEqual(ra.RepertoireId, rb.RepertoireId);
    }

    [Fact]
    public async Task Import_OtherCourse_GetsOwnRepertoire()
    {
        var userId = await CreateUserAsync();
        var r1 = await _service.ImportAsync(userId, Input(Pgn));
        var r2 = await _service.ImportAsync(userId, Input(Pgn, "anothercourse"));

        Assert.True(r2.Created);
        Assert.NotEqual(r1.RepertoireId, r2.RepertoireId);
    }

    [Theory]
    [InlineData("chessable", "waywardcounter", "Unknown source.")]
    [InlineData("chessiverse", "../etc", "Invalid course id.")]
    [InlineData("chessiverse", "", "Invalid course id.")]
    public async Task Import_InvalidSourceOrId_Throws(string source, string courseId, string message)
    {
        var userId = await CreateUserAsync();
        var ex = await Assert.ThrowsAsync<DomainValidationException>(() =>
            _service.ImportAsync(userId, new ExternalCourseImportInputDto { Source = source, CourseId = courseId, Pgn = Pgn }));
        Assert.Equal(message, ex.Message);
        Assert.Equal(0, await _db.Repertoires.CountAsync());
    }

    [Fact]
    public async Task Import_NotPgn_ThrowsAndKeepsOldFile()
    {
        var userId = await CreateUserAsync();
        await _service.ImportAsync(userId, Input(Pgn));

        await Assert.ThrowsAsync<DomainValidationException>(() => _service.ImportAsync(userId, Input("hallo welt")));
        Assert.Equal(Pgn, (await _db.RepertoireFiles.SingleAsync()).PgnContent);
    }

    [Fact]
    public async Task Import_WithoutName_UsesCourseId()
    {
        var userId = await CreateUserAsync();
        var res = await _service.ImportAsync(userId,
            new ExternalCourseImportInputDto { Source = "Chessiverse", CourseId = "waywardcounter", Pgn = Pgn });
        Assert.Equal("waywardcounter", res.Name);
    }

    [Fact]
    public void Sources_ListIsLiteral()
    {
        Assert.Equal(new[] { "chessiverse" }, ExternalCourseImportService.Sources.OrderBy(s => s).ToArray());
    }
}
