using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class WoodpeckerSwapColors : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Vertauschte Farben im Woodpecker (Issue 36), ab Werk aus. Idempotent: MariaDB-DDL ist nicht transaktional.
            migrationBuilder.Sql(
                "ALTER TABLE `WoodpeckerPlans` ADD COLUMN IF NOT EXISTS `SwapEverySecond` tinyint(1) NOT NULL DEFAULT FALSE;");
            migrationBuilder.Sql(
                "ALTER TABLE `WoodpeckerCycles` ADD COLUMN IF NOT EXISTS `ColorsSwapped` tinyint(1) NOT NULL DEFAULT FALSE;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "SwapEverySecond",
                table: "WoodpeckerPlans");

            migrationBuilder.DropColumn(
                name: "ColorsSwapped",
                table: "WoodpeckerCycles");
        }
    }
}
