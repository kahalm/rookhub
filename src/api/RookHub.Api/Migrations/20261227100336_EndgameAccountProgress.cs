using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class EndgameAccountProgress : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Endspieltrainer im Konto (1.221.0): Zähler je Gerät, Einstellungen je Konto, übernommene Änderungen je Gerät. Idempotent (MariaDB-DDL ist nicht
            // transaktional): ein abgebrochener Start darf den nächsten nicht sperren.
            migrationBuilder.Sql(@"CREATE TABLE IF NOT EXISTS `EndgameProgresses` (
    `Id` int NOT NULL AUTO_INCREMENT,
    `UserId` int NOT NULL,
    `DeviceId` varchar(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    `Key` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    `Solved` int NOT NULL,
    `Best` int NULL,
    `UpdatedAt` datetime(6) NOT NULL,
    CONSTRAINT `PK_EndgameProgresses` PRIMARY KEY (`Id`),
    UNIQUE KEY `IX_EndgameProgresses_UserId_DeviceId_Key` (`UserId`, `DeviceId`, `Key`),
    CONSTRAINT `FK_EndgameProgresses_AppUsers_UserId` FOREIGN KEY (`UserId`) REFERENCES `AppUsers` (`Id`) ON DELETE CASCADE
) CHARACTER SET=utf8mb4;");

            migrationBuilder.Sql(@"CREATE TABLE IF NOT EXISTS `EndgameDevices` (
    `Id` int NOT NULL AUTO_INCREMENT,
    `UserId` int NOT NULL,
    `DeviceId` varchar(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    `Seq` int NOT NULL,
    `UpdatedAt` datetime(6) NOT NULL,
    CONSTRAINT `PK_EndgameDevices` PRIMARY KEY (`Id`),
    UNIQUE KEY `IX_EndgameDevices_UserId_DeviceId` (`UserId`, `DeviceId`),
    CONSTRAINT `FK_EndgameDevices_AppUsers_UserId` FOREIGN KEY (`UserId`) REFERENCES `AppUsers` (`Id`) ON DELETE CASCADE
) CHARACTER SET=utf8mb4;");

            migrationBuilder.Sql(@"CREATE TABLE IF NOT EXISTS `EndgameSettings` (
    `Id` int NOT NULL AUTO_INCREMENT,
    `UserId` int NOT NULL,
    `Key` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    `Value` varchar(64) CHARACTER SET utf8mb4 NOT NULL,
    `UpdatedAt` datetime(6) NOT NULL,
    CONSTRAINT `PK_EndgameSettings` PRIMARY KEY (`Id`),
    UNIQUE KEY `IX_EndgameSettings_UserId_Key` (`UserId`, `Key`),
    CONSTRAINT `FK_EndgameSettings_AppUsers_UserId` FOREIGN KEY (`UserId`) REFERENCES `AppUsers` (`Id`) ON DELETE CASCADE
) CHARACTER SET=utf8mb4;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("DROP TABLE IF EXISTS `EndgameProgresses`;");
            migrationBuilder.Sql("DROP TABLE IF EXISTS `EndgameDevices`;");
            migrationBuilder.Sql("DROP TABLE IF EXISTS `EndgameSettings`;");
        }
    }
}
