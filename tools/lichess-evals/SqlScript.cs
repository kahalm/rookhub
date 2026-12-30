using System.Globalization;

namespace RookHub.Tools.LichessEvals;

/// <summary>
/// SQL für <c>PositionEvaluations</c>, für alle Konten (<c>UserId</c> leer). Ein leeres <c>UserId</c> schützt der eindeutige Index
/// nicht (NULL ist nie gleich NULL), <c>ON DUPLICATE KEY</c> griffe also nie: jede Portion geht über eine Zwischentabelle, erst
/// flachere Werte ersetzen, dann Fehlendes einfügen. Jede Portion ist eine eigene Transaktion, das Skript ist wiederholbar.
/// </summary>
public static class SqlScript
{
    public const int Portion = 5_000;

    /// <summary>Gemessen: Daten und beide Indizes je Zeile, siehe README.md.</summary>
    public const int BytesPerRow = 135;

    /// <summary><c>PositionEvaluationSource.Lichess</c>.</summary>
    public const int Source = 1;

    /// <returns>Anzahl der Stellungen.</returns>
    public static int Write(TextWriter sql, IEnumerable<(long Key, Evaluation Evaluation)> hits)
    {
        sql.NewLine = "\n";
        sql.WriteLine("-- Stellungsbewertungen aus dem Lichess-Download (CC0), erzeugt von tools/lichess-evals. Wiederholbar.");
        sql.WriteLine("SELECT GET_LOCK('rookhub-lichess-evals', 3600);");
        sql.WriteLine("CREATE TEMPORARY TABLE `LichessPortion` (`KeyHash` bigint NOT NULL PRIMARY KEY, `Cp` int NULL, `Mate` int NULL, `Depth` int NOT NULL);");
        var total = 0;
        foreach (var chunk in hits.Chunk(Portion))
        {
            sql.WriteLine("START TRANSACTION;");
            sql.WriteLine("DELETE FROM `LichessPortion`;");
            sql.Write("INSERT INTO `LichessPortion` VALUES ");
            for (var i = 0; i < chunk.Length; i++)
            {
                var (key, e) = chunk[i];
                sql.Write(string.Create(CultureInfo.InvariantCulture, $"{(i > 0 ? "," : "")}({key},{Number(e.Cp)},{Number(e.Mate)},{e.Depth})"));
            }
            sql.WriteLine(";");
            sql.WriteLine("UPDATE `LichessPortion` s STRAIGHT_JOIN `PositionEvaluations` p ON p.`UserId` IS NULL AND p.`KeyHash` = s.`KeyHash` " +
                $"SET p.`Cp` = s.`Cp`, p.`Mate` = s.`Mate`, p.`Depth` = s.`Depth`, p.`Engine` = 'Stockfish', p.`Source` = {Source}, p.`UpdatedAt` = UTC_TIMESTAMP(6) " +
                "WHERE p.`Depth` < s.`Depth`;");
            sql.WriteLine("INSERT INTO `PositionEvaluations` (`UserId`, `KeyHash`, `Cp`, `Mate`, `Depth`, `Engine`, `Source`, `UpdatedAt`) " +
                $"SELECT NULL, s.`KeyHash`, s.`Cp`, s.`Mate`, s.`Depth`, 'Stockfish', {Source}, UTC_TIMESTAMP(6) FROM `LichessPortion` s " +
                "WHERE NOT EXISTS (SELECT 1 FROM `PositionEvaluations` p WHERE p.`UserId` IS NULL AND p.`KeyHash` = s.`KeyHash`) ORDER BY s.`KeyHash`;");
            sql.WriteLine("COMMIT;");
            total += chunk.Length;
        }
        sql.WriteLine("DROP TEMPORARY TABLE `LichessPortion`;");
        sql.WriteLine("SELECT RELEASE_LOCK('rookhub-lichess-evals');");
        return total;
    }

    private static string Number(int? value) => value?.ToString(CultureInfo.InvariantCulture) ?? "NULL";
}
