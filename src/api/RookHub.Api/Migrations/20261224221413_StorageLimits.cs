using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class StorageLimits : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Größenspalte der Analyseräume und Indizes für die Obergrenzen. Idempotent (MariaDB-DDL ist nicht
            // transaktional). Die Spalte mit Vorgabe entsteht ohne Umbau der Tabelle; die Werte der vorhandenen Räume trägt der
            // Aufräumlauf portionsweise nach (AnalysisRoomService.BackfillSizesAsync) — hier läse es alle großen Spalten.
            migrationBuilder.Sql("ALTER TABLE `AnalysisRooms` ADD COLUMN IF NOT EXISTS `SizeBytes` int NOT NULL DEFAULT 0;");
            // Erst der neue Index, dann der alte weg: der Fremdschlüssel auf OwnerUserId braucht jederzeit einen.
            migrationBuilder.Sql("CREATE INDEX IF NOT EXISTS `IX_AnalysisRooms_OwnerUserId_SizeBytes` ON `AnalysisRooms` (`OwnerUserId`, `SizeBytes`);");
            migrationBuilder.Sql("DROP INDEX IF EXISTS `IX_AnalysisRooms_OwnerUserId` ON `AnalysisRooms`;");
            migrationBuilder.Sql("CREATE INDEX IF NOT EXISTS `IX_LeagueBatchUploadFiles_CreatedAt_BatchId_Size` ON `LeagueBatchUploadFiles` (`CreatedAt`, `BatchId`, `Size`);");
            migrationBuilder.Sql("CREATE INDEX IF NOT EXISTS `IX_EbookAnonymousProgresses_UpdatedAt` ON `EbookAnonymousProgresses` (`UpdatedAt`);");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("CREATE INDEX IF NOT EXISTS `IX_AnalysisRooms_OwnerUserId` ON `AnalysisRooms` (`OwnerUserId`);");
            migrationBuilder.Sql("DROP INDEX IF EXISTS `IX_AnalysisRooms_OwnerUserId_SizeBytes` ON `AnalysisRooms`;");
            migrationBuilder.Sql("ALTER TABLE `AnalysisRooms` DROP COLUMN IF EXISTS `SizeBytes`;");
            migrationBuilder.Sql("DROP INDEX IF EXISTS `IX_LeagueBatchUploadFiles_CreatedAt_BatchId_Size` ON `LeagueBatchUploadFiles`;");
            migrationBuilder.Sql("DROP INDEX IF EXISTS `IX_EbookAnonymousProgresses_UpdatedAt` ON `EbookAnonymousProgresses`;");
        }
    }
}
