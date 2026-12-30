namespace RookHub.Tools.LichessEvals;

/// <summary>Zerlegt einen Strom für mehrere Kerne.</summary>
public static class LineBlocks
{
    /// <summary>Rund 1 MB große Stücke, die an Zeilenenden getrennt sind.</summary>
    public static IEnumerable<byte[]> Read(Stream input)
    {
        var buffer = new byte[1 << 20];
        var used = 0;
        while (true)
        {
            var read = input.Read(buffer, used, buffer.Length - used);
            used += read;
            var end = read == 0 ? used : buffer.AsSpan(0, used).LastIndexOf((byte)'\n') + 1;
            if (read != 0 && used < buffer.Length) continue;
            if (end > 0)
            {
                yield return buffer[..end];
                buffer.AsSpan(end, used - end).CopyTo(buffer);
                used -= end;
            }
            else if (read != 0) Array.Resize(ref buffer, buffer.Length * 2);
            if (read == 0) yield break;
        }
    }
}
