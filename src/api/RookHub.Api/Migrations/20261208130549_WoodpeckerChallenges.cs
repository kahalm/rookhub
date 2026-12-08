using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class WoodpeckerChallenges : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Idempotent (MariaDB-DDL ist nicht transaktional): ein abgebrochener Start darf den nächsten nicht sperren.
            migrationBuilder.Sql("ALTER TABLE `WoodpeckerPlans` ADD COLUMN IF NOT EXISTS `IsShared` tinyint(1) NOT NULL DEFAULT FALSE;");
            migrationBuilder.Sql("ALTER TABLE `WoodpeckerCollections` ADD COLUMN IF NOT EXISTS `IsShared` tinyint(1) NOT NULL DEFAULT FALSE;");
            migrationBuilder.Sql(@"CREATE TABLE IF NOT EXISTS `WoodpeckerChallenges` (
    `Id` int NOT NULL AUTO_INCREMENT,
    `OwnerUserId` int NOT NULL,
    `Title` varchar(100) CHARACTER SET utf8mb4 NOT NULL,
    `CreatedAt` datetime(6) NOT NULL,
    CONSTRAINT `PK_WoodpeckerChallenges` PRIMARY KEY (`Id`),
    INDEX `IX_WoodpeckerChallenges_OwnerUserId` (`OwnerUserId`),
    CONSTRAINT `FK_WoodpeckerChallenges_AppUsers_OwnerUserId` FOREIGN KEY (`OwnerUserId`) REFERENCES `AppUsers` (`Id`) ON DELETE CASCADE
) CHARACTER SET=utf8mb4;");
            migrationBuilder.Sql(@"CREATE TABLE IF NOT EXISTS `WoodpeckerChallengeMembers` (
    `Id` int NOT NULL AUTO_INCREMENT,
    `ChallengeId` int NOT NULL,
    `UserId` int NOT NULL,
    `Status` int NOT NULL,
    `CollectionId` int NULL,
    `PlanId` int NULL,
    `InvitedAt` datetime(6) NOT NULL,
    `RespondedAt` datetime(6) NULL,
    CONSTRAINT `PK_WoodpeckerChallengeMembers` PRIMARY KEY (`Id`),
    UNIQUE INDEX `IX_WoodpeckerChallengeMembers_ChallengeId_UserId` (`ChallengeId`, `UserId`),
    INDEX `IX_WoodpeckerChallengeMembers_CollectionId` (`CollectionId`),
    INDEX `IX_WoodpeckerChallengeMembers_PlanId` (`PlanId`),
    INDEX `IX_WoodpeckerChallengeMembers_UserId_Status` (`UserId`, `Status`),
    CONSTRAINT `FK_WoodpeckerChallengeMembers_AppUsers_UserId` FOREIGN KEY (`UserId`) REFERENCES `AppUsers` (`Id`) ON DELETE CASCADE,
    CONSTRAINT `FK_WoodpeckerChallengeMembers_WoodpeckerChallenges_ChallengeId` FOREIGN KEY (`ChallengeId`) REFERENCES `WoodpeckerChallenges` (`Id`) ON DELETE CASCADE,
    CONSTRAINT `FK_WoodpeckerChallengeMembers_WoodpeckerCollections_CollectionId` FOREIGN KEY (`CollectionId`) REFERENCES `WoodpeckerCollections` (`Id`) ON DELETE SET NULL,
    CONSTRAINT `FK_WoodpeckerChallengeMembers_WoodpeckerPlans_PlanId` FOREIGN KEY (`PlanId`) REFERENCES `WoodpeckerPlans` (`Id`) ON DELETE SET NULL
) CHARACTER SET=utf8mb4;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "WoodpeckerChallengeMembers");

            migrationBuilder.DropTable(
                name: "WoodpeckerChallenges");

            migrationBuilder.DropColumn(
                name: "IsShared",
                table: "WoodpeckerPlans");

            migrationBuilder.DropColumn(
                name: "IsShared",
                table: "WoodpeckerCollections");
        }
    }
}
