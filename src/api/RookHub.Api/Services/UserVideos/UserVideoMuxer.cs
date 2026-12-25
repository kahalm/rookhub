using System.Diagnostics;
using System.Globalization;
using System.Text.Json;
using Microsoft.Extensions.Options;

namespace RookHub.Api.Services.UserVideos;

/// <summary>Ergebnis des Zusammenfügens: gemessene Länge und Bildhöhe der fertigen mp4.</summary>
public sealed record UserVideoMuxResult(double DurationSec, int? Height);

/// <summary>Fügt die hochgeladenen Spuren ohne Neukodierung zu einer mp4 zusammen (Test-Naht: Fake in den Tests).</summary>
public interface IUserVideoMuxer
{
    Task<UserVideoMuxResult> MuxAsync(string videoPath, string? audioPath, string outPath, CancellationToken ct);
}

/// <summary>
/// ffmpeg <c>-c copy</c>, <c>+faststart</c> fürs Streamen, danach ffprobe für Länge und Höhe. Fehlertexte ohne Pfade.
/// <para>Eingänge sind Dateien von Nutzern: das Format bestimmt <see cref="UserVideoTrackFormat"/> an den ersten Bytes und wird mit
/// <c>-f</c> vorgegeben, und vor JEDEM <c>-i</c> (auch bei ffprobe) stehen feste Listen erlaubter Protokolle und Formate
/// (<see cref="Input"/>). Ein neuer Aufruf von ffmpeg/ffprobe baut seine Eingänge ebenso.</para>
/// </summary>
public sealed class FfmpegUserVideoMuxer : IUserVideoMuxer
{
    private static readonly TimeSpan Timeout = TimeSpan.FromMinutes(30);
    private readonly UserVideoOptions _options;

    public FfmpegUserVideoMuxer(IOptions<UserVideoOptions> options) => _options = options.Value;

    public async Task<UserVideoMuxResult> MuxAsync(string videoPath, string? audioPath, string outPath, CancellationToken ct)
    {
        var args = new List<string> { "-nostdin", "-hide_banner", "-loglevel", "error", "-y" };
        args.AddRange(Input(videoPath, UserVideoTrackFormat.Require(videoPath, audio: false)));
        if (audioPath != null)
            args.AddRange([.. Input(audioPath, UserVideoTrackFormat.Require(audioPath, audio: true)), "-map", "0:v:0", "-map", "1:a:0"]);
        else
            args.AddRange(["-map", "0:v:0", "-map", "0:a?"]);
        args.AddRange(["-c", "copy", "-movflags", "+faststart", "-f", "mp4", outPath]);
        var (code, _, err) = await RunAsync(_options.FfmpegPath, args, ct);
        if (code != 0)
            throw new InvalidOperationException("ffmpeg rc=" + code + ": " + Clean(err, videoPath, audioPath, outPath));

        var (pc, json, perr) = await RunAsync(_options.FfprobePath,
            ["-v", "error", "-select_streams", "v:0", "-show_entries", "format=duration:stream=height", "-of", "json",
                .. Input(outPath, UserVideoContainer.Mov)], ct);
        if (pc != 0)
            throw new InvalidOperationException("ffprobe rc=" + pc + ": " + Clean(perr, videoPath, audioPath, outPath));
        using var doc = JsonDocument.Parse(json);
        double duration = 0;
        if (doc.RootElement.TryGetProperty("format", out var f) && f.TryGetProperty("duration", out var d))
            double.TryParse(d.GetString(), NumberStyles.Float, CultureInfo.InvariantCulture, out duration);
        int? height = null;
        if (doc.RootElement.TryGetProperty("streams", out var st) && st.GetArrayLength() > 0
            && st[0].TryGetProperty("height", out var h) && h.TryGetInt32(out var hv))
            height = hv;
        return new UserVideoMuxResult(duration, height);
    }

    /// <summary>Ein Eingang für ffmpeg bzw. ffprobe: nur lokale Dateien, nur die erlaubten Formate, Format vorgegeben.</summary>
    private static string[] Input(string path, UserVideoContainer format) =>
    [
        "-protocol_whitelist", "file", "-format_whitelist", "mov,mpegts,aac",
        "-f", format switch { UserVideoContainer.MpegTs => "mpegts", UserVideoContainer.Aac => "aac", _ => "mov" },
        "-i", path,
    ];

    private static string Clean(string text, params string?[] paths)
    {
        foreach (var p in paths)
            if (!string.IsNullOrEmpty(p)) text = text.Replace(p, "<datei>", StringComparison.Ordinal);
        text = text.Trim();
        return text.Length > 400 ? text[^400..] : text;
    }

    private static async Task<(int Code, string Out, string Err)> RunAsync(string exe, IEnumerable<string> args, CancellationToken ct)
    {
        var psi = new ProcessStartInfo(exe)
        {
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false,
        };
        foreach (var a in args) psi.ArgumentList.Add(a);
        using var p = Process.Start(psi) ?? throw new InvalidOperationException(exe + " startet nicht");
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(Timeout);
        var outTask = p.StandardOutput.ReadToEndAsync(timeout.Token);
        var errTask = p.StandardError.ReadToEndAsync(timeout.Token);
        try
        {
            await p.WaitForExitAsync(timeout.Token);
        }
        catch (OperationCanceledException)
        {
            try { p.Kill(entireProcessTree: true); } catch { /* schon beendet */ }
            throw;
        }
        return (p.ExitCode, await outTask, await errTask);
    }
}
