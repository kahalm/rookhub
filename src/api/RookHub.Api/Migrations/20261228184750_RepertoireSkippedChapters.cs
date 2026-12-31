using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class RepertoireSkippedChapters : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Idempotent (MariaDB-DDL ist nicht transaktional): ein abgebrochener Start darf den nächsten nicht sperren.
            migrationBuilder.Sql("ALTER TABLE `RepertoireTrainingPrefs` ADD COLUMN IF NOT EXISTS `SkippedChaptersJson` longtext CHARACTER SET utf8mb4 NULL;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "SkippedChaptersJson",
                table: "RepertoireTrainingPrefs");
        }
    }
}
