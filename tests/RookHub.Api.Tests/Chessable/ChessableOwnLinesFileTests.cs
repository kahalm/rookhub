using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Accounts;
using RookHub.Api.Services.Chessable;
using RookHub.Api.Services.Courses;
using RookHub.Api.Services.Repertoires;
using RookHub.Api.Services.Social;

namespace RookHub.Api.Tests.Chessable;

/// <summary>Kein Kursweg verändert oder löscht eine Datei mit <see cref="RepertoireFile.IsOwnLines"/>.</summary>
public class ChessableOwnLinesFileTests : IDisposable
{
    private const string Bid = "424242";
    private const string CourseFile = "chessable-424242.pgn";
    /// <summary>Trägt absichtlich eine oid und steht doppelt da: Cache-Rebuild und Bereinigung hätten sonst nichts zu tun.</summary>
    private const string OwnPgn =
        "[Event \"Eigene\"]\n[White \"Italienisch\"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4 *\n\n"
        + "[Event \"Eigene\"]\n[White \"Italienisch\"]\n[ChessableOid \"999\"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4 *\n";

    private readonly AppDbContext _db;
    private readonly RepertoireService _repertoires;
    private readonly ChessableImportService _chessable;

    public ChessableOwnLinesFileTests()
    {
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        _repertoires = TestServices.Repertoire(_db);
        var encryption = new EncryptionService(new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["Encryption:Key"] = "TestEncryptionKey32CharsLong!!!!" }).Build());
        var queue = new NoOpBackgroundTaskQueue();
        _chessable = new ChessableImportService(_db, encryption, Proxy(), _repertoires, new PgnImportService(_db), queue,
            new NotificationService(_db), new ChessableBearerBreaker(_db, queue, NullLogger<ChessableBearerBreaker>.Instance),
            new ChessableRateLimiter(_db, new ConfigurationBuilder().Build()), NullLogger<ChessableImportService>.Instance);
    }

    public void Dispose() => _db.Dispose();

    private sealed class Unreachable : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
            => throw new HttpRequestException("Connection refused");
    }

    private static ChessableProxyService Proxy() => new(new HttpClient(new Unreachable()) { BaseAddress = new Uri("http://pc:8080") });

    private static string Line(string white, string moves, string oid) =>
        $"[Event \"Kurs\"]\n[White \"{white}\"]\n[Result \"*\"]\n[ChessableOid \"{oid}\"]\n\n{moves} *\n";

    private async Task<int> UserAsync(string name = "owner")
    {
        var user = new AppUser { Username = name, PasswordHash = "x" };
        _db.AppUsers.Add(user);
        await _db.SaveChangesAsync();
        return user.Id;
    }

    private async Task<int> RepertoireAsync(int userId, string? bid = Bid, int importVersion = 0)
    {
        var rep = new Repertoire { UserId = userId, Name = "Kurs", ChessableCourseId = bid, ImportVersion = importVersion };
        _db.Repertoires.Add(rep);
        await _db.SaveChangesAsync();
        return rep.Id;
    }

    private async Task<int> FileAsync(int repertoireId, string fileName, string pgn, bool own = false)
    {
        var file = new RepertoireFile { RepertoireId = repertoireId, FileName = fileName, PgnContent = pgn, FileSize = pgn.Length, IsOwnLines = own };
        _db.RepertoireFiles.Add(file);
        await _db.SaveChangesAsync();
        return file.Id;
    }

    /// <summary>Die eigene Datei steht zuerst (kleinste Id): „irgendeine erste Datei" träfe sie.</summary>
    private async Task<(int Rep, int Own)> OwnFirstAsync(int userId, int importVersion = 0)
    {
        var rep = await RepertoireAsync(userId, importVersion: importVersion);
        return (rep, await FileAsync(rep, "eigene-zuege.pgn", OwnPgn, own: true));
    }

    private async Task AssertUntouchedAsync(int fileId, string fileName = "eigene-zuege.pgn")
    {
        var file = await _db.RepertoireFiles.AsNoTracking().SingleAsync(f => f.Id == fileId);
        Assert.Equal((fileName, OwnPgn, (long)OwnPgn.Length, true), (file.FileName, file.PgnContent, file.FileSize, file.IsOwnLines));
    }

    private Task<List<RepertoireFile>> CourseFilesAsync(int repertoireId) =>
        _db.RepertoireFiles.AsNoTracking().Where(f => f.RepertoireId == repertoireId && !f.IsOwnLines).ToListAsync();

    [Fact]
    public async Task CourseRefresh_ReplacesTheCourseFile_AndKeepsTheOwnFile()
    {
        var user = await UserAsync();
        var (rep, own) = await OwnFirstAsync(user);
        await FileAsync(rep, CourseFile, Line("alt", "1. e4 e5", "1"));
        var import = new ChessableImport { UserId = user, Bid = Bid, Target = "repertoire", TargetRepertoireId = rep, LineCount = 1 };
        var fresh = Line("neu", "1. e4 e5 2. Nf3", "1");

        await new ChessableTargetWriter(_db, _repertoires, new PgnImportService(_db)).ImportAsRepertoireAsync(import, fresh, "Kurs", default);

        await AssertUntouchedAsync(own);
        Assert.Equal(fresh, Assert.Single(await CourseFilesAsync(rep)).PgnContent);
    }

    [Fact]
    public async Task CourseImport_IntoARepertoireWithOnlyTheOwnFile_StillUploadsTheCourse()
    {
        var user = await UserAsync();
        var (rep, own) = await OwnFirstAsync(user);
        var import = new ChessableImport { UserId = user, Bid = Bid, Target = "repertoire", ResultId = rep, LineCount = 1 };

        await new ChessableTargetWriter(_db, _repertoires, new PgnImportService(_db))
            .ImportAsRepertoireAsync(import, Line("neu", "1. d4 d5", "2"), "Kurs", default);

        await AssertUntouchedAsync(own);
        Assert.Equal(CourseFile, Assert.Single(await CourseFilesAsync(rep)).FileName);
    }

    [Fact]
    public async Task LiveAppend_WithoutACourseFile_CreatesOne_AndKeepsTheOwnFile()
    {
        var user = await UserAsync();
        var (rep, own) = await OwnFirstAsync(user);

        await _chessable.AppendLiveAsync(user, Bid, Line("A", "1. d4 d5", "2"), "Kurs", "repertoire");

        await AssertUntouchedAsync(own);
        var course = Assert.Single(await CourseFilesAsync(rep));
        Assert.Equal(CourseFile, course.FileName);
        Assert.Contains("1. d4 d5", course.PgnContent);
    }

    [Fact]
    public async Task LiveAppend_WithAnUploadedFile_AppendsThere_NotToTheOwnFile()
    {
        var user = await UserAsync();
        var (rep, own) = await OwnFirstAsync(user);
        await FileAsync(rep, "hochgeladen.pgn", Line("alt", "1. e4 c5", "1"));

        await _chessable.AppendLiveAsync(user, Bid, Line("A", "1. d4 d5", "2"), "Kurs", "repertoire");

        await AssertUntouchedAsync(own);
        Assert.Contains("1. d4 d5", Assert.Single(await CourseFilesAsync(rep)).PgnContent);
    }

    [Fact]
    public async Task ExternalCourseImport_NeverTreatsTheOwnFileAsTheCourse()
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user, bid: null);
        var own = await FileAsync(rep, "chessly-kurs.pgn", OwnPgn, own: true);
        var service = new ExternalCourseImportService(_db, _repertoires, new PgnImportService(_db));
        var input = new ExternalCourseImportInputDto
        {
            Source = "chessly", CourseId = "kurs", CourseName = "Kurs", Pgn = Line("A", "1. d4 d5", "2"),
        };

        var first = await service.ImportAsync(user, input);
        input.Pgn = Line("A", "1. d4 d5 2. c4", "2");
        await service.ImportAsync(user, input);

        Assert.True(first.Created);
        Assert.NotEqual(rep, first.RepertoireId);
        await AssertUntouchedAsync(own, "chessly-kurs.pgn");
    }

    [Fact]
    public async Task ExternalCourseImport_Again_KeepsTheOwnFileInTheSameRepertoire()
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user, bid: null);
        var own = await FileAsync(rep, "eigene-zuege.pgn", OwnPgn, own: true);
        await FileAsync(rep, "chessly-kurs.pgn", Line("A", "1. d4 d5", "2"));
        var service = new ExternalCourseImportService(_db, _repertoires, new PgnImportService(_db));

        await service.ImportAsync(user, new ExternalCourseImportInputDto
        {
            Source = "chessly", CourseId = "kurs", CourseName = "Kurs", Pgn = Line("A", "1. d4 d5 2. c4", "2"),
        });

        await AssertUntouchedAsync(own);
        Assert.Contains("2. c4", Assert.Single(await CourseFilesAsync(rep)).PgnContent);
    }

    [Fact]
    public async Task CacheRebuild_RewritesTheCourseFile_NotTheOwnFile()
    {
        var user = await UserAsync();
        var (rep, own) = await OwnFirstAsync(user);
        await FileAsync(rep, CourseFile, Line("A", "1. e4 e5", "1"));
        var lines = new StubCachedLineSource();
        lines.Lines["1"] = Line("A", "1. e4 e5 2. Nf3", "1");
        lines.Lines["999"] = Line("E", "1. d4 d5", "999");

        var replaced = await new RepertoireCacheRebuild(_db, lines, NullLogger<ImportReprocessService>.Instance)
            .RebuildAsync(rep, "Kurs", Bid);

        Assert.Equal(1, replaced);
        await AssertUntouchedAsync(own);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Cleanup_SkipsTheOwnFile(bool apply)
    {
        var user = await UserAsync();
        var (_, own) = await OwnFirstAsync(user);

        var report = await new RepertoireCleanupService(_db, Proxy(), NullLogger<RepertoireCleanupService>.Instance)
            .CleanupAllAsync(apply);

        Assert.Equal((0, 0), (report.Files, report.Changed));
        await AssertUntouchedAsync(own);
    }

    [Fact]
    public async Task ARepertoireWithOnlyTheOwnFile_IsNotStale()
    {
        var user = await UserAsync();
        await OwnFirstAsync(user);

        var status = await ReprocessTestHelper.Build(_db).GetRepertoireStatusAsync(user, isAdmin: false);

        Assert.Equal((1, 0), (status.Total, status.Stale));
        Assert.False(Assert.Single(await _repertoires.GetAllAsync(user)).NeedsReimport);
    }

    [Fact]
    public async Task TheOwnFile_DoesNotMakeACurrentOrStaleCourseDifferent()
    {
        var user = await UserAsync();
        var (rep, _) = await OwnFirstAsync(user);
        await FileAsync(rep, CourseFile, Line("A", "1. e4 e5", "1"));

        var status = await ReprocessTestHelper.Build(_db).GetRepertoireStatusAsync(user, isAdmin: false);

        Assert.Equal((1, 1), (status.Stale, status.FromCache));
    }

    [Fact]
    public async Task GuestMerge_MovesARepertoireWithOwnLines_AsAWhole_WithoutTheWriteTarget()
    {
        var target = await UserAsync("echt");
        var tokens = new ApiTokenService(_db, NullLogger<ApiTokenService>.Instance);
        var sut = new GuestAccountService(_db, tokens, _chessable,
            new ExternalCourseImportService(_db, _repertoires, new PgnImportService(_db)), _repertoires,
            NullLogger<GuestAccountService>.Instance);
        var created = await sut.CreateAsync("Firefox");
        var guest = (await tokens.FindValidAsync(created.Token))!.UserId;
        var targetRep = await RepertoireAsync(target);
        await FileAsync(targetRep, CourseFile, Line("A", "1. e4 e5", "1"));
        var (guestRep, own) = await OwnFirstAsync(guest);
        (await _db.Repertoires.FindAsync(guestRep))!.WriteTarget = RepertoireWriteTarget.White;
        await _db.SaveChangesAsync();

        await sut.MergeAsync(target, created.Token);

        await AssertUntouchedAsync(own);
        var moved = await _db.Repertoires.AsNoTracking().SingleAsync(r => r.Id == guestRep);
        Assert.Equal((target, RepertoireWriteTarget.None), (moved.UserId, moved.WriteTarget));
    }
}
