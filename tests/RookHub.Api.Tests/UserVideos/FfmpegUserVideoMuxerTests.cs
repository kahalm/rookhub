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

    /// <summary>Alle Spurformen, die RepCheck liefert: fMP4 und MPEG-TS für das Bild, dazu AAC (auch mit ID3-Feld je Segment) für den Ton.</summary>
    [Theory]
    [InlineData("fmp4", "fmp4")]
    [InlineData("fmp4", "ts")]
    [InlineData("fmp4", "adts")]
    [InlineData("fmp4", "packed")]
    [InlineData("ts", "ts")]
    [InlineData("ts", "packed")]
    [InlineData("mp4", null)]
    public async Task Mux_EveryDeliveredTrackFormat(string video, string? audio)
    {
        if (!Run("-version")) return;
        var src = Path.Combine(_dir, "src.mp4");
        Assert.True(Run("-nostdin", "-y", "-f", "lavfi", "-i", "testsrc=size=320x180:rate=25:duration=3", "-f", "lavfi", "-i",
            "sine=frequency=440:duration=3", "-c:v", "mpeg2video", "-c:a", "aac", src));
        var v = Path.Combine(_dir, "video.part");
        if (video == "mp4") v = src; else Assert.True(Track(src, "0:v", video, v));
        string? a = null;
        if (audio != null) Assert.True(Track(src, "0:a", audio, a = Path.Combine(_dir, "audio.part")));

        var outPath = Path.Combine(_dir, "out.mp4");
        var r = await new FfmpegUserVideoMuxer(Options.Create(new UserVideoOptions())).MuxAsync(v, a, outPath, default);

        Assert.InRange(r.DurationSec, 2.5, 3.5);
        Assert.Equal(180, r.Height);
        Assert.True(Run("-nostdin", "-v", "error", "-i", outPath, "-map", "0:v:0", "-map", "0:a:0", "-f", "null", "-"));   // Bild UND Ton da
    }

    private static bool Track(string src, string map, string format, string target)
    {
        string[] head = ["-nostdin", "-y", "-i", src, "-map", map, "-c", "copy"];
        if (format == "fmp4") return Run([.. head, "-movflags", "+frag_keyframe+empty_moov+default_base_moof", "-f", "mp4", target]);
        if (format == "ts") return Run([.. head, "-f", "mpegts", target]);
        if (!Run([.. head, "-f", "adts", target])) return false;
        if (format == "adts") return true;
        // Gepackter Ton in HLS: je Segment ein ID3-Feld vor den ADTS-Rahmen; RepCheck hängt die Segmente aneinander.
        var raw = File.ReadAllBytes(target);
        var cuts = new List<int> { 0 };
        for (int p = 0, frame = 0; p + 6 < raw.Length; frame++)
        {
            if (frame > 0 && frame % 50 == 0) cuts.Add(p);
            p += ((raw[p + 3] & 3) << 11) | (raw[p + 4] << 3) | (raw[p + 5] >> 5);
        }
        cuts.Add(raw.Length);
        byte[] body = [.. "PRIV\0\0\0\u0035\0\0com.apple.streaming.transportStreamTimestamp\0"u8, .. new byte[8]];
        byte[] id3 = [.. "ID3"u8, 4, 0, 0, 0, 0, 0, (byte)body.Length, .. body];
        File.WriteAllBytes(target, cuts.Zip(cuts.Skip(1)).SelectMany(c => id3.Concat(raw[c.First..c.Second])).ToArray());
        return true;
    }

    /// <summary>Vor jedem Eingang stehen Protokoll- und Formatliste samt erkanntem Format — bei ffmpeg und ffprobe.</summary>
    [Fact]
    public async Task Mux_EveryInput_HasProtocolAndFormatList()
    {
        if (OperatingSystem.IsWindows()) return;
        var log = Path.Combine(_dir, "args.txt");
        string Script(string name, string tail)
        {
            var p = Path.Combine(_dir, name);
            File.WriteAllText(p, "#!/bin/sh\necho \"" + name + " $*\" >> '" + log + "'\n" + tail + "\n");
            File.SetUnixFileMode(p, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
            return p;
        }
        var muxer = new FfmpegUserVideoMuxer(Options.Create(new UserVideoOptions
        {
            FfmpegPath = Script("ffmpeg", "exit 0"),
            FfprobePath = Script("ffprobe", "echo '{\"format\":{\"duration\":\"3\"},\"streams\":[{\"height\":180}]}'"),
        }));
        var video = Path.Combine(_dir, "video.part");
        var audio = Path.Combine(_dir, "audio.part");
        await File.WriteAllBytesAsync(video, UserVideoTestTracks.Fmp4("v"));
        await File.WriteAllBytesAsync(audio, UserVideoTestTracks.Adts(id3: true));
        await muxer.MuxAsync(video, audio, Path.Combine(_dir, "out.mp4"), default);

        var lines = await File.ReadAllLinesAsync(log);
        Assert.Equal(2, lines.Length);
        const string lists = "-protocol_whitelist file -format_whitelist mov,mpegts,aac ";
        Assert.Contains(lists + "-f mov -i " + video, lines[0]);
        Assert.Contains(lists + "-f aac -i " + audio, lines[0]);
        Assert.Equal(2, lines[0].Split(" -i ").Length - 1);
        Assert.Contains(lists + "-f mov -i " + Path.Combine(_dir, "out.mp4"), lines[1]);
    }

    [Fact]
    public async Task Mux_Garbage_ThrowsWithoutPaths()
    {
        if (!Run("-version")) return;
        var video = Path.Combine(_dir, "video.part");
        await File.WriteAllTextAsync(video, "kein video");
        var muxer = new FfmpegUserVideoMuxer(Options.Create(new UserVideoOptions()));
        var ex = await Assert.ThrowsAnyAsync<Exception>(() => muxer.MuxAsync(video, null, Path.Combine(_dir, "o.mp4"), default));
        Assert.DoesNotContain(_dir, ex.Message);
    }
}
