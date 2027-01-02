using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class RepertoireUseSwitches : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Idempotent (MariaDB-DDL ist nicht transaktional): ein abgebrochener Start darf den nächsten nicht sperren.
            migrationBuilder.Sql("ALTER TABLE `Repertoires` ADD COLUMN IF NOT EXISTS `UseForPreparation` tinyint(1) NOT NULL DEFAULT TRUE;");
            migrationBuilder.Sql("ALTER TABLE `Repertoires` ADD COLUMN IF NOT EXISTS `UseForReview` tinyint(1) NOT NULL DEFAULT TRUE;");
            // Bisher galt EIN Schalter für beides: die Vorbereitung nutzt danach dieselben Repertoires wie vorher.
            migrationBuilder.Sql("UPDATE `Repertoires` SET `UseForPreparation` = `UseForExtension`;");
            // Die Schlüssel trägt der Hintergrunddienst nach (Fassung der Zeichen im Stellungsindex).
            migrationBuilder.Sql("ALTER TABLE `RepertoireIndexLines` ADD COLUMN IF NOT EXISTS `LineKey` varchar(120) CHARACTER SET utf8mb4 NULL;");
            migrationBuilder.Sql("CREATE INDEX IF NOT EXISTS `IX_RepertoireIndexLines_RepertoireId_LineKey` ON `RepertoireIndexLines` (`RepertoireId`, `LineKey`);");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_RepertoireIndexLines_RepertoireId_LineKey",
                table: "RepertoireIndexLines");

            migrationBuilder.DropColumn(
                name: "UseForPreparation",
                table: "Repertoires");

            migrationBuilder.DropColumn(
                name: "UseForReview",
                table: "Repertoires");

            migrationBuilder.DropColumn(
                name: "LineKey",
                table: "RepertoireIndexLines");
        }
    }
}
