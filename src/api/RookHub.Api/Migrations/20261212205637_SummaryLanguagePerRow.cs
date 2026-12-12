using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class SummaryLanguagePerRow : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Partie-Zusammenfassung je Sprache (1.150.0): Spalte Lang (Bestand = "de"), eindeutig je (Partie, Lang) statt je Partie,
            // dazu die Profil-Einstellung „Sprache der Partie-Zusammenfassung“ (null = wie die Oberfläche). Idempotent (MariaDB-DDL
            // ist nicht transaktional, Regel nach dem Ausfall vom 30.11.): ein abgebrochener Start darf den nächsten nicht sperren.
            // Reihenfolge: erst der neue Index, dann der alte weg — der Fremdschlüssel ClubGameId braucht immer einen Index mit
            // ClubGameId vorn, sonst lehnt MariaDB das DROP ab.
            migrationBuilder.Sql(
                "ALTER TABLE `UserProfiles` ADD COLUMN IF NOT EXISTS `SummaryLanguage` varchar(8) CHARACTER SET utf8mb4 NULL;");
            migrationBuilder.Sql(
                "ALTER TABLE `OwnGameSummaries` ADD COLUMN IF NOT EXISTS `Lang` varchar(8) CHARACTER SET utf8mb4 NOT NULL DEFAULT 'de';");
            migrationBuilder.Sql(
                "ALTER TABLE `ClubGameSummaries` ADD COLUMN IF NOT EXISTS `Lang` varchar(8) CHARACTER SET utf8mb4 NOT NULL DEFAULT 'de';");
            migrationBuilder.Sql(
                "CREATE UNIQUE INDEX IF NOT EXISTS `IX_OwnGameSummaries_SavedGameId_Lang` ON `OwnGameSummaries` (`SavedGameId`, `Lang`);");
            migrationBuilder.Sql(
                "CREATE UNIQUE INDEX IF NOT EXISTS `IX_ClubGameSummaries_ClubGameId_Lang` ON `ClubGameSummaries` (`ClubGameId`, `Lang`);");
            migrationBuilder.Sql(
                "DROP INDEX IF EXISTS `IX_OwnGameSummaries_SavedGameId` ON `OwnGameSummaries`;");
            migrationBuilder.Sql(
                "DROP INDEX IF EXISTS `IX_ClubGameSummaries_ClubGameId` ON `ClubGameSummaries`;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_OwnGameSummaries_SavedGameId_Lang",
                table: "OwnGameSummaries");

            migrationBuilder.DropIndex(
                name: "IX_ClubGameSummaries_ClubGameId_Lang",
                table: "ClubGameSummaries");

            migrationBuilder.DropColumn(
                name: "SummaryLanguage",
                table: "UserProfiles");

            migrationBuilder.DropColumn(
                name: "Lang",
                table: "OwnGameSummaries");

            migrationBuilder.DropColumn(
                name: "Lang",
                table: "ClubGameSummaries");

            migrationBuilder.CreateIndex(
                name: "IX_OwnGameSummaries_SavedGameId",
                table: "OwnGameSummaries",
                column: "SavedGameId",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_ClubGameSummaries_ClubGameId",
                table: "ClubGameSummaries",
                column: "ClubGameId",
                unique: true);
        }
    }
}
