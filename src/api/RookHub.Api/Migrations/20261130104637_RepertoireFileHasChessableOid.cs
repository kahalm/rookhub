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
            migrationBuilder.AddColumn<bool>(
                name: "HasChessableOid",
                table: "RepertoireFiles",
                type: "tinyint(1)",
                nullable: false,
                defaultValue: false);

            // Altbestand EINMAL füllen (danach pflegt der Setter von RepertoireFile.PgnContent das Feld). LOCATE wie
            // das bisherige LIKE: dieselbe Spalten-Kollation, also dieselben Treffer.
            migrationBuilder.Sql(
                "UPDATE `RepertoireFiles` SET `HasChessableOid` = (LOCATE('[ChessableOid', `PgnContent`) > 0);");

            // ERST den neuen Index anlegen, DANN den alten löschen: der Fremdschlüssel auf RepertoireId braucht immer
            // einen Index, dessen erste Spalte RepertoireId ist — umgekehrt lehnt MariaDB das DROP INDEX ab.
            migrationBuilder.CreateIndex(
                name: "IX_RepertoireFiles_RepertoireId_HasChessableOid",
                table: "RepertoireFiles",
                columns: new[] { "RepertoireId", "HasChessableOid" });

            migrationBuilder.DropIndex(
                name: "IX_RepertoireFiles_RepertoireId",
                table: "RepertoireFiles");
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
