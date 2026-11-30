using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <summary>
    /// Region Oberösterreich (1.072.0, Union Hartkirchen): die OÖ-Ligen von chess-results bekommen die Quelle
    /// <c>chess-results-ooe</c> (<c>LeagueRegions.ChessResultsOberoesterreich</c>) statt <c>NULL</c> (= Tirol) — dieselbe Erkennung
    /// wie <c>LeagueRegions.ChessResultsRegionOf</c> („OÖ …"/„OÖ.…"/„OOE …" am Anfang von Liga oder Name, „Oberösterreich" darin).
    /// Nur Datenänderung, kein Schema; idempotent (nur Zeilen mit <c>Source IS NULL</c>). Die Ansichten rechnet erst das nächste
    /// „Neu rechnen" bzw. „Daten aktualisieren" um; die Region des Vereins setzt der Verwalter (<c>PUT /api/league/admin/clubs/{id}</c>).
    /// </summary>
    public partial class LeagueRegionOberoesterreich : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                UPDATE `LeagueTournaments` SET `Source` = 'chess-results-ooe'
                WHERE `Source` IS NULL AND (
                    `League` LIKE 'OÖ %' OR `League` LIKE 'OÖ.%' OR `League` LIKE 'OOE %' OR `League` LIKE '%Oberösterreich%'
                    OR `Name` LIKE 'OÖ %' OR `Name` LIKE 'OÖ.%' OR `Name` LIKE 'OOE %' OR `Name` LIKE '%Oberösterreich%');
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("UPDATE `LeagueTournaments` SET `Source` = NULL WHERE `Source` = 'chess-results-ooe';");
            migrationBuilder.Sql("UPDATE `LeagueClubs` SET `Region` = 'tirol' WHERE `Region` = 'oberoesterreich';");
        }
    }
}
