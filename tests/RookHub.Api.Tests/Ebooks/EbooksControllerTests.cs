using System.Security.Claims;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Controllers.Ebooks;
using RookHub.Api.DTOs.Ebooks;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Ebooks;
using Xunit;

namespace RookHub.Api.Tests.Ebooks;

public class EbooksControllerTests : IDisposable
{
    private readonly EbookTestKit _kit = new();
    private readonly EbookAccessTokens _tokens = new(new EphemeralDataProtectionProvider());
    public void Dispose() => _kit.Dispose();

    private EbooksController Controller(int? userId, bool admin = false, string? visitorId = null)
    {
        var c = new EbooksController(_kit.Service, _tokens, _kit.Db);
        var claims = new List<Claim>();
        if (userId != null)
        {
            claims.Add(new Claim(ClaimTypes.NameIdentifier, userId.Value.ToString()));
            if (admin) claims.Add(new Claim(ClaimTypes.Role, "Admin"));
        }
        var identity = userId != null ? new ClaimsIdentity(claims, "Test") : new ClaimsIdentity();
        var http = new DefaultHttpContext { User = new ClaimsPrincipal(identity) };
        if (visitorId != null) http.Request.Headers["X-Visitor-Id"] = visitorId;
        c.ControllerContext = new ControllerContext { HttpContext = http };
        return c;
    }

    [Fact]
    public async Task WithoutLogin_VisitorUploadsReadsAndGetsAFileToken_ThenClaimsIntoAccount()
    {
        const string visitor = "0123456789abcdef0123456789abcdef";
        var owner = await _kit.UserAsync("owner");
        var everyone = await _kit.GroupAsync("Everyone", everyone: true);
        var pub = await _kit.UploadAsync(owner.Id, false, EbookTestKit.TinyPdf(), "alle.pdf", new EbookMetaDto { GroupIds = [everyone.Id] });
        await _kit.UploadAsync(owner.Id, false, [.. EbookTestKit.TinyPdf(), 32], "privat.pdf", new EbookMetaDto());

        var anon = Controller(null, visitorId: visitor);
        var list = Assert.IsType<EbookListDto>(Assert.IsType<OkObjectResult>((await anon.List(new EbookQuery(), CancellationToken.None)).Result).Value);
        Assert.Equal([pub.Id], list.Items.Select(i => i.Id).ToArray());
        Assert.True(list.UploadEnabled);

        // Eigener Upload ohne Konto.
        var form = new EbookUploadForm { File = new FormFile(new MemoryStream([.. EbookTestKit.TinyPdf(), 7]), 0, EbookTestKit.TinyPdf().Length + 1, "file", "mein.pdf") };
        var created = Assert.IsType<EbookDto>(Assert.IsType<CreatedAtActionResult>((await anon.Upload(form, CancellationToken.None)).Result).Value);
        Assert.True(created.IsOwner);

        // Ausweis ohne Konto öffnet die Datei des „Alle“-Buchs und die eigene, nicht die fremde.
        var token = Assert.IsType<EbookAccessTokenDto>(Assert.IsType<OkObjectResult>((await anon.AccessToken()).Result).Value).Token;
        Assert.IsType<PhysicalFileResult>(await Controller(null).GetFile(pub.Id, null, token, false, CancellationToken.None));
        Assert.IsType<PhysicalFileResult>(await Controller(null).GetFile(created.Id, null, token, false, CancellationToken.None));

        await anon.SetProgress(pub.Id, new EbookProgressUpdateDto { Page = 3 }, CancellationToken.None);

        // Anmelden: Upload + Lesestand wandern ins Konto.
        var me = await _kit.UserAsync("me");
        var claim = Assert.IsType<OkObjectResult>(await Controller(me.Id).ClaimSession(new ClaimEbookSessionDto { SessionId = visitor }, CancellationToken.None));
        Assert.Contains("claimed = 1", claim.Value!.ToString());
        Assert.Equal(me.Id, (await _kit.Db.Ebooks.SingleAsync(b => b.Id == created.Id)).OwnerUserId);
        Assert.Equal(3, (await _kit.Service.GetProgressAsync(me.Id, false, pub.Id))!.Page);
    }

