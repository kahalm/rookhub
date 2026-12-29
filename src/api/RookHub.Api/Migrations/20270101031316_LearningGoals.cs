using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class LearningGoals : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Lernplan (#88). Idempotent (MariaDB-DDL ist nicht transaktional).
            migrationBuilder.Sql(@"ALTER TABLE `RepertoireCardStates`
    ADD COLUMN IF NOT EXISTS `LearnedAt` datetime(6) NULL,
    ADD COLUMN IF NOT EXISTS `StartedAt` datetime(6) NULL;");
            migrationBuilder.Sql(@"CREATE TABLE IF NOT EXISTS `LearningGoals` (
    `Id` int NOT NULL AUTO_INCREMENT,
    `UserId` int NOT NULL,
    `StartDay` date NOT NULL,
    `DueDay` date NULL,
    `LinesPerDay` int NULL,
    `Weekdays` int NOT NULL,
    `CreatedAt` datetime(6) NOT NULL,
    CONSTRAINT `PK_LearningGoals` PRIMARY KEY (`Id`),
    KEY `IX_LearningGoals_UserId` (`UserId`),
    CONSTRAINT `FK_LearningGoals_AppUsers_UserId` FOREIGN KEY (`UserId`) REFERENCES `AppUsers` (`Id`) ON DELETE CASCADE
) CHARACTER SET=utf8mb4;");
            migrationBuilder.Sql(@"CREATE TABLE IF NOT EXISTS `LearningGoalRepertoires` (
    `Id` int NOT NULL AUTO_INCREMENT,
    `GoalId` int NOT NULL,
    `UserId` int NOT NULL,
    `RepertoireId` int NOT NULL,
    CONSTRAINT `PK_LearningGoalRepertoires` PRIMARY KEY (`Id`),
    KEY `IX_LearningGoalRepertoires_GoalId` (`GoalId`),
    KEY `IX_LearningGoalRepertoires_RepertoireId` (`RepertoireId`),
    UNIQUE KEY `IX_LearningGoalRepertoires_UserId_RepertoireId` (`UserId`, `RepertoireId`),
    CONSTRAINT `FK_LearningGoalRepertoires_LearningGoals_GoalId` FOREIGN KEY (`GoalId`) REFERENCES `LearningGoals` (`Id`) ON DELETE CASCADE,
    CONSTRAINT `FK_LearningGoalRepertoires_Repertoires_RepertoireId` FOREIGN KEY (`RepertoireId`) REFERENCES `Repertoires` (`Id`) ON DELETE CASCADE
) CHARACTER SET=utf8mb4;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("DROP TABLE IF EXISTS `LearningGoalRepertoires`;");
            migrationBuilder.Sql("DROP TABLE IF EXISTS `LearningGoals`;");
            migrationBuilder.Sql("ALTER TABLE `RepertoireCardStates` DROP COLUMN IF EXISTS `LearnedAt`, DROP COLUMN IF EXISTS `StartedAt`;");
        }
    }
}
