using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class EndlessTimeIncrement : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Zeitgutschrift je gelöstem Puzzle eines Endlos-Laufs auf Zeit (1.065.0); Altläufe = 0 (ohne Gutschrift).
            // Idempotent (siehe RepertoireFileHasChessableOid): ein abgebrochener Start darf den nächsten nicht sperren.
            migrationBuilder.Sql(
                "ALTER TABLE `EndlessSessions` ADD COLUMN IF NOT EXISTS `TimeIncrementSeconds` int NOT NULL DEFAULT 0;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "TimeIncrementSeconds",
                table: "EndlessSessions");
        }
    }
}