    [Fact]
    public void AccessToken_RoundTrips_AndRejectsGarbage()
    {
        var (token, expires) = _tokens.Issue(42);
        Assert.True(_tokens.TryRead(token, out var id));
        Assert.Equal(42, id.UserId);
        // Besucher ohne Anmeldung (0.778.0): der Ausweis trägt die anonyme Kennung.
        var (anonToken, _) = _tokens.Issue(EbookCaller.Anonymous("0123456789abcdef0123456789abcdef"));
        Assert.True(_tokens.TryRead(anonToken, out var anon));
        Assert.Null(anon.UserId);
        Assert.Equal("0123456789abcdef0123456789abcdef", anon.AnonId);
        Assert.True(expires > DateTime.UtcNow.AddHours(11));
        Assert.False(_tokens.TryRead(token + "x", out _));
        Assert.False(_tokens.TryRead(null, out _));
        Assert.False(new EbookAccessTokens(new EphemeralDataProtectionProvider()).TryRead(token, out _));   // fremder Schlüsselbund
    }

    [Fact]
    public async Task Upload_ThroughController_ParsesCsvTagsAndGroups_AndReturns201()
    {
        var user = await _kit.UserAsync("u");
        var group = await _kit.GroupAsync("G", false, user.Id);
        var bytes = EbookTestKit.TinyPdf();
        var form = new EbookUploadForm
        {
            File = new FormFile(new MemoryStream(bytes), 0, bytes.Length, "file", "Buch.pdf"),
            Title = "Mein Buch", Tags = "Endspiel, Taktik", GroupIds = $"{group.Id},999",
        };

        var result = await Controller(user.Id).Upload(form, CancellationToken.None);

        var created = Assert.IsType<CreatedAtActionResult>(result.Result);
        var dto = Assert.IsType<EbookDto>(created.Value);
        Assert.Equal("Mein Buch", dto.Title);
        Assert.Equal(["Endspiel", "Taktik"], dto.Tags);
        Assert.Equal([group.Id], dto.GroupIds!);
    }

    [Fact]
    public async Task Upload_WithoutFile_Is400()
    {
        var user = await _kit.UserAsync("u");
        var result = await Controller(user.Id).Upload(new EbookUploadForm(), CancellationToken.None);
        Assert.IsType<BadRequestObjectResult>(result.Result);
    }

    [Fact]
    public async Task File_NeedsBearerOrToken_ChecksVisibility_AndStreamsWithRanges()
    {
        var owner = await _kit.UserAsync("owner");
        var other = await _kit.UserAsync("other");
        var dto = await _kit.UploadAsync(owner.Id, false, EbookTestKit.TinyPdf(), "a.pdf", new EbookMetaDto { Title = "Buch: Teil 1/2" });

        Assert.IsType<UnauthorizedResult>(await Controller(null).GetFile(dto.Id, null, null, false, CancellationToken.None));
        Assert.IsType<UnauthorizedResult>(await Controller(null).GetFile(dto.Id, null, "kaputt", false, CancellationToken.None));

        var inline = Assert.IsType<PhysicalFileResult>(await Controller(owner.Id).GetFile(dto.Id, null, null, false, CancellationToken.None));
        Assert.True(inline.EnableRangeProcessing);
        Assert.Equal("application/pdf", inline.ContentType);
        Assert.True(string.IsNullOrEmpty(inline.FileDownloadName));

        var (token, _) = _tokens.Issue(owner.Id);
        var download = Assert.IsType<PhysicalFileResult>(await Controller(null).GetFile(dto.Id, null, token, true, CancellationToken.None));
        Assert.Equal("Buch_ Teil 1_2.pdf", download.FileDownloadName);

        var (foreignToken, _) = _tokens.Issue(other.Id);
        await Assert.ThrowsAsync<NotFoundException>(() => Controller(null).GetFile(dto.Id, null, foreignToken, false, CancellationToken.None));
        await Assert.ThrowsAsync<NotFoundException>(() => Controller(other.Id).GetFile(dto.Id, null, null, false, CancellationToken.None));
        // Admin über den Ausweis: IsAdmin kommt aus der Datenbank, nicht aus dem Ausweis.
        var admin = await _kit.UserAsync("admin", admin: true);
        var (adminToken, _) = _tokens.Issue(admin.Id);
        Assert.IsType<PhysicalFileResult>(await Controller(null).GetFile(dto.Id, null, adminToken, false, CancellationToken.None));
    }

