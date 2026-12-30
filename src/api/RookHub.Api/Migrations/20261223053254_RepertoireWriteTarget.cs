using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class RepertoireWriteTarget : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Idempotent (MariaDB-DDL ist nicht transaktional): ein abgebrochener Start darf den nächsten nicht sperren.
            migrationBuilder.Sql("ALTER TABLE `Repertoires` ADD COLUMN IF NOT EXISTS `WriteTarget` int NOT NULL DEFAULT 0;");
            migrationBuilder.Sql("ALTER TABLE `RepertoireFiles` ADD COLUMN IF NOT EXISTS `IsOwnLines` tinyint(1) NOT NULL DEFAULT FALSE;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("ALTER TABLE `Repertoires` DROP COLUMN IF EXISTS `WriteTarget`;");
            migrationBuilder.Sql("ALTER TABLE `RepertoireFiles` DROP COLUMN IF EXISTS `IsOwnLines`;");
        }
    }
}
