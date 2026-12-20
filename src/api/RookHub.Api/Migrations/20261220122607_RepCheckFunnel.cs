using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class RepCheckFunnel : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // RepCheck-Nutzungstrichter + Abschiedsseite (1.180.x). Idempotent (MariaDB-DDL ist nicht transaktional): ein
            // abgebrochener Start darf den nächsten nicht sperren; die Vorbelegung nutzt INSERT IGNORE.
            migrationBuilder.Sql(@"CREATE TABLE IF NOT EXISTS `ExtensionMilestones` (
    `UserId` int NOT NULL,
    `Browser` varchar(20) CHARACTER SET utf8mb4 NULL,
    `ConnectedAt` datetime(6) NULL,
    `MarkedAt` datetime(6) NULL,
    `AnalyzeAttemptAt` datetime(6) NULL,
    `AnalyzeAt` datetime(6) NULL,
    `CourseImportAt` datetime(6) NULL,
    `SavedGameAt` datetime(6) NULL,
    `TrainingAt` datetime(6) NULL,
    CONSTRAINT `PK_ExtensionMilestones` PRIMARY KEY (`UserId`),
    CONSTRAINT `FK_ExtensionMilestones_AppUsers_UserId` FOREIGN KEY (`UserId`) REFERENCES `AppUsers` (`Id`) ON DELETE CASCADE
) CHARACTER SET=utf8mb4;");
            migrationBuilder.Sql(@"CREATE TABLE IF NOT EXISTS `ExtensionActivityDays` (
    `UserId` int NOT NULL,
    `Day` date NOT NULL,
    CONSTRAINT `PK_ExtensionActivityDays` PRIMARY KEY (`UserId`, `Day`),
    CONSTRAINT `FK_ExtensionActivityDays_AppUsers_UserId` FOREIGN KEY (`UserId`) REFERENCES `AppUsers` (`Id`) ON DELETE CASCADE
) CHARACTER SET=utf8mb4;");
            migrationBuilder.Sql(@"CREATE TABLE IF NOT EXISTS `ExtensionInstalls` (
    `Id` int NOT NULL AUTO_INCREMENT,
    `InstallId` varchar(36) CHARACTER SET utf8mb4 NOT NULL,
    `UserId` int NULL,
    `Browser` varchar(20) CHARACTER SET utf8mb4 NULL,
    `Version` varchar(20) CHARACTER SET utf8mb4 NULL,
    `FirstSeenAt` datetime(6) NOT NULL,
    `LastSeenAt` datetime(6) NOT NULL,
    `UninstalledAt` datetime(6) NULL,
    CONSTRAINT `PK_ExtensionInstalls` PRIMARY KEY (`Id`),
    CONSTRAINT `FK_ExtensionInstalls_AppUsers_UserId` FOREIGN KEY (`UserId`) REFERENCES `AppUsers` (`Id`) ON DELETE SET NULL
) CHARACTER SET=utf8mb4;");
            migrationBuilder.Sql(@"CREATE TABLE IF NOT EXISTS `ExtensionUninstallFeedbacks` (
    `Id` int NOT NULL AUTO_INCREMENT,
    `InstallId` varchar(36) CHARACTER SET utf8mb4 NULL,
    `Reason` varchar(20) CHARACTER SET utf8mb4 NULL,
    `Text` varchar(500) CHARACTER SET utf8mb4 NULL,
    `Version` varchar(20) CHARACTER SET utf8mb4 NULL,
    `Browser` varchar(20) CHARACTER SET utf8mb4 NULL,
    `Lang` varchar(8) CHARACTER SET utf8mb4 NULL,
    `CreatedAt` datetime(6) NOT NULL,
    `UpdatedAt` datetime(6) NOT NULL,
    CONSTRAINT `PK_ExtensionUninstallFeedbacks` PRIMARY KEY (`Id`)
) CHARACTER SET=utf8mb4;");
            migrationBuilder.Sql("CREATE INDEX IF NOT EXISTS `IX_ExtensionActivityDays_Day` ON `ExtensionActivityDays` (`Day`);");
            migrationBuilder.Sql("CREATE UNIQUE INDEX IF NOT EXISTS `IX_ExtensionInstalls_InstallId` ON `ExtensionInstalls` (`InstallId`);");
            migrationBuilder.Sql("CREATE INDEX IF NOT EXISTS `IX_ExtensionInstalls_UserId` ON `ExtensionInstalls` (`UserId`);");
            migrationBuilder.Sql("CREATE INDEX IF NOT EXISTS `IX_ExtensionMilestones_ConnectedAt` ON `ExtensionMilestones` (`ConnectedAt`);");
            migrationBuilder.Sql("CREATE INDEX IF NOT EXISTS `IX_ExtensionUninstallFeedbacks_CreatedAt` ON `ExtensionUninstallFeedbacks` (`CreatedAt`);");
            migrationBuilder.Sql("CREATE INDEX IF NOT EXISTS `IX_ExtensionUninstallFeedbacks_InstallId` ON `ExtensionUninstallFeedbacks` (`InstallId`);");

            // Vorbelegung aus dem Bestand: Verbindung = ältester noch vorhandener RepCheck-Token (widerrufene sind gelöscht),
            // Browser aus dessen Namen; Gäste ohne Token: Anlagezeitpunkt des Gastprofils. Aktivitätstag = letzte Token-Nutzung.
            migrationBuilder.Sql(@"INSERT IGNORE INTO `ExtensionMilestones` (`UserId`, `ConnectedAt`, `Browser`)
SELECT t.`UserId`, MIN(t.`CreatedAt`),
       CASE WHEN SUBSTRING_INDEX(GROUP_CONCAT(t.`Name` ORDER BY t.`CreatedAt` SEPARATOR '|'), '|', 1) LIKE '%Firefox%' THEN 'firefox'
            WHEN SUBSTRING_INDEX(GROUP_CONCAT(t.`Name` ORDER BY t.`CreatedAt` SEPARATOR '|'), '|', 1) LIKE '%Edge%' THEN 'edge'
            WHEN SUBSTRING_INDEX(GROUP_CONCAT(t.`Name` ORDER BY t.`CreatedAt` SEPARATOR '|'), '|', 1) LIKE '%Chrom%' THEN 'chrome'
            WHEN SUBSTRING_INDEX(GROUP_CONCAT(t.`Name` ORDER BY t.`CreatedAt` SEPARATOR '|'), '|', 1) LIKE '%(%)%' THEN 'other'
            ELSE NULL END
FROM `UserApiTokens` t
WHERE t.`Scope` = 'extension' AND t.`Name` LIKE 'RepCheck%'
GROUP BY t.`UserId`;");
            migrationBuilder.Sql(@"INSERT IGNORE INTO `ExtensionMilestones` (`UserId`, `ConnectedAt`)
SELECT u.`Id`, u.`CreatedAt` FROM `AppUsers` u WHERE u.`IsGuest` = 1;");
            migrationBuilder.Sql(@"INSERT IGNORE INTO `ExtensionActivityDays` (`UserId`, `Day`)
SELECT DISTINCT t.`UserId`, DATE(t.`LastUsedAt`)
FROM `UserApiTokens` t
WHERE t.`Scope` = 'extension' AND t.`Name` LIKE 'RepCheck%' AND t.`LastUsedAt` IS NOT NULL;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("DROP TABLE IF EXISTS `ExtensionActivityDays`;");
            migrationBuilder.Sql("DROP TABLE IF EXISTS `ExtensionInstalls`;");
            migrationBuilder.Sql("DROP TABLE IF EXISTS `ExtensionMilestones`;");
            migrationBuilder.Sql("DROP TABLE IF EXISTS `ExtensionUninstallFeedbacks`;");
        }
    }
}
