using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class EbookGameStartFen : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Fragmente ab Zug N (1.112.0): Ausgangsstellung einer Buchpartie. Idempotent (MariaDB IF NOT EXISTS).
            migrationBuilder.Sql("ALTER TABLE `EbookGames` ADD COLUMN IF NOT EXISTS `StartFen` varchar(100) CHARACTER SET utf8mb4 NULL;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("ALTER TABLE `EbookGames` DROP COLUMN IF EXISTS `StartFen`;");
        }
    }
}
