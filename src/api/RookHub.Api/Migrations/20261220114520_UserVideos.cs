using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class UserVideos : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Video-Archiv (1.178.0): private Lernvideos je Konto. Idempotent (MariaDB-DDL ist nicht transaktional).
            migrationBuilder.Sql(@"CREATE TABLE IF NOT EXISTS `UserVideos` (
    `Id` int NOT NULL AUTO_INCREMENT,
    `UserId` int NOT NULL,
    `Source` varchar(16) CHARACTER SET utf8mb4 NOT NULL,
    `VimeoId` varchar(20) CHARACTER SET utf8mb4 NOT NULL,
    `Title` varchar(300) CHARACTER SET utf8mb4 NOT NULL,
    `CourseId` varchar(100) CHARACTER SET utf8mb4 NULL,
    `CourseTitle` varchar(300) CHARACTER SET utf8mb4 NULL,
    `ChapterId` varchar(100) CHARACTER SET utf8mb4 NULL,
    `ChapterTitle` varchar(300) CHARACTER SET utf8mb4 NULL,
    `ChapterNo` int NULL,
    `LessonId` varchar(100) CHARACTER SET utf8mb4 NULL,
    `LessonTitle` varchar(300) CHARACTER SET utf8mb4 NULL,
    `LessonNo` int NULL,
    `DurationSec` double NOT NULL,
    `Height` int NULL,
    `SizeBytes` bigint NOT NULL,
    `FileName` varchar(200) CHARACTER SET utf8mb4 NOT NULL,
    `SubtitleLangs` varchar(200) CHARACTER SET utf8mb4 NULL,
    `Transcript` mediumtext CHARACTER SET utf8mb4 NULL,
    `MarkersJson` mediumtext CHARACTER SET utf8mb4 NULL,
    `CreatedAt` datetime(6) NOT NULL,
    CONSTRAINT `PK_UserVideos` PRIMARY KEY (`Id`),
    CONSTRAINT `FK_UserVideos_AppUsers_UserId` FOREIGN KEY (`UserId`) REFERENCES `AppUsers` (`Id`) ON DELETE CASCADE
) CHARACTER SET=utf8mb4;");
            migrationBuilder.Sql("CREATE INDEX IF NOT EXISTS `IX_UserVideos_UserId_Source_CourseId` ON `UserVideos` (`UserId`, `Source`, `CourseId`);");
            migrationBuilder.Sql("CREATE UNIQUE INDEX IF NOT EXISTS `IX_UserVideos_UserId_Source_VimeoId` ON `UserVideos` (`UserId`, `Source`, `VimeoId`);");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("DROP TABLE IF EXISTS `UserVideos`;");
        }
    }
}
