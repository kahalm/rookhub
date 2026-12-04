using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class EbookCourseSource : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // „Als Kurs anlegen“ erneut (1.100.0): Kurs merkt sich sein E-Book + den Hash des PGN (EbookCourseBuilder).
            // Idempotent (MariaDB IF NOT EXISTS): ein abgebrochener Start darf den nächsten nicht sperren.
            migrationBuilder.Sql(
                "ALTER TABLE `Books` ADD COLUMN IF NOT EXISTS `SourceContentHash` varchar(64) CHARACTER SET utf8mb4 NULL, " +
                "ADD COLUMN IF NOT EXISTS `SourceEbookId` int NULL;");
            migrationBuilder.Sql(
                "CREATE INDEX IF NOT EXISTS `IX_Books_OwnerUserId_SourceEbookId` ON `Books` (`OwnerUserId`, `SourceEbookId`);");

            // Altbestand verknüpfen — nur, wo die Herkunft EINDEUTIG ist: persönlicher Kurs, dessen gespeichertes PGN genau die
            // Form von EbookCourseBuilder.BuildPgn hat ([Event "<Buchtitel>"], [White "S. n"/"Diagramm …"], [Round "0001"]),
            // und der Buchtitel gehört genau EINEM E-Book. Doppelte Titel bleiben unverknüpft (Prod 2026-12-04: 252 von 262).
            // Der Hash bleibt leer: der erste neue Lauf gleicht den Kurs ab und setzt ihn. Mehrfach ausführbar (nur NULL-Zeilen).
            migrationBuilder.Sql(@"
UPDATE `Books` b
JOIN (SELECT MIN(`Id`) AS EbookId, `Title` FROM `Ebooks` GROUP BY `Title` HAVING COUNT(*) = 1) e
  ON SUBSTRING_INDEX(b.`SourcePgn`, '\n', 1) = CONCAT('[Event ""', REPLACE(REPLACE(e.`Title`, '\\', '\\\\'), '""', '\\""'), '""]')
SET b.`SourceEbookId` = e.EbookId
WHERE b.`OwnerUserId` IS NOT NULL AND b.`SourceEbookId` IS NULL
  AND b.`SourcePgn` LIKE '[Event ""%'
  AND SUBSTRING_INDEX(SUBSTRING_INDEX(b.`SourcePgn`, '\n', 2), '\n', -1) REGEXP '^\\[White ""(S\\. [0-9]+|Diagramm .*)""\\]$'
  AND SUBSTRING_INDEX(SUBSTRING_INDEX(b.`SourcePgn`, '\n', 4), '\n', -1) = '[Round ""0001""]';");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("DROP INDEX IF EXISTS `IX_Books_OwnerUserId_SourceEbookId` ON `Books`;");
            migrationBuilder.Sql("ALTER TABLE `Books` DROP COLUMN IF EXISTS `SourceContentHash`, DROP COLUMN IF EXISTS `SourceEbookId`;");
        }
    }
}
