using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class LineStudyOwnWork : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Eigene Arbeit im Analyse-Baum einer Partie; Bestand = NULL, noch nicht eingeordnet. Idempotent (MariaDB-DDL ist nicht transaktional).
            migrationBuilder.Sql("ALTER TABLE `LineStudies` ADD COLUMN IF NOT EXISTS `HasOwnWork` tinyint(1) NULL;");
            migrationBuilder.Sql("CREATE INDEX IF NOT EXISTS `IX_LineStudies_UserId_HasOwnWork_UpdatedAt` ON `LineStudies` (`UserId`, `HasOwnWork`, `UpdatedAt`);");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("DROP INDEX IF EXISTS `IX_LineStudies_UserId_HasOwnWork_UpdatedAt` ON `LineStudies`;");
            migrationBuilder.Sql("ALTER TABLE `LineStudies` DROP COLUMN IF EXISTS `HasOwnWork`;");
        }
    }
}
