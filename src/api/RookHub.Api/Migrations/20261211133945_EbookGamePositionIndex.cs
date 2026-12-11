using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class EbookGamePositionIndex : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Stellungsindex der Buchpartien (1.142.0, „In welchen Büchern?" über Buchpartien). Nur leere Tabelle + eine Spalte
            // mit Vorgabe 0 (MariaDB 11 ohne Tabellenumbau) — gefüllt im Hintergrund (EbookGamePositionIndexWorker), der Start
            // wartet nicht. Idempotent (MariaDB-DDL ist nicht transaktional): ein abgebrochener Start darf den nächsten nicht sperren.
            migrationBuilder.Sql(
                "ALTER TABLE `EbookGames` ADD COLUMN IF NOT EXISTS `PositionsVersion` int NOT NULL DEFAULT 0;");
            migrationBuilder.Sql(@"CREATE TABLE IF NOT EXISTS `EbookGamePositions` (
    `KeyHash` bigint NOT NULL,
    `EbookGameId` int NOT NULL,
    `Ply` smallint NOT NULL,
    `EbookId` int NOT NULL,
    CONSTRAINT `PK_EbookGamePositions` PRIMARY KEY (`KeyHash`, `EbookGameId`, `Ply`)
) CHARACTER SET=utf8mb4;");
            migrationBuilder.Sql(
                "CREATE INDEX IF NOT EXISTS `IX_EbookGames_PositionsVersion` ON `EbookGames` (`PositionsVersion`);");
            migrationBuilder.Sql(
                "CREATE INDEX IF NOT EXISTS `IX_EbookGamePositions_EbookGameId` ON `EbookGamePositions` (`EbookGameId`);");
            migrationBuilder.Sql(
                "CREATE INDEX IF NOT EXISTS `IX_EbookGamePositions_EbookId` ON `EbookGamePositions` (`EbookId`);");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "EbookGamePositions");

            migrationBuilder.DropIndex(
                name: "IX_EbookGames_PositionsVersion",
                table: "EbookGames");

            migrationBuilder.DropColumn(
                name: "PositionsVersion",
                table: "EbookGames");
        }
    }
}
