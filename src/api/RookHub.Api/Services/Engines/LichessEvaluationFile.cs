using System.Buffers.Binary;
using System.Diagnostics;
using Microsoft.Win32.SafeHandles;

namespace RookHub.Api.Services.Engines;

/// <summary>
/// Alle Bewertungen des Lichess-Downloads (rund 400 Mio. Stellungen) in einer sortierten Datei, geschrieben von
/// <c>tools/lichess-evals --alles-nach</c>; der Aufbau steht dort in <c>EvalFile</c>, <c>LichessEvaluationFileTests</c> hält beide Seiten
/// zusammen. Im Speicher liegt nur der erste Schlüssel jedes Blocks (rund 10 MB), je Stellung wird ein Block von 4 KB gelesen.
///
/// <para>Die Datei darf fehlen und liegt womöglich auf einer Ablage, die hängt: jede Störung und jede Antwort über
/// <see cref="Timeout"/> heißt nur „kein Wert“, dann ist eine Minute Pause. Eine ausgetauschte Datei gilt spätestens nach einer Minute.</para>
/// </summary>
public sealed class LichessEvaluationFile(string? path, ILogger<LichessEvaluationFile> logger, TimeProvider? time = null)
{
    private const int HeaderSize = 64, RecordSize = 12;
    private static readonly TimeSpan CheckEvery = TimeSpan.FromMinutes(1);
    /// <summary>Höchstens so viele Fäden lesen zugleich: hängt die Ablage, stehen nur diese, auch wenn die Anfragen abgebrochen werden.</summary>
    private const int MaxReaders = 4;

    /// <param name="Cp">Hundertstelbauern aus Sicht von Weiß; genau eines von beiden ist gesetzt.</param>
    public readonly record struct Value(int? Cp, int? Mate, int Depth);

    private sealed record Opened(SafeFileHandle Handle, long Count, int BlockRecords, long[] FirstKeys, (long, DateTime) Stamp);

    private readonly TimeProvider _time = time ?? TimeProvider.System;
    private readonly Lock _gate = new();
    private Opened? _file;
    private readonly SemaphoreSlim _readers = new(MaxReaders);
    private DateTimeOffset _checkAt = DateTimeOffset.MinValue;
    private long _pausedUntil;
    private volatile bool _reopen;

    /// <summary>Setzbar für Tests.</summary>
    public TimeSpan Timeout { get; set; } = TimeSpan.FromSeconds(2);

    public async Task<IReadOnlyDictionary<long, Value>> FindAsync(IReadOnlyCollection<long> keys, CancellationToken ct)
    {
        var none = new Dictionary<long, Value>();
        if (string.IsNullOrWhiteSpace(path) || keys.Count == 0 || _time.GetUtcNow().UtcTicks < Volatile.Read(ref _pausedUntil)) return none;
        try
        {
            var started = Stopwatch.GetTimestamp();
            if (!await _readers.WaitAsync(Timeout, ct)) throw new TimeoutException();
            // In einem eigenen Faden: schon das Öffnen kann auf einer hängenden Ablage stehen bleiben. Der Platz wird erst frei, wenn er fertig ist.
            var work = Task.Run(() =>
            {
                try { return Find(keys); }
                finally { _readers.Release(); }
            }, CancellationToken.None);
            _ = work.ContinueWith(t => t.Exception, CancellationToken.None, TaskContinuationOptions.OnlyOnFaulted, TaskScheduler.Default);
            var left = Timeout - Stopwatch.GetElapsedTime(started);
            return await work.WaitAsync(left > TimeSpan.Zero ? left : TimeSpan.Zero, ct);
        }
        catch (Exception e) when (e is IOException or TimeoutException or UnauthorizedAccessException or InvalidDataException)
        {
            Volatile.Write(ref _pausedUntil, (_time.GetUtcNow() + CheckEvery).UtcTicks);
            // Hier nie auf _gate warten: den hält womöglich gerade der hängende Faden.
            if (e is not TimeoutException) _reopen = true;
            logger.LogWarning(e, "Lichess-Bewertungen nicht lesbar, eine Minute Pause: {Path}", path);
            return none;
        }
    }

