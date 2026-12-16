using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class OnlineGameTimes : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Spielzeit online je Tag, Plattform und Kategorie. Idempotent (MariaDB-DDL ist nicht transaktional).
            // Vorgabe AN, auch für bestehende Profile.
            migrationBuilder.Sql("ALTER TABLE `UserProfiles` ADD COLUMN IF NOT EXISTS `CountOnlineGames` tinyint(1) NOT NULL DEFAULT TRUE;");
            migrationBuilder.Sql(@"ALTER TABLE `PlayTimeSyncs`
    ADD COLUMN IF NOT EXISTS `TimeAccount` varchar(50) CHARACTER SET utf8mb4 NULL,
    ADD COLUMN IF NOT EXISTS `TimeFrom` date NULL,
    ADD COLUMN IF NOT EXISTS `TimeNext` date NULL,
    ADD COLUMN IF NOT EXISTS `TimeBackfilledAt` datetime(6) NULL,
    ADD COLUMN IF NOT EXISTS `TimeCheckedAt` datetime(6) NULL,
    ADD COLUMN IF NOT EXISTS `TimeError` varchar(500) CHARACTER SET utf8mb4 NULL;");
            migrationBuilder.Sql(@"CREATE TABLE IF NOT EXISTS `OnlineGameTimes` (
    `Id` int NOT NULL AUTO_INCREMENT,
    `UserId` int NOT NULL,
    `Platform` varchar(16) CHARACTER SET utf8mb4 NOT NULL,
    `Batch` date NOT NULL,
    `Day` date NOT NULL,
    `Speed` int NOT NULL,
    `Seconds` int NOT NULL,
    `Games` int NOT NULL,
    CONSTRAINT `PK_OnlineGameTimes` PRIMARY KEY (`Id`),
    CONSTRAINT `FK_OnlineGameTimes_AppUsers_UserId` FOREIGN KEY (`UserId`) REFERENCES `AppUsers` (`Id`) ON DELETE CASCADE
) CHARACTER SET=utf8mb4;");
            migrationBuilder.Sql("CREATE INDEX IF NOT EXISTS `IX_OnlineGameTimes_UserId_Day` ON `OnlineGameTimes` (`UserId`, `Day`);");
            migrationBuilder.Sql("CREATE UNIQUE INDEX IF NOT EXISTS `IX_OnlineGameTimes_UserId_Platform_Batch_Day_Speed` ON `OnlineGameTimes` (`UserId`, `Platform`, `Batch`, `Day`, `Speed`);");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "OnlineGameTimes");

            migrationBuilder.DropColumn(
                name: "CountOnlineGames",
                table: "UserProfiles");

            migrationBuilder.DropColumn(
                name: "TimeAccount",
                table: "PlayTimeSyncs");

            migrationBuilder.DropColumn(
                name: "TimeBackfilledAt",
                table: "PlayTimeSyncs");

            migrationBuilder.DropColumn(
                name: "TimeCheckedAt",
                table: "PlayTimeSyncs");

            migrationBuilder.DropColumn(
                name: "TimeError",
                table: "PlayTimeSyncs");

            migrationBuilder.DropColumn(
                name: "TimeFrom",
                table: "PlayTimeSyncs");

            migrationBuilder.DropColumn(
                name: "TimeNext",
                table: "PlayTimeSyncs");
        }
    }
}
