using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class LibraryGamePositionIndex : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Stellungsindex des Rohbestands (1.136.0, Stellungsfilter der Punktepartie per FEN). Nur leere Tabelle + eine
            // Spalte mit Vorgabe 0 (in MariaDB 11 ohne Tabellenumbau) — gefüllt wird im Hintergrund
            // (LibraryPositionIndexWorker), der Start wartet nicht. Idempotent (MariaDB-DDL ist nicht transaktional, siehe
            // RepertoireFileHasChessableOid): ein abgebrochener Start darf den nächsten nicht sperren.
            migrationBuilder.Sql(
                "ALTER TABLE `LibraryGames` ADD COLUMN IF NOT EXISTS `PositionsVersion` int NOT NULL DEFAULT 0;");
            migrationBuilder.Sql(@"CREATE TABLE IF NOT EXISTS `LibraryGamePositions` (
    `KeyHash` bigint NOT NULL,
    `LibraryGameId` int NOT NULL,
    `Ply` smallint NOT NULL,
    `NextSan` varchar(10) CHARACTER SET ascii NULL,
    CONSTRAINT `PK_LibraryGamePositions` PRIMARY KEY (`KeyHash`, `LibraryGameId`, `Ply`)
) CHARACTER SET=utf8mb4;");
            migrationBuilder.Sql(
                "CREATE INDEX IF NOT EXISTS `IX_LibraryGames_PositionsVersion` ON `LibraryGames` (`PositionsVersion`);");
            migrationBuilder.Sql(
                "CREATE INDEX IF NOT EXISTS `IX_LibraryGamePositions_LibraryGameId` ON `LibraryGamePositions` (`LibraryGameId`);");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "LibraryGamePositions");

            migrationBuilder.DropIndex(
                name: "IX_LibraryGames_PositionsVersion",
                table: "LibraryGames");

            migrationBuilder.DropColumn(
                name: "PositionsVersion",
                table: "LibraryGames");
        }
    }
}
