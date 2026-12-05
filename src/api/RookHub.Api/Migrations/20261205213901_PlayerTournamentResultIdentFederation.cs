using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class PlayerTournamentResultIdentFederation : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Idempotent (IF NOT EXISTS): MariaDB-DDL committet sofort — scheitert der Eintrag in die
            // Migrationsliste, darf der naechste Start nicht an „Duplicate column" haengen.
            migrationBuilder.Sql(
                "ALTER TABLE `PlayerTournamentResults` ADD COLUMN IF NOT EXISTS `Federation` varchar(10) CHARACTER SET utf8mb4 NULL;");
            migrationBuilder.Sql(
                "ALTER TABLE `PlayerTournamentResults` ADD COLUMN IF NOT EXISTS `IdentNumber` varchar(20) CHARACTER SET utf8mb4 NULL;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(
                "ALTER TABLE `PlayerTournamentResults` DROP COLUMN IF EXISTS `Federation`;");
            migrationBuilder.Sql(
                "ALTER TABLE `PlayerTournamentResults` DROP COLUMN IF EXISTS `IdentNumber`;");
        }
    }
}