    [Fact]
    public async Task EpubEntry_NeedsBearerOrToken_ChecksVisibility_AndServesSingleEntries()
    {
        var owner = await _kit.UserAsync("owner");
        var other = await _kit.UserAsync("other");
        var epub = await _kit.UploadAsync(owner.Id, false, EbookEpubEntriesTests.TinyEpub(), "b.epub");
        var pdfOnly = await _kit.UploadAsync(owner.Id, false, EbookTestKit.TinyPdf(), "a.pdf");
        var (token, _) = _tokens.Issue(owner.Id);

        Assert.IsType<UnauthorizedResult>(await Controller(null).GetEpubEntry(epub.Id, "kaputt", "META-INF/container.xml", CancellationToken.None));

        var ok = Assert.IsType<FileContentResult>(await Controller(null).GetEpubEntry(epub.Id, token, "META-INF/container.xml", CancellationToken.None));
        Assert.Equal("application/xml", ok.ContentType);
        var img = Assert.IsType<FileContentResult>(await Controller(null).GetEpubEntry(epub.Id, token, "OEBPS/Images/Board 1.png", CancellationToken.None));
        Assert.Equal("image/png", img.ContentType);
        // Bearer genügt ebenfalls (Ausweis im Pfad wird dann nicht ausgewertet).
        Assert.IsType<FileContentResult>(await Controller(owner.Id).GetEpubEntry(epub.Id, "-", "OEBPS/Text/ch1.xhtml", CancellationToken.None));

        Assert.IsType<NotFoundResult>(await Controller(null).GetEpubEntry(epub.Id, token, "OEBPS/fehlt.xhtml", CancellationToken.None));
        Assert.IsType<NotFoundResult>(await Controller(null).GetEpubEntry(epub.Id, token, "../b.epub", CancellationToken.None));
        // Buch ohne EPUB und fremde Bücher: 404 (unsichtbar sieht aus wie unbekannt).
        await Assert.ThrowsAsync<NotFoundException>(() => Controller(null).GetEpubEntry(pdfOnly.Id, token, "META-INF/container.xml", CancellationToken.None));
        var (foreignToken, _) = _tokens.Issue(other.Id);
        await Assert.ThrowsAsync<NotFoundException>(() => Controller(null).GetEpubEntry(epub.Id, foreignToken, "META-INF/container.xml", CancellationToken.None));
        // Anonymer Ausweis („a:“ + Kennung) sieht ein Buch nur mit Freigabe „Everyone“.
        var (anonToken, _) = _tokens.Issue(EbookCaller.Anonymous("0123456789abcdef0123456789abcdef"));
        await Assert.ThrowsAsync<NotFoundException>(() => Controller(null).GetEpubEntry(epub.Id, anonToken, "META-INF/container.xml", CancellationToken.None));
        var everyone = await _kit.GroupAsync("Everyone", everyone: true);
        _kit.Db.EbookGroupAccesses.Add(new EbookGroupAccess { EbookId = epub.Id, GroupId = everyone.Id });
        await _kit.Db.SaveChangesAsync();
        Assert.IsType<FileContentResult>(await Controller(null).GetEpubEntry(epub.Id, anonToken, "META-INF/container.xml", CancellationToken.None));
    }

