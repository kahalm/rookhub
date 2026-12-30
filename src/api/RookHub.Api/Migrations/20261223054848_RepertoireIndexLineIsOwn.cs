using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class RepertoireIndexLineIsOwn : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Idempotent (MariaDB-DDL ist nicht transaktional): ein abgebrochener Start darf den nächsten nicht sperren.
            migrationBuilder.Sql("ALTER TABLE `RepertoireIndexLines` ADD COLUMN IF NOT EXISTS `IsOwn` tinyint(1) NOT NULL DEFAULT FALSE;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("ALTER TABLE `RepertoireIndexLines` DROP COLUMN IF EXISTS `IsOwn`;");
        }
    }
}
