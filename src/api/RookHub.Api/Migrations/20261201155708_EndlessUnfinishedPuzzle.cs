using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class EndlessUnfinishedPuzzle : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Endlos (1.086.0): offenes Puzzle am Laufende für „Fehler nachspielen“. Idempotent (MariaDB-DDL ist nicht
            // transaktional): ein abgebrochener Start darf den nächsten nicht sperren.
            migrationBuilder.Sql(
                "ALTER TABLE `EndlessSessions` ADD COLUMN IF NOT EXISTS `UnfinishedPuzzleId` int NULL;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("ALTER TABLE `EndlessSessions` DROP COLUMN IF EXISTS `UnfinishedPuzzleId`;");
        }
    }
}
