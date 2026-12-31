using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class RepertoireOwnLinesOptions : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Idempotent (MariaDB-DDL ist nicht transaktional): ein abgebrochener Start darf den nächsten nicht sperren.
            migrationBuilder.Sql("ALTER TABLE `Repertoires` ADD COLUMN IF NOT EXISTS `OwnLinesAllowed` tinyint(1) NOT NULL DEFAULT FALSE;");
            migrationBuilder.Sql("ALTER TABLE `Repertoires` ADD COLUMN IF NOT EXISTS `OwnLinesPrivate` tinyint(1) NOT NULL DEFAULT FALSE;");

            // Die eigene Datei kommt seither immer als letzte: Indizes, in denen danach noch eine Datei kam, neu bauen (Hintergrunddienst).
            migrationBuilder.Sql(@"UPDATE `RepertoireIndexStates` SET `Version` = 0 WHERE `RepertoireId` IN
                (SELECT o.`RepertoireId` FROM `RepertoireFiles` o JOIN `RepertoireFiles` f ON f.`RepertoireId` = o.`RepertoireId` AND f.`Id` > o.`Id`
                 WHERE o.`IsOwnLines` = 1);");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "OwnLinesAllowed",
                table: "Repertoires");

            migrationBuilder.DropColumn(
                name: "OwnLinesPrivate",
                table: "Repertoires");
        }
    }
}
