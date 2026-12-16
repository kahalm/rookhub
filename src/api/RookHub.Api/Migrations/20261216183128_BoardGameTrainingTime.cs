using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class BoardGameTrainingTime : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Partien am Brett als Trainingszeit. Idempotent (MariaDB-DDL ist nicht transaktional).
            migrationBuilder.Sql("ALTER TABLE `SavedGames` ADD COLUMN IF NOT EXISTS `FromScoresheet` tinyint(1) NOT NULL DEFAULT 0;");
            migrationBuilder.Sql("ALTER TABLE `SavedGames` ADD COLUMN IF NOT EXISTS `TrainingMinutes` int NULL;");
            // Herkunft der schon kopierten Vereinspartien festhalten, solange das Formular-Archiv (1 Jahr) sie noch belegt.
            migrationBuilder.Sql(@"UPDATE `SavedGames` g JOIN `ScoresheetScanArchives` a ON a.`LeagueClubGameId` = g.`LeagueClubGameId`
SET g.`FromScoresheet` = 1 WHERE g.`FromScoresheet` = 0;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "FromScoresheet",
                table: "SavedGames");

            migrationBuilder.DropColumn(
                name: "TrainingMinutes",
                table: "SavedGames");
        }
    }
}