    private Dictionary<long, Value> Find(IReadOnlyCollection<long> keys)
    {
        var found = new Dictionary<long, Value>();
        if (Current() is not { } file) return found;
        var block = new byte[file.BlockRecords * RecordSize];
        var loaded = -1;
        foreach (var key in keys.Order())
        {
            var at = Array.BinarySearch(file.FirstKeys, key);
            if (at < 0) at = ~at - 1;
            if (at < 0) continue;
            var records = (int)Math.Min(file.BlockRecords, file.Count - (long)at * file.BlockRecords);
            if (loaded != at)
            {
                ReadExactly(file.Handle, block.AsSpan(0, records * RecordSize), HeaderSize + (long)at * block.Length);
                loaded = at;
            }
            if (FindIn(block, records, key) is { } value) found[key] = value;
        }
        return found;
    }

    private static Value? FindIn(byte[] block, int records, long key)
    {
        for (int low = 0, high = records - 1; low <= high;)
        {
            var middle = (low + high) / 2;
            var record = block.AsSpan(middle * RecordSize, RecordSize);
            var here = BinaryPrimitives.ReadInt64LittleEndian(record);
            if (here < key) low = middle + 1;
            else if (here > key) high = middle - 1;
            else
            {
                int value = BinaryPrimitives.ReadInt16LittleEndian(record[8..]);
                return record[11] == 1 ? new Value(null, value, record[10]) : new Value(value, null, record[10]);
            }
        }
        return null;
    }

    private Opened? Current()
    {
        lock (_gate)
        {
            if (_reopen) (_reopen, _file, _checkAt) = (false, null, DateTimeOffset.MinValue);
            if (_time.GetUtcNow() < _checkAt) return _file;
            var info = new FileInfo(path!);
            var next = !info.Exists ? null : _file is { } f && f.Stamp == (info.Length, info.LastWriteTimeUtc) ? _file : Open(info);
            if (next is not null && next != _file) logger.LogInformation("Lichess-Bewertungen geöffnet: {Count} Stellungen aus {Path}", next.Count, path);
            // Die abgelöste Datei schließt der Finalizer: eine andere Anfrage kann noch darin lesen.
            (_file, _checkAt) = (next, _time.GetUtcNow() + CheckEvery);
            return _file;
        }
    }

    private static Opened Open(FileInfo info)
    {
        var handle = File.OpenHandle(info.FullName, options: FileOptions.RandomAccess);
        Span<byte> header = stackalloc byte[HeaderSize];
        ReadExactly(handle, header, 0);
        var count = BinaryPrimitives.ReadInt64LittleEndian(header[8..]);
        var perBlock = BinaryPrimitives.ReadInt32LittleEndian(header[16..]);
        if (!header.StartsWith("RHEVALS1"u8) || count is < 0 or > 10_000_000_000 || perBlock is < 1 or > 100_000)
            throw new InvalidDataException("Keine Datei mit Lichess-Bewertungen.");
        var blocks = (count + perBlock - 1) / perBlock;
        if (RandomAccess.GetLength(handle) != HeaderSize + count * RecordSize + blocks * sizeof(long))
            throw new InvalidDataException("Die Datei mit den Lichess-Bewertungen ist unvollständig.");
        var bytes = new byte[blocks * sizeof(long)];
        ReadExactly(handle, bytes, HeaderSize + count * RecordSize);
        var keys = new long[blocks];
        for (var i = 0; i < keys.Length; i++) keys[i] = BinaryPrimitives.ReadInt64LittleEndian(bytes.AsSpan(i * sizeof(long)));
        return new Opened(handle, count, perBlock, keys, (info.Length, info.LastWriteTimeUtc));
    }

    private static void ReadExactly(SafeFileHandle handle, Span<byte> target, long offset)
    {
        while (target.Length > 0)
        {
            var read = RandomAccess.Read(handle, target, offset);
            if (read == 0) throw new EndOfStreamException();
            target = target[read..];
            offset += read;
        }
    }
}
