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
    if (options is { Moves: { } moves, CountTo: { } countTo })
    {
        var clock = Stopwatch.StartNew();
        var next = 1_000_000L;
        var folder = Path.GetDirectoryName(Path.GetFullPath(countTo))!;
        using var games = moves == "-" ? Console.OpenStandardInput() : File.OpenRead(moves);
        using var counted = new StreamWriter(countTo, false, new UTF8Encoding(false));
        var count = GameCounter.Run(games, counted, options.MinGames, folder, options.Threads, n =>
        {
            var at = Interlocked.Read(ref next);
            if (n >= at && Interlocked.CompareExchange(ref next, at + 1_000_000, at) == at) Console.WriteLine($"{clock.Elapsed:h\\:mm\\:ss}, {N(n)} Partien");
        }, stop.Token);
        Console.WriteLine($"{clock.Elapsed:h\\:mm\\:ss}, {N(count.Games)} Partien, davon {N(count.Broken)} mit unlesbarem Zug; {N(count.Positions)} Stellungen aus mindestens {options.MinGames} Partien in {countTo}");
        return 0;
    }

    using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(100) };

    if (options.AllTo is { } allTo)
    {
        var clock = Stopwatch.StartNew();
        var next = 10_000_000L;
        using var all = Open(0);
        var written = EvalFile.Write(all, allTo, options.MinDepth, options.Threads, n =>
        {
            var at = Interlocked.Read(ref next);
            if (n >= at && Interlocked.CompareExchange(ref next, at + 10_000_000, at) == at) Console.WriteLine($"{clock.Elapsed:h\\:mm\\:ss}, {N(n)} Zeilen, {all.Position / 1e6:F0} von {all.Length / 1e6:F0} MB");
        }, stop.Token);
        Console.WriteLine($"{clock.Elapsed:h\\:mm\\:ss}, {N(written.Lines)} Zeilen, davon {N(written.Unreadable)} nicht verwertbar und {N(written.Shallow)} unter Tiefe {options.MinDepth}; {N(written.Positions)} Stellungen in {allTo}, {new FileInfo(allTo).Length / 1e6:F0} MB");
        return 0;
    }

    var fromTable = EvalTable.IsTable(options.Input);
    var wanted = options.Games is null && options.Repertoire is null
        ? WantedPositions.Of(EvalTable.Read(options.Input).Select(e => e.Key))
        : WantedPositions.Load(options.Games, options.Repertoire, options.MinGames);
    Console.WriteLine($"{N(wanted.Count)} gesuchte Stellungen im Speicher");

    // Vor dem langen Lauf öffnen: ein falscher Pfad soll nicht erst am Ende auffallen.
    using var output = options.Output is null ? null
        : EvalTable.IsTable(options.Output) ? EvalTable.Create(options.Output) : new StreamWriter(options.Output, false, new UTF8Encoding(false));

    if (fromTable) ReadTable();
    else ReadDownload();

    Console.WriteLine($"\n{"ab Partien",10} {"gesucht",12} {"gefunden",12} {"Quote",7} {$"ab Tiefe {options.MinDepth}",12} {"Tabelle",10}");
    foreach (var t in options.Thresholds.Where(t => t >= options.MinGames))
    {
        var (count, found, deep) = wanted.Tally(t, options.MinDepth);
        Console.WriteLine($"{t,10} {N(count),12} {N(found),12} {(count == 0 ? 0 : 100.0 * found / count),6:F1}% {N(deep),12} {deep * SqlScript.BytesPerRow / 1e6,7:F0} MB");
    }

    if (output is null) return stop.IsCancellationRequested ? 1 : 0;
    if (stop.IsCancellationRequested)
    {
        Console.Error.WriteLine("Abgebrochen, nichts geschrieben.");
        return 1;
    }
    var hits = wanted.Hits(options.MinDepth);
    Console.WriteLine($"\n{N(EvalTable.IsTable(options.Output!) ? EvalTable.Write(output, hits) : SqlScript.Write(output, hits))} Bewertungen in {options.Output}");
    return 0;

    Stream Open(long at)
    {
        if (options.Input.StartsWith("http://", StringComparison.Ordinal) || options.Input.StartsWith("https://", StringComparison.Ordinal))
            return new ResumingDownload(http, options.Input, stop.Token, at);
        var file = File.OpenRead(options.Input);
        file.Position = at;
        return file;
    }

    void ReadTable()
    {
        foreach (var (key, e) in EvalTable.Read(options.Input))
            if (wanted.Find(key) is var at and >= 0) wanted.Offer(at, e);
    }

    void ReadDownload()
    {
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
    }
}
catch (OperationCanceledException)
{
    Console.Error.WriteLine($"Abgebrochen, {Left()}.");
    return 1;
}
catch (Exception e) when (Cause(e) is IOException or InvalidDataException or ZstdException or UnauthorizedAccessException)
{
    Console.Error.WriteLine($"Abgebrochen, {Left()}: {Cause(e).Message}");
    return 1;
}

// Der Zähllauf schreibt gleich in sein Ziel, alles andere erst am Ende.
string Left() => options.CountTo is { } target ? $"{target} ist unvollständig" : "nichts geschrieben";

// Parallel.ForEach verpackt, was in den Fäden oder beim Lesen schiefging.
static Exception Cause(Exception e) => e is AggregateException all && all.Flatten().InnerExceptions is [var first, ..] ? first : e;

static string Line(Scan.Result r, long total) => string.Create(CultureInfo.InvariantCulture,
    $"{r.Elapsed:h\\:mm\\:ss}, {r.Bytes / 1e6:F0}{(total > 0 ? $" von {total / 1e6:F0}" : "")} MB, {N(r.Lines)} Zeilen, {r.Lines / Math.Max(1, r.Elapsed.TotalSeconds) / 1000:F0}k/s, Speicher {Process.GetCurrentProcess().PeakWorkingSet64 / 1e6:F0} MB");

static string N(long value) => value.ToString("#,0", CultureInfo.GetCultureInfo("de-DE"));
