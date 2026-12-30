using System.Buffers.Text;
using System.Text;

namespace RookHub.Tools.LichessEvals;

/// <summary>
/// Die gesuchten Stellungen im Speicher, 17 Byte je Stellung: sortierte Schlüssel, daneben Partienzahl und beste Bewertung.
/// Die Schlüssel sind Hashes, also gleich verteilt: ein Verzeichnis über die oberen Bits führt auf wenige Kandidaten.
/// </summary>
public sealed class WantedPositions
{
    /// <summary>Partienzahl einer Repertoire-Stellung: zählt bei jeder Schwelle mit.</summary>
    public const int Always = int.MaxValue;

    private long[] _keys = [];
    private int[] _games = [];
    private short[] _value = [];
    private ushort[] _depth = [];
    private byte[] _mate = [];
    private int[] _directory = [0, 0];
    private int _shift;

    public int Count { get; private set; }

    /// <summary>Liest <c>Schlüssel⇥Partien</c> (Bestand) bzw. nur <c>Schlüssel</c> (Repertoires) je Zeile. Bestand-Stellungen unter
    /// <paramref name="minGames"/> Partien fallen weg.</summary>
    public static WantedPositions Load(string? gamesFile, string? repertoireFile, int minGames)
    {
        var size = (gamesFile is null ? 0 : CountLines(gamesFile)) + (repertoireFile is null ? 0 : CountLines(repertoireFile));
        var keys = new long[size];
        var games = new int[size];
        var n = 0;
        foreach (var (file, isGames) in new[] { (gamesFile, true), (repertoireFile, false) })
        {
            if (file is null) continue;
            using var input = File.OpenRead(file);
            var lines = new LineReader(input);
            for (long row = 1; lines.TryRead(out var memory); row++)
            {
                var line = memory.Span;
                if (line.IsEmpty) continue;
                var count = Always;
                if (!Utf8Parser.TryParse(line, out long key, out var used) || (isGames
                        ? used >= line.Length || line[used] != '\t' || !Utf8Parser.TryParse(line[(used + 1)..], out count, out var rest) || used + 1 + rest != line.Length
                        : used != line.Length))
                    throw new InvalidDataException($"{file}, Zeile {row}: erwartet {(isGames ? "„Schlüssel⇥Partien“" : "„Schlüssel“")}, gelesen „{Encoding.UTF8.GetString(line)}“.");
                if (count < minGames) continue;
                (keys[n], games[n]) = (key, count);
                n++;
            }
        }
        return new WantedPositions(keys, games, n);
    }

    /// <summary>Alle genannten Stellungen, ohne Partienzahl.</summary>
    public static WantedPositions Of(IEnumerable<long> keys)
    {
        var all = keys.ToArray();
        var games = new int[all.Length];
        Array.Fill(games, Always);
        return new WantedPositions(all, games, all.Length);
    }

    private WantedPositions(long[] keys, int[] games, int n)
    {
        Array.Sort(keys, games, 0, n);
        var count = 0;
        for (var i = 0; i < n; i++)
        {
            if (count > 0 && keys[count - 1] == keys[i]) games[count - 1] = Math.Max(games[count - 1], games[i]);
            else (keys[count], games[count++]) = (keys[i], games[i]);
        }
        (_keys, _games, Count) = (keys, games, count);
        (_value, _depth, _mate) = (new short[count], new ushort[count], new byte[count]);

        var bits = Math.Clamp((int)Math.Log2(count + 1) - 1, 1, 28);
        _shift = 64 - bits;
        _directory = new int[(1 << bits) + 1];
        var slot = 0;
        for (var i = 0; i < count; i++)
            for (var s = Slot(keys[i]); slot <= s; slot++) _directory[slot] = i;
        for (; slot < _directory.Length; slot++) _directory[slot] = count;
    }

    private int Slot(long key) => (int)((ulong)(key ^ long.MinValue) >> _shift);

    /// <summary>Platz der Stellung oder -1.</summary>
    public int Find(long key)
    {
        var slot = Slot(key);
        for (int i = _directory[slot], end = _directory[slot + 1]; i < end; i++)
            if (_keys[i] == key) return i;
        return -1;
    }

    /// <summary>Merkt sich die Bewertung, wenn sie tiefer ist als die bisherige.</summary>
    public void Offer(int index, Evaluation e)
    {
        var depth = (ushort)Math.Min(e.Depth, ushort.MaxValue);
        if (depth <= _depth[index]) return;
        (_depth[index], _value[index], _mate[index]) = (depth, (short)(e.Mate ?? e.Cp ?? 0), (byte)(e.Mate is null ? 0 : 1));
    }

    public Evaluation? this[int index] => _depth[index] == 0 ? null
        : _mate[index] == 1 ? new Evaluation(null, _value[index], _depth[index]) : new Evaluation(_value[index], null, _depth[index]);

    /// <summary>Gesucht, gefunden und davon tief genug bei mindestens <paramref name="minGames"/> Partien.</summary>
    public (int Wanted, int Found, int Deep) Tally(int minGames, int minDepth)
    {
        int wanted = 0, found = 0, deep = 0;
        for (var i = 0; i < Count; i++)
        {
            if (_games[i] < minGames) continue;
            wanted++;
            if (_depth[i] > 0) found++;
            if (_depth[i] >= minDepth) deep++;
        }
        return (wanted, found, deep);
    }

    public IEnumerable<(long Key, Evaluation Evaluation)> Hits(int minDepth)
    {
        for (var i = 0; i < Count; i++)
            if (this[i] is { } e && e.Depth >= minDepth) yield return (_keys[i], e);
    }

    private static int CountLines(string file)
    {
        using var input = File.OpenRead(file);
        var buffer = new byte[1 << 16];
        long lines = 1;
        for (int read; (read = input.Read(buffer)) > 0;) lines += buffer.AsSpan(0, read).Count((byte)'\n');
        return checked((int)lines);
    }
}
