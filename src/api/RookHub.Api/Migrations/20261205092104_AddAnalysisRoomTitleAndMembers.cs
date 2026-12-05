using System;
using Microsoft.EntityFrameworkCore.Metadata;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class AddAnalysisRoomTitleAndMembers : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // „Meine Analyseräume“ (1.103.0): Raumname + Konten, die einem fremden Raum beigetreten sind. Idempotent
            // (MariaDB-DDL ist nicht transaktional): ein abgebrochener Start darf den nächsten nicht sperren.
            migrationBuilder.Sql(
                "ALTER TABLE `AnalysisRooms` ADD COLUMN IF NOT EXISTS `Title` varchar(120) CHARACTER SET utf8mb4 NULL;");
            migrationBuilder.Sql(@"CREATE TABLE IF NOT EXISTS `AnalysisRoomMembers` (
    `Id` int NOT NULL AUTO_INCREMENT,
    `RoomId` int NOT NULL,
    `UserId` int NOT NULL,
    `JoinedAt` datetime(6) NOT NULL,
    CONSTRAINT `PK_AnalysisRoomMembers` PRIMARY KEY (`Id`),
    CONSTRAINT `FK_AnalysisRoomMembers_AnalysisRooms_RoomId` FOREIGN KEY (`RoomId`) REFERENCES `AnalysisRooms` (`Id`) ON DELETE CASCADE,
    CONSTRAINT `FK_AnalysisRoomMembers_AppUsers_UserId` FOREIGN KEY (`UserId`) REFERENCES `AppUsers` (`Id`) ON DELETE CASCADE
) CHARACTER SET=utf8mb4;");
            migrationBuilder.Sql(
                "CREATE UNIQUE INDEX IF NOT EXISTS `IX_AnalysisRoomMembers_RoomId_UserId` ON `AnalysisRoomMembers` (`RoomId`, `UserId`);");
            migrationBuilder.Sql(
                "CREATE INDEX IF NOT EXISTS `IX_AnalysisRoomMembers_UserId` ON `AnalysisRoomMembers` (`UserId`);");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "AnalysisRoomMembers");

            migrationBuilder.DropColumn(
                name: "Title",
                table: "AnalysisRooms");
        }
    }
}
