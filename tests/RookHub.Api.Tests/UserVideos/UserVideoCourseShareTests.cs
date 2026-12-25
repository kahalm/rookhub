using System.Security.Claims;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using RookHub.Api.Controllers.UserVideos;
using RookHub.Api.Data;
using RookHub.Api.DTOs.UserVideos;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Accounts.Erasure;
using RookHub.Api.Services.Ebooks;
using RookHub.Api.Services.UserVideos;

namespace RookHub.Api.Tests.UserVideos;

/// <summary>
/// Videos in geteilten Kursen und Repertoires: wer einen Kurs (namentlich oder über eine Gruppe) oder ein Repertoire geteilt
/// bekommen hat, sieht die Videos, die der Besitzer zu genau diesem Kurs gesichert hat — solange die Freigabe besteht, mit
/// eigenem Abspielstand, ohne Löschen und Herunterladen.
/// </summary>
public sealed class UserVideoCourseShareTests : IDisposable
{
    private const string Course = "6cdd46e2";
    private readonly AppDbContext _db;
    private readonly string _root;
    private readonly UserVideoPaths _paths;
    private int _n;

    public UserVideoCourseShareTests()
    {
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        _root = Path.Combine(Path.GetTempPath(), "rh-uvc-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(_root);
        _paths = new UserVideoPaths(Options.Create(new UserVideoOptions { Root = _root, MinFreeBytes = 0 }), Options.Create(new EbookOptions()));
    }

    public void Dispose()
    {
        _db.Dispose();
        try { Directory.Delete(_root, true); } catch { /* egal */ }
    }

    private UserVideoService Videos() => new(_db, _paths);
    private UserVideoProgressService Progress() => new(_db);

    private async Task<AppUser> UserAsync(string name, bool admin = false)
    {
        var u = new AppUser { Username = name, Email = name + "@example.org", PasswordHash = "x", IsAdmin = admin };
        _db.AppUsers.Add(u);
        await _db.SaveChangesAsync();
        return u;
    }

    private async Task<UserVideo> VideoAsync(AppUser u, string? course = Course, string source = "chessly", string? vimeo = null)
    {
        vimeo ??= (1000 + ++_n).ToString();
        var name = $"files/{source}/{u.Id}-{vimeo}.mp4";
        var path = _paths.Resolve(name)!;
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        await File.WriteAllTextAsync(path, "mp4");
        await File.WriteAllTextAsync(Path.ChangeExtension(path, ".en.vtt"), "WEBVTT\n");
        var v = new UserVideo
        {
            UserId = u.Id, Source = source, VimeoId = vimeo, Title = "Lektion " + vimeo, CourseId = course, CourseTitle = "Kurs",
            File = new VideoFile { Source = source, VimeoId = vimeo, FileName = name, DurationSec = 600, SizeBytes = 3, SubtitleLangs = "en", Transcript = "Text" },
        };
        _db.UserVideos.Add(v);
        await _db.SaveChangesAsync();
        return v;
    }

    private async Task<Book> BookAsync(AppUser? owner, string fileName, bool isPublic = false)
    {
        var b = new Book { FileName = fileName, DisplayName = "Kurs", OwnerUserId = owner?.Id, IsPublic = isPublic, Source = new BookSource() };
        _db.Books.Add(b);
        await _db.SaveChangesAsync();
        return b;
    }

    private static string FileOf(AppUser owner, string course = Course) => $"chessly-u{owner.Id}-{course}.pgn";

    private async Task<CourseShare> ShareAsync(Book b, AppUser from, AppUser to)
    {
        var s = new CourseShare { BookId = b.Id, OwnerId = from.Id, RecipientId = to.Id };
        _db.CourseShares.Add(s);
        await _db.SaveChangesAsync();
        return s;
    }

    private async Task<Group> GroupAsync(string name, params AppUser[] members)
    {
        var g = new Group { Name = name };
        _db.Groups.Add(g);
        await _db.SaveChangesAsync();
        foreach (var m in members) _db.UserGroups.Add(new UserGroup { UserId = m.Id, GroupId = g.Id });
        await _db.SaveChangesAsync();
        return g;
    }

    private async Task AssertNoAccessAsync(AppUser u, UserVideo v)
    {
        await Assert.ThrowsAsync<NotFoundException>(() => Videos().GetAsync(u.Id, v.Id, default));
        await Assert.ThrowsAsync<NotFoundException>(() => Videos().ResolveVideoAsync(u.Id, v.Id, default));
        await Assert.ThrowsAsync<NotFoundException>(() => Videos().ResolveSubtitlesAsync(u.Id, v.Id, null, default));
        await Assert.ThrowsAsync<NotFoundException>(() => Videos().TranscriptAsync(u.Id, v.Id, default));
        await Assert.ThrowsAsync<NotFoundException>(() => Progress().SaveAsync(u.Id, v.Id, new UserVideoProgressInputDto { PositionSec = 5 }, default));
        await Assert.ThrowsAsync<NotFoundException>(() => Progress().ClearAsync(u.Id, v.Id, default));
        Assert.DoesNotContain(await Videos().ListAsync(u.Id, null, null, default), x => x.Id == v.Id);
    }

    private async Task AssertAccessAsync(AppUser u, UserVideo v)
    {
        var item = Assert.Single(await Videos().ListAsync(u.Id, null, null, default), x => x.Id == v.Id);
        Assert.True(File.Exists(await Videos().ResolveVideoAsync(u.Id, v.Id, default)));
        Assert.True(File.Exists(await Videos().ResolveSubtitlesAsync(u.Id, v.Id, null, default)));
        Assert.Equal("Text", (await Videos().GetAsync(u.Id, v.Id, default)).Transcript);
        Assert.Equal(v.Title, item.Title);
        // Geteilt erkennbar, ohne Angabe, wann der Besitzer es gesichert hat.
        var detail = (await Videos().GetAsync(u.Id, v.Id, default)).Video;
        Assert.Equal(u.Id != v.UserId, item.Shared);
        Assert.Equal((item.Shared, item.Shared), (detail.Shared, detail.CreatedAt == null));
        Assert.Equal(item.Shared, item.CreatedAt == null);
    }

    [Fact]
    public async Task SharedCourse_ShowsOwnersVideosOfThisCourse_UntilShareEnds()
    {
        var anna = await UserAsync("anna");
        var bert = await UserAsync("bert");
        var v = await VideoAsync(anna);
        var otherCourse = await VideoAsync(anna, course: "andere");
        var noCourse = await VideoAsync(anna, course: null);
        var otherSource = await VideoAsync(anna, source: "chessable");
        var book = await BookAsync(anna, FileOf(anna));
        await AssertNoAccessAsync(bert, v);

        var share = await ShareAsync(book, anna, bert);
        Assert.Equal([v.Id], (await Videos().ForBookAsync(bert.Id, book.Id, default)).Select(x => x.Id));
        await AssertAccessAsync(bert, v);
        Assert.Equal(new UserVideoSummaryDto(0, 0, 1), await Videos().SummaryAsync(bert.Id, default));
        foreach (var o in new[] { otherCourse, noCourse, otherSource }) await AssertNoAccessAsync(bert, o);

        _db.CourseShares.Remove(share);
        await _db.SaveChangesAsync();
        Assert.Empty(await Videos().ForBookAsync(bert.Id, book.Id, default));
        await AssertNoAccessAsync(bert, v);
        await AssertAccessAsync(anna, v);
    }

    [Fact]
    public async Task GroupAccess_ShowsVideosToMembers_AlsoOfIncludedGroups()
    {
        var anna = await UserAsync("anna");
        var bert = await UserAsync("bert");
        var cleo = await UserAsync("cleo");
        var dora = await UserAsync("dora");
        var v = await VideoAsync(anna);
        var book = await BookAsync(anna, FileOf(anna));
        var group = await GroupAsync("verein", bert);
        var included = await GroupAsync("jugend", cleo);
        _db.GroupClosures.Add(new GroupClosure { AncestorId = group.Id, DescendantId = included.Id });
        var access = new BookGroupAccess { BookId = book.Id, GroupId = group.Id };
        _db.BookGroupAccesses.Add(access);
        await _db.SaveChangesAsync();

        Assert.Equal([v.Id], (await Videos().ForBookAsync(bert.Id, book.Id, default)).Select(x => x.Id));
        await AssertAccessAsync(bert, v);
        await AssertAccessAsync(cleo, v);
        await AssertNoAccessAsync(dora, v);

        _db.UserGroups.RemoveRange(_db.UserGroups.Where(g => g.UserId == bert.Id));
        await _db.SaveChangesAsync();
        await AssertNoAccessAsync(bert, v);
        _db.BookGroupAccesses.Remove(access);
        await _db.SaveChangesAsync();
        await AssertNoAccessAsync(cleo, v);
    }

    [Fact]
    public async Task SharedRepertoire_ShowsVideosOfItsCourseFiles()
    {
        var anna = await UserAsync("anna");
        var bert = await UserAsync("bert");
        var v = await VideoAsync(anna);
        var rep = new Repertoire { UserId = anna.Id, Name = "Eröffnung" };
        rep.Files.Add(new RepertoireFile { FileName = $"chessly-{Course}.pgn" });
        _db.Repertoires.Add(rep);
        await _db.SaveChangesAsync();
        Assert.Empty(await Videos().ForRepertoireAsync(bert.Id, rep.Id, default));

        var share = new RepertoireShare { RepertoireId = rep.Id, OwnerId = anna.Id, RecipientId = bert.Id };
        _db.RepertoireShares.Add(share);
        await _db.SaveChangesAsync();
        Assert.Equal([v.Id], (await Videos().ForRepertoireAsync(bert.Id, rep.Id, default)).Select(x => x.Id));
        await AssertAccessAsync(bert, v);

        _db.RepertoireShares.Remove(share);
        await _db.SaveChangesAsync();
        Assert.Empty(await Videos().ForRepertoireAsync(bert.Id, rep.Id, default));
        await AssertNoAccessAsync(bert, v);
    }

    /// <summary>Der Dateiname öffnet nur die Videos des Teilenden selbst, nie die eines anderen Kontos.</summary>
    [Fact]
    public async Task SharedCourseWithForeignCourseKey_OpensOnlyTheSharersVideos()
    {
        var anna = await UserAsync("anna");
        var eve = await UserAsync("eve");
        var bert = await UserAsync("bert");
        var annas = await VideoAsync(anna);
        await ShareAsync(await BookAsync(eve, FileOf(anna)), eve, bert);
        await ShareAsync(await BookAsync(eve, $"chessly-{Course}.pgn"), eve, bert);
        var rep = new Repertoire { UserId = eve.Id, Name = "R" };
        rep.Files.Add(new RepertoireFile { FileName = $"chessly-{Course}.pgn" });
        rep.Files.Add(new RepertoireFile { FileName = FileOf(anna) });
        _db.Repertoires.Add(rep);
        await _db.SaveChangesAsync();
        _db.RepertoireShares.Add(new RepertoireShare { RepertoireId = rep.Id, OwnerId = eve.Id, RecipientId = bert.Id });
        await _db.SaveChangesAsync();
        await AssertNoAccessAsync(bert, annas);
        await AssertNoAccessAsync(eve, annas);

        var eves = await VideoAsync(eve);
        await AssertAccessAsync(bert, eves);
        await AssertNoAccessAsync(bert, annas);
    }

    /// <summary>Öffentliche Kurse, Kurse ohne Besitzer, Freigaben eines Dritten und das Admin-Recht allein öffnen nichts.</summary>
    [Fact]
    public async Task OtherWaysToReadACourse_DoNotOpenVideos()
    {
        var anna = await UserAsync("anna");
        var bert = await UserAsync("bert");
        var admin = await UserAsync("admin", admin: true);
        var v = await VideoAsync(anna);
        var book = await BookAsync(anna, FileOf(anna), isPublic: true);
        await AssertNoAccessAsync(bert, v);
        await AssertNoAccessAsync(admin, v);
        Assert.Empty(await Videos().ForBookAsync(bert.Id, book.Id, default));

        await ShareAsync(book, admin, bert);   // nicht vom Besitzer geteilt
        await AssertNoAccessAsync(bert, v);

        var ownerless = await BookAsync(null, FileOf(anna) + ".pgn");
        var ownerless2 = await BookAsync(null, $"chessly-{Course}.pgn");
        await ShareAsync(ownerless, anna, bert);
        await ShareAsync(ownerless2, anna, bert);
        await AssertNoAccessAsync(bert, v);
    }

    /// <summary>Kurs ⇄ Repertoire umgewandelt: das Ergebnis trägt keine Kurs-Kennung und zeigt keine Videos, auch neu geteilt nicht. Der
    /// Besitzer behält sie unter „Meine Videos“. Der Anzeigename zählt nicht, auch wenn er wie eine Kennung aussieht.</summary>
    [Theory]
    [InlineData("Kurs")]
    [InlineData("chessly-" + Course)]
    public async Task ConvertedCourse_ShowsNoVideos_OwnerKeepsThem(string displayName)
    {
        const string pgn = """
            [Event "Kurs"]
            [Round "1.1"]
            [White "Idee"]
            [Result "*"]
            [SetUp "1"]
            [FEN "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2"]

            { [%tqu "En","Finde den Zug"] Pointe. } 2.Nf3 Nc6 3. Bb5 $1 a6 *

            """;
        var anna = await UserAsync("anna");
        var bert = await UserAsync("bert");
        var v = await VideoAsync(anna);
        var book = await BookAsync(anna, FileOf(anna));
        book.DisplayName = displayName;
        book.Source.SourcePgn = pgn;
        await ShareAsync(book, anna, bert);
        await AssertAccessAsync(bert, v);

        var rep = await TestServices.Conversion(_db).ConvertCourseToRepertoireAsync(anna.Id, book.Id, isAdmin: false);
        _db.RepertoireShares.Add(new RepertoireShare { RepertoireId = rep.Id, OwnerId = anna.Id, RecipientId = bert.Id });
        await _db.SaveChangesAsync();
        Assert.False(await _db.Books.AnyAsync(b => b.Id == book.Id));
        Assert.Empty(await Videos().ForRepertoireAsync(anna.Id, rep.Id, default));
        Assert.Empty(await Videos().ForRepertoireAsync(bert.Id, rep.Id, default));
        await AssertNoAccessAsync(bert, v);
        await AssertAccessAsync(anna, v);

        var course = await TestServices.Conversion(_db).ConvertRepertoireToCourseAsync(anna.Id, rep.Id);
        await ShareAsync(await _db.Books.SingleAsync(b => b.Id == course.BookId), anna, bert);
        Assert.Empty(await Videos().ForBookAsync(anna.Id, course.BookId, default));
        Assert.Empty(await Videos().ForBookAsync(bert.Id, course.BookId, default));
        await AssertNoAccessAsync(bert, v);
        await AssertAccessAsync(anna, v);
    }

    [Fact]
    public async Task Recipient_HasOwnProgress()
    {
        var anna = await UserAsync("anna");
        var bert = await UserAsync("bert");
        var v = await VideoAsync(anna);
        await Progress().SaveAsync(anna.Id, v.Id, new UserVideoProgressInputDto { PositionSec = 300 }, default);
        await ShareAsync(await BookAsync(anna, FileOf(anna)), anna, bert);

        Assert.Null((await Videos().GetAsync(bert.Id, v.Id, default)).Video.Progress);
        await Progress().SaveAsync(bert.Id, v.Id, new UserVideoProgressInputDto { PositionSec = 590 }, default);
        await Progress().SaveAsync(bert.Id, v.Id, new UserVideoProgressInputDto { PositionSec = 12 }, default);

        var mine = (await Videos().GetAsync(bert.Id, v.Id, default)).Video.Progress!;
        Assert.Equal((12, true), (mine.PositionSec, mine.Watched));
        Assert.Equal(12, Assert.Single(await Videos().ListAsync(bert.Id, null, null, default)).Progress!.PositionSec);
        var annas = (await Videos().GetAsync(anna.Id, v.Id, default)).Video.Progress!;
        Assert.Equal((300, false), (annas.PositionSec, annas.Watched));

        await Progress().ClearAsync(bert.Id, v.Id, default);
        Assert.Null((await Videos().GetAsync(bert.Id, v.Id, default)).Video.Progress);
        Assert.NotNull((await Videos().GetAsync(anna.Id, v.Id, default)).Video.Progress);
    }

    [Fact]
    public async Task Recipient_CannotDeleteOrDownload()
    {
        var anna = await UserAsync("anna");
        var bert = await UserAsync("bert");
        var v = await VideoAsync(anna);
        await ShareAsync(await BookAsync(anna, FileOf(anna)), anna, bert);

        await Assert.ThrowsAsync<NotFoundException>(() => Videos().DeleteAsync(bert.Id, v.Id, default));
        await Assert.ThrowsAsync<NotFoundException>(() => Videos().DownloadNameAsync(bert.Id, v.Id, default));
        await AssertAccessAsync(bert, v);
    }

    [Fact]
    public async Task RecipientWithOwnCopy_SeesTheOwnOne_Once()
    {
        var anna = await UserAsync("anna");
        var bert = await UserAsync("bert");
        await VideoAsync(anna, vimeo: "77");
        var annasSecond = await VideoAsync(anna, vimeo: "78");
        var own = await VideoAsync(bert, vimeo: "77");
        var book = await BookAsync(anna, FileOf(anna));
        await ShareAsync(book, anna, bert);

        Assert.Equal(new[] { own.Id, annasSecond.Id }.Order(), (await Videos().ForBookAsync(bert.Id, book.Id, default)).Select(x => x.Id).Order());
        Assert.Equal(new[] { own.Id, annasSecond.Id }.Order(), (await Videos().ListAsync(bert.Id, null, null, default)).Select(x => x.Id).Order());
        Assert.Equal(new UserVideoSummaryDto(1, 3, 1), await Videos().SummaryAsync(bert.Id, default));
        Assert.Empty(await Videos().ListAsync(bert.Id, "chessable", null, default));
        Assert.Equal(2, (await Videos().ListAsync(bert.Id, "chessly", Course, default)).Count);
    }

    /// <summary>Der Abspiel-Ausweis trägt nur das Konto: endet die Freigabe, ist die nächste Anfrage 404.</summary>
    [Fact]
    public async Task Controller_SharedVideo_StreamsAndRechecksEveryRequest_NoDownload()
    {
        var anna = await UserAsync("anna");
        var bert = await UserAsync("bert");
        var v = await VideoAsync(anna);
        var share = await ShareAsync(await BookAsync(anna, FileOf(anna)), anna, bert);
        var tokens = new UserVideoAccessTokens(new EphemeralDataProtectionProvider());
        var token = tokens.Issue(bert.Id).Token;
        UserVideosController Sut() => new(Videos(), tokens, _db, Progress())
        {
            ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext { User = new ClaimsPrincipal(new ClaimsIdentity()) } },
        };

        var c = Sut();
        Assert.IsType<PhysicalFileResult>(await c.Video(v.Id, token, null, default));
        Assert.Equal("private, no-cache", c.Response.Headers.CacheControl);
        Assert.IsType<PhysicalFileResult>(await Sut().Subtitles(v.Id, null, token, null, default));
        await Assert.ThrowsAsync<NotFoundException>(() => Sut().Video(v.Id, token, "1", default));
        await Assert.ThrowsAsync<NotFoundException>(() => Sut().Subtitles(v.Id, null, token, "1", default));
        await Assert.ThrowsAsync<NotFoundException>(() => Sut().Transcript(v.Id, token, default));
        Assert.IsType<UnauthorizedResult>(await Sut().Video(v.Id, null, null, default));   // ohne Anmeldung nichts

        _db.CourseShares.Remove(share);
        await _db.SaveChangesAsync();
        await Assert.ThrowsAsync<NotFoundException>(() => Sut().Video(v.Id, token, null, default));
        await Assert.ThrowsAsync<NotFoundException>(() => Sut().Subtitles(v.Id, null, token, null, default));
    }

