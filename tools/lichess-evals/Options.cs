using System.Globalization;

namespace RookHub.Tools.LichessEvals;

public sealed record Options
{
    public const string Usage = """
        LichessEvals --bestand partien.tsv [--repertoire repertoire.tsv] [weitere]

          --bestand <datei>       Schlüssel⇥Partien je Zeile
          --repertoire <datei>    Schlüssel je Zeile, zählt bei jeder Schwelle mit
          --quelle <datei|url>    Vorgabe: der Download von Lichess, als Strom gelesen
          --mindestens <x>        nur Stellungen aus mindestens x Partien (Vorgabe 2)
          --schwellen <a,b,…>     Zeilen der Ergebnistabelle (Vorgabe 2,5,10,20,50)
          --tiefe <n>             nur Bewertungen ab dieser Tiefe schreiben (Vorgabe 20)
          --max-mb <n>            nach so vielen gepackten MB aufhören (Stichprobe, Teillauf)
          --ab-mb <n>             erst nach so vielen gepackten MB beginnen (Teillauf)
          --schreiben <datei>     Treffer als wiederholbares SQL ablegen; ohne das wird nur gezählt
        """;

    public string? Games { get; private init; }
    public string? Repertoire { get; private init; }
    public string Input { get; private init; } = "https://database.lichess.org/lichess_db_eval.jsonl.zst";
    public int MinGames { get; private init; } = 2;
    public IReadOnlyList<int> Thresholds { get; private init; } = [2, 5, 10, 20, 50];
    public int MinDepth { get; private init; } = 20;
    public long MaxBytes { get; private init; } = long.MaxValue;
    public long SkipBytes { get; private init; }
    public string? Output { get; private init; }

    /// <exception cref="ArgumentException">Unbekannte oder unvollständige Angabe.</exception>
    public static Options Parse(string[] args)
    {
        var o = new Options();
        for (var i = 0; i < args.Length; i += 2)
        {
            if (i + 1 >= args.Length) throw new ArgumentException($"Wert fehlt: {args[i]}");
            var value = args[i + 1];
            o = args[i] switch
            {
                "--bestand" => o with { Games = value },
                "--repertoire" => o with { Repertoire = value },
                "--quelle" => o with { Input = value },
                "--mindestens" => o with { MinGames = Number(value) },
                "--schwellen" => o with { Thresholds = value.Split(',').Select(Number).Order().ToList() },
                "--tiefe" => o with { MinDepth = Number(value) },
                "--max-mb" => o with { MaxBytes = Number(value) * 1_000_000L },
                "--ab-mb" => o with { SkipBytes = Number(value) * 1_000_000L },
                "--schreiben" => o with { Output = value },
                _ => throw new ArgumentException($"Unbekannt: {args[i]}"),
            };
        }
        if (o.Games is null && o.Repertoire is null) throw new ArgumentException("--bestand oder --repertoire fehlt.");
        return o;
    }

    private static int Number(string value) => int.TryParse(value, NumberStyles.None, CultureInfo.InvariantCulture, out var n) && n > 0
        ? n : throw new ArgumentException($"Keine Zahl ab 1: {value}");
}
