using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class WorksheetAllWhiteToMove : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // „Alle Stellungen: Weiß am Zug“ (1.143.0). Idempotent (MariaDB-DDL ist nicht transaktional): ein abgebrochener
            // Start darf den nächsten nicht mit „Duplicate column“ sperren.
            migrationBuilder.Sql(
                "ALTER TABLE `Worksheets` ADD COLUMN IF NOT EXISTS `AllWhiteToMove` tinyint(1) NOT NULL DEFAULT 0;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "AllWhiteToMove",
                table: "Worksheets");
        }
    }
}
