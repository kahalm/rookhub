using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class WoodpeckerRecaps : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Idempotent (MariaDB-DDL ist nicht transaktional): ein abgebrochener Start darf den nächsten nicht sperren.
            migrationBuilder.Sql(@"CREATE TABLE IF NOT EXISTS `WoodpeckerRecaps` (
    `Id` int NOT NULL AUTO_INCREMENT,
    `PlanId` int NOT NULL,
    `Number` int NOT NULL,
    `StartedAt` datetime(6) NOT NULL,
    `FinishedAt` datetime(6) NULL,
    CONSTRAINT `PK_WoodpeckerRecaps` PRIMARY KEY (`Id`),
    UNIQUE INDEX `IX_WoodpeckerRecaps_PlanId_Number` (`PlanId`, `Number`),
    CONSTRAINT `FK_WoodpeckerRecaps_WoodpeckerPlans_PlanId` FOREIGN KEY (`PlanId`) REFERENCES `WoodpeckerPlans` (`Id`) ON DELETE CASCADE
) CHARACTER SET=utf8mb4;");
            migrationBuilder.Sql(@"CREATE TABLE IF NOT EXISTS `WoodpeckerRecapAttempts` (
    `Id` int NOT NULL AUTO_INCREMENT,
    `RecapId` int NOT NULL,
    `BookId` int NOT NULL,
    `BookPuzzleId` int NOT NULL,
    `Solved` tinyint(1) NOT NULL,
    `TimeSeconds` int NOT NULL,
    `HintsUsed` int NOT NULL,
    `AttemptedAt` datetime(6) NOT NULL,
    CONSTRAINT `PK_WoodpeckerRecapAttempts` PRIMARY KEY (`Id`),
    INDEX `IX_WoodpeckerRecapAttempts_BookId` (`BookId`),
    INDEX `IX_WoodpeckerRecapAttempts_BookPuzzleId` (`BookPuzzleId`),
    UNIQUE INDEX `IX_WoodpeckerRecapAttempts_RecapId_BookPuzzleId` (`RecapId`, `BookPuzzleId`),
    CONSTRAINT `FK_WoodpeckerRecapAttempts_BookPuzzles_BookPuzzleId` FOREIGN KEY (`BookPuzzleId`) REFERENCES `BookPuzzles` (`Id`) ON DELETE RESTRICT,
    CONSTRAINT `FK_WoodpeckerRecapAttempts_Books_BookId` FOREIGN KEY (`BookId`) REFERENCES `Books` (`Id`) ON DELETE CASCADE,
    CONSTRAINT `FK_WoodpeckerRecapAttempts_WoodpeckerRecaps_RecapId` FOREIGN KEY (`RecapId`) REFERENCES `WoodpeckerRecaps` (`Id`) ON DELETE CASCADE
) CHARACTER SET=utf8mb4;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "WoodpeckerRecapAttempts");

            migrationBuilder.DropTable(
                name: "WoodpeckerRecaps");
        }
    }
}
