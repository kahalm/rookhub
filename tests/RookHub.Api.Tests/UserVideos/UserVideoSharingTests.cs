using RookHub.Api.Controllers.UserVideos;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using RookHub.Api.Data;
using RookHub.Api.DTOs.UserVideos;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Ebooks;
using RookHub.Api.Services.UserVideos;

namespace RookHub.Api.Tests.UserVideos;

/// <summary>
/// Video-Archiv geteilt (1.181.0): eine Datei je Video, weitere Konten bekommen sie sofort mit Zugriffsnachweis (SHA-256 der
/// ersten Bytes der Spur + Länge), Löschen nimmt nur die eigene Verknüpfung, die Datei geht mit der letzten.
/// </summary>
public sealed class UserVideoSharingTests : IDisposable
{
    private static readonly byte[] Init = UserVideoTestTracks.Init("anna");     // erster Teil der Spur (#EXT-X-MAP)
    private static readonly byte[] Track = UserVideoTestTracks.Fmp4("anna");    // Init-Segment + Mediensegmente

    private readonly AppDbContext _db;
    private readonly string _root;
    private readonly UserVideoPaths _paths;
    private readonly UserVideoProcessingQueue _queue = new();
    private int _muxCalls;

    public UserVideoSharingTests()
    {
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        _root = Path.Combine(Path.GetTempPath(), "rh-uvs-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(_root);
        _paths = new UserVideoPaths(Options.Create(new UserVideoOptions { Root = _root, MinFreeBytes = 0 }), Options.Create(new EbookOptions()));
    }

    public void Dispose()
    {
        _db.Dispose();
        try { Directory.Delete(_root, true); } catch { /* egal */ }
    }

    private sealed class Muxer(UserVideoSharingTests t) : IUserVideoMuxer
    {
        public async Task<UserVideoMuxResult> MuxAsync(string videoPath, string? audioPath, string outPath, CancellationToken ct)
        {
            t._muxCalls++;
            await File.WriteAllTextAsync(outPath, "mp4", ct);
            return new UserVideoMuxResult(536.6, 1080);
        }
    }

    private UserVideoUploadService Uploads() => new(_db, _paths, _queue, NullLogger<UserVideoUploadService>.Instance);
    private UserVideoFinalizer Finalizer() => new(_db, _paths, new Muxer(this), NullLogger<UserVideoFinalizer>.Instance);
    private UserVideoService Videos() => new(_db, _paths);
    private UserVideoSharingService Sharing() => new(_db, _paths, NullLogger<UserVideoSharingService>.Instance);

    private async Task<AppUser> UserAsync(string name, bool admin = false)
    {
        var u = new AppUser { Username = name, Email = name + "@example.org", PasswordHash = "x", IsAdmin = admin };
        _db.AppUsers.Add(u);
        await _db.SaveChangesAsync();
        return u;
    }

    private static string Sha(string s) => Sha(Encoding.ASCII.GetBytes(s));
    private static string Sha(byte[] b) => UserVideoTestTracks.Sha(b);
    private static MemoryStream Bytes(string s) => new(Encoding.ASCII.GetBytes(s));

    private static UserVideoUploadCreateDto Meta(string course) => new()
    {
        Source = "chessly", VimeoId = "1037656602", Title = "Study 1", CourseId = course, CourseTitle = "Kurs " + course,
        LessonId = "L-" + course, DurationSec = 536, Tracks = ["video"],
    };

    private static UserVideoClaimDto Claim(string course, string? sha, long bytes, double duration = 536)
    {
        var m = Meta(course);
        return new UserVideoClaimDto
        {
            Source = m.Source, VimeoId = m.VimeoId, Title = "Eigener Titel " + course, CourseId = m.CourseId, CourseTitle = m.CourseTitle,
            LessonId = m.LessonId, Proof = new UserVideoProofDto { FirstSegmentSha256 = sha, FirstSegmentBytes = bytes, DurationSec = duration },
        };
    }

    /// <summary>Konto lädt hoch, Upload wird fertig; liefert die Video-Id.</summary>
    private async Task<int> UploadAsync(AppUser u, string course, byte[]? track = null, Action<UserVideoUploadCreateDto>? tweak = null)
    {
        var req = Meta(course);
        tweak?.Invoke(req);
        var up = await Uploads().CreateAsync(u.Id, req, default);
        await Uploads().AppendAsync(u.Id, up.UploadId, "video", 0, new MemoryStream(track ?? Track), default);
        await Uploads().PutSubtitlesAsync(u.Id, up.UploadId, "en", Bytes("WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHallo.\n"), default);
        await Uploads().CompleteAsync(u.Id, up.UploadId, default);
        await Finalizer().RunAsync(u.Id, up.UploadId, default);
        var st = await Uploads().StatusAsync(u.Id, up.UploadId);
        Assert.Equal("done", st.State);
        return st.VideoId!.Value;
    }

    [Fact]
    public async Task SecondUser_WithProof_GetsVideoImmediately_WithOwnMetadata()
    {
        var anna = await UserAsync("anna");
        var bert = await UserAsync("bert");
        var annaVideo = await UploadAsync(anna, "A");

        var lookup = await Sharing().LookupAsync(bert.Id, "chessly", "1037656602", default);
        Assert.Equal(new UserVideoLookupDto(true, false, 536.6, 1080, true, null), lookup);
        Assert.Equal(new UserVideoLookupDto(false, false, null, null, false, null),
            await Sharing().LookupAsync(bert.Id, "chessly", "999", default));

        var r = await Sharing().ClaimAsync(bert.Id, Claim("B", Sha(Init), Init.Length), default);

        Assert.Equal("done", r.State);
        Assert.False(r.AlreadyExists);
        Assert.Equal(["en"], r.Subtitles);
        Assert.Equal(1, _muxCalls);   // kein zweites Zusammenfügen
        var bertVideo = r.VideoId!.Value;
        Assert.NotEqual(annaVideo, bertVideo);
        var mine = (await Videos().ListAsync(bert.Id, null, null, default)).Single();
        Assert.Equal(("Eigener Titel B", "Kurs B", "L-B"), (mine.Title, mine.CourseTitle, mine.LessonId));
        Assert.Equal("Kurs A", (await Videos().ListAsync(anna.Id, null, null, default)).Single().CourseTitle);
        Assert.Equal("Hallo.", (await Videos().GetAsync(bert.Id, bertVideo, default)).Transcript);
        Assert.Equal(await Videos().ResolveVideoAsync(anna.Id, annaVideo, default), await Videos().ResolveVideoAsync(bert.Id, bertVideo, default));
        Assert.Equal(1, await _db.VideoFiles.CountAsync());

        // Danach: mine, kein Nachweis mehr nötig; nochmal claim = schon da.
        var after = await Sharing().LookupAsync(bert.Id, "chessly", "1037656602", default);
        Assert.Equal((true, true, false, bertVideo), (after.Available, after.Mine, after.NeedsProof, after.VideoId));
        Assert.True((await Sharing().ClaimAsync(bert.Id, Claim("B", null, 0), default)).AlreadyExists);
    }

    [Fact]
    public async Task Claim_OwnVideo_RefreshesMetadata_AndUntimedMarkers()
    {
        var anna = await UserAsync("anna");
        var id = await UploadAsync(anna, "A", tweak: m => m.Markers =
        [
            new UserVideoMarkerDto { Id = "1", Title = "Eins", StartSec = 0 },
            new UserVideoMarkerDto { Id = "2", Title = "Zwei", StartSec = 0 },
        ]);
        // Alt gespeichert mit lauter 0 → beim Lesen „ohne Zeit“, nicht viermal 0:00.
        var before = await Videos().GetAsync(anna.Id, id, default);
        Assert.All(before.Markers, m => Assert.Null(m.StartSec));

        var claim = Claim("A", null, 0);
        claim.Title = "Neuer Titel";
        claim.Markers = [new UserVideoMarkerDto { Id = "1", Title = "Eins" }, new UserVideoMarkerDto { Id = "2", Title = "Zwei" }, new UserVideoMarkerDto { Id = "3", Title = "Drei", StartSec = 65, EndSec = 90 }];
        var r = await Sharing().ClaimAsync(anna.Id, claim, default);
        Assert.True(r.AlreadyExists);

        var after = await Videos().GetAsync(anna.Id, id, default);
        Assert.Equal("Neuer Titel", after.Video.Title);
        Assert.Equal(new[] { ("3", (double?)65, (double?)90), ("1", null, null), ("2", null, null) },
            after.Markers.Select(m => (m.Id!, m.StartSec, m.EndSec)).ToArray());
    }

    [Fact]
    public async Task Course_ListsOwnVideosOfCourse_Only()
    {
        var anna = await UserAsync("anna");
        var bert = await UserAsync("bert");
        await UploadAsync(anna, "A", tweak: m => m.ChapterId = "115");
        await UploadAsync(bert, "A");
        var items = await Uploads().CourseAsync(anna.Id, "chessly", "A", default);
        Assert.Equal(new UserVideoCourseItemDto("1037656602", "115", "L-A"), Assert.Single(items));
        Assert.Empty(await Uploads().CourseAsync(anna.Id, "chessly", "B", default));
        await Assert.ThrowsAsync<DomainValidationException>(() => Uploads().CourseAsync(anna.Id, "chessly", " ", default));
    }

    [Fact]
    public async Task CourseCounts_GroupsOwnVideosBySource_InOneCall()
    {
        var anna = await UserAsync("anna");
        var bert = await UserAsync("bert");
        await UploadAsync(anna, "A");
        await UploadAsync(anna, "A", tweak: m => m.VimeoId = "111111111");
        await UploadAsync(anna, "B", tweak: m => m.VimeoId = "222222222");
        await UploadAsync(anna, "B", tweak: m => { m.VimeoId = "333333333"; m.CourseId = null; });
        await UploadAsync(anna, "A", tweak: m => { m.VimeoId = "444444444"; m.Source = "chessable"; });
        await UploadAsync(bert, "A");

        Assert.Equal(new[] { new UserVideoCourseCountDto("A", 2), new UserVideoCourseCountDto("B", 1) },
            await Uploads().CourseCountsAsync(anna.Id, "chessly", default));
        Assert.Equal(new UserVideoCourseCountDto("A", 1), Assert.Single(await Uploads().CourseCountsAsync(anna.Id, "chessable", default)));
        Assert.Empty(await Uploads().CourseCountsAsync(bert.Id, "chessable", default));
        await Assert.ThrowsAsync<DomainValidationException>(() => Uploads().CourseCountsAsync(anna.Id, "youtube", default));
    }

    [Fact]
    public async Task Claim_WrongOrMissingProof_403_WithoutHint()
    {
        var anna = await UserAsync("anna");
        var bert = await UserAsync("bert");
        await UploadAsync(anna, "A");

        foreach (var claim in new[]
        {
            Claim("B", Sha("FALSCH"), Init.Length),
            Claim("B", Sha(Init), Init.Length + 1),             // Länge passt nicht zum Hash
            Claim("B", Sha(Init), Init.Length, duration: 300),  // falsche Dauer
            Claim("B", null, Init.Length),
            Claim("B", Sha(Init), 0),
        })
        {
            var ex = await Assert.ThrowsAsync<ForbiddenException>(() => Sharing().ClaimAsync(bert.Id, claim, default));
            Assert.Equal("video_proof_mismatch", ex.Code);
        }
        var unknown = Claim("B", Sha(Init), Init.Length);
        unknown.VimeoId = "42";
        var ex2 = await Assert.ThrowsAsync<ForbiddenException>(() => Sharing().ClaimAsync(bert.Id, unknown, default));
        Assert.Equal("video_proof_mismatch", ex2.Code);   // „gibt es nicht“ sieht genauso aus
        Assert.Empty(await Videos().ListAsync(bert.Id, null, null, default));
    }

    [Fact]
    public async Task Delete_OneOfTwo_KeepsFile_LastDeletesFile()
    {
        var anna = await UserAsync("anna");
        var bert = await UserAsync("bert");
        var a = await UploadAsync(anna, "A");
        var b = (await Sharing().ClaimAsync(bert.Id, Claim("B", Sha(Init), Init.Length), default)).VideoId!.Value;
        var path = await Videos().ResolveVideoAsync(anna.Id, a, default);

        await Videos().DeleteAsync(anna.Id, a, default);
        Assert.True(File.Exists(path));
        Assert.Equal(path, await Videos().ResolveVideoAsync(bert.Id, b, default));
        Assert.Equal(1, await _db.VideoFiles.CountAsync());

        await Videos().DeleteAsync(bert.Id, b, default);
        Assert.False(File.Exists(path));
        Assert.Empty(Directory.EnumerateFiles(Path.GetDirectoryName(path)!));   // auch .head und .vtt
        Assert.Empty(_db.VideoFiles);
    }

    [Fact]
    public async Task SecondUpload_SameTrackStart_OnlyLinks_DifferentTrackStart_NewFile()
    {
        var anna = await UserAsync("anna");
        var bert = await UserAsync("bert");
        var cleo = await UserAsync("cleo");
        await UploadAsync(anna, "A");
        await UploadAsync(bert, "B");                                   // dieselbe Spur → nur verknüpft
        Assert.Equal(1, _muxCalls);
        Assert.Equal(1, await _db.VideoFiles.CountAsync());

        await UploadAsync(cleo, "C", track: UserVideoTestTracks.Fmp4("720p"));   // andere Qualität → eigene Datei
        Assert.Equal(2, _muxCalls);
        Assert.Equal(2, await _db.VideoFiles.CountAsync());
    }

    [Fact]
    public async Task FixedProof_OnlyFromAdmin()
    {
        var admin = await UserAsync("admin", admin: true);
        var eve = await UserAsync("eve");
        var bert = await UserAsync("bert");
        var vimeoInit = UserVideoTestTracks.Init("vimeo");
        var mp4 = UserVideoTestTracks.Fmp4("fertige-mp4");
        // Import: Spur ist eine fertige mp4, den Anfang der Vimeo-Spur bringt das Werkzeug als Hash mit.
        await UploadAsync(admin, "A", track: mp4, tweak: r => { r.FirstSegmentSha256 = Sha(vimeoInit); r.FirstSegmentBytes = vimeoInit.Length; });
        var r = await Sharing().ClaimAsync(bert.Id, Claim("B", Sha(vimeoInit), vimeoInit.Length), default);
        Assert.Equal("done", r.State);

        // Nicht-Admin: fester Nachweis wird ignoriert.
        var file = await _db.VideoFiles.SingleAsync();
        _db.UserVideos.RemoveRange(_db.UserVideos);
        _db.VideoFiles.Remove(file);
        await _db.SaveChangesAsync();
        await UploadAsync(eve, "E", track: mp4, tweak: x => { x.FirstSegmentSha256 = Sha(vimeoInit); x.FirstSegmentBytes = vimeoInit.Length; });
        Assert.Null((await _db.VideoFiles.SingleAsync()).ProofSha256);
        await Assert.ThrowsAsync<ForbiddenException>(() => Sharing().ClaimAsync(bert.Id, Claim("B", Sha(vimeoInit), vimeoInit.Length), default));
    }

    // ───────────── Nachweis: ganzer Dateikopf (ftyp + moov bzw. Mindestlänge bei MPEG-TS) ─────────────

    private async Task AssertDeniedAsync(AppUser u, byte[] proof)
    {
        var ex = await Assert.ThrowsAsync<ForbiddenException>(() => Sharing().ClaimAsync(u.Id, Claim("B", Sha(proof), proof.Length), default));
        Assert.Equal("video_proof_mismatch", ex.Code);
    }

    [Fact]
    public async Task Claim_ProofMustCoverWholeHeader()
    {
        var anna = await UserAsync("anna");
        var bert = await UserAsync("bert");
        await UploadAsync(anna, "A");

        foreach (var n in new[] { 1, 4, 8, 32, UserVideoTestTracks.Ftyp().Length, Init.Length - 1 })
            await AssertDeniedAsync(bert, Track[..n]);

        var r = await Sharing().ClaimAsync(bert.Id, Claim("B", Sha(Track[..(Init.Length + 50)]), Init.Length + 50), default);   // länger als der Kopf ist gut
        Assert.Equal("done", r.State);
    }

    [Fact]
    public async Task Claim_TrackWithoutReadableHeader_Denied()
    {
        var anna = await UserAsync("anna");
        var bert = await UserAsync("bert");
        // moov fehlt: der Kopf lässt sich nicht bestimmen, also zählt kein Anfang als Nachweis.
        var noMoov = UserVideoTestTracks.Concat(UserVideoTestTracks.Ftyp(), UserVideoTestTracks.Box("mdat", UserVideoTestTracks.Fill("x", 2000)));
        await UploadAsync(anna, "A", track: noMoov);
        await AssertDeniedAsync(bert, noMoov[..200]);
        await AssertDeniedAsync(bert, noMoov);
    }

    [Fact]
    public async Task Claim_MpegTs_NeedsMinimumLength()
    {
        var anna = await UserAsync("anna");
        var bert = await UserAsync("bert");
        var cleo = await UserAsync("cleo");
        var ts = UserVideoTestTracks.Ts("ts", 1000);
        await UploadAsync(anna, "A", track: ts);

        await AssertDeniedAsync(bert, ts[..188]);
        await AssertDeniedAsync(bert, ts[..(64 * 1024 - 1)]);
        Assert.Equal("done", (await Sharing().ClaimAsync(bert.Id, Claim("B", Sha(ts[..(188 * 400)]), 188 * 400), default)).State);   // erstes Segment
        Assert.Equal("done", (await Sharing().ClaimAsync(cleo.Id, Claim("C", Sha(ts), ts.Length), default)).State);
    }

    [Fact]
    public async Task FixedProof_TooShortForAHeader_NotStored_NotAccepted()
    {
        var admin = await UserAsync("admin", admin: true);
        var bert = await UserAsync("bert");
        var part = UserVideoTestTracks.Init("vimeo")[..100];
        await UploadAsync(admin, "A", tweak: r => { r.FirstSegmentSha256 = Sha(part); r.FirstSegmentBytes = part.Length; });
        Assert.Null((await _db.VideoFiles.SingleAsync()).ProofSha256);
        await AssertDeniedAsync(bert, part);

        // Auch ein bereits gespeicherter kurzer Nachweis zählt nicht.
        var file = await _db.VideoFiles.SingleAsync();
        (file.ProofSha256, file.ProofBytes) = (Sha(part), part.Length);
        await _db.SaveChangesAsync();
        await AssertDeniedAsync(bert, part);
    }

    [Fact]
    public async Task FixedProof_OnlyWithExactLength_AndUploadMatchesByHeader()
    {
        var admin = await UserAsync("admin", admin: true);
        var bert = await UserAsync("bert");
        var cleo = await UserAsync("cleo");
        var vimeo = UserVideoTestTracks.Fmp4("vimeo");
        var init = UserVideoTestTracks.Init("vimeo");
        await UploadAsync(admin, "A", track: UserVideoTestTracks.Fmp4("fertige-mp4"),
            tweak: r => { r.FirstSegmentSha256 = Sha(init); r.FirstSegmentBytes = init.Length; });

        await AssertDeniedAsync(bert, vimeo[..(init.Length - 1)]);
        await AssertDeniedAsync(bert, vimeo[..(init.Length + 1)]);
        await UploadAsync(cleo, "C", track: vimeo);   // Upload der Vimeo-Spur: Kopf = fester Nachweis → verknüpft
        Assert.Equal(1, await _db.VideoFiles.CountAsync());
    }

    [Theory]
    [InlineData(1)]
    [InlineData(40)]
    [InlineData(816)]
    public async Task Upload_ShorterThanStoredStart_IsNotTheSameVideo(int length)
    {
        var anna = await UserAsync("anna");
        var bert = await UserAsync("bert");
        var a = await UploadAsync(anna, "A");
        var up = await Uploads().CreateAsync(bert.Id, Meta("B"), default);
        await Uploads().AppendAsync(bert.Id, up.UploadId, "video", 0, new MemoryStream(Track[..length]), default);
        await Uploads().CompleteAsync(bert.Id, up.UploadId, default);
        await Finalizer().RunAsync(bert.Id, up.UploadId, default);

        var annasFile = (await _db.UserVideos.SingleAsync(v => v.Id == a)).VideoFileId;
        Assert.DoesNotContain(await _db.UserVideos.Where(v => v.UserId == bert.Id).ToListAsync(), v => v.VideoFileId == annasFile);
    }

    // ───────────── Mehrere Dateien zum selben Video: die älteste gilt ─────────────

    [Fact]
    public async Task SeveralFiles_OldestIsPreferred_InLookupAndClaim_AndStaysUntouched()
    {
        var anna = await UserAsync("anna");
        var eve = await UserAsync("eve");
        var bert = await UserAsync("bert");
        var a = await UploadAsync(anna, "A");
        var first = await _db.VideoFiles.AsNoTracking().SingleAsync();
        // Zweite Datei mit gleichem Kopf, anderem Inhalt und größerer Bildhöhe.
        await UploadAsync(eve, "E", track: UserVideoTestTracks.Fmp4("anna", "anderes"));
        var second = await _db.VideoFiles.SingleAsync(f => f.Id != first.Id);
        (second.Height, second.DurationSec) = (2160, 537);
        await _db.SaveChangesAsync();

        var lookup = await Sharing().LookupAsync(bert.Id, "chessly", "1037656602", default);
        Assert.Equal((536.6, 1080), (lookup.DurationSec, lookup.Height));
        var b = (await Sharing().ClaimAsync(bert.Id, Claim("B", Sha(Init), Init.Length), default)).VideoId!.Value;

        Assert.Equal(await Videos().ResolveVideoAsync(anna.Id, a, default), await Videos().ResolveVideoAsync(bert.Id, b, default));
        var again = await _db.VideoFiles.AsNoTracking().SingleAsync(f => f.Id == first.Id);
        Assert.Equal((first.FileName, first.Transcript, first.SubtitleLangs, first.HeadBytes),
            (again.FileName, again.Transcript, again.SubtitleLangs, again.HeadBytes));
    }

    [Fact]
    public async Task Sweep_RemovesFileWithoutLinks_AfterAccountErasure()
    {
        var anna = await UserAsync("anna");
        await UploadAsync(anna, "A");
        var file = await _db.VideoFiles.SingleAsync();
        var path = _paths.Resolve(file.FileName)!;
        _db.UserVideos.RemoveRange(_db.UserVideos);   // wie UserVideoDataEraser
        await _db.SaveChangesAsync();

        await UserVideoOrphanSweep.RunAsync(_db, _paths, DateTime.UtcNow, default);
        Assert.Equal(1, await _db.VideoFiles.CountAsync());           // jünger als eine Stunde: bleibt
        await UserVideoOrphanSweep.RunAsync(_db, _paths, DateTime.UtcNow.AddHours(2), default);

        Assert.Empty(_db.VideoFiles);
        Assert.False(File.Exists(path));
    }

    [Theory]
    [InlineData("Italian Center Attack", 1, "Chapter 1: The c3/d4 Italian", 3, "Study 3: 7...Nxe4?", "Italian Center Attack – 01 Chapter 1 The c3 d4 Italian – 03 Study 3 7...Nxe4")]
    [InlineData(null, null, null, null, null, "Video 123")]
    [InlineData("  Kurs  ", null, null, 2, null, "Kurs – 02")]
    public void DownloadName_CourseChapterLesson_Sanitized(string? course, int? chNo, string? ch, int? lNo, string? lesson, string expected)
        => Assert.Equal(expected, UserVideoService.DownloadName(course, chNo, ch, lNo, lesson, "123"));

    [Fact]
    public async Task Download_NameFromOwnMetadata_TranscriptShared()
    {
        var anna = await UserAsync("anna");
        var bert = await UserAsync("bert");
        var a = await UploadAsync(anna, "A");
        var b = (await Sharing().ClaimAsync(bert.Id, Claim("B", Sha(Init), Init.Length), default)).VideoId!.Value;

        Assert.Equal("Kurs A – Study 1", await Videos().DownloadNameAsync(anna.Id, a, default));
        Assert.Equal("Kurs B – Eigener Titel B", await Videos().DownloadNameAsync(bert.Id, b, default));
        Assert.Equal("Hallo.", await Videos().TranscriptAsync(bert.Id, b, default));
        await Assert.ThrowsAsync<NotFoundException>(() => Videos().DownloadNameAsync(bert.Id, a, default));   // fremde Verknüpfung
        await Assert.ThrowsAsync<NotFoundException>(() => Videos().TranscriptAsync(bert.Id, a, default));
    }

    [Theory]
    [InlineData("1", true)]
    [InlineData("true", true)]
    [InlineData("True", true)]
    [InlineData(null, false)]
    [InlineData("0", false)]
    [InlineData("", false)]
    public void IsDownload_AcceptsOneAndTrue(string? flag, bool expected)
        => Assert.Equal(expected, UserVideosController.IsDownload(flag));
}
