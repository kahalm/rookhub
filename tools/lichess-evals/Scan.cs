using System.Diagnostics;
using System.Text.Json;
using ZstdSharp;

namespace RookHub.Tools.LichessEvals;

/// <summary>Ein Durchgang durch die gepackte Datei. Entpackt, vergleicht und merkt sich nur Treffer.</summary>
public static class Scan
{
    public sealed record Result(long Lines, long Unreadable, long Bytes, bool Complete, TimeSpan Elapsed);

    public static Result Run(Stream packed, WantedPositions wanted, long maxBytes = long.MaxValue, Action<Result>? progress = null, CancellationToken ct = default)
    {
        long lines = 0, unreadable = 0;
        var clock = Stopwatch.StartNew();
        var next = TimeSpan.FromSeconds(30);
        var complete = false;
        Result Now() => new(lines, unreadable, packed.Position, complete, clock.Elapsed);
        try
        {
            using var plain = new DecompressionStream(packed, leaveOpen: true);
            var reader = new LineReader(plain);
            while (true)
            {
                // Nicht je Zeile: eine Uhr und ein Zähler je 4096 Zeilen genügen.
                if ((lines & 4095) == 0)
                {
                    ct.ThrowIfCancellationRequested();
                    if (packed.Position >= maxBytes) break;
                    if (clock.Elapsed >= next)
                    {
                        progress?.Invoke(Now());
                        next = clock.Elapsed + TimeSpan.FromSeconds(30);
                    }
                }
                if (!reader.TryRead(out var line))
                {
                    complete = true;
                    break;
                }
                lines++;
                if (!EvalKey.TryHash(EvalLine.Fen(line.Span), out var key))
                {
                    unreadable++;
                    continue;
                }
                if (wanted.Find(key) is not (var at and >= 0)) continue;
                try
                {
                    if (EvalLine.Best(line) is { } e) wanted.Offer(at, e);
                }
                catch (Exception e) when (e is JsonException or InvalidOperationException or KeyNotFoundException or FormatException)
                {
                    unreadable++;   // eine kaputte Zeile kostet nicht den ganzen Lauf
                }
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { }
        return Now();
    }
}
