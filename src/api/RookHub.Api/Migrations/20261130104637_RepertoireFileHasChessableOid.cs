using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class RepertoireFileHasChessableOid : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Gespeicherte Markierung „PGN trägt [ChessableOid" (RepertoireFile.HasChessableOid): Liste und
            // Aktualisieren-Status suchten den Marker bis 1.056.x per LIKE in allen PGN-Texten (Prod 30.11.2026: bis 14,7 s).
            // Idempotent (Hotfix 1.059.1): Auf Prod lief das Füllen unten am 30.11.2026 in den 30-s-Abfrage-Timeout; die Spalte war
            // schon angelegt (MariaDB-DDL committet sofort), die Migration nicht eingetragen → „Duplicate column“ bei jedem Start.
            migrationBuilder.Sql(
                "ALTER TABLE `RepertoireFiles` ADD COLUMN IF NOT EXISTS `HasChessableOid` tinyint(1) NOT NULL DEFAULT 0;");

            // Altbestand EINMAL füllen (danach pflegt der Setter von RepertoireFile.PgnContent das Feld). LOCATE wie
            // das bisherige LIKE: dieselbe Spalten-Kollation, also dieselben Treffer.
            migrationBuilder.Sql(
                "UPDATE `RepertoireFiles` SET `HasChessableOid` = (LOCATE('[ChessableOid', `PgnContent`) > 0);");

            // ERST den neuen Index anlegen, DANN den alten löschen: der Fremdschlüssel auf RepertoireId braucht immer
            // einen Index, dessen erste Spalte RepertoireId ist — umgekehrt lehnt MariaDB das DROP INDEX ab.
            migrationBuilder.Sql(
                "CREATE INDEX IF NOT EXISTS `IX_RepertoireFiles_RepertoireId_HasChessableOid` ON `RepertoireFiles` (`RepertoireId`, `HasChessableOid`);");
            migrationBuilder.Sql("ALTER TABLE `RepertoireFiles` DROP INDEX IF EXISTS `IX_RepertoireFiles_RepertoireId`;");
        }

        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Umgekehrt dieselbe Reihenfolge-Regel: erst der alte Index zurück, dann der neue weg.
            migrationBuilder.CreateIndex(
                name: "IX_RepertoireFiles_RepertoireId",
                table: "RepertoireFiles",
                column: "RepertoireId");

            migrationBuilder.DropIndex(
                name: "IX_RepertoireFiles_RepertoireId_HasChessableOid",
                table: "RepertoireFiles");

            migrationBuilder.DropColumn(
                name: "HasChessableOid",
                table: "RepertoireFiles");
        }
    }
}