    /// <summary>Ein EPUB wie <see cref="EbookEpubEntriesTests.TinyEpub"/> mit Kapitel, Skript und SVG (R3-001).</summary>
    private static byte[] HostileEpub() => EbookEpubEntriesTests.TinyEpub(
        ("OEBPS/a.xhtml", "<html xmlns=\"http://www.w3.org/1999/xhtml\"><body><script src=\"b.js\"></script></body></html>"),
        ("OEBPS/b.js", "alert(localStorage.rookhub_user)"),
        ("OEBPS/c.svg", "<svg xmlns=\"http://www.w3.org/2000/svg\"><script>alert(1)</script></svg>"),
        ("OEBPS/d.html", "<script>alert(1)</script>"));

    private static void AssertIsolated(EbooksController c)
    {
        var h = c.ControllerContext.HttpContext.Response.Headers;
        Assert.Equal(EbookEpubEntries.EntryContentSecurityPolicy, h.ContentSecurityPolicy.ToString());
        Assert.Contains("sandbox", h.ContentSecurityPolicy.ToString());
        Assert.Equal("nosniff", h.XContentTypeOptions.ToString());
    }

    [Theory]
    [InlineData("OEBPS/a.xhtml")]
    [InlineData("OEBPS/c.svg")]
    [InlineData("OEBPS/d.html")]
    [InlineData("OEBPS/content.opf")]
    [InlineData("META-INF/container.xml")]
    [InlineData("OEBPS/Images/Board 1.png")]
    public async Task EpubEntry_EveryResponseIsSandboxed_RegardlessOfExtension(string path)
    {
        var owner = await _kit.UserAsync("owner");
        var epub = await _kit.UploadAsync(owner.Id, false, HostileEpub(), "evil.epub");
        var (token, _) = _tokens.Issue(owner.Id);
        var c = Controller(null);
        Assert.IsType<FileContentResult>(await c.GetEpubEntry(epub.Id, token, path, CancellationToken.None));
        AssertIsolated(c);
    }

    [Fact]
    public async Task EpubEntry_ScriptIs404_AndErrorResponsesAreSandboxedToo()
    {
        const string visitor = "0123456789abcdef0123456789abcdef";
        var anonUpload = Controller(null, visitorId: visitor);
        var form = new EbookUploadForm { File = new FormFile(new MemoryStream(HostileEpub()), 0, HostileEpub().Length, "file", "evil.epub") };
        var created = Assert.IsType<EbookDto>(Assert.IsType<CreatedAtActionResult>((await anonUpload.Upload(form, CancellationToken.None)).Result).Value);
        var token = Assert.IsType<EbookAccessTokenDto>(Assert.IsType<OkObjectResult>((await anonUpload.AccessToken()).Result).Value).Token;

        // Der anonyme Ausweis sieht den eigenen Upload — das Skript bekommt er trotzdem nicht.
        var c = Controller(null);
        Assert.IsType<NotFoundResult>(await c.GetEpubEntry(created.Id, token, "OEBPS/b.js", CancellationToken.None));
        AssertIsolated(c);
        var ok = Controller(null);
        Assert.IsType<FileContentResult>(await ok.GetEpubEntry(created.Id, token, "OEBPS/a.xhtml", CancellationToken.None));
        AssertIsolated(ok);
        // Ohne Ausweis (401) ebenfalls mit Sandbox-CSP.
        var anon = Controller(null);
        Assert.IsType<UnauthorizedResult>(await anon.GetEpubEntry(created.Id, "kaputt", "OEBPS/a.xhtml", CancellationToken.None));
        AssertIsolated(anon);
    }

