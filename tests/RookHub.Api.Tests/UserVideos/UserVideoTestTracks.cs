using System.Buffers.Binary;
using System.Security.Cryptography;
using System.Text;

namespace RookHub.Api.Tests.UserVideos;

/// <summary>Kleine Spuren mit echtem Aufbau (mp4-Boxen, MPEG-TS-Pakete, ADTS) für die Tests des Video-Archivs.</summary>
internal static class UserVideoTestTracks
{
    public static byte[] Box(string type, byte[] body)
    {
        var b = new byte[8 + body.Length];
        BinaryPrimitives.WriteUInt32BigEndian(b, (uint)b.Length);
        Encoding.ASCII.GetBytes(type).CopyTo(b, 4);
        body.CopyTo(b, 8);
        return b;
    }

    /// <summary>Pseudozufälliger, aber fester Inhalt.</summary>
    public static byte[] Fill(string seed, int length)
    {
        var b = new byte[length];
        for (int off = 0, i = 0; off < length; off += 32, i++)
        {
            var h = SHA256.HashData(Encoding.UTF8.GetBytes(seed + "#" + i));
            h.AsSpan(0, Math.Min(32, length - off)).CopyTo(b.AsSpan(off));
        }
        return b;
    }

    public static byte[] Ftyp() => Box("ftyp", Encoding.ASCII.GetBytes("iso5\0\0\0\u0001iso5hlsf"));

    /// <summary>Init-Segment (ftyp + moov), wie es <c>#EXT-X-MAP</c> liefert.</summary>
    public static byte[] Init(string seed, int moov = 800) => Concat(Ftyp(), Box("moov", Fill(seed, moov)));

    /// <summary>fMP4-Spur: Init-Segment, dahinter ein Segment.</summary>
    public static byte[] Fmp4(string seed, string media = "medien") =>
        Concat(Init(seed), Box("moof", Fill(media + "-moof", 100)), Box("mdat", Fill(media, 3000)));

    /// <summary>MPEG-TS mit <paramref name="packets"/> Paketen zu 188 Bytes.</summary>
    public static byte[] Ts(string seed, int packets)
    {
        var b = Fill(seed, packets * 188);
        for (var i = 0; i < b.Length; i += 188) b[i] = 0x47;
        return b;
    }

    /// <summary>Ein ADTS-Rahmen (AAC); mit <paramref name="id3"/> davor das ID3-Feld gepackter HLS-Tonsegmente.</summary>
    public static byte[] Adts(bool id3 = false)
    {
        var frame = Concat([0xFF, 0xF1, 0x50, 0x80, 0x03, 0xFF, 0xFC], Fill("aac", 24));
        return id3 ? Concat([(byte)'I', (byte)'D', (byte)'3', 4, 0, 0, 0, 0, 0, 10], new byte[10], frame) : frame;
    }

    public static byte[] Concat(params byte[][] parts) => parts.SelectMany(p => p).ToArray();

    public static string Sha(byte[] b) => Convert.ToHexStringLower(SHA256.HashData(b));
}
