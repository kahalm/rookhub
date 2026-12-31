using System.Globalization;

namespace RookHub.Tools.LichessEvals;

public sealed record Options
{
    public const string Usage = """
        LichessEvals --partien <datei|-> --bestand-nach bestand.tsv [--mindestens 2] [--kerne <n>]
          Partien nachspielen und zählen. Je Zeile die Züge als SAN mit Leerzeichen, „-“ liest von der Standardeingabe.

        LichessEvals --alles-nach bewertungen.bin [--quelle <datei|url>] [--tiefe 20] [--kerne <n>]
          Alle Stellungen des Downloads in eine Datei, die RookHub direkt liest (LichessEvals__File).

        LichessEvals --quelle bewertungen.tsv.gz --schreiben bewertungen.sql [--bestand …]
          Fertige Bewertungen in SQL umwandeln, mit --bestand nur die dort genannten Stellungen.

        LichessEvals --bestand bestand.tsv [--repertoire repertoire.tsv] [weitere]
          Bewertungen aus dem Download holen.

          --bestand <datei>       Schlüssel⇥Partien je Zeile
          --repertoire <datei>    Schlüssel je Zeile, zählt bei jeder Schwelle mit
          --quelle <datei|url>    Vorgabe: der Download von Lichess, als Strom gelesen; .tsv und .tsv.gz sind fertige Bewertungen
          --mindestens <x>        nur Stellungen aus mindestens x Partien (Vorgabe 2)
          --schwellen <a,b,…>     Zeilen der Ergebnistabelle (Vorgabe 2,5,10,20,50)
          --tiefe <n>             nur Bewertungen ab dieser Tiefe schreiben (Vorgabe 20)
          --max-mb <n>            nach so vielen gepackten MB aufhören (Stichprobe, Teillauf)
          --ab-mb <n>             erst nach so vielen gepackten MB beginnen (Teillauf)
          --schreiben <datei>     Treffer ablegen: .tsv und .tsv.gz als Datentabelle zum Weitergeben, sonst wiederholbares SQL;
                                  ohne das wird nur gezählt
        """;

    /// <summary>Partien zum Nachspielen, „-“ = Standardeingabe. Gesetzt = nur zählen.</summary>
    public string? Moves { get; private init; }
    public string? CountTo { get; private init; }
    /// <summary>Ziel für den ganzen Download, siehe <see cref="EvalFile"/>.</summary>
    public string? AllTo { get; private init; }
    /// <summary>Vorgabe die Hälfte: der Rechner bleibt benutzbar.</summary>
    public int Threads { get; private init; } = Math.Max(1, Environment.ProcessorCount / 2);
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
                "--partien" => o with { Moves = value },
                "--bestand-nach" => o with { CountTo = value },
                "--alles-nach" => o with { AllTo = value },
                "--kerne" => o with { Threads = Number(value) },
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
        if ((o.Moves is null) != (o.CountTo is null)) throw new ArgumentException("--partien und --bestand-nach gehören zusammen.");
        if (o.AllTo is not null && (o.Moves ?? o.Games ?? o.Repertoire ?? o.Output) is not null) throw new ArgumentException("--alles-nach nimmt alle Stellungen und schreibt nur diese Datei.");
        if (o.AllTo is not null && (EvalTable.IsTable(o.Input) || o.SkipBytes > 0 || o.MaxBytes != long.MaxValue)) throw new ArgumentException("--alles-nach braucht den ganzen Download.");
        if (o.AllTo is null && o.Moves is null && o.Games is null && o.Repertoire is null && !EvalTable.IsTable(o.Input)) throw new ArgumentException("--bestand oder --repertoire fehlt.");
        return o;
    }

    private static int Number(string value) => int.TryParse(value, NumberStyles.None, CultureInfo.InvariantCulture, out var n) && n > 0
        ? n : throw new ArgumentException($"Keine Zahl ab 1: {value}");
}
