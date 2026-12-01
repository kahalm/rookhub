using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class AddAnalysisRoomNotes : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Analyseräume Phase 2 (1.084.0): Kommentare, Formen, Farben. Idempotent (MariaDB-DDL ist nicht transaktional):
            // ein abgebrochener Start darf den nächsten nicht sperren.
            migrationBuilder.Sql(
                "ALTER TABLE `AnalysisRooms` ADD COLUMN IF NOT EXISTS `NotesJson` LONGTEXT CHARACTER SET utf8mb4 NULL;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("ALTER TABLE `AnalysisRooms` DROP COLUMN IF EXISTS `NotesJson`;");
        }
    }
}
