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
            migrationBuilder.AddColumn<bool>(
                name: "SourceHasChessableOid",
                table: "Books",
                type: "tinyint(1)",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<bool>(
                name: "SourceHasPgn",
                table: "Books",
                type: "tinyint(1)",
                nullable: false,
                defaultValue: false);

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
