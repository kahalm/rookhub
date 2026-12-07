using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class WoodpeckerSolvePoints : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // „Ab hier gelöst“ (1.114.0). Idempotent (MariaDB-DDL ist nicht transaktional, siehe
            // RepertoireFileHasChessableOid): ein abgebrochener Start darf den nächsten nicht sperren.
            migrationBuilder.Sql("ALTER TABLE `WoodpeckerAttempts` ADD COLUMN IF NOT EXISTS `FailedHintsUsed` int NULL;");
            migrationBuilder.Sql("ALTER TABLE `WoodpeckerAttempts` ADD COLUMN IF NOT EXISTS `FailedTimeSeconds` int NULL;");
            migrationBuilder.Sql(@"CREATE TABLE IF NOT EXISTS `WoodpeckerSolvePoints` (
    `Id` int NOT NULL AUTO_INCREMENT,
    `UserId` int NOT NULL,
    `BookId` int NOT NULL,
    `BookPuzzleId` int NOT NULL,
    `MoveCount` int NOT NULL,
    `LineKey` varchar(64) CHARACTER SET utf8mb4 NOT NULL,
    `UpdatedAt` datetime(6) NOT NULL,
    CONSTRAINT `PK_WoodpeckerSolvePoints` PRIMARY KEY (`Id`),
    INDEX `IX_WoodpeckerSolvePoints_BookId` (`BookId`),
    INDEX `IX_WoodpeckerSolvePoints_BookPuzzleId` (`BookPuzzleId`),
    UNIQUE INDEX `IX_WoodpeckerSolvePoints_UserId_BookPuzzleId` (`UserId`, `BookPuzzleId`),
    CONSTRAINT `FK_WoodpeckerSolvePoints_AppUsers_UserId` FOREIGN KEY (`UserId`) REFERENCES `AppUsers` (`Id`) ON DELETE CASCADE,
    CONSTRAINT `FK_WoodpeckerSolvePoints_BookPuzzles_BookPuzzleId` FOREIGN KEY (`BookPuzzleId`) REFERENCES `BookPuzzles` (`Id`) ON DELETE RESTRICT,
    CONSTRAINT `FK_WoodpeckerSolvePoints_Books_BookId` FOREIGN KEY (`BookId`) REFERENCES `Books` (`Id`) ON DELETE CASCADE
) CHARACTER SET=utf8mb4;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("DROP TABLE IF EXISTS `WoodpeckerSolvePoints`;");
            migrationBuilder.Sql("ALTER TABLE `WoodpeckerAttempts` DROP COLUMN IF EXISTS `FailedHintsUsed`;");
            migrationBuilder.Sql("ALTER TABLE `WoodpeckerAttempts` DROP COLUMN IF EXISTS `FailedTimeSeconds`;");
        }
    }
}
