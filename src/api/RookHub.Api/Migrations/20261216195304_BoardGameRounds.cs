using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class BoardGameRounds : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Die gespielten Partien einer Spielerkarte einzeln, mit Rundentag. Idempotent (MariaDB-DDL ist nicht transaktional).
            migrationBuilder.Sql("ALTER TABLE `PlayerTournamentResults` ADD COLUMN IF NOT EXISTS `GamesJson` text CHARACTER SET utf8mb4 NULL;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "GamesJson",
                table: "PlayerTournamentResults");
        }
    }
}
