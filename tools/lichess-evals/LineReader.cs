namespace RookHub.Tools.LichessEvals;

/// <summary>Zeilen als Bytes, ohne Zeichenketten anzulegen. Eine Zeile gilt nur bis zum nächsten Aufruf.</summary>
public sealed class LineReader(Stream input, int size = 1 << 20)
{
    private byte[] _buffer = new byte[size];
    private int _start, _end;

    public bool TryRead(out ReadOnlyMemory<byte> line)
    {
        var searched = 0;
        while (true)
        {
            var at = _buffer.AsSpan(_start + searched, _end - _start - searched).IndexOf((byte)'\n');
            if (at >= 0)
            {
                var length = searched + at;
                line = Trim(_buffer.AsMemory(_start, length));
                _start += length + 1;
                return true;
            }
            searched = _end - _start;
            if (_start > 0)
            {
                _buffer.AsSpan(_start, searched).CopyTo(_buffer);
                (_start, _end) = (0, searched);
            }
            if (_end == _buffer.Length) Array.Resize(ref _buffer, _buffer.Length * 2);
            var read = input.Read(_buffer, _end, _buffer.Length - _end);
            if (read == 0)
            {
                line = Trim(_buffer.AsMemory(0, _end));
                (_start, _end) = (0, 0);
                return line.Length > 0;
            }
            _end += read;
        }
    }

    private static ReadOnlyMemory<byte> Trim(ReadOnlyMemory<byte> line) => line.Length > 0 && line.Span[^1] == '\r' ? line[..^1] : line;
}
