using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class UserCourseVideoLists : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Video-Liste je Konto und Kurs (1.190.0). Idempotent (MariaDB-DDL ist nicht transaktional): ein abgebrochener
            // Start darf den nächsten nicht sperren.
            migrationBuilder.Sql(@"CREATE TABLE IF NOT EXISTS `UserCourseVideoLists` (
    `Id` int NOT NULL AUTO_INCREMENT,
    `UserId` int NOT NULL,
    `Source` varchar(16) CHARACTER SET utf8mb4 NOT NULL,
    `CourseId` varchar(100) CHARACTER SET utf8mb4 NOT NULL,
    `CourseTitle` varchar(300) CHARACTER SET utf8mb4 NULL,
    `ChaptersJson` mediumtext CHARACTER SET utf8mb4 NOT NULL,
    `ItemsJson` mediumtext CHARACTER SET utf8mb4 NOT NULL,
    `VideoCount` int NOT NULL,
    `Complete` tinyint(1) NOT NULL,
    `UpdatedAt` datetime(6) NOT NULL,
    CONSTRAINT `PK_UserCourseVideoLists` PRIMARY KEY (`Id`),
    UNIQUE KEY `IX_UserCourseVideoLists_UserId_Source_CourseId` (`UserId`, `Source`, `CourseId`),
    CONSTRAINT `FK_UserCourseVideoLists_AppUsers_UserId` FOREIGN KEY (`UserId`) REFERENCES `AppUsers` (`Id`) ON DELETE CASCADE
) CHARACTER SET=utf8mb4;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("DROP TABLE IF EXISTS `UserCourseVideoLists`;");
        }
    }
}
