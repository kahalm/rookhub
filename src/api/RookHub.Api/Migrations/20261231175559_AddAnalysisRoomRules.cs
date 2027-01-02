using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class AddAnalysisRoomRules : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Regeln je Analyseraum und die Hauptlinie beim Eröffnen. Idempotent (MariaDB-DDL ist nicht transaktional): ein
            // abgebrochener Start darf den nächsten nicht sperren.
            migrationBuilder.Sql("ALTER TABLE `AnalysisRooms` "
                + "ADD COLUMN IF NOT EXISTS `LeadRule` varchar(8) CHARACTER SET utf8mb4 NOT NULL DEFAULT 'take', "
                + "ADD COLUMN IF NOT EXISTS `FollowRule` varchar(8) CHARACTER SET utf8mb4 NOT NULL DEFAULT 'free', "
                + "ADD COLUMN IF NOT EXISTS `WriteRule` varchar(8) CHARACTER SET utf8mb4 NOT NULL DEFAULT 'link', "
                + "ADD COLUMN IF NOT EXISTS `SourceLine` TEXT CHARACTER SET utf8mb4 NULL;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("ALTER TABLE `AnalysisRooms` DROP COLUMN IF EXISTS `LeadRule`, DROP COLUMN IF EXISTS `FollowRule`, "
                + "DROP COLUMN IF EXISTS `WriteRule`, DROP COLUMN IF EXISTS `SourceLine`;");
        }
    }
}
