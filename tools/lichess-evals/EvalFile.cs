using System.Buffers.Binary;
using System.Collections.Concurrent;
using System.Text.Json;
using ZstdSharp;

namespace RookHub.Tools.LichessEvals;

/// <summary>
/// Schreibt alle Stellungen des Downloads in eine sortierte Datei, die RookHub nur liest (<c>LichessEvaluationFile</c> in der API).
///
/// <para>Aufbau, alles Little Endian: 64 Byte Kopf (<c>RHEVALS1</c>, Anzahl als long, Sätze je Block als int, Rest 0), dann je Stellung
/// 12 Byte nach Schlüssel aufsteigend (Schlüssel long, Wert short, Tiefe byte, 1 = Matt byte), dann der erste Schlüssel jedes Blocks.
/// Wer den Aufbau ändert, ändert die Kennung.</para>
/// </summary>
public static class EvalFile
{
    public const int HeaderSize = 64, RecordSize = 12, BlockRecords = 340;
    private const int Parts = 256, Buffered = 341 * RecordSize;

    public sealed record Result(long Lines, long Unreadable, long Shallow, long Positions);

    /// <summary>Die Datei steht erst am Ende unter ihrem Namen: wer sie gerade liest, sieht nie eine halbe.</summary>
    public static Result Write(Stream packed, string path, int minDepth, int threads, Action<long>? progress = null, CancellationToken ct = default)
    {
        path = Path.GetFullPath(path);
        var folder = Directory.CreateDirectory(Path.Combine(Path.GetDirectoryName(path)!, "lichess-evals-" + Guid.NewGuid().ToString("N")));
        var parts = new FileStream[Parts];
        try
        {
            for (var i = 0; i < Parts; i++)
                parts[i] = new FileStream(Path.Combine(folder.FullName, $"{i}"), FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None, 1 << 16);

            long lines = 0, unreadable = 0, shallow = 0;
            using (var plain = new DecompressionStream(packed, leaveOpen: true))
            {
                var options = new ParallelOptions { MaxDegreeOfParallelism = threads, CancellationToken = ct };
                Parallel.ForEach(Partitioner.Create(LineBlocks.Read(plain), EnumerablePartitionerOptions.NoBuffering), options, () => new Worker(parts, minDepth), (block, _, worker) =>
                {
                    var sum = Interlocked.Add(ref lines, worker.Add(block));
                    progress?.Invoke(sum);
                    return worker;
                }, worker =>
                {
                    worker.Flush();
                    Interlocked.Add(ref unreadable, worker.Unreadable);
                    Interlocked.Add(ref shallow, worker.Shallow);
                });
            }

            var done = Path.Combine(folder.FullName, "fertig");
            var positions = Merge(parts, done, ct);
            if (positions == 0) throw new InvalidDataException("Keine einzige Stellung gefunden.");   // eine leere Quelle ersetzt keine gute Datei
            File.Move(done, path, overwrite: true);
            return new Result(lines, unreadable, shallow, positions);
        }
        finally
        {
            foreach (var part in parts) part?.Dispose();
            folder.Delete(true);
        }
    }

    private static long Merge(FileStream[] parts, string path, CancellationToken ct)
    {
        using var output = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None, 1 << 20);
        output.Write(new byte[HeaderSize]);
        var index = new List<long>();
        var count = 0L;
        Span<byte> record = stackalloc byte[RecordSize];
        foreach (var part in parts)
        {
            ct.ThrowIfCancellationRequested();
            var bytes = new byte[part.Length];
            part.Position = 0;
            part.ReadExactly(bytes);
            var keys = new long[bytes.Length / RecordSize];
            var values = new uint[keys.Length];
            for (var i = 0; i < keys.Length; i++)
                (keys[i], values[i]) = (BinaryPrimitives.ReadInt64LittleEndian(bytes.AsSpan(i * RecordSize)), BinaryPrimitives.ReadUInt32LittleEndian(bytes.AsSpan(i * RecordSize + 8)));
            Array.Sort(keys, values);
            for (int i = 0, end; i < keys.Length; i = end)
            {
                // Dieselbe Stellung mehrfach (etwa mit einem En-passant-Feld, auf dem niemand schlagen kann): die tiefste zählt.
                var best = values[i];
                for (end = i + 1; end < keys.Length && keys[end] == keys[i]; end++)
                    if (Depth(values[end]) > Depth(best) || (Depth(values[end]) == Depth(best) && values[end] > best)) best = values[end];
                if (count++ % BlockRecords == 0) index.Add(keys[i]);
                BinaryPrimitives.WriteInt64LittleEndian(record, keys[i]);
                BinaryPrimitives.WriteUInt32LittleEndian(record[8..], best);
                output.Write(record);
            }
        }
        Span<byte> number = stackalloc byte[sizeof(long)];
        foreach (var key in index)
        {
            BinaryPrimitives.WriteInt64LittleEndian(number, key);
            output.Write(number);
        }
        var header = new byte[HeaderSize];
        "RHEVALS1"u8.CopyTo(header);
        BinaryPrimitives.WriteInt64LittleEndian(header.AsSpan(8), count);
        BinaryPrimitives.WriteInt32LittleEndian(header.AsSpan(16), BlockRecords);
        output.Position = 0;
        output.Write(header);
        output.Flush(flushToDisk: true);
        return count;
    }

    private static int Depth(uint value) => (int)(value >> 16 & 0xFF);

    private sealed class Worker(FileStream[] parts, int minDepth)
    {
        private readonly byte[][] _buffers = [.. Enumerable.Range(0, Parts).Select(_ => new byte[Buffered])];
        private readonly int[] _used = new int[Parts];

        public long Unreadable { get; private set; }
        public long Shallow { get; private set; }

        public int Add(byte[] block)
        {
            var lines = 0;
            for (int start = 0, end; start < block.Length; start = end + 1)
            {
                end = block.AsSpan(start).IndexOf((byte)'\n') is var at and >= 0 ? start + at : block.Length;
                if (end == start) continue;
                lines++;
                var line = block.AsMemory(start, end - start);
                if (!EvalKey.TryHash(EvalLine.Fen(line.Span), out var key))
                {
                    Unreadable++;
                    continue;
                }
                try
                {
                    if (EvalLine.Best(line) is { } e && e.Depth >= minDepth) Add(key, e);
                    else Shallow++;
                }
                catch (Exception e) when (e is JsonException or InvalidOperationException or KeyNotFoundException or FormatException)
                {
                    Unreadable++;   // eine kaputte Zeile kostet nicht den ganzen Lauf
                }
            }
            return lines;
        }

        private void Add(long key, Evaluation e)
        {
            var part = (int)((ulong)(key ^ long.MinValue) >> 56);
            var record = _buffers[part].AsSpan(_used[part], RecordSize);
            BinaryPrimitives.WriteInt64LittleEndian(record, key);
            BinaryPrimitives.WriteInt16LittleEndian(record[8..], (short)(e.Mate ?? e.Cp ?? 0));
            record[10] = (byte)Math.Min(e.Depth, byte.MaxValue);
            record[11] = (byte)(e.Mate is null ? 0 : 1);
            if ((_used[part] += RecordSize) == Buffered) Flush(part);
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
