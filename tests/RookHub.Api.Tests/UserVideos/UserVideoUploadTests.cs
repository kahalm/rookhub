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

public sealed class UserVideoUploadTests : IDisposable
{
    private readonly AppDbContext _db;
    private readonly string _root;
    private readonly UserVideoOptions _options;
    private readonly UserVideoPaths _paths;
    private readonly UserVideoProcessingQueue _queue = new();
    private readonly FakeMuxer _muxer = new();

    public UserVideoUploadTests()
    {
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        _root = Path.Combine(Path.GetTempPath(), "rh-uv-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(_root);
        _options = new UserVideoOptions { Root = _root, MinFreeBytes = 0 };
        _paths = new UserVideoPaths(Options.Create(_options), Options.Create(new EbookOptions()));
    }

    public void Dispose()
    {
        _db.Dispose();
        try { Directory.Delete(_root, true); } catch { /* egal */ }
    }

    private sealed class FakeMuxer : IUserVideoMuxer
    {
        public double Duration { get; set; } = 536.6;
        public List<(string Video, string? Audio)> Calls { get; } = [];

        public async Task<UserVideoMuxResult> MuxAsync(string videoPath, string? audioPath, string outPath, CancellationToken ct)
        {
            Calls.Add((Sha(videoPath), audioPath == null ? null : Sha(audioPath)));
            await File.WriteAllTextAsync(outPath, "mp4", ct);
            return new UserVideoMuxResult(Duration, 1080);
        }
    }

    private static readonly byte[] VideoTrack = UserVideoTestTracks.Fmp4("bild");
    private static readonly byte[] AudioTrack = UserVideoTestTracks.Fmp4("ton");
    private static string Sha(string path) => UserVideoTestTracks.Sha(File.ReadAllBytes(path));

    private UserVideoUploadService Uploads() => new(_db, _paths, _queue, NullLogger<UserVideoUploadService>.Instance);
    private UserVideoFinalizer Finalizer() => new(_db, _paths, _muxer, NullLogger<UserVideoFinalizer>.Instance);
    private UserVideoService Videos() => new(_db, _paths);

    private async Task<AppUser> UserAsync(string name)
    {
        var u = new AppUser { Username = name, Email = name + "@example.org", PasswordHash = "x" };
        _db.AppUsers.Add(u);
        await _db.SaveChangesAsync();
        return u;
    }

    private static UserVideoUploadCreateDto Request(string vimeo = "1037656602", List<string>? tracks = null) => new()
    {
        Source = "chessly",
        VimeoId = vimeo,
        Title = "Study 1: Black Plays 7...Nxe4",
        CourseId = "6cdd46e2-7bff-4f8b-bfcf-aeddd9745e6c",
        CourseTitle = "Italian Center Attack",
        ChapterTitle = "Chapter 1",
        ChapterNo = 1,
        LessonNo = 1,
        DurationSec = 536,
        Tracks = tracks ?? ["video", "audio"],
    };

    private static MemoryStream Bytes(string s) => new(Encoding.ASCII.GetBytes(s));

    [Fact]
    public async Task Create_SameVimeoTwice_ResumesSameUpload()
    {
        var u = await UserAsync("anna");
        var a = await Uploads().CreateAsync(u.Id, Request(), default);
        await Uploads().AppendAsync(u.Id, a.UploadId, "video", 0, Bytes("abc"), default);
        var b = await Uploads().CreateAsync(u.Id, Request(), default);

        Assert.Equal("uploading", a.State);
        Assert.Equal(a.UploadId, b.UploadId);
        Assert.Equal(3, b.Received["video"]);
        Assert.Equal(0, b.Received["audio"]);
        Assert.False(b.AlreadyExists);
    }

    [Fact]
    public async Task Append_OffsetRules_OverlapSkippedGapRejected()
    {
        var u = await UserAsync("bert");
        var up = await Uploads().CreateAsync(u.Id, Request(), default);

        var r1 = await Uploads().AppendAsync(u.Id, up.UploadId, "video", 0, Bytes("abcd"), default);
        var again = await Uploads().AppendAsync(u.Id, up.UploadId, "video", 0, Bytes("abcd"), default);
        var overlap = await Uploads().AppendAsync(u.Id, up.UploadId, "video", 2, Bytes("cdef"), default);
        var gap = await Uploads().AppendAsync(u.Id, up.UploadId, "video", 10, Bytes("x"), default);

        Assert.Equal((UserVideoChunkOutcome.Ok, 4L), (r1.Outcome, r1.Received));
        Assert.Equal((UserVideoChunkOutcome.Ok, 4L), (again.Outcome, again.Received));
        Assert.Equal((UserVideoChunkOutcome.Ok, 6L), (overlap.Outcome, overlap.Received));
        Assert.Equal((UserVideoChunkOutcome.OffsetMismatch, 6L), (gap.Outcome, gap.Received));
        var dir = _paths.UploadDir(u.Id, up.UploadId);
        Assert.Equal("abcdef", File.ReadAllText(UserVideoUploadMeta.TrackFile(dir, "video")));
    }

    [Fact]
    public async Task Append_OverTrackLimit_TooLarge()
    {
        _options.MaxTrackBytes = 5;
        var u = await UserAsync("carl");
        var up = await Uploads().CreateAsync(u.Id, Request(), default);
        var r = await Uploads().AppendAsync(u.Id, up.UploadId, "video", 0, Bytes("123456"), default);
        Assert.Equal(UserVideoChunkOutcome.TooLarge, r.Outcome);
    }

    [Fact]
    public async Task Append_UnknownTrackOrForeignUpload_NotFound()
    {
        var u = await UserAsync("dora");
        var other = await UserAsync("emil");
        var up = await Uploads().CreateAsync(u.Id, Request(tracks: ["video"]), default);

        await Assert.ThrowsAsync<NotFoundException>(() => Uploads().AppendAsync(u.Id, up.UploadId, "audio", 0, Bytes("a"), default));
        await Assert.ThrowsAsync<NotFoundException>(() => Uploads().AppendAsync(other.Id, up.UploadId, "video", 0, Bytes("a"), default));
        await Assert.ThrowsAsync<NotFoundException>(() => Uploads().StatusAsync(u.Id, "../../etc"));
    }

    [Fact]
    public async Task Create_BadSourceOrVimeoId_Rejected()
    {
        var u = await UserAsync("fritz");
        var bad = Request();
        bad.Source = "youtube";
        await Assert.ThrowsAsync<DomainValidationException>(() => Uploads().CreateAsync(u.Id, bad, default));
        var badId = Request("12ab");
        await Assert.ThrowsAsync<DomainValidationException>(() => Uploads().CreateAsync(u.Id, badId, default));
    }

    [Fact]
    public async Task Complete_EmptyTrack_Rejected()
    {
        var u = await UserAsync("gina");
        var up = await Uploads().CreateAsync(u.Id, Request(), default);
        await Uploads().AppendAsync(u.Id, up.UploadId, "video", 0, Bytes("v"), default);
        var ex = await Assert.ThrowsAsync<DomainValidationException>(() => Uploads().CompleteAsync(u.Id, up.UploadId, default));
        Assert.Equal("video_track_empty", ex.Code);
    }

    [Fact]
    public async Task Complete_Finalize_StoresPrivateVideoWithTranscript()
    {
        var u = await UserAsync("hans");
        var other = await UserAsync("ida");
        var req = Request();
        req.Markers = [new UserVideoMarkerDto { Id = "12", Title = "Line A", StartSec = 30, EndSec = 90 }];
        var up = await Uploads().CreateAsync(u.Id, req, default);
        await Uploads().AppendAsync(u.Id, up.UploadId, "video", 0, new MemoryStream(VideoTrack), default);
        await Uploads().AppendAsync(u.Id, up.UploadId, "audio", 0, new MemoryStream(AudioTrack), default);
        await Uploads().PutSubtitlesAsync(u.Id, up.UploadId, "en-x-autogen",
            Bytes("WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHello there.\n\n00:00:02.000 --> 00:00:03.000\nHello there.\n"), default);

        var done = await Uploads().CompleteAsync(u.Id, up.UploadId, default);
        Assert.Equal("processing", done.State);
        Assert.True(_queue.IsActive(up.UploadId));

        await Finalizer().RunAsync(u.Id, up.UploadId, default);
        var status = await Uploads().StatusAsync(u.Id, up.UploadId);

        Assert.Equal("done", status.State);
        Assert.NotNull(status.VideoId);
        Assert.Equal((UserVideoTestTracks.Sha(VideoTrack), UserVideoTestTracks.Sha(AudioTrack)), _muxer.Calls.Single());
        var row = await _db.UserVideos.Include(v => v.File).SingleAsync();
        Assert.Equal("Hello there.", row.File!.Transcript);
        Assert.Equal("en-x-autogen", row.File.SubtitleLangs);
        Assert.True(File.Exists(_paths.Resolve(row.File.FileName)));
        Assert.StartsWith("files/chessly/", row.File.FileName);
        Assert.Equal(VideoTrack.Length, row.File.HeadBytes);   // Spur-Anfang für den Nachweis weiterer Konten

        var detail = await Videos().GetAsync(u.Id, row.Id, default);
        Assert.Equal("Line A", detail.Markers.Single().Title);
        Assert.True(File.Exists(await Videos().ResolveSubtitlesAsync(u.Id, row.Id, null, default)));

        // Privat: ein anderes Konto sieht nichts davon.
        Assert.Empty(await Videos().ListAsync(other.Id, null, null, default));
        await Assert.ThrowsAsync<NotFoundException>(() => Videos().GetAsync(other.Id, row.Id, default));
        await Assert.ThrowsAsync<NotFoundException>(() => Videos().ResolveVideoAsync(other.Id, row.Id, default));

        // Danach: „schon da“ und known.
        var again = await Uploads().CreateAsync(u.Id, Request(), default);
        Assert.True(again.AlreadyExists);
        Assert.Equal(row.Id, again.VideoId);
        var known = await Uploads().KnownAsync(u.Id, new UserVideoKnownRequestDto
        {
            Source = "chessly",
            VimeoIds = [System.Text.Json.JsonDocument.Parse("1037656602").RootElement, System.Text.Json.JsonDocument.Parse("\"999\"").RootElement],
        }, default);
        Assert.Equal(["1037656602"], known);
        var listed = await Videos().ListAsync(u.Id, "chessly", "6cdd46e2-7bff-4f8b-bfcf-aeddd9745e6c", default);
        Assert.Single(listed);
    }

    private async Task<UserVideoUploadStatusDto> FinishAsync(byte[] video, byte[]? audio = null)
    {
        var u = await UserAsync("u" + Guid.NewGuid().ToString("N")[..8]);
        var up = await Uploads().CreateAsync(u.Id, Request(tracks: audio == null ? ["video"] : ["video", "audio"]), default);
        await Uploads().AppendAsync(u.Id, up.UploadId, "video", 0, new MemoryStream(video), default);
        if (audio != null) await Uploads().AppendAsync(u.Id, up.UploadId, "audio", 0, new MemoryStream(audio), default);
        await Uploads().CompleteAsync(u.Id, up.UploadId, default);
        await Finalizer().RunAsync(u.Id, up.UploadId, default);
        return await Uploads().StatusAsync(u.Id, up.UploadId);
    }

    /// <summary>Nur mp4 und MPEG-TS (Ton auch AAC) gehen an ffmpeg; alles andere wird vorher abgelehnt.</summary>
    [Theory]
    [InlineData("#EXTM3U\n#EXT-X-VERSION:3\n")]
    [InlineData("kein video")]
    [InlineData("<html></html>")]
    [InlineData("RIFF....AVI LIST")]
    [InlineData("V")]
    public async Task Finalize_UnknownTrackFormat_Failed_WithoutMuxing(string content)
    {
        var bytes = Encoding.ASCII.GetBytes(content);
        var asVideo = await FinishAsync(bytes);
        var asAudio = await FinishAsync(VideoTrack, bytes);

        Assert.Empty(_muxer.Calls);
        Assert.All(new[] { asVideo, asAudio }, s => Assert.Equal("failed", s.State));
        Assert.Contains("Format", asVideo.Error);
        Assert.Empty(_db.VideoFiles);
    }

    [Fact]
    public async Task Finalize_KnownTrackFormats_Accepted()
    {
        Assert.Equal("done", (await FinishAsync(UserVideoTestTracks.Fmp4("a"), UserVideoTestTracks.Adts())).State);
        Assert.Equal("done", (await FinishAsync(UserVideoTestTracks.Fmp4("b"), UserVideoTestTracks.Adts(id3: true))).State);
        Assert.Equal("done", (await FinishAsync(UserVideoTestTracks.Ts("c", 20), UserVideoTestTracks.Ts("d", 20))).State);
        Assert.Equal(3, _muxer.Calls.Count);
        Assert.Equal("failed", (await FinishAsync(UserVideoTestTracks.Adts())).State);   // Ton allein ist keine Bildspur
    }

    [Fact]
    public async Task Finalize_WrongDuration_Failed()
    {
        _muxer.Duration = 200;
        var u = await UserAsync("jana");
        var up = await Uploads().CreateAsync(u.Id, Request(tracks: ["video"]), default);
        await Uploads().AppendAsync(u.Id, up.UploadId, "video", 0, new MemoryStream(VideoTrack), default);
        await Uploads().CompleteAsync(u.Id, up.UploadId, default);
        await Finalizer().RunAsync(u.Id, up.UploadId, default);

        var status = await Uploads().StatusAsync(u.Id, up.UploadId);
        Assert.Equal("failed", status.State);
        Assert.Contains("Länge", status.Error);
        Assert.Empty(_db.UserVideos);
    }

    [Fact]
    public async Task DeleteVideo_RemovesRowAndFiles()
    {
        var u = await UserAsync("karl");
        var up = await Uploads().CreateAsync(u.Id, Request(tracks: ["video"]), default);
        await Uploads().AppendAsync(u.Id, up.UploadId, "video", 0, new MemoryStream(VideoTrack), default);
        await Uploads().CompleteAsync(u.Id, up.UploadId, default);
        await Finalizer().RunAsync(u.Id, up.UploadId, default);
        var row = await _db.UserVideos.Include(v => v.File).SingleAsync();
        var path = _paths.Resolve(row.File!.FileName)!;

        await Videos().DeleteAsync(u.Id, row.Id, default);

        Assert.Empty(_db.UserVideos);
        Assert.Empty(_db.VideoFiles);
        Assert.False(File.Exists(path));
        Assert.False(File.Exists(Path.ChangeExtension(path, ".head")));
    }

    [Theory]
    [InlineData("chessly-u7-6cdd46e2-7bff.pgn", "chessly", "6cdd46e2-7bff")]
    [InlineData("chessly-6cdd46e2-7bff.pgn", "chessly", "6cdd46e2-7bff")]
    [InlineData("chessable-u7-295333.pgn", "chessable", "295333")]
    [InlineData("chessable-u8-295333.pgn", null, null)]
    [InlineData("chessiverse-abc.pgn", null, null)]
    [InlineData("eigener-kurs.pgn", null, null)]
    public void CourseKeyFromFileName_KnownPatterns(string name, string? source, string? courseId)
    {
        var key = UserVideoService.CourseKeyFromFileName(name, 7);
        Assert.Equal(source, key?.Source);
        Assert.Equal(courseId, key?.CourseId);
    }

    [Fact]
    public async Task OrphanSweep_RemovesFilesWithoutRow_KeepsOwnedAndFresh()
    {
        var u = await UserAsync("lena");
        var up = await Uploads().CreateAsync(u.Id, Request(tracks: ["video"]), default);
        await Uploads().AppendAsync(u.Id, up.UploadId, "video", 0, new MemoryStream(VideoTrack), default);
        await Uploads().CompleteAsync(u.Id, up.UploadId, default);
        await Finalizer().RunAsync(u.Id, up.UploadId, default);
        var kept = _paths.Resolve((await _db.VideoFiles.SingleAsync()).FileName)!;
        var orphan = Path.Combine(Path.GetDirectoryName(kept)!, "deadbeef.mp4");
        await File.WriteAllTextAsync(orphan, "x");
        File.SetLastWriteTimeUtc(orphan, DateTime.UtcNow.AddHours(-2));
        Directory.CreateDirectory(_paths.UserVideoDir(u.Id));
        var legacyOrphan = Path.Combine(_paths.UserVideoDir(u.Id), "0badf00d.mp4");
        await File.WriteAllTextAsync(legacyOrphan, "x");
        File.SetLastWriteTimeUtc(legacyOrphan, DateTime.UtcNow.AddHours(-2));
        var fresh = Path.Combine(Path.GetDirectoryName(kept)!, "cafebabe.mp4");
        await File.WriteAllTextAsync(fresh, "x");
        var goneUserUploads = Path.Combine(_root, "uploads", "424242");
        Directory.CreateDirectory(goneUserUploads);
        Directory.SetLastWriteTimeUtc(goneUserUploads, DateTime.UtcNow.AddHours(-2));

        await UserVideoOrphanSweep.RunAsync(_db, _paths, DateTime.UtcNow, default);

        Assert.True(File.Exists(kept));
        Assert.True(File.Exists(fresh));
        Assert.False(File.Exists(orphan));
        Assert.False(File.Exists(legacyOrphan));
        Assert.False(Directory.Exists(goneUserUploads));
    }

    [Fact]
    public void Paths_FallBackToEbooksRoot_OrNotConfigured()
    {
        var fallback = new UserVideoPaths(Options.Create(new UserVideoOptions()), Options.Create(new EbookOptions { Root = "/data/ebooks" }));
        var none = new UserVideoPaths(Options.Create(new UserVideoOptions()), Options.Create(new EbookOptions()));
        Assert.Equal(Path.Combine("/data/ebooks", "user-videos"), fallback.Root);
        Assert.Null(none.Root);
        Assert.Null(fallback.Resolve("../../etc/passwd"));
    }

    [Fact]
    public void Vtt_ToText_DropsCuesTagsAndRepeats()
    {
        var vtt = "WEBVTT\n\n1\n00:00:00.000 --> 00:00:01.500\n<c>Today</c> we look at\n\n2\n00:00:01.500 --> 00:00:03.000\nthe &amp; Italian.\n";
        Assert.Equal("Today we look at the & Italian.", UserVideoVtt.ToText(vtt));
        Assert.True(UserVideoVtt.LooksLikeVtt("WEBVTT\n"));
        Assert.False(UserVideoVtt.LooksLikeVtt("<html>"));
    }

    [Theory]
    [InlineData(536.6, 536.0, true)]
    [InlineData(1600.6, 1601.0, true)]
    [InlineData(500.0, 536.0, false)]
    [InlineData(12.0, null, true)]
    [InlineData(0.0, null, false)]
    public void DurationMatches_Tolerance(double measured, double? expected, bool ok)
        => Assert.Equal(ok, UserVideoLimits.DurationMatches(measured, expected));
}
