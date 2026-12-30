using System.Buffers.Binary;
using System.Collections.Concurrent;
using System.Runtime.InteropServices;

namespace RookHub.Tools.LichessEvals;

/// <summary>
/// Zählt, in wie vielen Partien jede Stellung vorkommt. Eingabe: je Zeile die Hauptvariante als SAN mit Leerzeichen, wie in
/// <c>PrepGames.Moves</c>. Die Schlüssel (8 Byte je Halbzug) liegen dabei nach ihren oberen Bits verteilt in Zwischendateien, damit nie
/// alle zugleich im Speicher stehen.
/// </summary>
public static class GameCounter
{
    /// <summary>So weit zählt auch die Statistik eines Spielers im Gesamtbaum.</summary>
    public const int Plies = 30;
    private const int PartBits = 6, Parts = 1 << PartBits, Buffered = 4096;

    /// <param name="Broken">Partien, die ab einem unlesbaren Zug nicht weiter zählen.</param>
    public sealed record Result(long Games, long Broken, long Positions);

    /// <summary>Schreibt <c>Schlüssel⇥Partien</c> für alle Stellungen aus mindestens <paramref name="minGames"/> Partien.</summary>
    public static Result Run(Stream games, TextWriter output, int minGames, string tempFolder, int threads, Action<long>? progress = null, CancellationToken ct = default)
    {
        var folder = Directory.CreateDirectory(Path.Combine(tempFolder, "lichess-evals-" + Guid.NewGuid().ToString("N")));
        var parts = new FileStream[Parts];
        try
        {
            for (var i = 0; i < Parts; i++)
                parts[i] = new FileStream(Path.Combine(folder.FullName, $"{i}"), FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None, 1 << 16);

            long total = 0, broken = 0, positions = 0;
            var options = new ParallelOptions { MaxDegreeOfParallelism = threads, CancellationToken = ct };
            Parallel.ForEach(Partitioner.Create(Blocks(games), EnumerablePartitionerOptions.NoBuffering), options, () => new Worker(parts), (block, _, worker) =>
            {
                worker.Count(block);
                var sum = Interlocked.Add(ref total, worker.TakeGames());
                progress?.Invoke(sum);
                return worker;
            }, worker =>
            {
                worker.Flush();
                Interlocked.Add(ref broken, worker.Broken);
            });

            output.NewLine = "\n";
            foreach (var part in parts)
            {
                ct.ThrowIfCancellationRequested();
                var keys = new long[part.Length / sizeof(long)];
                part.Position = 0;
                part.ReadExactly(MemoryMarshal.AsBytes(keys.AsSpan()));
                Array.Sort(keys);
                for (int i = 0, end; i < keys.Length; i = end)
                {
                    for (end = i + 1; end < keys.Length && keys[end] == keys[i];) end++;
                    if (end - i < minGames) continue;
                    output.WriteLine($"{keys[i]}\t{end - i}");
                    positions++;
                }
            }
            return new Result(total, broken, positions);
        }
        finally
        {
            foreach (var part in parts) part?.Dispose();
            folder.Delete(true);
        }
    }

    /// <summary>Rund 1 MB große Stücke, die an Zeilenenden getrennt sind.</summary>
    private static IEnumerable<byte[]> Blocks(Stream input)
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

    private sealed class Worker(FileStream[] parts)
    {
        private readonly Board _board = new();
        private readonly byte[][] _buffers = [.. Enumerable.Range(0, Parts).Select(_ => new byte[Buffered])];
        private readonly int[] _used = new int[Parts];
        private long _games;

        public long Broken { get; private set; }

        public long TakeGames()
        {
            var games = _games;
            _games = 0;
            return games;
        }

        public void Count(ReadOnlySpan<byte> block)
        {
            Span<long> keys = stackalloc long[Plies];
            foreach (var range in block.Split((byte)'\n'))
            {
                var line = block[range].TrimEnd((byte)'\r');
                if (line.IsEmpty) continue;
                _games++;
                _board.Reset();
                var n = 0;
                foreach (var word in line.Split((byte)' '))
                {
                    if (n == Plies) break;
                    if (line[word].IsEmpty) continue;
                    if (!_board.TryPlay(line[word]))
                    {
                        Broken++;
                        break;
                    }
                    var key = _board.Key();
                    // Eine Wiederholung in derselben Partie zählt nicht noch einmal.
                    if (!keys[..n].Contains(key)) Add(key);
                    keys[n++] = key;
                }
            }
        }

        private void Add(long key)
        {
            var part = (int)((ulong)key >> (64 - PartBits));
            BinaryPrimitives.WriteInt64LittleEndian(_buffers[part].AsSpan(_used[part]), key);
            if ((_used[part] += sizeof(long)) == Buffered) Flush(part);
        }

        public void Flush()
        {
            for (var i = 0; i < Parts; i++) Flush(i);
        }

        private void Flush(int part)
        {
            lock (parts[part]) parts[part].Write(_buffers[part], 0, _used[part]);
            _used[part] = 0;
        }
    }
}
