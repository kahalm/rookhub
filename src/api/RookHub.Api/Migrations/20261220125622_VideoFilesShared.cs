using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class VideoFilesShared : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Video-Archiv geteilt (1.181.0): eine Datei je Quelle + Vimeo-Kennung (+ Spur) in VideoFiles, UserVideos wird die
            // Verknüpfung je Konto. Idempotent (MariaDB-DDL ist nicht transaktional; ein Abbruch mittendrin darf neu laufen).
            migrationBuilder.Sql(@"CREATE TABLE IF NOT EXISTS `VideoFiles` (
    `Id` int NOT NULL AUTO_INCREMENT,
    `Source` varchar(16) CHARACTER SET utf8mb4 NOT NULL,
    `VimeoId` varchar(20) CHARACTER SET utf8mb4 NOT NULL,
    `FileName` varchar(200) CHARACTER SET utf8mb4 NOT NULL,
    `DurationSec` double NOT NULL,
    `Height` int NULL,
    `SizeBytes` bigint NOT NULL,
    `SubtitleLangs` varchar(200) CHARACTER SET utf8mb4 NULL,
    `Transcript` mediumtext CHARACTER SET utf8mb4 NULL,
    `HeadBytes` bigint NULL,
    `ProofSha256` varchar(64) CHARACTER SET utf8mb4 NULL,
    `ProofBytes` bigint NULL,
    `CreatedAt` datetime(6) NOT NULL,
    CONSTRAINT `PK_VideoFiles` PRIMARY KEY (`Id`)
) CHARACTER SET=utf8mb4;");
            migrationBuilder.Sql("CREATE INDEX IF NOT EXISTS `IX_VideoFiles_Source_VimeoId` ON `VideoFiles` (`Source`, `VimeoId`);");
            migrationBuilder.Sql("ALTER TABLE `UserVideos` ADD COLUMN IF NOT EXISTS `VideoFileId` int NOT NULL DEFAULT 0;");

            // Altbestand übernehmen: jede Zeile bekommt ihre eigene Datei (Id gleich; ohne Spur-Anfang → nicht teilbar).
            // Nur solange UserVideos.FileName noch existiert (Wiederholungslauf nach dem DROP unten: nichts zu tun).
            migrationBuilder.Sql(@"BEGIN NOT ATOMIC
    IF EXISTS (SELECT 1 FROM information_schema.COLUMNS
               WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'UserVideos' AND COLUMN_NAME = 'FileName') THEN
        EXECUTE IMMEDIATE 'INSERT INTO `VideoFiles` (`Id`, `Source`, `VimeoId`, `FileName`, `DurationSec`, `Height`, `SizeBytes`, `SubtitleLangs`, `Transcript`, `CreatedAt`)
            SELECT u.`Id`, u.`Source`, u.`VimeoId`, u.`FileName`, u.`DurationSec`, u.`Height`, u.`SizeBytes`, u.`SubtitleLangs`, u.`Transcript`, u.`CreatedAt`
            FROM `UserVideos` u WHERE u.`VideoFileId` = 0 AND NOT EXISTS (SELECT 1 FROM `VideoFiles` f WHERE f.`Id` = u.`Id`)';
    END IF;
END;");
            migrationBuilder.Sql("UPDATE `UserVideos` SET `VideoFileId` = `Id` WHERE `VideoFileId` = 0;");
            migrationBuilder.Sql("ALTER TABLE `UserVideos` ALTER COLUMN `VideoFileId` DROP DEFAULT;");
            migrationBuilder.Sql("CREATE INDEX IF NOT EXISTS `IX_UserVideos_VideoFileId` ON `UserVideos` (`VideoFileId`);");
            migrationBuilder.Sql(@"ALTER TABLE `UserVideos` ADD CONSTRAINT `FK_UserVideos_VideoFiles_VideoFileId`
    FOREIGN KEY IF NOT EXISTS (`VideoFileId`) REFERENCES `VideoFiles` (`Id`) ON DELETE RESTRICT;");
            migrationBuilder.Sql(@"ALTER TABLE `UserVideos`
    DROP COLUMN IF EXISTS `FileName`,
    DROP COLUMN IF EXISTS `DurationSec`,
    DROP COLUMN IF EXISTS `Height`,
    DROP COLUMN IF EXISTS `SizeBytes`,
    DROP COLUMN IF EXISTS `SubtitleLangs`,
    DROP COLUMN IF EXISTS `Transcript`;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(@"ALTER TABLE `UserVideos`
    ADD COLUMN IF NOT EXISTS `FileName` varchar(200) CHARACTER SET utf8mb4 NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS `DurationSec` double NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS `Height` int NULL,
    ADD COLUMN IF NOT EXISTS `SizeBytes` bigint NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS `SubtitleLangs` varchar(200) CHARACTER SET utf8mb4 NULL,
    ADD COLUMN IF NOT EXISTS `Transcript` mediumtext CHARACTER SET utf8mb4 NULL;");
            migrationBuilder.Sql(@"UPDATE `UserVideos` u JOIN `VideoFiles` f ON f.`Id` = u.`VideoFileId`
    SET u.`FileName` = f.`FileName`, u.`DurationSec` = f.`DurationSec`, u.`Height` = f.`Height`, u.`SizeBytes` = f.`SizeBytes`,
        u.`SubtitleLangs` = f.`SubtitleLangs`, u.`Transcript` = f.`Transcript`;");
            migrationBuilder.Sql("ALTER TABLE `UserVideos` DROP FOREIGN KEY IF EXISTS `FK_UserVideos_VideoFiles_VideoFileId`;");
            migrationBuilder.Sql("DROP INDEX IF EXISTS `IX_UserVideos_VideoFileId` ON `UserVideos`;");
            migrationBuilder.Sql("ALTER TABLE `UserVideos` DROP COLUMN IF EXISTS `VideoFileId`;");
            migrationBuilder.Sql("DROP TABLE IF EXISTS `VideoFiles`;");
        }
    }
}
