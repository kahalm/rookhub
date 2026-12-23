using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class RepertoireColor : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Festgelegte Farbe des Repertoires (null = automatisch). Idempotent: MariaDB-DDL ist nicht transaktional.
            migrationBuilder.Sql(
                "ALTER TABLE `Repertoires` ADD COLUMN IF NOT EXISTS `Color` varchar(1) CHARACTER SET utf8mb4 NULL;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "Color",
                table: "Repertoires");
        }
    }
}
