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
            migrationBuilder.AddColumn<bool>(
                name: "OwnLinesAllowed",
                table: "Repertoires",
                type: "tinyint(1)",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<bool>(
                name: "OwnLinesPrivate",
                table: "Repertoires",
                type: "tinyint(1)",
                nullable: false,
                defaultValue: false);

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
