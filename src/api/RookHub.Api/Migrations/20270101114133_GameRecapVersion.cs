using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class GameRecapVersion : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // „Kurz erzählt": Fassung der Aufbereitung, Bestand = 0 (GameRecapService.CurrentVersion). Idempotent (MariaDB-DDL
            // ist nicht transaktional): ein abgebrochener Start darf den nächsten nicht sperren.
            migrationBuilder.Sql(
                "ALTER TABLE `GameRecaps` ADD COLUMN IF NOT EXISTS `Version` int NOT NULL DEFAULT 0;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "Version",
                table: "GameRecaps");
        }
    }
}
