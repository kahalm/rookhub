using System.Buffers.Text;
using System.Globalization;
using System.IO.Compression;
using System.Text;

namespace RookHub.Tools.LichessEvals;

/// <summary>
/// Fertige Bewertungen als reine Datentabelle zum Weitergeben, je Zeile <c>Schlüssel⇥Hundertstelbauern⇥Matt⇥Tiefe</c>, eines der beiden
/// mittleren Felder leer. Anders als SQL kann sie auf dem Server des Empfängers nichts ausführen: das SQL erzeugt er selbst daraus.
/// </summary>
public static class EvalTable
{
    public static bool IsTable(string path) => path.EndsWith(".tsv", StringComparison.OrdinalIgnoreCase) || path.EndsWith(".tsv.gz", StringComparison.OrdinalIgnoreCase);

    private static bool IsPacked(string path) => path.EndsWith(".gz", StringComparison.OrdinalIgnoreCase);

    public static TextWriter Create(string path)
    {
        Stream file = File.Create(path);
        return new StreamWriter(IsPacked(path) ? new GZipStream(file, CompressionLevel.Optimal) : file, new UTF8Encoding(false), 1 << 16);
    }

    /// <returns>Anzahl der Stellungen.</returns>
    public static int Write(TextWriter table, IEnumerable<(long Key, Evaluation Evaluation)> hits)
    {
        table.NewLine = "\n";
        table.WriteLine("# Stellungsbewertungen aus dem Lichess-Download (CC0), aus Sicht von Weiß: KeyHash, Cp, Mate, Depth");
        var total = 0;
        foreach (var (key, e) in hits)
        {
            table.WriteLine(string.Create(CultureInfo.InvariantCulture, $"{key}\t{e.Cp}\t{e.Mate}\t{e.Depth}"));
            total++;
        }
        return total;
    }

    /// <exception cref="InvalidDataException">Eine Zeile hat nicht diese Form oder einen unmöglichen Wert.</exception>
    public static IEnumerable<(long Key, Evaluation Evaluation)> Read(string path)
    {
        using var file = File.OpenRead(path);
        using Stream input = IsPacked(path) ? new GZipStream(file, CompressionMode.Decompress) : file;
        var lines = new LineReader(input);
        for (long row = 1; lines.TryRead(out var line); row++)
        {
            if (line.IsEmpty || line.Span[0] == '#') continue;
            yield return Parse(line.Span) ?? throw new InvalidDataException($"{path}, Zeile {row}: keine Bewertung, gelesen „{Encoding.UTF8.GetString(line.Span)}“.");
        }
    }

    private static (long, Evaluation)? Parse(ReadOnlySpan<byte> line)
    {
        Span<Range> fields = stackalloc Range[5];
        var n = 0;
        foreach (var field in line.Split((byte)'\t'))
        {
            if (n == fields.Length) return null;
            fields[n++] = field;
        }
        if (n != 4 || !Utf8Parser.TryParse(line[fields[0]], out long key, out var used) || used != line[fields[0]].Length) return null;
        if (!TryNumber(line[fields[1]], out var cp) || !TryNumber(line[fields[2]], out var mate) || !TryNumber(line[fields[3]], out var depth)) return null;
        var e = new Evaluation(cp, mate, depth ?? 0);
        return e.IsPossible ? (key, e) : null;
    }

    private static bool TryNumber(ReadOnlySpan<byte> field, out int? value)
    {
        value = null;
        if (field.IsEmpty) return true;
        if (!Utf8Parser.TryParse(field, out int number, out var used) || used != field.Length) return false;
        value = number;
        return true;
    }
}
