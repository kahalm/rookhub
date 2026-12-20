using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class BookPuzzleQuiz : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Auswahl-/Felderfrage einer Kurs-Linie (1.176.0). Idempotent (MariaDB-DDL ist nicht transaktional).
            migrationBuilder.Sql("ALTER TABLE `BookPuzzles` ADD COLUMN IF NOT EXISTS `Quiz` longtext CHARACTER SET utf8mb4 NULL;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "Quiz",
                table: "BookPuzzles");
        }
    }
}
