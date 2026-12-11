using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class EbookDiagramFenIndex : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Idempotent (Regel nach dem Ausfall 30.11.): MariaDB-DDL committet sofort; bricht die Migration danach ab,
            // darf der nächste Start nicht an „Duplicate key name" scheitern. Online gebaut (Prod 1,58 Mio. Zeilen, die
            // Leser lesen weiter); Migrate() läuft mit 20 min Timeout (DatabaseSetup).
            migrationBuilder.Sql(
                "CREATE INDEX IF NOT EXISTS `IX_EbookDiagrams_Fen` ON `EbookDiagrams` (`Fen`) ALGORITHM=INPLACE LOCK=NONE;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("DROP INDEX IF EXISTS `IX_EbookDiagrams_Fen` ON `EbookDiagrams`;");
        }
    }
}
