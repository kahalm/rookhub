using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class RepertoireIndexLineColor : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Erkannte Farbe je Linie des Stellungsindex. Bestehende Zeilen bleiben leer: die neue Indexfassung
            // (RepertoirePositionIndexer.CurrentVersion) baut jeden Index im Hintergrund neu. Idempotent (MariaDB-DDL ist
            // nicht transaktional): ein abgebrochener Start darf den nächsten nicht sperren.
            migrationBuilder.Sql(
                "ALTER TABLE `RepertoireIndexLines` ADD COLUMN IF NOT EXISTS `Color` varchar(1) CHARACTER SET utf8mb4 NULL;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("ALTER TABLE `RepertoireIndexLines` DROP COLUMN IF EXISTS `Color`;");
        }
    }
}
