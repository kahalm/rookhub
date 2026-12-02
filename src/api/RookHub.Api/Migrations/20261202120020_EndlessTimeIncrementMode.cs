using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class EndlessTimeIncrementMode : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Art der Zeitgutschrift eines Endlos-Laufs auf Zeit (1.092.0): "bonus" (fest) oder "delay" (Bronstein);
            // Altläufe = "bonus". Idempotent (siehe EndlessTimeIncrement): ein abgebrochener Start sperrt den nächsten nicht.
            migrationBuilder.Sql(
                "ALTER TABLE `EndlessSessions` ADD COLUMN IF NOT EXISTS `TimeIncrementMode` varchar(10) CHARACTER SET utf8mb4 NOT NULL DEFAULT 'bonus';");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "TimeIncrementMode",
                table: "EndlessSessions");
        }
    }
}
