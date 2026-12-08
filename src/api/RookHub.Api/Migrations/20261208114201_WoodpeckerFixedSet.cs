using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class WoodpeckerFixedSet : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // „Fester Satz“ + Aufgabensammlungen. Bestand bleibt (FixedSetSize NULL = „4 Wochen sammeln“). Idempotent
            // (MariaDB-DDL ist nicht transaktional): ein abgebrochener Start darf den nächsten nicht sperren.
            migrationBuilder.Sql("ALTER TABLE `WoodpeckerPlans` ADD COLUMN IF NOT EXISTS `CollectionId` int NULL;");
            migrationBuilder.Sql("ALTER TABLE `WoodpeckerPlans` ADD COLUMN IF NOT EXISTS `FixedSetSize` int NULL;");
            migrationBuilder.Sql("ALTER TABLE `WoodpeckerCycles` ADD COLUMN IF NOT EXISTS `PausedSeconds` int NOT NULL DEFAULT 0;");
            migrationBuilder.Sql(@"CREATE TABLE IF NOT EXISTS `WoodpeckerCollections` (
    `Id` int NOT NULL AUTO_INCREMENT,
    `UserId` int NOT NULL,
    `Name` varchar(200) CHARACTER SET utf8mb4 NOT NULL,
    `CreatedAt` datetime(6) NOT NULL,
    CONSTRAINT `PK_WoodpeckerCollections` PRIMARY KEY (`Id`),
    INDEX `IX_WoodpeckerCollections_UserId` (`UserId`),
    CONSTRAINT `FK_WoodpeckerCollections_AppUsers_UserId` FOREIGN KEY (`UserId`) REFERENCES `AppUsers` (`Id`) ON DELETE CASCADE
) CHARACTER SET=utf8mb4;");
            migrationBuilder.Sql(@"CREATE TABLE IF NOT EXISTS `WoodpeckerCollectionItems` (
    `Id` int NOT NULL AUTO_INCREMENT,
    `CollectionId` int NOT NULL,
    `BookId` int NOT NULL,
    `BookPuzzleId` int NOT NULL,
    `Position` int NOT NULL,
    CONSTRAINT `PK_WoodpeckerCollectionItems` PRIMARY KEY (`Id`),
    INDEX `IX_WoodpeckerCollectionItems_BookId` (`BookId`),
    INDEX `IX_WoodpeckerCollectionItems_BookPuzzleId` (`BookPuzzleId`),
    UNIQUE INDEX `IX_WoodpeckerCollectionItems_CollectionId_BookPuzzleId` (`CollectionId`, `BookPuzzleId`),
    CONSTRAINT `FK_WoodpeckerCollectionItems_BookPuzzles_BookPuzzleId` FOREIGN KEY (`BookPuzzleId`) REFERENCES `BookPuzzles` (`Id`) ON DELETE RESTRICT,
    CONSTRAINT `FK_WoodpeckerCollectionItems_Books_BookId` FOREIGN KEY (`BookId`) REFERENCES `Books` (`Id`) ON DELETE CASCADE,
    CONSTRAINT `FK_WoodpeckerCollectionItems_WoodpeckerCollections_CollectionId` FOREIGN KEY (`CollectionId`) REFERENCES `WoodpeckerCollections` (`Id`) ON DELETE CASCADE
) CHARACTER SET=utf8mb4;");
            migrationBuilder.Sql("CREATE INDEX IF NOT EXISTS `IX_WoodpeckerPlans_CollectionId` ON `WoodpeckerPlans` (`CollectionId`);");
            migrationBuilder.Sql("ALTER TABLE `WoodpeckerPlans` DROP FOREIGN KEY IF EXISTS `FK_WoodpeckerPlans_WoodpeckerCollections_CollectionId`;");
            migrationBuilder.Sql(@"ALTER TABLE `WoodpeckerPlans` ADD CONSTRAINT `FK_WoodpeckerPlans_WoodpeckerCollections_CollectionId`
    FOREIGN KEY (`CollectionId`) REFERENCES `WoodpeckerCollections` (`Id`) ON DELETE SET NULL;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("ALTER TABLE `WoodpeckerPlans` DROP FOREIGN KEY IF EXISTS `FK_WoodpeckerPlans_WoodpeckerCollections_CollectionId`;");
            migrationBuilder.Sql("DROP TABLE IF EXISTS `WoodpeckerCollectionItems`;");
            migrationBuilder.Sql("DROP TABLE IF EXISTS `WoodpeckerCollections`;");
            migrationBuilder.Sql("DROP INDEX IF EXISTS `IX_WoodpeckerPlans_CollectionId` ON `WoodpeckerPlans`;");
            migrationBuilder.Sql("ALTER TABLE `WoodpeckerPlans` DROP COLUMN IF EXISTS `CollectionId`;");
            migrationBuilder.Sql("ALTER TABLE `WoodpeckerPlans` DROP COLUMN IF EXISTS `FixedSetSize`;");
            migrationBuilder.Sql("ALTER TABLE `WoodpeckerCycles` DROP COLUMN IF EXISTS `PausedSeconds`;");
        }
    }
}
