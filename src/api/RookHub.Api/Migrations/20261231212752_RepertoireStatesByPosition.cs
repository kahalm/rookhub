using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class RepertoireStatesByPosition : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Idempotent (MariaDB-DDL ist nicht transaktional): ein abgebrochener Start darf den nächsten nicht sperren.
            migrationBuilder.Sql("ALTER TABLE `RepertoirePositionStates` ADD COLUMN IF NOT EXISTS `AfterHash` bigint NOT NULL DEFAULT 0;");
            migrationBuilder.Sql("ALTER TABLE `RepertoirePositionStates` ADD COLUMN IF NOT EXISTS `Fen` varchar(90) CHARACTER SET utf8mb4 NOT NULL DEFAULT '';");
            migrationBuilder.Sql("ALTER TABLE `RepertoireCardStates` ADD COLUMN IF NOT EXISTS `ByPosition` tinyint(1) NOT NULL DEFAULT FALSE;");
            // Die beiden neuen Spalten der Stellungen füllt der Hintergrunddienst mit einer neuen Übernahme.
            migrationBuilder.Sql("UPDATE `RepertoireTrainingPrefs` SET `PositionsTakenOverAt` = NULL;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "AfterHash",
                table: "RepertoirePositionStates");

            migrationBuilder.DropColumn(
                name: "Fen",
                table: "RepertoirePositionStates");

            migrationBuilder.DropColumn(
                name: "ByPosition",
                table: "RepertoireCardStates");
        }
    }
}
