using System.Diagnostics;
using System.Globalization;
using System.Text;
using RookHub.Tools.LichessEvals;
using ZstdSharp;

// Stellungsbewertungen aus dem Lichess-Download für die gesuchten Stellungen. Zählt nur, solange --schreiben fehlt. Siehe README.md.

Console.OutputEncoding = Encoding.UTF8;
Options options;
try { options = Options.Parse(args); }
catch (ArgumentException e)
{
    Console.Error.WriteLine($"{e.Message}\n\n{Options.Usage}");
    return 2;
}

using var stop = new CancellationTokenSource();
Console.CancelKeyPress += (_, e) => { e.Cancel = true; stop.Cancel(); };

try
{
    var wanted = WantedPositions.Load(options.Games, options.Repertoire, options.MinGames);
    Console.WriteLine($"{N(wanted.Count)} gesuchte Stellungen im Speicher");

    // Vor dem langen Lauf öffnen: ein falscher Pfad soll nicht erst am Ende auffallen.
    using var sql = options.Output is null ? null : new StreamWriter(options.Output, false, new UTF8Encoding(false));

    using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(100) };
    var isUrl = options.Input.StartsWith("http://", StringComparison.Ordinal) || options.Input.StartsWith("https://", StringComparison.Ordinal);
    Stream Open(long at)
    {
        if (isUrl) return new ResumingDownload(http, options.Input, stop.Token, at);
        var file = File.OpenRead(options.Input);
        file.Position = at;
        return file;
    }
    var start = 0L;
    if (options.SkipBytes > 0)
    {
        using var search = Open(options.SkipBytes);
        var found = Frames.FindStart(search);
        if (found < 0) throw new InvalidDataException("Hinter --ab-mb beginnt kein entpackbarer Abschnitt.");
        start = options.SkipBytes + found;
        Console.WriteLine($"Teillauf ab Byte {N(start)}");
    }
    using var packed = Open(start);
    var result = Scan.Run(packed, wanted, options.MaxBytes, r => Console.WriteLine(Line(r, packed.Length)), stop.Token);

    Console.WriteLine($"{(result.Complete && start == 0 ? "Ganze Datei" : "NUR EIN TEIL der Datei")}: {Line(result, packed.Length)}, nicht verwertbar {N(result.Unreadable)}");
    if (packed is ResumingDownload { Resumed: > 0 } d) Console.WriteLine($"Download {d.Resumed}-mal fortgesetzt");
    Console.WriteLine($"\n{"ab Partien",10} {"gesucht",12} {"gefunden",12} {"Quote",7} {$"ab Tiefe {options.MinDepth}",12} {"Tabelle",10}");
    foreach (var t in options.Thresholds.Where(t => t >= options.MinGames))
    {
        var (count, found, deep) = wanted.Tally(t, options.MinDepth);
        Console.WriteLine($"{t,10} {N(count),12} {N(found),12} {(count == 0 ? 0 : 100.0 * found / count),6:F1}% {N(deep),12} {deep * SqlScript.BytesPerRow / 1e6,7:F0} MB");
    }

    if (sql is null) return stop.IsCancellationRequested ? 1 : 0;
    if (stop.IsCancellationRequested)
    {
        Console.Error.WriteLine("Abgebrochen, nichts geschrieben.");
        return 1;
    }
    Console.WriteLine($"\n{N(SqlScript.Write(sql, wanted.Hits(options.MinDepth)))} Bewertungen in {options.Output}");
    return 0;
}
catch (Exception e) when (e is IOException or InvalidDataException or ZstdException or UnauthorizedAccessException)
{
    Console.Error.WriteLine($"Abgebrochen, nichts geschrieben: {e.Message}");
    return 1;
}

static string Line(Scan.Result r, long total) => string.Create(CultureInfo.InvariantCulture,
    $"{r.Elapsed:h\\:mm\\:ss}, {r.Bytes / 1e6:F0}{(total > 0 ? $" von {total / 1e6:F0}" : "")} MB, {N(r.Lines)} Zeilen, {r.Lines / Math.Max(1, r.Elapsed.TotalSeconds) / 1000:F0}k/s, Speicher {Process.GetCurrentProcess().PeakWorkingSet64 / 1e6:F0} MB");

static string N(long value) => value.ToString("#,0", CultureInfo.GetCultureInfo("de-DE"));
