using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class PlayerBroadcastResults : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Lichess-Übertragungen im Turnierverlauf (1.068.0). Idempotent (MariaDB-DDL ist nicht transaktional, siehe
            // RepertoireFileHasChessableOid): ein abgebrochener Start darf den nächsten nicht sperren.
            migrationBuilder.Sql(@"CREATE TABLE IF NOT EXISTS `PlayerBroadcastResults` (
    `Id` int NOT NULL AUTO_INCREMENT,
    `FideId` varchar(20) CHARACTER SET utf8mb4 NOT NULL,
    `TourId` varchar(16) CHARACTER SET utf8mb4 NOT NULL,
    `TourName` varchar(300) CHARACTER SET utf8mb4 NOT NULL,
    `RoundId` varchar(16) CHARACTER SET utf8mb4 NULL,
    `RoundName` varchar(120) CHARACTER SET utf8mb4 NULL,
    `StartDate` datetime(6) NULL,
    `EndDate` datetime(6) NULL,
    `Points` decimal(5,2) NULL,
    `GamesPlayed` int NULL,
    `Rank` int NULL,
    `PlayerCount` int NULL,
    `Rating` int NULL,
    `ChessResultsIds` varchar(200) CHARACTER SET utf8mb4 NULL,
    `UpdatedAt` datetime(6) NOT NULL,
    CONSTRAINT `PK_PlayerBroadcastResults` PRIMARY KEY (`Id`)
) CHARACTER SET=utf8mb4;");
            migrationBuilder.Sql(
                "CREATE UNIQUE INDEX IF NOT EXISTS `IX_PlayerBroadcastResults_FideId_TourId` ON `PlayerBroadcastResults` (`FideId`, `TourId`);");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "PlayerBroadcastResults");
        }
    }
}
