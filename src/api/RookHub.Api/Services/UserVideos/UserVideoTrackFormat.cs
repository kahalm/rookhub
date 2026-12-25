using System.Buffers.Binary;

namespace RookHub.Api.Services.UserVideos;

/// <summary>Aufbau einer hochgeladenen Spur — nur diese Formate gehen an ffmpeg/ffprobe.</summary>
public enum UserVideoContainer
{
    /// <summary>mp4 bzw. fMP4 (Init-Segment + Segmente).</summary>
    Mov,
    /// <summary>MPEG-TS (HLS-Segmente hintereinander).</summary>
    MpegTs,
    /// <summary>AAC in ADTS, auch „gepackt“ mit ID3-Feld je HLS-Segment; nur als Tonspur.</summary>
    Aac,
}

/// <summary>
/// Liest den Anfang einer Spur: welches Format ist es, und wie weit reicht der Dateikopf? Beides entscheidet der Inhalt, nie
/// der Name oder eine Angabe des Clients.
/// </summary>
public static class UserVideoTrackFormat
{
    /// <summary>MPEG-TS hat keinen geschlossenen Kopf: ein Nachweis muss mindestens so viel vom Anfang abdecken.</summary>
    public const int MinTransportStreamProofBytes = 64 * 1024;

    /// <summary>
    /// Fester Nachweis (Import-Werkzeug): der Server kennt nur Hash und Länge, nicht die Bytes. Kürzer ist kein Kopf
    /// (ftyp + moov einer Bildspur), so etwas wird weder gespeichert noch angenommen.
    /// </summary>
    public const int MinFixedProofBytes = 512;

    private const int PacketSize = 188;

    /// <summary>Das Format der Spur nach ihren ersten Bytes; <c>null</c> = unbekannt. AAC zählt nur mit <paramref name="audio"/>.</summary>
    public static UserVideoContainer? Detect(string path, bool audio)
    {
        if (!File.Exists(path)) return null;
        using var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read);
        return Detect(fs, audio);
    }

    /// <summary>Das Format der Spur, sonst eine Ablehnung mit Text für RepCheck.</summary>
    public static UserVideoContainer Require(string path, bool audio) =>
        Detect(path, audio) ?? throw new UserVideoRejectedException(audio
            ? "Format der Tonspur wird nicht unterstützt (erwartet: mp4, MPEG-TS oder AAC)."
            : "Format der Bildspur wird nicht unterstützt (erwartet: mp4 oder MPEG-TS).");

    private static UserVideoContainer? Detect(Stream s, bool audio)
    {
        Span<byte> b = stackalloc byte[2 * PacketSize + 1];
        var n = ReadAt(s, 0, b);
        if (n >= 8 && b[4..8] is var type && (type.SequenceEqual("ftyp"u8) || type.SequenceEqual("styp"u8) || type.SequenceEqual("moov"u8)))
            return UserVideoContainer.Mov;
        if (n == b.Length && b[0] == 0x47 && b[PacketSize] == 0x47 && b[2 * PacketSize] == 0x47) return UserVideoContainer.MpegTs;
        return audio && IsAdts(s) ? UserVideoContainer.Aac : null;
    }

    /// <summary>ADTS-Rahmen am Anfang, davor höchstens ein paar ID3-Felder (Zeitstempel gepackter HLS-Tonsegmente).</summary>
    private static bool IsAdts(Stream s)
    {
        Span<byte> h = stackalloc byte[10];
        long pos = 0;
        for (var i = 0; i < 4; i++)
        {
            var n = ReadAt(s, pos, h);
            if (n >= 2 && h[0] == 0xFF && (h[1] & 0xF6) == 0xF0) return true;
            if (n < 10 || !h[..3].SequenceEqual("ID3"u8) || ((h[6] | h[7] | h[8] | h[9]) & 0x80) != 0) return false;
            pos += 10 + ((h[6] << 21) | (h[7] << 14) | (h[8] << 7) | h[9]) + ((h[5] & 0x10) != 0 ? 10 : 0);
        }
        return false;
    }

    /// <summary>
    /// So viele Bytes vom Anfang der Spur muss ein Nachweis mindestens abdecken: bei mp4 bis zum Ende von <c>moov</c> (mit
    /// <c>ftyp</c> davor), bei MPEG-TS <see cref="MinTransportStreamProofBytes"/> (kürzere Spur: ganz). <c>null</c>, wenn sich der
    /// Kopf nicht bestimmen lässt — dann taugt kein Anfang dieser Spur als Nachweis.
    /// </summary>
    public static long? HeaderBytes(string path)
    {
        if (!File.Exists(path)) return null;
        using var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read);
        return Detect(fs, audio: false) switch
        {
            UserVideoContainer.MpegTs => Math.Min(MinTransportStreamProofBytes, fs.Length),
            UserVideoContainer.Mov => MoovEnd(fs),
            _ => null,
        };
    }

    private static long? MoovEnd(Stream s)
    {
        Span<byte> h = stackalloc byte[16];
        var ftyp = false;
        long pos = 0;
        while (true)
        {
            var n = ReadAt(s, pos, h);
            if (n < 8) return null;
            long size = BinaryPrimitives.ReadUInt32BigEndian(h);
            var type = h[4..8];
            if (size == 1)
            {
                if (n < 16) return null;
                size = BinaryPrimitives.ReadInt64BigEndian(h[8..]);
                if (size < 16) return null;
            }
            else if (size < 8) return null;   // 0 = „bis Dateiende“: kein geschlossener Kopf
            if (size > s.Length - pos) return null;
            pos += size;
            if (type.SequenceEqual("ftyp"u8)) ftyp = true;
            else if (type.SequenceEqual("moov"u8)) return ftyp ? pos : null;
        }
    }

    private static int ReadAt(Stream s, long pos, Span<byte> buffer)
    {
        if (pos >= s.Length) return 0;
        s.Position = pos;
        return s.ReadAtLeast(buffer, buffer.Length, throwOnEndOfStream: false);
    }
}
