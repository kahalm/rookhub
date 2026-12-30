using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class RepertoirePlanRules : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Idempotent (MariaDB-DDL ist nicht transaktional): ein abgebrochener Start darf den nächsten nicht sperren.
            migrationBuilder.Sql(@"CREATE TABLE IF NOT EXISTS `RepertoirePlanRules` (
    `Id` int NOT NULL AUTO_INCREMENT,
    `UserId` int NOT NULL,
    `RepertoireId` int NOT NULL,
    `Chapter` varchar(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    `RuleKey` varchar(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    `Dismissed` tinyint(1) NOT NULL,
    `Text` varchar(300) CHARACTER SET utf8mb4 NULL,
    `Note` varchar(2000) CHARACTER SET utf8mb4 NULL,
    `Positions` varchar(1000) CHARACTER SET utf8mb4 NULL,
    `CreatedAt` datetime(6) NOT NULL,
    `UpdatedAt` datetime(6) NOT NULL,
    CONSTRAINT `PK_RepertoirePlanRules` PRIMARY KEY (`Id`),
    KEY `IX_RepertoirePlanRules_RepertoireId` (`RepertoireId`),
    UNIQUE KEY `IX_RepertoirePlanRules_UserId_RepertoireId_Chapter_RuleKey` (`UserId`, `RepertoireId`, `Chapter`, `RuleKey`),
    CONSTRAINT `FK_RepertoirePlanRules_AppUsers_UserId` FOREIGN KEY (`UserId`) REFERENCES `AppUsers` (`Id`) ON DELETE CASCADE,
    CONSTRAINT `FK_RepertoirePlanRules_Repertoires_RepertoireId` FOREIGN KEY (`RepertoireId`) REFERENCES `Repertoires` (`Id`) ON DELETE CASCADE
) CHARACTER SET=utf8mb4;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("DROP TABLE IF EXISTS `RepertoirePlanRules`;");
        }
    }
}
