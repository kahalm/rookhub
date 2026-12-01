using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class AddAnalysisRooms : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // „Gemeinsam analysieren“ (1.079.0). Idempotent (MariaDB-DDL ist nicht transaktional, siehe
            // RepertoireFileHasChessableOid): ein abgebrochener Start darf den nächsten nicht sperren.
            migrationBuilder.Sql(@"CREATE TABLE IF NOT EXISTS `AnalysisRooms` (
    `Id` int NOT NULL AUTO_INCREMENT,
    `Token` varchar(16) CHARACTER SET utf8mb4 NOT NULL,
    `OwnerUserId` int NULL,
    `EditKeyHash` varchar(64) CHARACTER SET utf8mb4 NOT NULL,
    `StartFen` varchar(100) CHARACTER SET utf8mb4 NOT NULL,
    `TreeJson` LONGTEXT CHARACTER SET utf8mb4 NOT NULL,
    `Version` int NOT NULL,
    `Mode` varchar(16) CHARACTER SET utf8mb4 NOT NULL,
    `LeaderId` varchar(32) CHARACTER SET utf8mb4 NULL,
    `PositionPath` TEXT CHARACTER SET utf8mb4 NOT NULL,
    `LastMoveBy` varchar(40) CHARACTER SET utf8mb4 NULL,
    `CreatedAt` datetime(6) NOT NULL,
    `LastActivityAt` datetime(6) NOT NULL,
    CONSTRAINT `PK_AnalysisRooms` PRIMARY KEY (`Id`),
    CONSTRAINT `FK_AnalysisRooms_AppUsers_OwnerUserId` FOREIGN KEY (`OwnerUserId`) REFERENCES `AppUsers` (`Id`) ON DELETE CASCADE
) CHARACTER SET=utf8mb4;");
            migrationBuilder.Sql(
                "CREATE INDEX IF NOT EXISTS `IX_AnalysisRooms_LastActivityAt` ON `AnalysisRooms` (`LastActivityAt`);");
            migrationBuilder.Sql(
                "CREATE INDEX IF NOT EXISTS `IX_AnalysisRooms_OwnerUserId` ON `AnalysisRooms` (`OwnerUserId`);");
            migrationBuilder.Sql(
                "CREATE UNIQUE INDEX IF NOT EXISTS `IX_AnalysisRooms_Token` ON `AnalysisRooms` (`Token`);");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "AnalysisRooms");
        }
    }
}
