using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <summary>
    /// Am 05.12.2026 wurden auf Prod drei Partie-Analysen von Hand beendet (46051, 46053 — verwaiste Vertiefungen der
    /// korrigierten Partie 3118 — und die Lc0-Analyse 46055) und dabei auf <c>Status = 4</c> gesetzt. Den Wert kennt
    /// <c>GameAnalysisStatus</c> nicht; „abgebrochen" ist <c>Failed = 3</c> mit dem Grund in <c>LastError</c> — so beendet
    /// seit 1.106.1 auch die Zugkorrektur die abgehängte Analyse. Nur Datenänderung, kein Schema; idempotent
    /// (trifft nur Zeilen mit <c>Status = 4</c>). Down tut nichts: welche Zeilen vorher 4 waren, ist nicht mehr bekannt.
    /// </summary>
    public partial class GameAnalysisStatusAbgebrochenNormalisieren : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("UPDATE `GameAnalyses` SET `Status` = 3 WHERE `Status` = 4;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
        }
    }
}
