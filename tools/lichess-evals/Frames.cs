namespace RookHub.Tools.LichessEvals;

/// <summary>
/// Die Lichess-Datei besteht aus rund 6 MB großen, einzeln entpackbaren Rahmen (pzstd). Vor jedem steht ein 12 Byte langer
/// Vorspann mit seiner Länge. An einem solchen Anfang kann ein Lauf mitten in der Datei beginnen.
/// </summary>
public static class Frames
{
    private const int HeaderLength = 12;

    /// <summary>Stelle des ersten Rahmens ab <paramref name="packed"/>s Position, relativ zu ihr; -1, wenn in <paramref name="limit"/> Byte keiner kommt.</summary>
    public static long FindStart(Stream packed, int limit = 64_000_000)
    {
        ReadOnlySpan<byte> skippable = [0x50, 0x2A, 0x4D, 0x18, 4, 0, 0, 0], frame = [0x28, 0xB5, 0x2F, 0xFD];
        var buffer = new byte[1 << 20];
        long before = 0;
        for (var kept = 0; before < limit;)
        {
            var read = packed.ReadAtLeast(buffer.AsSpan(kept), 1, throwOnEndOfStream: false);
            if (read == 0) return -1;
            var data = buffer.AsSpan(0, kept + read);
            for (var from = 0; data[from..].IndexOf(skippable) is var at and >= 0; from += at + 1)
            {
                if (from + at + HeaderLength + frame.Length > data.Length) break;
                if (data[(from + at + HeaderLength)..].StartsWith(frame)) return before + from + at;
            }
            // Der Anfang kann über das Pufferende reichen: das letzte Stück mitnehmen.
            kept = Math.Min(data.Length, HeaderLength + frame.Length - 1);
            before += data.Length - kept;
            data[^kept..].CopyTo(buffer);
        }
        return -1;
    }
}
