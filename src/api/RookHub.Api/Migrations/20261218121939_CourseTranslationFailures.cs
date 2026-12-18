using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class CourseTranslationFailures : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Vermerk gescheiterter Kurs-Linien je Sprache (Fix 3, Kurs-Uebersetzung). Idempotent (MariaDB-DDL ist nicht transaktional).
            migrationBuilder.Sql(@"CREATE TABLE IF NOT EXISTS `CourseTranslationFailures` (
    `Id` int NOT NULL AUTO_INCREMENT,
    `BookPuzzleId` int NOT NULL,
    `Language` varchar(8) CHARACTER SET utf8mb4 NOT NULL,
    `SourceHash` varchar(16) CHARACTER SET utf8mb4 NOT NULL,
    `Failures` int NOT NULL,
    `LastFailedAt` datetime(6) NOT NULL,
    CONSTRAINT `PK_CourseTranslationFailures` PRIMARY KEY (`Id`),
    CONSTRAINT `FK_CourseTranslationFailures_BookPuzzles_BookPuzzleId` FOREIGN KEY (`BookPuzzleId`) REFERENCES `BookPuzzles` (`Id`) ON DELETE CASCADE
) CHARACTER SET=utf8mb4;");
            migrationBuilder.Sql("CREATE UNIQUE INDEX IF NOT EXISTS `IX_CourseTranslationFailures_BookPuzzleId_Language` ON `CourseTranslationFailures` (`BookPuzzleId`, `Language`);");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("DROP TABLE IF EXISTS `CourseTranslationFailures`;");
        }
    }
}
