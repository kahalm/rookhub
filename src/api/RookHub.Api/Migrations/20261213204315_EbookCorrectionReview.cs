using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class EbookCorrectionReview : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Prüfliste der Stellungskorrekturen (1.151.0). Idempotent (MariaDB-DDL ist nicht transaktional): ein abgebrochener
            // Start darf den nächsten nicht sperren. MODIFY auf denselben Typ ist beim zweiten Mal wirkungslos.
            migrationBuilder.Sql("ALTER TABLE `EbookDiagramCorrections` MODIFY COLUMN `UserId` int NULL;");
            migrationBuilder.Sql("ALTER TABLE `EbookDiagramCorrections` ADD COLUMN IF NOT EXISTS `OldSideKnown` tinyint(1) NULL;");
            migrationBuilder.Sql("ALTER TABLE `EbookDiagramCorrections` ADD COLUMN IF NOT EXISTS `RevertedAt` datetime(6) NULL;");
            migrationBuilder.Sql("ALTER TABLE `EbookDiagramCorrections` ADD COLUMN IF NOT EXISTS `ReviewedAt` datetime(6) NULL;");
            migrationBuilder.Sql("ALTER TABLE `EbookDiagramCorrections` ADD COLUMN IF NOT EXISTS `ReviewedByUserId` int NULL;");
            migrationBuilder.Sql(
                "CREATE INDEX IF NOT EXISTS `IX_EbookDiagramCorrections_ReviewedAt_CreatedAt` ON `EbookDiagramCorrections` (`ReviewedAt`, `CreatedAt`);");
            // Bestand gilt als geprüft: bisher durften nur Verwalter korrigieren, dazu Tausende Zeilen aus Massenkorrekturen.
            // Läuft vor dem Start der neuen Fassung, trifft also keine Korrektur eines Lesers.
            migrationBuilder.Sql("UPDATE `EbookDiagramCorrections` SET `ReviewedAt` = `CreatedAt` WHERE `ReviewedAt` IS NULL;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_EbookDiagramCorrections_ReviewedAt_CreatedAt",
                table: "EbookDiagramCorrections");

            migrationBuilder.DropColumn(
                name: "OldSideKnown",
                table: "EbookDiagramCorrections");

            migrationBuilder.DropColumn(
                name: "RevertedAt",
                table: "EbookDiagramCorrections");

            migrationBuilder.DropColumn(
                name: "ReviewedAt",
                table: "EbookDiagramCorrections");

            migrationBuilder.DropColumn(
                name: "ReviewedByUserId",
                table: "EbookDiagramCorrections");

            migrationBuilder.Sql("UPDATE `EbookDiagramCorrections` SET `UserId` = 0 WHERE `UserId` IS NULL;");

            migrationBuilder.AlterColumn<int>(
                name: "UserId",
                table: "EbookDiagramCorrections",
                type: "int",
                nullable: false,
                defaultValue: 0,
                oldClrType: typeof(int),
                oldType: "int",
                oldNullable: true);
        }
    }
}