    [Fact]
    public async Task TranslatedEpubEntry_IsSandboxed_AndScriptIs404()
    {
        var owner = await _kit.UserAsync("owner");
        var epub = await _kit.UploadAsync(owner.Id, false, EbookEpubEntriesTests.TinyEpub(), "b.epub");
        Directory.CreateDirectory(Path.Combine(_kit.Root, "translations"));
        File.WriteAllBytes(Path.Combine(_kit.Root, "translations", epub.Id + "-en.epub"), HostileEpub());
        _kit.Db.EbookTranslations.Add(new EbookTranslation
        {
            EbookId = epub.Id, Language = "en", State = EbookTranslationState.Done, RelativePath = "translations/" + epub.Id + "-en.epub",
        });
        await _kit.Db.SaveChangesAsync();
        var (token, _) = _tokens.Issue(owner.Id);

        foreach (var path in new[] { "OEBPS/a.xhtml", "OEBPS/c.svg", "OEBPS/content.opf" })
        {
            var c = Controller(null);
            Assert.IsType<FileContentResult>(await c.GetTranslatedEpubEntry(epub.Id, "en", token, path, CancellationToken.None));
            AssertIsolated(c);
        }
        var js = Controller(null);
        Assert.IsType<NotFoundResult>(await js.GetTranslatedEpubEntry(epub.Id, "en", token, "OEBPS/b.js", CancellationToken.None));
        AssertIsolated(js);
    }

    [Fact]
    public async Task Cover_Is404UntilRendered_Then200WithSniffedType()
    {
        var owner = await _kit.UserAsync("owner");
        var dto = await _kit.UploadAsync(owner.Id, false, EbookTestKit.TinyPdf(), "a.pdf");
        Assert.IsType<NotFoundResult>(await Controller(owner.Id).GetCover(dto.Id, null, CancellationToken.None));

        await File.WriteAllBytesAsync(_kit.Storage.CoverPath(dto.Id), [0xFF, 0xD8, 0xFF, 0xE0, 0, 0]);
        var book = await _kit.Db.Ebooks.SingleAsync();
        book.CoverState = EbookCoverState.Done;
        await _kit.Db.SaveChangesAsync();

        var ok = Assert.IsType<PhysicalFileResult>(await Controller(owner.Id).GetCover(dto.Id, null, CancellationToken.None));
        Assert.Equal("image/jpeg", ok.ContentType);
        Assert.IsType<UnauthorizedResult>(await Controller(null).GetCover(dto.Id, null, CancellationToken.None));
    }

    [Fact]
    public async Task Progress_And_Groups_Endpoints_Work()
    {
        var owner = await _kit.UserAsync("owner");
        var group = await _kit.GroupAsync("G", false, owner.Id);
        var dto = await _kit.UploadAsync(owner.Id, false, EbookTestKit.TinyPdf(), "a.pdf");
        var c = Controller(owner.Id);

        var set = await c.SetProgress(dto.Id, new EbookProgressUpdateDto { Page = 12, PageCount = 200 }, CancellationToken.None);
        Assert.Equal(12, Assert.IsType<EbookProgressDto>(Assert.IsType<OkObjectResult>(set.Result).Value).Page);

        var bulk = Assert.IsType<OkObjectResult>(await c.SetGroups(new SetEbookGroupsDto { EbookIds = [dto.Id], GroupIds = [group.Id] }, CancellationToken.None));
        Assert.Equal(1, (int)bulk.Value!.GetType().GetProperty("updated")!.GetValue(bulk.Value)!);

        var options = await c.GroupOptions(CancellationToken.None);
        Assert.Equal(["G"], Assert.IsType<List<EbookGroupOptionDto>>(Assert.IsType<OkObjectResult>(options.Result).Value).Select(o => o.Name));

        var token = await c.AccessToken();
        Assert.True(_tokens.TryRead(Assert.IsType<EbookAccessTokenDto>(Assert.IsType<OkObjectResult>(token.Result).Value).Token, out var uid));
        Assert.Equal(owner.Id, uid.UserId);
    }

    [Fact]
    public void DownloadName_FallsBackToFileName_AndClipsLongTitles()
    {
        var file = new EbookFile { Format = "epub", FileName = "orig-name.epub" };
        Assert.Equal("orig-name.epub", EbooksController.DownloadName(new Ebook { Title = "  " }, file));
        var longName = EbooksController.DownloadName(new Ebook { Title = new string('a', 200) }, file);
        Assert.Equal(120 + ".epub".Length, longName.Length);
    }
}
