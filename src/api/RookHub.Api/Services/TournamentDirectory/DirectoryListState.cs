using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using RookHub.Api.Models;

namespace RookHub.Api.Services.TournamentDirectory;

/// <summary>
/// Wie die Zeile der LISTE zu dem steht, was die Detailseite gebracht hat — fuer die Quellen mit Listen- und Detailseite.
///
/// <para>Beim Lesen der Detailseite kommt der Fingerabdruck der Listenangaben an den Eintrag
/// (<see cref="TournamentDirectoryEntry.ChangeHash"/>, mit Vorsatz; an Eintraegen der chess-results-Turniersuche und von FIDE
/// steht dort deren eigener Hash). Daraus folgt in jedem spaeteren Lauf:</para>
/// <list type="bullet">
/// <item><see cref="Same"/>: die Liste sagt dasselbe wie damals — die Angaben der Detailseite (Anschrift, Beginn …) gelten weiter;</item>
/// <item><see cref="Changed"/>: die Liste hat sich geaendert — ihre Werte gelten, und die Detailseite wird neu geholt;</item>
/// <item><see cref="Misses"/> &gt; 0: zu diesem Listenstand war die Detailseite so oft nicht zu holen (<see cref="Missed"/>);</item>
/// <item><see cref="Unknown"/>: es steht noch kein Fingerabdruck da (neuer Eintrag oder Bestand von vor dieser Regel).</item>
/// </list>
///
/// <para><b>Nicht zu holen heisst: spaeter wieder, mit wachsendem Abstand.</b> Der erste neue Versuch kommt am naechsten Tag, dann
/// nach 2, 4, 8 … hoechstens 32 Tagen (<see cref="Due"/>), hoechstens einmal je Tag und nur, solange die Quelle das Turnier
/// fuehrt. So kommt nach einem Ausfall alles von selbst zurueck, und Seiten, die es nicht gibt, brauchen nicht jede Nacht das
/// Budget der uebrigen auf.</para>
/// </summary>
internal readonly record struct DirectoryListState(string Hash, bool Same, bool Changed, int Misses, DateOnly LastMiss)
{
    private const string Prefix = "list:";
    /// <summary>„list:m2:20261224:…“ — zwei vergebliche Abrufe, der letzte an diesem Tag.</summary>
    private const string MissPrefix = Prefix + "m";
    private const string DayFormat = "yyyyMMdd";
    /// <summary>Weiter zaehlt der Vermerk nicht: ab hier bleibt der Abstand bei 32 Tagen.</summary>
    private const int MaxMisses = 6;

    /// <summary>Kein Vermerk zu irgendeinem Listenstand.</summary>
    public bool Unknown => !Same && !Changed && Misses == 0;

    /// <summary>Ob die Detailseite an diesem Tag (wieder) versucht werden darf.</summary>
    public bool Due(DateTime now) => Misses == 0 || DateOnly.FromDateTime(now) >= LastMiss.AddDays(1 << (Misses - 1));

    /// <summary>Der Vermerk nach einem weiteren vergeblichen Abruf.</summary>
    public string Missed(DateTime now) => string.Create(CultureInfo.InvariantCulture,
        $"{MissPrefix}{Math.Min(Misses + 1, MaxMisses)}:{DateOnly.FromDateTime(now).ToString(DayFormat, CultureInfo.InvariantCulture)}:{Hash[Prefix.Length..]}");

    /// <param name="parts">Die Angaben der Liste, deren Aenderung einen neuen Abruf lohnt (Termin, Ort …).</param>
    public static DirectoryListState Of(TournamentDirectoryEntry? entry, DateOnly start, params string?[] parts)
        => Of(entry?.ChangeHash, start, parts);

    public static DirectoryListState Of(string? stored, DateOnly start, params string?[] parts)
    {
        var payload = start.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) + "|"
            + string.Join('|', parts.Select(p => (p ?? "").Trim()));
        var hash = Prefix + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(payload))).ToLowerInvariant()[..32];
        var (misses, lastMiss) = MissesOf(stored, hash);
        return new DirectoryListState(hash, stored == hash, IsListHash(stored) && stored != hash && misses == 0, misses, lastMiss);
    }

    /// <summary>Die vergeblichen Abrufe zu GENAU diesem Listenstand; hat sich die Liste seitdem geaendert, zaehlt es von vorn.</summary>
    private static (int Misses, DateOnly LastMiss) MissesOf(string? stored, string hash)
    {
        if (stored?.StartsWith(MissPrefix, StringComparison.Ordinal) != true) return default;
        var parts = stored[MissPrefix.Length..].Split(':');
        return parts.Length == 3 && parts[2] == hash[Prefix.Length..]
            && int.TryParse(parts[0], NumberStyles.None, CultureInfo.InvariantCulture, out var n) && n is > 0 and <= MaxMisses
            && DateOnly.TryParseExact(parts[1], DayFormat, CultureInfo.InvariantCulture, DateTimeStyles.None, out var day)
            ? (n, day) : default;
    }

    /// <summary>Ob in <see cref="TournamentDirectoryEntry.ChangeHash"/> ein Fingerabdruck der Liste steht (und nicht der Hash der
    /// Turniersuche, deren Aenderung eine Meldung ausloest).</summary>
    public static bool IsListHash(string? hash) => hash?.StartsWith(Prefix, StringComparison.Ordinal) == true;
}
