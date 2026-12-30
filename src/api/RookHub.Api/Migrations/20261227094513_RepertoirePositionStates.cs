using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class RepertoirePositionStates : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Idempotent (MariaDB-DDL ist nicht transaktional): ein abgebrochener Start darf den nächsten nicht sperren.
            migrationBuilder.Sql("ALTER TABLE `RepertoireTrainingPrefs` ADD COLUMN IF NOT EXISTS `PositionsTakenOverAt` datetime(6) NULL;");

            migrationBuilder.Sql(@"CREATE TABLE IF NOT EXISTS `RepertoirePositionStates` (
    `UserId` int NOT NULL,
    `KeyHash` bigint NOT NULL,
    `Move` varchar(5) CHARACTER SET utf8mb4 NOT NULL,
    `Level` int NOT NULL,
    `Reps` int NOT NULL,
    `Lapses` int NOT NULL,
    `DueAt` datetime(6) NOT NULL,
    `LastReviewedAt` datetime(6) NOT NULL,
    `FromRepertoireId` int NOT NULL,
    `FromCardKey` varchar(120) CHARACTER SET utf8mb4 NOT NULL,
    CONSTRAINT `PK_RepertoirePositionStates` PRIMARY KEY (`UserId`, `KeyHash`, `Move`),
    KEY `IX_RepertoirePositionStates_UserId_FromRepertoireId` (`UserId`, `FromRepertoireId`),
    CONSTRAINT `FK_RepertoirePositionStates_AppUsers_UserId` FOREIGN KEY (`UserId`) REFERENCES `AppUsers` (`Id`) ON DELETE CASCADE
) CHARACTER SET=utf8mb4;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("DROP TABLE IF EXISTS `RepertoirePositionStates`;");
            migrationBuilder.Sql("ALTER TABLE `RepertoireTrainingPrefs` DROP COLUMN IF EXISTS `PositionsTakenOverAt`;");
        }
    }
}
