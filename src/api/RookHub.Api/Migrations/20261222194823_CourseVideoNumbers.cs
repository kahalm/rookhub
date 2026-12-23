using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class CourseVideoNumbers : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Gemeinsame Vimeo-Kennungen je Kurs-Stelle (1.196.0). Idempotent (MariaDB-DDL ist nicht transaktional): ein
            // abgebrochener Start darf den nächsten nicht sperren. Keine Übernahme von Bestandsdaten.
            migrationBuilder.Sql(@"CREATE TABLE IF NOT EXISTS `CourseVideoNumbers` (
    `Id` int NOT NULL AUTO_INCREMENT,
    `Source` varchar(16) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    `CourseId` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    `ChapterId` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    `LessonId` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    `PreviewVimeoId` varchar(20) CHARACTER SET utf8mb4 NULL,
    `PreviewDurationSec` double NULL,
    `FullVimeoId` varchar(20) CHARACTER SET utf8mb4 NULL,
    `FullDurationSec` double NULL,
    `CandidatesJson` text CHARACTER SET utf8mb4 NOT NULL,
    `Version` int NOT NULL,
    `CreatedAt` datetime(6) NOT NULL,
    `UpdatedAt` datetime(6) NOT NULL,
    CONSTRAINT `PK_CourseVideoNumbers` PRIMARY KEY (`Id`),
    UNIQUE KEY `IX_CourseVideoNumbers_Source_CourseId_ChapterId_LessonId` (`Source`, `CourseId`, `ChapterId`, `LessonId`)
) CHARACTER SET=utf8mb4;");

            migrationBuilder.Sql(@"CREATE TABLE IF NOT EXISTS `UserCourseVideoReports` (
    `UserCourseVideoListId` int NOT NULL,
    `MarksJson` mediumtext CHARACTER SET utf8mb4 NOT NULL,
    `Version` int NOT NULL,
    CONSTRAINT `PK_UserCourseVideoReports` PRIMARY KEY (`UserCourseVideoListId`),
    CONSTRAINT `FK_UserCourseVideoReports_UserCourseVideoLists_UserCourseVideoL~` FOREIGN KEY (`UserCourseVideoListId`)
        REFERENCES `UserCourseVideoLists` (`Id`) ON DELETE CASCADE
) CHARACTER SET=utf8mb4;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("DROP TABLE IF EXISTS `UserCourseVideoReports`;");
            migrationBuilder.Sql("DROP TABLE IF EXISTS `CourseVideoNumbers`;");
        }
    }
}
