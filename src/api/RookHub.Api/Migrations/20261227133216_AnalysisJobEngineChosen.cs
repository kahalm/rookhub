using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class AnalysisJobEngineChosen : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // IF NOT EXISTS: DDL ist in MariaDB nicht zurueckrollbar, ein abgebrochener Lauf muss von vorn durchgehen.
            migrationBuilder.Sql("ALTER TABLE `AnalysisJobs` ADD COLUMN IF NOT EXISTS `EngineChosen` tinyint(1) NOT NULL DEFAULT FALSE;", suppressTransaction: true);

            // Offene Auftraege: woher ihre Engine kam, steht nirgends. Vorsichtig einstufen - normale Auftraege, Knotenziele (Lc0) und
            // Partien mit genannter Engine gelten als gewaehlt und bleiben, wo sie sind; die uebrige Hintergrundarbeit war automatisch.
            migrationBuilder.Sql("UPDATE AnalysisJobs SET EngineChosen = 1 WHERE Status IN (0,1,2) AND (Background = 0 OR TargetNodes IS NOT NULL);");
            migrationBuilder.Sql(@"UPDATE AnalysisJobs j
                JOIN GameAnalysisPositions p ON p.AnalysisJobId = j.Id
                JOIN GameAnalyses g ON g.Id = p.GameAnalysisId
                SET j.EngineChosen = 1
                WHERE j.Status IN (0,1,2) AND g.EngineId IS NOT NULL AND g.EngineId <> '';");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "EngineChosen",
                table: "AnalysisJobs");
        }
    }
}
