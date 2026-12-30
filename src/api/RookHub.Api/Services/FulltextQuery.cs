using System.Text;

namespace RookHub.Api.Services;

/// <summary>
/// Suchwörter für <c>MATCH … AGAINST</c> im Boolean-Modus — EINE Regel für alle Volltext-Suchen (Meisterpartien, Partienbestand,
/// Trainerstunden). InnoDB nimmt Wörter unter <see cref="MinWordLength"/> Zeichen und die <see cref="Stopwords"/> gar nicht in den
/// Index auf: als Pflicht-Wort (<c>+und</c>) fände so ein Wort nichts und mit ihm die ganze Eingabe. Es wird deshalb nie zur
/// Bedingung; der Aufrufer meldet es („nicht zum Filtern verwendet“) oder sucht es als Teilzeichenkette (LIKE).
/// </summary>
public static class FulltextQuery
{
    /// <summary>Kürzeste Wortlänge im Index (<c>innodb_ft_min_token_size</c>, Vorgabe 3).</summary>
    public const int MinWordLength = 3;

    /// <summary>
    /// Die Standardliste von InnoDB (<c>INFORMATION_SCHEMA.INNODB_FT_DEFAULT_STOPWORD</c>), vollständig. Sie gilt, weil alle
    /// Tabellen mit Volltext-Index InnoDB sind und keine eigene Liste gesetzt ist (<c>innodb_ft_server_stopword_table</c>); MyISAM
    /// und Aria hätten eine andere, viel längere. <c>FulltextStopwordSqlTests</c> vergleicht sie mit der echten Datenbank.
    /// </summary>
    public static readonly IReadOnlySet<string> Stopwords = new HashSet<string>(StringComparer.Ordinal)
    {
        "a", "about", "an", "are", "as", "at", "be", "by", "com", "de", "en", "for", "from", "how", "i", "in", "is", "it", "la",
        "of", "on", "or", "that", "the", "this", "to", "was", "what", "when", "where", "who", "will", "with", "und", "www",
    };

    /// <summary>Steht dieses (kleingeschriebene) Wort im Index — taugt es also als Bedingung?</summary>
    public static bool IsIndexed(string word) => word.Length >= MinWordLength && !Stopwords.Contains(word);

    /// <summary>
    /// Wörter wie im Index: getrennt an allem, was kein Buchstabe und keine Ziffer ist („Saint-Amant“ sind zwei),
    /// kleingeschrieben, jedes einmal, in der Reihenfolge der Eingabe. Operatoren der Boolean-Syntax bleiben damit draußen.
    /// </summary>
    public static List<string> Words(string? text)
    {
        var words = new List<string>();
        var word = new StringBuilder();
        foreach (var c in (text ?? string.Empty) + " ")
        {
            if (char.IsLetterOrDigit(c)) { word.Append(char.ToLowerInvariant(c)); continue; }
            if (word.Length == 0) continue;
            var w = word.ToString();
            word.Clear();
            if (!words.Contains(w)) words.Add(w);
        }
        return words;
    }
}