    [Fact]
    public async Task Everyone_Group_OpensNothing()
    {
        var anna = await UserAsync("anna");
        var bert = await UserAsync("bert");
        var v = await VideoAsync(anna);
        var book = await BookAsync(anna, FileOf(anna));
        var everyone = await GroupAsync("Everyone");
        _db.BookGroupAccesses.Add(new BookGroupAccess { BookId = book.Id, GroupId = everyone.Id });
        await _db.SaveChangesAsync();
        await AssertNoAccessAsync(bert, v);
    }

    [Fact]
    public async Task DeleteVideo_AndAccountErasure_RemoveSharedProgress()
    {
        var anna = await UserAsync("anna");
        var bert = await UserAsync("bert");
        var cleo = await UserAsync("cleo");
        var v1 = await VideoAsync(anna);
        var v2 = await VideoAsync(anna);
        var book = await BookAsync(anna, FileOf(anna));
        await ShareAsync(book, anna, bert);
        await ShareAsync(book, anna, cleo);
        foreach (var u in new[] { bert, cleo })
            foreach (var v in new[] { v1, v2 })
                await Progress().SaveAsync(u.Id, v.Id, new UserVideoProgressInputDto { PositionSec = 9 }, default);

        await Videos().DeleteAsync(anna.Id, v1.Id, default);
        Assert.Equal(2, await _db.UserVideoSharedProgress.CountAsync(p => p.UserVideoId == v2.Id));
        Assert.Equal(2, await _db.UserVideoSharedProgress.CountAsync());

        await UserVideoDataEraser.VideosAsync(new UserErasureContext(_db, bert.Id, null!));   // der Empfänger geht
        await _db.SaveChangesAsync();
        Assert.Equal([cleo.Id], await _db.UserVideoSharedProgress.Select(p => p.UserId).ToListAsync());
        await UserVideoDataEraser.VideosAsync(new UserErasureContext(_db, anna.Id, null!));   // der Besitzer geht
        await _db.SaveChangesAsync();
        Assert.Empty(_db.UserVideoSharedProgress);
        Assert.Empty(await Videos().ListAsync(cleo.Id, null, null, default));
    }
}
