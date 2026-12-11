using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class WorksheetCollaborators : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Aufgabenblätter mit Mitbearbeitern (1.144.0): Änderungszähler am Blatt (Vorgabe 0, kein Tabellenumbau) und die
            // Zuordnung Blatt↔Nutzer. Idempotent (MariaDB-DDL ist nicht transaktional): ein abgebrochener Start darf den
            // nächsten nicht sperren.
            migrationBuilder.Sql(
                "ALTER TABLE `Worksheets` ADD COLUMN IF NOT EXISTS `Version` int NOT NULL DEFAULT 0;");
            migrationBuilder.Sql(@"CREATE TABLE IF NOT EXISTS `WorksheetCollaborators` (
    `Id` int NOT NULL AUTO_INCREMENT,
    `WorksheetId` int NOT NULL,
    `UserId` int NOT NULL,
    `AddedAt` datetime(6) NOT NULL,
    CONSTRAINT `PK_WorksheetCollaborators` PRIMARY KEY (`Id`),
    CONSTRAINT `FK_WorksheetCollaborators_AppUsers_UserId` FOREIGN KEY (`UserId`) REFERENCES `AppUsers` (`Id`) ON DELETE CASCADE,
    CONSTRAINT `FK_WorksheetCollaborators_Worksheets_WorksheetId` FOREIGN KEY (`WorksheetId`) REFERENCES `Worksheets` (`Id`) ON DELETE CASCADE
) CHARACTER SET=utf8mb4;");
            migrationBuilder.Sql(
                "CREATE INDEX IF NOT EXISTS `IX_WorksheetCollaborators_UserId` ON `WorksheetCollaborators` (`UserId`);");
            migrationBuilder.Sql(
                "CREATE UNIQUE INDEX IF NOT EXISTS `IX_WorksheetCollaborators_WorksheetId_UserId` ON `WorksheetCollaborators` (`WorksheetId`, `UserId`);");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "WorksheetCollaborators");

            migrationBuilder.DropColumn(
                name: "Version",
                table: "Worksheets");
        }
    }
}
