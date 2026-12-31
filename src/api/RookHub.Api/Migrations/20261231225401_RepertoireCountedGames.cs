using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class RepertoireCountedGames : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Wiederholbar: bricht eine Migration mittendrin ab, läuft sie beim nächsten Start noch einmal.
            migrationBuilder.Sql("""
                CREATE TABLE IF NOT EXISTS `RepertoireCountedGames` (
                    `Id` int NOT NULL AUTO_INCREMENT,
                    `UserId` int NOT NULL,
                    `GameKey` varchar(160) CHARACTER SET utf8mb4 NOT NULL,
                    `SavedGameId` int NULL,
                    `Url` varchar(300) CHARACTER SET utf8mb4 NULL,
                    `White` varchar(200) CHARACTER SET utf8mb4 NULL,
                    `Black` varchar(200) CHARACTER SET utf8mb4 NULL,
                    `Result` varchar(20) CHARACTER SET utf8mb4 NULL,
                    `Source` varchar(30) CHARACTER SET utf8mb4 NOT NULL,
                    `Color` varchar(1) CHARACTER SET utf8mb4 NOT NULL,
                    `PlayedAt` datetime(6) NOT NULL,
                    `CountedAt` datetime(6) NOT NULL,
                    `Counted` tinyint(1) NOT NULL,
                    `Right` int NOT NULL,
                    `Wrong` int NOT NULL,
                    `ChangesJson` longtext CHARACTER SET utf8mb4 NULL,
                    CONSTRAINT `PK_RepertoireCountedGames` PRIMARY KEY (`Id`),
                    UNIQUE INDEX `IX_RepertoireCountedGames_UserId_GameKey` (`UserId`, `GameKey`),
                    INDEX `IX_RepertoireCountedGames_UserId_PlayedAt` (`UserId`, `PlayedAt`),
                    CONSTRAINT `FK_RepertoireCountedGames_AppUsers_UserId` FOREIGN KEY (`UserId`) REFERENCES `AppUsers` (`Id`) ON DELETE CASCADE
                ) CHARACTER SET=utf8mb4;
                """);
            migrationBuilder.Sql("""
                CREATE TABLE IF NOT EXISTS `RepertoireGameCountSettings` (
                    `UserId` int NOT NULL,
                    `Enabled` tinyint(1) NOT NULL,
                    `Since` datetime(6) NOT NULL,
                    `Speeds` varchar(100) CHARACTER SET utf8mb4 NOT NULL,
                    `Online` tinyint(1) NOT NULL,
                    `ExcludedJson` longtext CHARACTER SET utf8mb4 NULL,
                    `LastRunAt` datetime(6) NULL,
                    `LastOnlineAt` datetime(6) NULL,
                    CONSTRAINT `PK_RepertoireGameCountSettings` PRIMARY KEY (`UserId`),
                    CONSTRAINT `FK_RepertoireGameCountSettings_AppUsers_UserId` FOREIGN KEY (`UserId`) REFERENCES `AppUsers` (`Id`) ON DELETE CASCADE
                ) CHARACTER SET=utf8mb4;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "RepertoireCountedGames");

            migrationBuilder.DropTable(
                name: "RepertoireGameCountSettings");
        }
    }
}
