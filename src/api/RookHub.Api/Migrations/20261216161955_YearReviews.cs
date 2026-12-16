using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class YearReviews : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Jahresrückblick je Konto und Jahr. Idempotent (MariaDB-DDL ist nicht transaktional): ein abgebrochener Start
            // darf den nächsten nicht sperren.
            migrationBuilder.Sql(@"CREATE TABLE IF NOT EXISTS `YearReviews` (
    `Id` int NOT NULL AUTO_INCREMENT,
    `UserId` int NOT NULL,
    `Year` int NOT NULL,
    `TimeZone` varchar(64) CHARACTER SET utf8mb4 NULL,
    `ShareToken` varchar(32) CHARACTER SET utf8mb4 NULL,
    `HideOpponent` tinyint(1) NOT NULL,
    `ExtraOfflineMinutes` int NULL,
    `ChessableMinutes` int NULL,
    `ChessableMoves` int NULL,
    `ChessableStreakFrom` date NULL,
    `ChessableStreakTo` date NULL,
    `BestWinGameId` int NULL,
    `BestWinTitle` varchar(5) CHARACTER SET utf8mb4 NULL,
    `ExternalJson` longtext CHARACTER SET utf8mb4 NULL,
    `ExternalFetchedAt` datetime(6) NULL,
    `ExternalRequestedAt` datetime(6) NULL,
    `CreatedAt` datetime(6) NOT NULL,
    `UpdatedAt` datetime(6) NOT NULL,
    CONSTRAINT `PK_YearReviews` PRIMARY KEY (`Id`),
    CONSTRAINT `FK_YearReviews_AppUsers_UserId` FOREIGN KEY (`UserId`) REFERENCES `AppUsers` (`Id`) ON DELETE CASCADE
) CHARACTER SET=utf8mb4;");
            migrationBuilder.Sql("CREATE INDEX IF NOT EXISTS `IX_YearReviews_ExternalRequestedAt` ON `YearReviews` (`ExternalRequestedAt`);");
            migrationBuilder.Sql("CREATE UNIQUE INDEX IF NOT EXISTS `IX_YearReviews_ShareToken` ON `YearReviews` (`ShareToken`);");
            migrationBuilder.Sql("CREATE UNIQUE INDEX IF NOT EXISTS `IX_YearReviews_UserId_Year` ON `YearReviews` (`UserId`, `Year`);");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "YearReviews");
        }
    }
}
