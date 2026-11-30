using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class BookSourceFlags : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Gespeicherte Markierungen des Kurs-Quelltexts (BookSource.HasPgn/HasChessableOid): Kursliste und
            // Aktualisieren-Status fragten bis 1.057.x per IS NOT NULL/LIKE über die ausgelagerten Texte der veralteten
            // Bücher — nach einer neuen Pipeline-Version alle (2026-10-06: 390 Bücher / 190 MB, 1,1 s).
            // Idempotent (Hotfix 1.059.1, siehe RepertoireFileHasChessableOid): ein abgebrochenes Füllen darf den nächsten Start nicht sperren.
            migrationBuilder.Sql(
                "ALTER TABLE `Books` ADD COLUMN IF NOT EXISTS `SourceHasChessableOid` tinyint(1) NOT NULL DEFAULT 0, " +
                "ADD COLUMN IF NOT EXISTS `SourceHasPgn` tinyint(1) NOT NULL DEFAULT 0;");

            // Altbestand EINMAL füllen (danach pflegt der Setter von BookSource.SourcePgn beide Felder). LOCATE wie das
            // bisherige LIKE: dieselbe Spalten-Kollation, also dieselben Treffer.
            migrationBuilder.Sql(
                "UPDATE `Books` SET `SourceHasPgn` = (`SourcePgn` IS NOT NULL AND `SourcePgn` <> ''), " +
                "`SourceHasChessableOid` = (`SourcePgn` IS NOT NULL AND LOCATE('[ChessableOid', `SourcePgn`) > 0);");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "SourceHasChessableOid",
                table: "Books");

            migrationBuilder.DropColumn(
                name: "SourceHasPgn",
                table: "Books");
        }
    }
}
