using System.Diagnostics;
using Microsoft.Extensions.Options;
using RookHub.Api.Services.UserVideos;

namespace RookHub.Api.Tests.UserVideos;

/// <summary>
/// Echter ffmpeg-Lauf: getrennte Bild- und Tonspur als MPEG-TS (wie HLS-Segmente hintereinander) → mp4 mit Länge und Höhe.
/// Ohne ffmpeg auf dem Rechner (CI-Runner) kehrt der Test sofort zurück — xUnit 2 kennt kein dynamisches Überspringen;
/// im API-Image ist ffmpeg vorhanden, dort prüft es der Dev-Durchlauf.
/// </summary>
public sealed class FfmpegUserVideoMuxerTests : IDisposable
{
    private readonly string _dir = Path.Combine(Path.GetTempPath(), "rh-mux-" + Guid.NewGuid().ToString("N"));

    public FfmpegUserVideoMuxerTests() => Directory.CreateDirectory(_dir);

    public void Dispose()
    {
        try { Directory.Delete(_dir, true); } catch { /* egal */ }
    }

    private static bool Run(params string[] args)
    {
        try
        {
            var psi = new ProcessStartInfo("ffmpeg") { RedirectStandardError = true, RedirectStandardOutput = true, UseShellExecute = false };
            foreach (var a in args) psi.ArgumentList.Add(a);
            using var p = Process.Start(psi)!;
            p.StandardError.ReadToEnd();
            p.WaitForExit();
            return p.ExitCode == 0;
        }
        catch (System.ComponentModel.Win32Exception)
        {
            return false;   // ffmpeg fehlt
        }
    }

    [Fact]
    public async Task Mux_SeparateTsTracks_ProducesMp4WithDurationAndHeight()
    {
        var video = Path.Combine(_dir, "video.part");
        var audio = Path.Combine(_dir, "audio.part");
        if (!Run("-nostdin", "-y", "-f", "lavfi", "-i", "testsrc=size=320x180:rate=25:duration=3", "-c:v", "mpeg2video", "-f", "mpegts", video))
            return;
        Assert.True(Run("-nostdin", "-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=3", "-c:a", "mp2", "-f", "mpegts", audio));

        var muxer = new FfmpegUserVideoMuxer(Options.Create(new UserVideoOptions()));
        var outPath = Path.Combine(_dir, "out.mp4");
        var r = await muxer.MuxAsync(video, audio, outPath, default);

        Assert.True(File.Exists(outPath));
        Assert.InRange(r.DurationSec, 2.5, 3.5);
        Assert.Equal(180, r.Height);
    }

    [Fact]
    public async Task Mux_Garbage_ThrowsWithoutPaths()
    {
        if (!Run("-version")) return;
        var video = Path.Combine(_dir, "video.part");
        await File.WriteAllTextAsync(video, "kein video");
        var muxer = new FfmpegUserVideoMuxer(Options.Create(new UserVideoOptions()));
        var ex = await Assert.ThrowsAsync<InvalidOperationException>(() => muxer.MuxAsync(video, null, Path.Combine(_dir, "o.mp4"), default));
        Assert.DoesNotContain(_dir, ex.Message);
    }
}
