using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class AddAnalysisRoomEngineMode : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Analyseräume Phase 3 (1.085.0): Engine-Stufe je Raum (free|eval|off). Idempotent (MariaDB-DDL ist nicht
            // transaktional): ein abgebrochener Start darf den nächsten nicht sperren.
            migrationBuilder.Sql(
                "ALTER TABLE `AnalysisRooms` ADD COLUMN IF NOT EXISTS `EngineMode` varchar(8) CHARACTER SET utf8mb4 NOT NULL DEFAULT 'free';");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("ALTER TABLE `AnalysisRooms` DROP COLUMN IF EXISTS `EngineMode`;");
        }
    }
}
