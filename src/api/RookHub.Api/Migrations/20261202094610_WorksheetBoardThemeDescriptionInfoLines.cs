using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class WorksheetBoardThemeDescriptionInfoLines : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Aufgabenblätter (Wünsche 02.12.2026): Brett-Thema je Blatt (NULL = Standard Schwarzweiß), Besitzer-Notiz
            // (Herkunft „aus Kurs …, Kapitel …“), Info-Linien aus Kursen + Ausschalten einzelner Aufgaben. Kein Backfill —
            // bestehende Blätter/Aufgaben bleiben, wie sie sind (0 = keine Info-Linie, eingeschaltet). Idempotent
            // (MariaDB-DDL ist nicht transaktional): ein abgebrochener Start darf den nächsten nicht sperren.
            migrationBuilder.Sql(
                "ALTER TABLE `Worksheets` ADD COLUMN IF NOT EXISTS `BoardTheme` varchar(16) CHARACTER SET utf8mb4 NULL;");
            migrationBuilder.Sql(
                "ALTER TABLE `Worksheets` ADD COLUMN IF NOT EXISTS `Description` varchar(2000) CHARACTER SET utf8mb4 NULL;");
            migrationBuilder.Sql(
                "ALTER TABLE `WorksheetItems` ADD COLUMN IF NOT EXISTS `IsInfoLine` tinyint(1) NOT NULL DEFAULT 0;");
            migrationBuilder.Sql(
                "ALTER TABLE `WorksheetItems` ADD COLUMN IF NOT EXISTS `IsDisabled` tinyint(1) NOT NULL DEFAULT 0;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "BoardTheme",
                table: "Worksheets");

            migrationBuilder.DropColumn(
                name: "Description",
                table: "Worksheets");

            migrationBuilder.DropColumn(
                name: "IsDisabled",
                table: "WorksheetItems");

            migrationBuilder.DropColumn(
                name: "IsInfoLine",
                table: "WorksheetItems");
        }
    }
}
