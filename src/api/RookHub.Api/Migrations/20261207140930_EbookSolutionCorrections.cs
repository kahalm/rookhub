using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class EbookSolutionCorrections : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Idempotent (MariaDB-DDL ist nicht transaktional, siehe RepertoireFileHasChessableOid):
            // ein abgebrochener Start darf den nächsten nicht sperren.
            migrationBuilder.Sql("ALTER TABLE `EbookDiagrams` ADD COLUMN IF NOT EXISTS `SolutionFixed` tinyint(1) NOT NULL DEFAULT FALSE;");
            migrationBuilder.Sql(@"CREATE TABLE IF NOT EXISTS `EbookSolutionCorrections` (
    `Id` int NOT NULL AUTO_INCREMENT,
    `EbookId` int NOT NULL,
    `DiagramId` int NOT NULL,
    `UserId` int NOT NULL,
    `Fen` varchar(100) CHARACTER SET utf8mb4 NOT NULL,
    `OldUci` varchar(1200) CHARACTER SET utf8mb4 NULL,
    `OldSan` varchar(1500) CHARACTER SET utf8mb4 NULL,
    `OldText` varchar(3000) CHARACTER SET utf8mb4 NULL,
    `OldPage` int NULL,
    `OldSource` varchar(10) CHARACTER SET utf8mb4 NULL,
    `OldCheck` int NOT NULL,
    `NewUci` varchar(1200) CHARACTER SET utf8mb4 NOT NULL,
    `Reason` varchar(40) CHARACTER SET utf8mb4 NULL,
    `CreatedAt` datetime(6) NOT NULL,
    CONSTRAINT `PK_EbookSolutionCorrections` PRIMARY KEY (`Id`),
    INDEX `IX_EbookSolutionCorrections_EbookId_CreatedAt` (`EbookId`, `CreatedAt`),
    CONSTRAINT `FK_EbookSolutionCorrections_Ebooks_EbookId` FOREIGN KEY (`EbookId`) REFERENCES `Ebooks` (`Id`) ON DELETE CASCADE
) CHARACTER SET=utf8mb4;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("DROP TABLE IF EXISTS `EbookSolutionCorrections`;");
            migrationBuilder.Sql("ALTER TABLE `EbookDiagrams` DROP COLUMN IF EXISTS `SolutionFixed`;");
        }
    }
}
